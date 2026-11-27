"""Stage 3: Hidden PII detection (Unicode shadow normalization, Base64 attachments, and paths).

Standard-library only, deterministic, and offline:
  * build_detection_shadow(): maps \\uXXXX escapes, numeric HTML entities, zero-width
    characters, Cyrillic/Greek homoglyphs, NFKC forms, and Indic digits onto an
    index-mapped detection shadow so original medical text stays untouched.
  * clean_attachment_dict(): safely inspects Base64 attachments in JSON / FHIR
    DocumentReference records, cleans text/JSON payloads, preserves metadata/MIME types,
    re-encodes cleaned payloads, and raises ValueError on corrupt/binary payloads.
  * sanitize_rel_path(): detects PII in folder and file names (direct identifiers,
    MRNs, Devanagari paths, name-bearing templates, or file-extracted PII tokens) and
    produces deterministic, keyed HMAC output paths while keeping extensions intact.
"""
from __future__ import annotations

import base64
import binascii
import hashlib
import hmac
import json
import posixpath
import re
import unicodedata
from functools import lru_cache
from typing import Callable

# --------------------------------------------------------------------------- Unicode Shadow Normalization
_ZERO_WIDTH_CHARS = frozenset({
    "\u200b",  # ZERO WIDTH SPACE
    "\u200c",  # ZERO WIDTH NON-JOINER
    "\u200d",  # ZERO WIDTH JOINER
    "\u2060",  # WORD JOINER
    "\ufeff",  # BOM / ZWNBSP
    "\u00ad",  # SOFT HYPHEN
})

# Common Cyrillic & Greek homoglyphs mapped to ASCII lookalikes for PII detection.
_HOMOGLYPHS = str.maketrans({
    # Cyrillic uppercase
    "А": "A", "В": "B", "Е": "E", "З": "3", "І": "I", "К": "K", "М": "M",
    "Н": "H", "О": "O", "Р": "P", "С": "C", "Т": "T", "У": "Y", "Х": "X",
    "Ј": "J", "Ѕ": "S",
    # Cyrillic lowercase
    "а": "a", "е": "e", "і": "i", "о": "o", "р": "p", "с": "c", "у": "y",
    "х": "x", "ј": "j", "ѕ": "s",
    # Greek uppercase & lowercase
    "Α": "A", "Β": "B", "Ε": "E", "Ζ": "Z", "Η": "H", "Ι": "I", "Κ": "K",
    "Μ": "M", "Ν": "N", "Ο": "O", "Ρ": "P", "Τ": "T", "Χ": "X", "Υ": "Y",
    "α": "a", "ε": "e", "ι": "i", "ο": "o", "ρ": "p", "υ": "u", "ν": "v",
    "τ": "t", "χ": "x",
})

_ESCAPE_OR_ENTITY_RE = re.compile(r"\\u([0-9a-fA-F]{4})|&#(\d{2,5});|&#x([0-9a-fA-F]{2,4});")


@lru_cache(maxsize=1024)
def _normalize_char(ch: str) -> str:
    """Normalize one character: homoglyphs, Indic digits, and NFKC."""
    ch = ch.translate(_HOMOGLYPHS)
    d = unicodedata.digit(ch, -1)
    if d != -1:
        return str(d)
    nfkc = unicodedata.normalize("NFKC", ch)
    out = []
    for c in nfkc:
        c = c.translate(_HOMOGLYPHS)
        cd = unicodedata.digit(c, -1)
        out.append(str(cd) if cd != -1 else c)
    return "".join(out)


def build_detection_shadow(text: str) -> tuple[str, list[int], list[int]]:
    """Build a normalized shadow string with 1-to-1/many-to-1 span mappings back to `text`.

    Returns (shadow, orig_starts, orig_ends) such that any match shadow[s:e] maps to
    text[orig_starts[s]:orig_ends[e - 1]].
    """
    n = len(text)
    if text.isascii() and "\\u" not in text and "&#" not in text:
        return text, range(n), range(1, n + 1)

    shadow_chars: list[str] = []
    orig_starts: list[int] = []
    orig_ends: list[int] = []

    i = 0
    while i < n:
        # Check literal \uXXXX or numeric HTML entities &#...; / &#x...;
        if text[i] == "\\" or text[i] == "&":
            m = _ESCAPE_OR_ENTITY_RE.match(text, i)
            if m:
                if m.group(1):
                    cp = int(m.group(1), 16)
                elif m.group(2):
                    cp = int(m.group(2), 10)
                else:
                    cp = int(m.group(3), 16)
                if 0x20 <= cp <= 0x10FFFF and not (0xD800 <= cp <= 0xDFFF):
                    decoded_ch = chr(cp)
                    if decoded_ch not in _ZERO_WIDTH_CHARS:
                        normed = _normalize_char(decoded_ch)
                        for nc in normed:
                            shadow_chars.append(nc)
                            orig_starts.append(i)
                            orig_ends.append(m.end())
                    i = m.end()
                    continue

        ch = text[i]
        if ch in _ZERO_WIDTH_CHARS:
            i += 1
            continue

        normed = _normalize_char(ch)
        for nc in normed:
            shadow_chars.append(nc)
            orig_starts.append(i)
            orig_ends.append(i + 1)
        i += 1

    return "".join(shadow_chars), orig_starts, orig_ends


# --------------------------------------------------------------------------- Base64 Attachment Handling
_BASE64_TOKEN_RE = re.compile(r"^[A-Za-z0-9+/]+={0,2}$")
_TEXT_MIME_PREFIXES = ("text/", "application/json", "application/xml", "application/xhtml")
_BINARY_MIME_PREFIXES = ("image/", "audio/", "video/", "application/pdf", "application/octet-stream", "application/zip")


def _looks_like_clean_utf8_text(raw: bytes) -> str | None:
    """Decode bytes as UTF-8 only if they represent safe printable text (no binary blobs)."""
    try:
        txt = raw.decode("utf-8", errors="strict")
    except UnicodeDecodeError:
        return None
    if not txt:
        return ""
    # Reject control characters other than \t, \n, \r
    bad_ctrl = sum(1 for ch in txt if ord(ch) < 32 and ch not in ("\t", "\n", "\r"))
    if bad_ctrl > 0:
        return None
    return txt


def is_probable_base64_field(key: str, value: str, parent_key: str = "") -> bool:
    """Return True only when key/context and value shape indicate a real Base64 payload."""
    s = "".join(value.split())
    if len(s) < 16 or len(s) % 4 != 0 or not _BASE64_TOKEN_RE.match(s):
        return False
    kn = key.casefold()
    pn = parent_key.casefold()
    if kn in ("data", "attachment_data", "base64", "payload", "content_b64", "encoded"):
        return True
    if pn == "attachment" and kn == "data":
        return True
    return False


def clean_base64_payload(
    b64_str: str,
    content_type: str = "",
    *,
    clean_text_fn: Callable[[str], str],
    clean_json_fn: Callable[[object], object] | None = None,
    max_decoded_bytes: int = 2 * 1024 * 1024,
) -> str:
    """Decode, sanitize, and re-encode a Base64 payload; raise ValueError if binary/corrupt/oversized."""
    compact = "".join(b64_str.split())
    if (len(compact) * 3) // 4 > max_decoded_bytes:
        raise ValueError("base64_too_large")
    try:
        raw = base64.b64decode(compact, validate=True)
    except (binascii.Error, ValueError) as exc:
        raise ValueError("corrupt_base64_attachment") from exc
    if len(raw) > max_decoded_bytes:
        raise ValueError("base64_too_large")

    ct = (content_type or "").split(";", 1)[0].strip().casefold()
    if any(ct.startswith(p) for p in _BINARY_MIME_PREFIXES):
        raise ValueError("binary_attachment_quarantined")

    decoded = _looks_like_clean_utf8_text(raw)
    if decoded is None:
        raise ValueError("binary_attachment_quarantined")

    if ct and not any(ct.startswith(p) for p in _TEXT_MIME_PREFIXES):
        # Unknown MIME type that decoded to clean UTF-8 text: still clean if safe
        pass

    if (ct == "application/json" or decoded.lstrip().startswith(("{", "["))) and clean_json_fn is not None:
        try:
            parsed = json.loads(decoded)
            cleaned_obj = clean_json_fn(parsed)
            cleaned_text = json.dumps(cleaned_obj, ensure_ascii=False)
            return base64.b64encode(cleaned_text.encode("utf-8")).decode("ascii")
        except ValueError:
            pass  # Fall back to text cleaning if not valid JSON

    cleaned_text = clean_text_fn(decoded)
    return base64.b64encode(cleaned_text.encode("utf-8")).decode("ascii")


# --------------------------------------------------------------------------- Filename & Folder Detection
_PATH_PHONE_RE = re.compile(r"(?<!\d)(?:\+?91)?0?[6-9]\d{9}(?!\d)")
_PATH_AADHAAR_RE = re.compile(r"(?<!\d)\d{12}(?!\d)")
_PATH_ABHA_RE = re.compile(r"(?<!\d)\d{14}(?!\d)")
_PATH_PAN_RE = re.compile(r"\b[A-Z]{5}\d{4}[A-Z]\b", re.IGNORECASE)
_PATH_EMAIL_RE = re.compile(r"(?<![\w.+-])[\w.+-]{1,64}@[\w-]{1,63}\.[\w.]{1,63}")
_PATH_MRN_RE = re.compile(
    r"(?:^|[^a-z0-9])(?:uhid|mrn|jjh|snj|dhh\d*|ipd|ip|opd|adm|reg)"
    r"(?:[-_/][a-z]{2,5})?[-_/]?(?:\d{2,4}[-_/])*\d{4,}(?=$|[^a-z0-9])",
    re.IGNORECASE,
)
_PATH_DEVA_RE = re.compile(r"[\u0900-\u097F]")

# Known safe schema/domain words so non-PII filenames (e.g., dengue_management_protocol.txt) stay unchanged.
_SAFE_PATH_WORDS = frozenset({
    "arogya", "sanjeevani", "jeevanjyoti", "dhhardoi", "dhh", "city", "lifeline", "pathkind",
    "discharge", "summary", "discharge_summary", "note", "notes", "nursing", "visitor", "log",
    "ward", "ward1", "ward2", "ward3", "ward4", "ward5", "ward6", "ward7", "ward8", "ward9",
    "opd", "ipd", "lab", "fhir", "bundle", "billing", "claims", "registration", "patients",
    "patient", "clean", "misc", "prescriptions", "prescription", "rx", "report", "reports",
    "results", "whatsapp", "forward", "bulk", "export", "legacy", "protocol", "management",
    "dengue", "drug", "formulary", "reference", "ranges", "census", "ambulance", "helpdesk",
    "tickets", "index", "scanned", "consent", "form", "readme", "corrupt", "bytes", "deep",
    "empty", "mislabeled", "truncated", "vitals", "sheet", "hl7", "cda", "photo",
    "jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec",
})


def _segment_has_pii(segment: str, extra_pii_tokens: set[str]) -> bool:
    """Return True if a single folder or filename stem contains personal information."""
    norm_seg, _, _ = build_detection_shadow(segment)
    compact_digits = re.sub(r"[-_\s]", "", norm_seg)

    if (
        _PATH_EMAIL_RE.search(norm_seg)
        or _PATH_PAN_RE.search(norm_seg)
        or _PATH_MRN_RE.search(norm_seg)
        or _PATH_DEVA_RE.search(norm_seg)
        or _PATH_PHONE_RE.search(compact_digits)
        or _PATH_AADHAAR_RE.search(compact_digits)
        or _PATH_ABHA_RE.search(compact_digits)
    ):
        return True

    # Tokenize on separators and check content-extracted PII tokens (names/MRNs/phones)
    tokens = [t for t in re.split(r"[^A-Za-z0-9\u0900-\u097F]+", norm_seg) if t]
    for tok in tokens:
        t_low = tok.casefold()
        if t_low in _SAFE_PATH_WORDS:
            continue
        if len(t_low) >= 3 and t_low in extra_pii_tokens:
            return True

    # Catch unseen multi-word capitalized person names in filenames like "Patient_Anil_Verma"
    # or "Discharge_Summary_Anil_Verma" even without an MRN suffix.
    cap_non_safe = [
        t for t in tokens
        if len(t) >= 3 and t[0].isupper() and t.isalpha() and t.casefold() not in _SAFE_PATH_WORDS
    ]
    if len(cap_non_safe) >= 2:
        return True

    return False


def _hmac_tag(secret: bytes, label: str) -> str:
    digest = hmac.new(secret, b"path|" + label.encode("utf-8"), hashlib.sha256).hexdigest()
    return digest[:10]


def sanitize_rel_path(
    rel: str,
    *,
    extra_pii_tokens: set[str] | None = None,
    secret: bytes = b"",
    used_paths: set[str] | None = None,
) -> str:
    """Rename only folder/file path segments that contain PII, preserving extensions cleanly."""
    tokens = extra_pii_tokens or set()
    clean_rel = rel.replace("\\", "/").lstrip("/")
    parts = clean_rel.split("/")
    out_parts: list[str] = []

    for idx, part in enumerate(parts[:-1]):
        if part in ("", ".", "..") or "\x00" in part or ":" in part or len(part.encode("utf-8", errors="ignore")) > 180 or _segment_has_pii(part, tokens):
            tag = _hmac_tag(secret, f"dir:{'/'.join(parts[:idx + 1])}")
            out_parts.append(f"dir_{tag}")
        else:
            out_parts.append(part)

    filename = parts[-1]
    if filename in ("", ".", "..") or "\x00" in filename or ":" in filename:
        _, ext = posixpath.splitext(filename.replace("\x00", ""))
        safe_ext = ext[:16] if len(ext.encode("utf-8", errors="ignore")) <= 16 else ""
        tag = _hmac_tag(secret, f"unsafe:{rel}")
        out_parts.append(f"doc_{tag}{safe_ext}")
    else:
        stem, ext = posixpath.splitext(filename)
        safe_ext = ext if len(ext.encode("utf-8", errors="ignore")) <= 16 else ""
        if len(filename.encode("utf-8", errors="ignore")) > 180 or _segment_has_pii(stem, tokens):
            tag = _hmac_tag(secret, f"file:{rel}")
            out_parts.append(f"doc_{tag}{safe_ext}")
        else:
            out_parts.append(filename)

    candidate = "/".join(out_parts)
    if used_paths is not None:
        base_stem, base_ext = posixpath.splitext(candidate)
        counter = 2
        while candidate in used_paths:
            candidate = f"{base_stem}_{counter}{base_ext}"
            counter += 1
        used_paths.add(candidate)
    return candidate
