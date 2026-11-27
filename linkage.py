"""Stage 4: Cross-hospital patient record linkage and conflict-aware clustering.

Standard-library only, deterministic, offline, and in-memory:
  * Devanagari -> Latin transliteration & Indian-name phonetic/fuzzy comparison.
  * Namespaced hospital MRN/UHID/IPD handling (local IDs stay scoped to namespace).
  * Corroboration rules: phones, masked Aadhaar, common names, and relative names never
    establish identity on their own.
  * Hard conflict vetoes: conflicting DOBs, genders, >2-year age gaps, distinct strong IDs,
    or conflicting names block merges even across transitive paths.
  * Two-phase clustering: strong-ID/corroborated core clusters first, then unique
    unambiguous attachment of fragmentary records (leaving ambiguous records null).
"""
from __future__ import annotations

import datetime as dt
import json
import re
import unicodedata
from collections import defaultdict, deque
from dataclasses import dataclass, field
from difflib import SequenceMatcher
from functools import lru_cache

from freetext_pii import (
    _AGE_LABEL_RE,
    _CARE_OF_REL_RE,
    _DATE_LABEL_RE,
    _DEVA_HONORIFIC_RE,
    _DEVA_SENTENCE_SUBJ_RE,
    _DOB_LABEL_RE,
    _DOC_FOR_NAME_RE,
    _EMAIL_RE,
    _FROM_ATTENDANT_RE,
    _HINGLISH_HONORIFIC_RE,
    _HINGLISH_POSTPOS_RE,
    _ID_LABEL_RE,
    _INLINE_AGE_SEX_RE,
    _INLINE_REL_RE,
    _INTL_PHONE_RE,
    _LABELED_PHONE_RE,
    _MRN_LABEL_RE,
    _MRN_RE,
    _NOTE_WO_SO_RE,
    _NURSING_DATE_PREFIX_RE,
    _NURSING_KCO_NAME_RE,
    _PATIENT_LABEL_RE,
    _PHONE_RE,
    _RELATIVE_LABEL_RE,
    _REPORT_OF_RE,
    _VILLAGE_INLINE_RE,
    _VILLAGE_LABEL_RE,
    _WHATSAPP_HEADER_RE,
    _clean_name_candidate,
    _infer_doc_mdy,
    _is_valid_name_candidate,
)
from hidden_pii import build_detection_shadow, clean_base64_payload, is_probable_base64_field

# --------------------------------------------------------------------------- Devanagari Transliteration
_DEVA_CONSONANTS = {
    "क": "k", "ख": "kh", "ग": "g", "घ": "gh", "ङ": "ng",
    "च": "ch", "छ": "chh", "ज": "j", "झ": "jh", "ञ": "ny",
    "ट": "t", "ठ": "th", "ड": "d", "ढ": "dh", "ण": "n",
    "त": "t", "थ": "th", "द": "d", "ध": "dh", "न": "n",
    "प": "p", "फ": "ph", "ब": "b", "भ": "bh", "म": "m",
    "य": "y", "र": "r", "ल": "l", "व": "v", "श": "sh",
    "ष": "sh", "स": "s", "ह": "h", "ळ": "l",
    "क़": "q", "ख़": "kh", "ग़": "g", "ज़": "z", "ड़": "r", "ढ़": "rh", "फ़": "f", "य़": "y",
}
_DEVA_INDEP_VOWELS = {
    "अ": "a", "आ": "aa", "इ": "i", "ई": "ee", "उ": "u", "ऊ": "oo",
    "ऋ": "ri", "ए": "e", "ऐ": "ai", "ओ": "o", "औ": "au", "ऑ": "o",
}
_DEVA_MATRAS = {
    "ा": "a", "ि": "i", "ी": "ee", "ु": "u", "ू": "oo",
    "ृ": "ri", "े": "e", "ै": "ai", "ो": "o", "ौ": "au", "ॉ": "o",
}
_DEVA_MODIFIERS = {"ं": "n", "ँ": "n", "ः": "h"}
_HALANT = "्"
_NUKTA = "़"
_DEVA_CHUNK_RE = re.compile(r"[\u0900-\u097F]+|[^\u0900-\u097F]+")
_REL_NAME_PREFIX_RE = re.compile(r"^(?:[SDWC]/[Oo])\b\.?\s*", re.IGNORECASE)
_NON_ALPHA_RE = re.compile(r"[^a-zA-Z]+")


@lru_cache(maxsize=512)
def devanagari_to_latin(text: str) -> str:
    """Transliterate Devanagari text to approximate Latin phonetic spelling."""
    if text.isascii() or not any("\u0900" <= ch <= "\u097f" for ch in text):
        return text

    out: list[str] = []
    # Split into Devanagari vs non-Devanagari chunks so word boundaries work cleanly
    for chunk in _DEVA_CHUNK_RE.findall(text):
        if not ("\u0900" <= chunk[0] <= "\u097f"):
            out.append(chunk)
            continue

        # Merge nukta with base consonant
        units: list[str] = []
        for ch in chunk:
            if ch == _NUKTA and units and (units[-1] + ch) in _DEVA_CONSONANTS:
                units[-1] = units[-1] + ch
            else:
                units.append(ch)

        n = len(units)
        i = 0
        while i < n:
            u = units[i]
            if u in _DEVA_CONSONANTS:
                out.append(_DEVA_CONSONANTS[u])
                nxt = units[i + 1] if i + 1 < n else ""
                if nxt == _HALANT:
                    i += 2
                    continue
                if nxt in _DEVA_MATRAS:
                    out.append(_DEVA_MATRAS[nxt])
                    i += 2
                    continue
                # Word-final consonant drops inherent schwa in Hindi; final conjunct ligatures (त्य/र्य/न्द/न्द्र) keep trailing 'a'
                if i + 1 < n or (
                    i >= 2
                    and units[i - 1] == _HALANT
                    and u in ("य", "र", "व", "ल", "न", "ण", "द", "ध", "थ", "ष")
                ):
                    out.append("a")
                i += 1
            elif u in _DEVA_INDEP_VOWELS:
                out.append(_DEVA_INDEP_VOWELS[u])
                i += 1
            elif u in _DEVA_MATRAS:
                out.append(_DEVA_MATRAS[u])
                i += 1
            elif u in _DEVA_MODIFIERS:
                out.append(_DEVA_MODIFIERS[u])
                i += 1
            elif u == _HALANT:
                i += 1
            else:
                d = unicodedata.digit(u, -1)
                out.append(str(d) if d != -1 else u)
                i += 1

    return "".join(out)


# --------------------------------------------------------------------------- Name Normalization & Matching
_NAME_STOPWORDS = frozenset({
    "ji", "sahab", "saheb", "sahib", "saab", "behenji", "bahanji", "bhaiya", "bhayya",
    "bhai", "didi", "amma", "mama", "chacha", "chachu", "kaka", "babu", "bua", "mausi",
    "mausa", "uncle", "aunty", "papa", "mummy", "tau", "tai", "dada", "dadi", "nana",
    "nani", "fufa", "jija", "shri", "smt", "sri", "kumari", "mr", "mrs", "ms", "dr",
    "of", "s/o", "d/o", "w/o", "c/o", "so", "do", "wo", "co", "late",
})
_MOHD_ALIASES = frozenset({"md", "mohd", "muhammad", "mohammad", "mohammed", "mohamad", "muhammed"})


@lru_cache(maxsize=2048)
def _normalize_name_tokens_cached(raw_name: str) -> tuple[str, ...]:
    """Normalize Latin or Devanagari person/place name into canonical Latin lowercase tokens."""
    shadow, _, _ = build_detection_shadow(raw_name)
    latin = devanagari_to_latin(shadow)
    latin = unicodedata.normalize("NFKD", latin)
    latin = "".join(ch for ch in latin if not unicodedata.combining(ch))
    latin = _REL_NAME_PREFIX_RE.sub("", latin)
    tokens: list[str] = []
    for tok in _NON_ALPHA_RE.split(latin):
        t = tok.casefold()
        if not t or t in _NAME_STOPWORDS:
            continue
        if t in _MOHD_ALIASES:
            t = "mohammad"
        tokens.append(t)
    return tuple(tokens)


def normalize_name_tokens(raw_name: str) -> list[str]:
    """Normalize Latin or Devanagari person/place name into canonical Latin lowercase tokens."""
    return list(_normalize_name_tokens_cached(raw_name))


@lru_cache(maxsize=2048)
def phonetic_fold(token: str) -> str:
    """Fold common Indian-English / Hinglish spelling variations to a phonetic form."""
    t = token.casefold()
    for src, dst in (
        ("ph", "f"), ("gh", "g"), ("kh", "k"), ("bh", "b"), ("dh", "d"),
        ("th", "t"), ("sh", "s"), ("zh", "z"), ("ch", "c"), ("qu", "k"),
        ("q", "k"), ("w", "v"), ("x", "ks"),
        ("ee", "i"), ("ea", "i"), ("ie", "i"), ("oo", "u"), ("ou", "u"),
        ("aa", "a"), ("ai", "e"), ("ei", "e"), ("ey", "e"), ("au", "o"),
    ):
        t = t.replace(src, dst)
    # Normalize trailing -ay/-y transliteration endings (Vijay/Vijai, Chaudhary/Chaudhari, Tiwary/Tiwari)
    if len(t) >= 4:
        if t.endswith("ay"):
            t = t[:-2] + "e"
        elif t.endswith("y"):
            t = t[:-1] + "i"
    # Collapse repeated chars
    collapsed = []
    for ch in t:
        if not collapsed or collapsed[-1] != ch:
            collapsed.append(ch)
    return "".join(collapsed)


_VOWEL_CHARS = frozenset("aeiou")


@lru_cache(maxsize=2048)
def consonant_skeleton(token: str) -> str:
    """Keep leading char + consonants of phonetic_fold for cross-script/vowel tolerance."""
    pf = phonetic_fold(token)
    if not pf:
        return ""
    return pf[0] + "".join(ch for ch in pf[1:] if ch not in _VOWEL_CHARS)


@lru_cache(maxsize=4096)
def tokens_similar(t1: str, t2: str) -> bool:
    """Return True if two normalized name tokens represent the same name/variant."""
    if t1 == t2:
        return True
    p1, p2 = phonetic_fold(t1), phonetic_fold(t2)
    if p1 == p2:
        return True
    s1, s2 = consonant_skeleton(t1), consonant_skeleton(t2)
    if len(s1) >= 2 and s1 == s2 and SequenceMatcher(None, p1, p2).ratio() >= 0.72:
        return True
    if min(len(p1), len(p2)) >= 4 and SequenceMatcher(None, p1, p2).ratio() >= 0.84:
        return True
    return False


def compare_name_sets(names_a: list[str], names_b: list[str]) -> str:
    """Compare two lists of name strings for the same person.

    Returns one of: 'NONE', 'EXACT', 'STRONG', 'FIRST_ONLY', 'CONFLICT'.
    """
    toks_a = [t for t in (_normalize_name_tokens_cached(n) for n in names_a) if t]
    toks_b = [t for t in (_normalize_name_tokens_cached(n) for n in names_b) if t]
    if not toks_a or not toks_b:
        return "NONE"

    rank = {"NONE": 0, "CONFLICT": 1, "FIRST_ONLY": 2, "STRONG": 3, "EXACT": 4}
    best = "CONFLICT"

    for ta in toks_a:
        for tb in toks_b:
            res = _compare_two_token_lists_cached(ta, tb)
            if rank[res] > rank[best]:
                best = res
                if best == "EXACT":
                    return "EXACT"
    return best


@lru_cache(maxsize=8192)
def _compare_two_token_lists_cached(ta: tuple[str, ...], tb: tuple[str, ...]) -> str:
    if sorted(ta) == sorted(tb):
        return "EXACT"

    # Single-token vs single-or-multi-token
    if len(ta) == 1 or len(tb) == 1:
        single = ta[0] if len(ta) == 1 else tb[0]
        other = tb if len(ta) == 1 else ta
        # Match against given name (or any token in other)
        if any(tokens_similar(single, ot) for ot in other):
            return "STRONG" if len(other) == 1 else "FIRST_ONLY"
        return "CONFLICT"

    # Both have >=2 tokens: order-independent bipartite check.
    # Match full (>=2-char) tokens first so a single-letter initial cannot consume a full token before its partner.
    shorter, longer = (ta, tb) if len(ta) <= len(tb) else (tb, ta)
    used_longer: set[int] = set()
    used_shorter: set[int] = set()
    full_matched = 0
    for s_idx, st in sorted(enumerate(shorter), key=lambda pair: (len(pair[1]) == 1, pair[0])):
        for l_idx, lt in enumerate(longer):
            if l_idx not in used_longer and tokens_similar(st, lt):
                used_shorter.add(s_idx)
                used_longer.add(l_idx)
                full_matched += 1
                break

    init_matched = 0
    for s_idx, st in enumerate(shorter):
        if s_idx in used_shorter:
            continue
        for l_idx, lt in enumerate(longer):
            if l_idx in used_longer:
                continue
            if (len(st) == 1 and st.isalpha() and lt.startswith(st)) or (
                len(lt) == 1 and lt.isalpha() and st.startswith(lt)
            ):
                used_shorter.add(s_idx)
                used_longer.add(l_idx)
                init_matched += 1
                break

    if full_matched + init_matched == len(shorter):
        if init_matched == 0 or full_matched >= 2:
            return "STRONG"
        if full_matched >= 1:
            return "FIRST_ONLY"
    return "CONFLICT"


def _compare_two_token_lists(ta: list[str] | tuple[str, ...], tb: list[str] | tuple[str, ...]) -> str:
    return _compare_two_token_lists_cached(tuple(ta), tuple(tb))


def clear_linkage_caches() -> None:
    """Release Pass 1 identity/name LRU caches cleanly before Pass 2 sanitization."""
    devanagari_to_latin.cache_clear()
    _normalize_name_tokens_cached.cache_clear()
    phonetic_fold.cache_clear()
    consonant_skeleton.cache_clear()
    tokens_similar.cache_clear()
    _compare_two_token_lists_cached.cache_clear()


# --------------------------------------------------------------------------- Identifier & Evidence Model
_HOSP_NAMESPACE_RE = re.compile(
    r"^(?:(SNJ)|(JJH)|(DHH)(?:-?IPD)?|(UHID)|(ADM)|(IPD)|(IP))[-/]?(.*)$",
    re.IGNORECASE,
)


def parse_namespaced_mrn(raw_id: str, default_hospital: str = "") -> tuple[str, str] | None:
    """Normalize an MRN/UHID/IPD into (namespace, id_core) so hospital-local IDs stay scoped."""
    s = raw_id.strip().lstrip("#")
    if not s or "x" in s.casefold():
        return None
    m = _HOSP_NAMESPACE_RE.match(s)
    if m:
        snj, jjh, dhh, uhid, adm, ipd, ip, rest = m.groups()
        core = re.sub(r"[^A-Za-z0-9]", "", rest).upper()
        if not core or not any(ch.isdigit() for ch in core):
            return None
        if snj:
            return ("sanjeevani_uhid", core)
        if jjh:
            return ("jeevanjyoti_uhid", core)
        if dhh:
            ns = "dhhardoi_ipd" if "ipd" in s.casefold() else "dhhardoi_uhid"
            return (ns, core)
        if uhid:
            return ("arogya_uhid", core)
        if adm:
            return ("arogya_ipd", core)
        if ipd:
            return ("sanjeevani_ipd" if default_hospital == "sanjeevani" or s.startswith("IPD-2026") else f"{default_hospital or 'hosp'}_ipd", core)
        if ip:
            return ("jeevanjyoti_ipd" if default_hospital == "jeevanjyoti" or "/26/" in s or "-26-" in s else f"{default_hospital or 'hosp'}_ip", core)

    # Generic fallback MRN: strictly scoped to hospital namespace!
    core = re.sub(r"[^A-Za-z0-9]", "", s).upper()
    if len(core) >= 3 and any(ch.isdigit() for ch in core):
        ns = default_hospital or "unknown_local"
        return (f"local:{ns}", core)
    return None


def normalize_phone(raw: str) -> str | None:
    """Return normalized Indian or E.164 phone string, rejecting masked/trivial placeholders."""
    shadow, _, _ = build_detection_shadow(str(raw))
    if "x" in shadow.casefold() or "*" in shadow:
        return None
    digits = re.sub(r"\D", "", shadow)
    if len(set(digits)) <= 1:
        return None
    if len(digits) == 12 and digits.startswith("91"):
        digits = digits[2:]
    elif len(digits) == 11 and digits.startswith("0"):
        digits = digits[1:]
    if len(digits) == 10 and digits[0] in "6789":
        return digits
    if str(raw).strip().startswith("+") and 10 <= len(digits) <= 15:
        return f"intl:{digits}"
    return None


def normalize_aadhaar(raw: object) -> str | None:
    """Return 12-digit valid non-placeholder Aadhaar string or None if masked/dummy."""
    shadow, _, _ = build_detection_shadow(str(raw))
    if "x" in shadow.casefold() or "*" in shadow:
        return None
    digits = re.sub(r"\D", "", shadow)
    if len(digits) == 12 and len(set(digits)) > 1 and digits[0] >= "2" and digits not in ("123456789012", "012345678901"):
        return digits
    return None


def normalize_abha(raw: object) -> str | None:
    shadow, _, _ = build_detection_shadow(str(raw))
    s = shadow.strip().casefold()
    if "@" in s:
        return f"addr:{s}"
    digits = re.sub(r"\D", "", s)
    if len(digits) == 14:
        return f"num:{digits}"
    return None


def normalize_gender(raw: str) -> str | None:
    s = raw.strip().casefold()
    if s in ("m", "male", "पु", "पुरुष", "purush"):
        return "M"
    if s in ("f", "female", "म", "महिला", "mahila", "स्त्री"):
        return "F"
    if s in ("o", "other", "अन्य"):
        return "O"
    return None


def infer_hospital_slug(text_or_path: str) -> str:
    low = text_or_path.casefold()
    if "sanjeevani" in low or "snj" in low:
        return "sanjeevani"
    if "jeevan" in low or "jjh" in low:
        return "jeevanjyoti"
    if "arogya" in low or "uhid-" in low or "adm0" in low:
        return "arogya"
    if "hardoi" in low or "dhh" in low:
        return "dhhardoi"
    return ""


@dataclass
class RecordEvidence:
    rel: str
    loc: str
    kind: str  # "csv" | "json" | "fhir" | "text"
    hospital: str = ""
    patient_names: list[str] = field(default_factory=list)
    relative_names: list[str] = field(default_factory=list)
    relation_types: set[str] = field(default_factory=set)
    strong_ids: set[str] = field(default_factory=set)      # aadhaar:, abha:, pan:, email:, ins:
    local_mrns: set[tuple[str, str]] = field(default_factory=set)
    phones: set[str] = field(default_factory=set)
    dobs: set[dt.date] = field(default_factory=set)
    ages: list[int] = field(default_factory=list)
    est_birth_years: set[int] = field(default_factory=set)
    genders: set[str] = field(default_factory=set)
    villages: list[str] = field(default_factory=list)
    tehsils: list[str] = field(default_factory=list)
    districts: list[str] = field(default_factory=list)
    states: list[str] = field(default_factory=list)
    pins: set[str] = field(default_factory=set)
    is_non_patient: bool = False

    def key(self) -> tuple[str, str]:
        return (self.rel, self.loc)

    def has_any_identity(self) -> bool:
        return bool(self.strong_ids or self.local_mrns or self.patient_names or self.phones)


# --------------------------------------------------------------------------- Conflict Checks & Scoring
def _same_type_conflict(set_a: set[str], set_b: set[str], prefix: str) -> bool:
    va = {x for x in set_a if x.startswith(prefix)}
    vb = {x for x in set_b if x.startswith(prefix)}
    return bool(va and vb and not (va & vb))


def _compatible_village(a: RecordEvidence, b: RecordEvidence) -> bool:
    if not a.villages or not b.villages:
        return False
    for va in a.villages:
        for vb in b.villages:
            if compare_name_sets([va], [vb]) in ("EXACT", "STRONG"):
                return True
    return False


def _conflicting_village(a: RecordEvidence, b: RecordEvidence) -> bool:
    if not a.villages or not b.villages:
        return False
    return not _compatible_village(a, b)


def _canonical_rel_roles(rel_types: set[str]) -> set[str]:
    out: set[str] = set()
    for r in rel_types:
        rl = r.casefold()
        if rl in ("s/o", "d/o", "father"):
            out.add("father")
        elif rl in ("w/o", "spouse"):
            out.add("spouse")
        else:
            out.add(rl)
    return out


def _compatible_relative(a: RecordEvidence, b: RecordEvidence) -> bool:
    if not a.relative_names or not b.relative_names:
        return False
    cmp_rel = compare_name_sets(a.relative_names, b.relative_names)
    if cmp_rel in ("EXACT", "STRONG"):
        return True
    if cmp_rel == "FIRST_ONLY":
        # If both specify incompatible relation types (e.g., D/o vs W/o), not a relative match
        ra, rb = _canonical_rel_roles(a.relation_types), _canonical_rel_roles(b.relation_types)
        if ra and rb and not (ra & rb):
            return False
        return True
    return False


def _conflicting_relative(a: RecordEvidence, b: RecordEvidence) -> bool:
    if not a.relative_names or not b.relative_names:
        return False
    # If relation types differ (e.g., D/o father vs W/o husband vs Mother extension), differing relative names aren't a contradiction
    ra, rb = _canonical_rel_roles(a.relation_types), _canonical_rel_roles(b.relation_types)
    if ra and rb and not (ra & rb):
        return False
    # Typed relative names might coexist alongside another relative in the same list (e.g., Father + Mother on FHIR Patient)
    return compare_name_sets(a.relative_names, b.relative_names) == "CONFLICT"


def _compatible_age(a: RecordEvidence, b: RecordEvidence, *, strict: bool) -> bool:
    """Return True if ages/estimated birth years do not conflict."""
    if a.est_birth_years and b.est_birth_years:
        min_gap = min(abs(x - y) for x in a.est_birth_years for y in b.est_birth_years)
        return min_gap <= (2 if strict else 3)
    if a.ages and b.ages:
        min_gap = min(abs(x - y) for x in a.ages for y in b.ages)
        return min_gap <= (3 if strict else 5)
    return True


def has_conflict(a: RecordEvidence, b: RecordEvidence, *, check_mrn_ns: bool = True) -> bool:
    """Return True if A and B have contradictory identity evidence and MUST NOT merge."""
    # 1. Conflicting DOB
    if a.dobs and b.dobs and not (a.dobs & b.dobs):
        return True

    # 2. Conflicting gender
    if a.genders and b.genders and not (a.genders & b.genders):
        return True

    # 3. Conflicting strong global IDs
    for pfx in ("aadhaar:", "abha:", "pan:"):
        if _same_type_conflict(a.strong_ids, b.strong_ids, pfx):
            return True

    # 4. Conflicting patient name
    name_cmp = compare_name_sets(a.patient_names, b.patient_names)
    if name_cmp == "CONFLICT":
        return True

    shared_strong = bool(a.strong_ids & b.strong_ids)
    shared_mrn = bool(a.local_mrns & b.local_mrns)

    # 5. Age / birth-year conflict (tighter when no shared strong/MRN ID)
    if not _compatible_age(a, b, strict=not (shared_strong or shared_mrn)):
        return True

    # 6. Conflicting MRN inside the exact same MRN namespace (two different UHIDs at the same hospital),
    # UNLESS corroborated by matching strong ID, DOB+name, or phone+full-name (same-hospital re-registration).
    if check_mrn_ns:
        re_registered = bool(
            name_cmp in ("EXACT", "STRONG")
            and ((a.dobs and b.dobs and (a.dobs & b.dobs)) or (a.phones & b.phones))
        )
        if not shared_strong and not re_registered:
            ns_a = defaultdict(set)
            ns_b = defaultdict(set)
            for ns, val in a.local_mrns:
                ns_a[ns].add(val)
            for ns, val in b.local_mrns:
                ns_b[ns].add(val)
            for ns in ns_a.keys() & ns_b.keys():
                if not (ns_a[ns] & ns_b[ns]):
                    return True

    # 7. Without shared strong ID or same namespaced MRN, conflicting relative, village, or district blocks homonyms
    if not shared_strong and not shared_mrn:
        if _conflicting_relative(a, b):
            return True
        if _conflicting_village(a, b):
            return True
        if a.districts and b.districts and compare_name_sets(a.districts, b.districts) == "CONFLICT":
            return True

    return False


def pair_link_score(a: RecordEvidence, b: RecordEvidence) -> tuple[float, bool]:
    """Return (confidence_weight, is_strong_anchor_edge) or (0.0, False) if insufficient evidence.

    Never returns > 0 when has_conflict(a, b) is True.
    """
    if a.is_non_patient or b.is_non_patient:
        return 0.0, False
    if has_conflict(a, b):
        return 0.0, False

    name_cmp = compare_name_sets(a.patient_names, b.patient_names)
    shared_strong = a.strong_ids & b.strong_ids
    shared_mrns = a.local_mrns & b.local_mrns
    shared_phones = a.phones & b.phones
    shared_dobs = a.dobs & b.dobs
    rel_match = _compatible_relative(a, b)
    vil_match = _compatible_village(a, b)
    if a.est_birth_years and b.est_birth_years:
        age_close = min(abs(x - y) for x in a.est_birth_years for y in b.est_birth_years) <= 2
    elif a.ages and b.ages:
        age_close = min(abs(x - y) for x in a.ages for y in b.ages) <= 2
    else:
        age_close = False

    # 1. Verified strong global identifier (Aadhaar, ABHA, PAN, Email, Insurance ID)
    if shared_strong:
        return 1.0, True

    # 2. Same namespaced hospital MRN / UHID / IPD
    if shared_mrns:
        return 0.95, True

    # 3. Phone number + corroboration (never phone alone!)
    if shared_phones:
        if name_cmp in ("EXACT", "STRONG"):
            return 0.90, True
        if name_cmp == "FIRST_ONLY" and (rel_match or vil_match or age_close or shared_dobs):
            return 0.85, True
        if name_cmp == "FIRST_ONLY":
            return 0.78, True
        if name_cmp == "NONE" and (shared_dobs or (age_close and bool(a.genders & b.genders))):
            return 0.72, True

    # 4. Full name (EXACT/STRONG, cross-script or fuzzy) + independent second clue
    if name_cmp in ("EXACT", "STRONG"):
        if shared_dobs:
            return 0.88, True
        if rel_match:
            return 0.84, True
        if vil_match and (age_close or bool(a.genders & b.genders)):
            return 0.80, False
        if vil_match and not (a.ages and b.ages):
            return 0.72, False

    # 5. Fragmentary name (FIRST_ONLY) + strong relative clue (handled cleanly in Phase 2 ambiguity check)
    if name_cmp == "FIRST_ONLY":
        if rel_match and (shared_dobs or vil_match or age_close):
            return 0.70, False
        if rel_match:
            return 0.62, False

    return 0.0, False


# --------------------------------------------------------------------------- Blocking & Conflict-Aware Clustering
def _blocking_keys(ev: RecordEvidence) -> set[str]:
    keys: set[str] = set()
    for sid in ev.strong_ids:
        keys.add(f"sid:{sid}")
    for ns, core in ev.local_mrns:
        keys.add(f"mrn:{ns}:{core}")
    for ph in ev.phones:
        keys.add(f"ph:{ph}")
    for dob in ev.dobs:
        keys.add(f"dob:{dob.isoformat()}")
    for nm in ev.patient_names:
        for tok in normalize_name_tokens(nm):
            skel = consonant_skeleton(tok)
            if len(skel) >= 2:
                keys.add(f"ns:{skel}")
    return keys


def _cluster_pair_has_conflict(members_a: list[int], members_b: list[int], evs: list[RecordEvidence]) -> bool:
    for i in members_a:
        for j in members_b:
            if has_conflict(evs[i], evs[j], check_mrn_ns=False):
                return True

    # Cluster-level MRN-namespace check (supports same-hospital re-registration when cluster-level
    # strong ID, DOB+name, or phone+full-name corroborates!)
    strong_a = {s for i in members_a for s in evs[i].strong_ids}
    strong_b = {s for j in members_b for s in evs[j].strong_ids}
    if strong_a & strong_b:
        return False

    ns_a: dict[str, set[str]] = defaultdict(set)
    ns_b: dict[str, set[str]] = defaultdict(set)
    for i in members_a:
        for ns, val in evs[i].local_mrns:
            ns_a[ns].add(val)
    for j in members_b:
        for ns, val in evs[j].local_mrns:
            ns_b[ns].add(val)

    has_disjoint_same_ns = any(not (ns_a[ns] & ns_b[ns]) for ns in (ns_a.keys() & ns_b.keys()))
    if has_disjoint_same_ns:
        names_a = [n for i in members_a for n in evs[i].patient_names]
        names_b = [n for j in members_b for n in evs[j].patient_names]
        dobs_a = {d for i in members_a for d in evs[i].dobs}
        dobs_b = {d for j in members_b for d in evs[j].dobs}
        ph_a = {p for i in members_a for p in evs[i].phones}
        ph_b = {p for j in members_b for p in evs[j].phones}
        nc = compare_name_sets(names_a, names_b)
        re_registered = bool(
            nc in ("EXACT", "STRONG")
            and ((dobs_a & dobs_b) or (ph_a & ph_b))
        )
        if not re_registered:
            return True

    return False


def build_patient_clusters(evidences: list[RecordEvidence]) -> dict[tuple[str, str], str | None]:
    """Cluster RecordEvidence objects into patient keys without transitive over-merging.

    Returns mapping {(rel, loc): canonical_patient_key | None}.
    """
    n = len(evidences)
    if n == 0:
        return {}

    # Index records into blocking buckets
    buckets: dict[str, list[int]] = defaultdict(list)
    for idx, ev in enumerate(evidences):
        if ev.is_non_patient or not ev.has_any_identity():
            continue
        for bk in _blocking_keys(ev):
            buckets[bk].append(idx)

    # Collect candidate pairs within blocks
    candidate_pairs: set[tuple[int, int]] = set()
    for idxs in buckets.values():
        if len(idxs) > 250:  # guard against oversized generic block
            continue
        for p in range(len(idxs)):
            for q in range(p + 1, len(idxs)):
                a, b = idxs[p], idxs[q]
                candidate_pairs.add((a, b) if a < b else (b, a))

    strong_edges: list[tuple[float, int, int]] = []
    weak_edges: list[tuple[float, int, int]] = []
    for a, b in sorted(candidate_pairs):
        w, is_strong = pair_link_score(evidences[a], evidences[b])
        if w <= 0.0:
            continue
        if is_strong:
            strong_edges.append((w, a, b))
        else:
            weak_edges.append((w, a, b))

    # Phase 1: Conflict-aware agglomerative merging on strong/corroborated edges
    cluster_of = list(range(n))
    members: dict[int, list[int]] = {i: [i] for i in range(n)}

    strong_edges.sort(key=lambda item: (-item[0], item[1], item[2]))
    for _w, a, b in strong_edges:
        ca, cb = cluster_of[a], cluster_of[b]
        if ca == cb:
            continue
        if _cluster_pair_has_conflict(members[ca], members[cb], evidences):
            continue
        # Merge cb into ca (keep smaller canonical cid for determinism)
        keep, drop = (ca, cb) if ca < cb else (cb, ca)
        for m in members[drop]:
            cluster_of[m] = keep
        members[keep].extend(members.pop(drop))

    # Phase 2: Carefully attach fragmentary/weak records ONLY when unambiguous.
    # Distinguish anchored clusters (size > 1 or carrying a strong/MRN ID) from weak singletons.
    def is_anchored(cid: int) -> bool:
        mems = members[cid]
        if len(mems) > 1:
            return True
        ev0 = evidences[mems[0]]
        return bool(ev0.strong_ids or ev0.local_mrns)

    weak_by_rec: dict[int, list[tuple[float, int]]] = defaultdict(list)
    for w, a, b in weak_edges:
        weak_by_rec[a].append((w, b))
        weak_by_rec[b].append((w, a))

    # Pass 2A: Attach unanchored weak singletons to a unique matching anchored cluster.
    for node in sorted(weak_by_rec):
        cur_cid = cluster_of[node]
        if is_anchored(cur_cid):
            continue
        anchored_matches: dict[int, float] = {}
        for w, nbr in weak_by_rec[node]:
            cn = cluster_of[nbr]
            if cn == cur_cid or not is_anchored(cn):
                continue
            if not _cluster_pair_has_conflict([node], members[cn], evidences):
                anchored_matches[cn] = max(anchored_matches.get(cn, 0.0), w)

        if len(anchored_matches) == 1:
            target_cid = next(iter(anchored_matches))
            for m in members[cur_cid]:
                cluster_of[m] = target_cid
            members[target_cid].extend(members.pop(cur_cid))

    # Pass 2B: Merge remaining unanchored pairs with no conflict & no ambiguity across anchored clusters.
    weak_edges.sort(key=lambda item: (-item[0], item[1], item[2]))
    for _w, a, b in weak_edges:
        ca, cb = cluster_of[a], cluster_of[b]
        if ca == cb or is_anchored(ca) or is_anchored(cb):
            continue
        if _cluster_pair_has_conflict(members[ca], members[cb], evidences):
            continue
        keep, drop = (ca, cb) if ca < cb else (cb, ca)
        for m in members[drop]:
            cluster_of[m] = keep
        members[keep].extend(members.pop(drop))

    # Assign canonical cluster keys deterministically
    out: dict[tuple[str, str], str | None] = {}
    cid_to_key: dict[int, str] = {}
    for cid, mems in members.items():
        # Filter out non-patient records and ambiguous records that have neither strong ID nor full name nor cluster link
        if len(mems) == 1:
            ev = evidences[mems[0]]
            if ev.is_non_patient or not ev.has_any_identity():
                out[ev.key()] = None
                continue
            # Single isolated fragmentary note with only a single first name & no strong ID -> ambiguous (null)
            has_full_name = any(len(normalize_name_tokens(nm)) >= 2 for nm in ev.patient_names)
            if not ev.strong_ids and not ev.local_mrns and not has_full_name:
                out[ev.key()] = None
                continue

        # Canonical patient key derived from earliest sorted member locator + strongest stable anchor
        mems_sorted = sorted(mems, key=lambda idx: evidences[idx].key())
        anchors: list[str] = []
        for m_idx in mems_sorted:
            anchors.extend(sorted(evidences[m_idx].strong_ids))
            anchors.extend(f"mrn:{ns}:{val}" for ns, val in sorted(evidences[m_idx].local_mrns))
        if anchors:
            canon = "pat|" + min(anchors)
        else:
            r0 = evidences[mems_sorted[0]]
            canon = f"pat|{r0.rel}|{r0.loc}"
        cid_to_key[cid] = canon
        for m_idx in mems:
            out[evidences[m_idx].key()] = canon

    return out


# --------------------------------------------------------------------------- Evidence Extractors
_EXT_ISO_DATE_RE = re.compile(r"^(\d{4})-(\d{2})-(\d{2})(?:[Tt ].*)?$")
_EXT_NUM_DATE_RE = re.compile(r"^(\d{1,2})([./-])(\d{1,2})\2(\d{4})$")
_EXT_AGE_RE = re.compile(r"^\s*(\d{1,3})\s*(?:yrs?|years?|y|वर्ष|साल)?\s*$", re.IGNORECASE)
_EXT_AGE_SEX_RE = re.compile(r"^\s*(\d{1,3})\s*[/\-\s]\s*([A-Za-z\u0900-\u097F]+)\s*$")
_EXT_REL_PFX_RE = re.compile(r"^\s*([SDWC])/([Oo])\b\.?\s*(.+)$", re.IGNORECASE)
_EXT_PAN_RE = re.compile(r"\b[A-Z]{5}\d{4}[A-Z]\b")
_EXT_PIN_RE = re.compile(r"\b([1-8]\d{5})\b")


def _parse_date_strict(raw: str, prefer_mdy: bool = False) -> dt.date | None:
    shadow, _, _ = build_detection_shadow(str(raw).strip())
    m = _EXT_ISO_DATE_RE.match(shadow)
    if m:
        try:
            return dt.date(int(m.group(1)), int(m.group(2)), int(m.group(3)))
        except ValueError:
            return None
    m = _EXT_NUM_DATE_RE.match(shadow)
    if m:
        a, _, b, year = int(m.group(1)), m.group(2), int(m.group(3)), int(m.group(4))
        use_mdy = prefer_mdy
        if a > 12 and b <= 12:
            use_mdy = False
        elif b > 12 and a <= 12:
            use_mdy = True
        try:
            return dt.date(year, a, b) if use_mdy else dt.date(year, b, a)
        except ValueError:
            try:
                return dt.date(year, b, a) if use_mdy else dt.date(year, a, b)
            except ValueError:
                return None
    return None


def _add_relative_str(ev: RecordEvidence, raw: str) -> None:
    s = raw.strip()
    if not s:
        return
    m = _EXT_REL_PFX_RE.match(s)
    if m:
        rel_code = f"{m.group(1).casefold()}/o"
        if rel_code in ("s/o", "d/o", "w/o"):
            ev.relation_types.add(rel_code)
            if rel_code == "s/o":
                ev.genders.add("M")
            elif rel_code in ("d/o", "w/o"):
                ev.genders.add("F")
        name_part = m.group(3).strip()
        if name_part:
            ev.relative_names.append(name_part)
    else:
        ev.relative_names.append(s)


def _add_age_or_agesex(ev: RecordEvidence, raw: object, ref_years: list[int]) -> None:
    if isinstance(raw, bool) or raw is None:
        return
    if isinstance(raw, (int, float)):
        age_i = int(round(raw))
        if 0 <= age_i <= 125:
            ev.ages.append(age_i)
            for ry in ref_years:
                ev.est_birth_years.add(ry - age_i)
        return
    s = str(raw).strip()
    m = _EXT_AGE_SEX_RE.match(s)
    if m:
        age_i = int(m.group(1))
        if 0 <= age_i <= 125:
            ev.ages.append(age_i)
            for ry in ref_years:
                ev.est_birth_years.add(ry - age_i)
        g = normalize_gender(m.group(2))
        if g:
            ev.genders.add(g)
        return
    m = _EXT_AGE_RE.match(s)
    if m:
        age_i = int(m.group(1))
        if 0 <= age_i <= 125:
            ev.ages.append(age_i)
            for ry in ref_years:
                ev.est_birth_years.add(ry - age_i)


def _add_id_by_role(ev: RecordEvidence, role: str, val: object, hospital: str = "") -> None:
    if val is None or isinstance(val, bool):
        return
    s = str(val).strip()
    if not s:
        return
    if role == "AADHAAR":
        aa = normalize_aadhaar(s)
        if aa:
            ev.strong_ids.add(f"aadhaar:{aa}")
    elif role == "ABHA":
        ab = normalize_abha(s)
        if ab:
            ev.strong_ids.add(f"abha:{ab}")
    elif role == "PAN":
        m = _EXT_PAN_RE.search(s.upper())
        if m:
            ev.strong_ids.add(f"pan:{m.group(0)}")
    elif role == "EMAIL":
        if "@" in s:
            ev.strong_ids.add(f"email:{s.casefold()}")
    elif role == "INSURANCE_ID":
        ev.strong_ids.add(f"ins:{re.sub(r'[^A-Z0-9]', '', s.upper())}")
    elif role == "PHONE":
        ph = normalize_phone(s)
        if ph:
            ev.phones.add(ph)
    elif role == "MRN":
        mrn = parse_namespaced_mrn(s, hospital)
        if mrn:
            ev.local_mrns.add(mrn)


def extract_csv_evidences(
    rows: list[list[str]],
    rel: str,
    col_roles: list[str | None],
    col_mdy: list[bool],
    normalize_fn,
) -> list[RecordEvidence]:
    """Extract RecordEvidence for each body row of a CSV/TSV file."""
    if not rows:
        return []
    header, body = rows[0], rows[1:]
    norm_headers = [normalize_fn(h) for h in header]
    is_non_patient_file = (
        rel.startswith("clean/")
        or "ambulance_log" in rel
        or "ward_vitals" in rel
    )
    hosp = infer_hospital_slug(rel)
    evidences: list[RecordEvidence] = []

    for i, row in enumerate(body):
        ev = RecordEvidence(rel=rel, loc=f"row:{i}", kind="csv", hospital=hosp, is_non_patient=is_non_patient_file)
        if is_non_patient_file:
            evidences.append(ev)
            continue

        # Collect reference years first so ages turn into accurate birth years
        ref_years: list[int] = []
        for col_idx, cell in enumerate(row):
            if col_idx < len(col_roles) and col_roles[col_idx] == "DATE" and cell.strip():
                d = _parse_date_strict(cell, col_mdy[col_idx])
                if d:
                    ref_years.append(d.year)

        first_name_parts: list[str] = []
        last_name_parts: list[str] = []
        other_name_parts: list[str] = []

        for col_idx, cell in enumerate(row):
            val = cell.strip()
            if not val:
                continue
            role = col_roles[col_idx] if col_idx < len(col_roles) else None
            nh = norm_headers[col_idx] if col_idx < len(norm_headers) else ""

            if role == "PATIENT_NAME":
                if nh in ("first name", "firstname", "given name", "forename"):
                    first_name_parts.append(val)
                elif nh in ("last name", "lastname", "family name", "surname"):
                    last_name_parts.append(val)
                else:
                    other_name_parts.append(val)
            elif role == "RELATIVE_NAME":
                _add_relative_str(ev, val)
            elif role in ("MRN", "PHONE", "EMAIL", "AADHAAR", "ABHA", "PAN", "INSURANCE_ID"):
                _add_id_by_role(ev, role, val, hosp)
            elif role == "DOB":
                d = _parse_date_strict(val, col_mdy[col_idx])
                if d:
                    ev.dobs.add(d)
                    ev.est_birth_years.add(d.year)
            elif role in ("AGE", "AGE_SEX"):
                _add_age_or_agesex(ev, val, ref_years)
            elif role in ("VILLAGE", "LOCALITY"):
                if role == "VILLAGE" or nh in ("village mohalla", "gram mohalla"):
                    ev.villages.append(val)
            elif role == "PIN":
                pm = _EXT_PIN_RE.search(val)
                if pm:
                    ev.pins.add(pm.group(1))
            elif role == "GENDER" or nh in ("gender", "sex", "ling", "लिंग"):
                g = normalize_gender(val)
                if g:
                    ev.genders.add(g)
            elif nh == "relation":
                rl = val.casefold()
                if rl in ("s/o", "d/o", "w/o"):
                    ev.relation_types.add(rl)
                    if rl == "s/o":
                        ev.genders.add("M")
                    else:
                        ev.genders.add("F")
            elif role == "TEHSIL" or nh in ("tehsil", "tahsil", "तहसील"):
                ev.tehsils.append(val)
            elif role == "DISTRICT" or nh in ("district", "jila", "zila", "जिला"):
                ev.districts.append(val)
            elif role == "STATE" or nh in ("state", "rajya", "राज्य"):
                ev.states.append(val)

        if first_name_parts or last_name_parts:
            combined = " ".join(first_name_parts + last_name_parts).strip()
            if combined:
                ev.patient_names.append(combined)
        ev.patient_names.extend(other_name_parts)

        # Infer hospital from MRNs if filename didn't identify it
        if not ev.hospital and ev.local_mrns:
            ns0 = next(iter(ev.local_mrns))[0]
            ev.hospital = ns0.split("_", 1)[0]

        evidences.append(ev)
    return evidences


def _extract_freetext_clues_into(ev: RecordEvidence, text: str, prefer_mdy: bool | None = None) -> None:
    """Supplement a RecordEvidence from free-text lines (notes, remarks, or .txt documents)."""
    if not text or not text.strip():
        return
    shadow, _, _ = build_detection_shadow(text)
    if prefer_mdy is None:
        prefer_mdy = _infer_doc_mdy(shadow)

    ref_years: list[int] = []
    for m in _DATE_LABEL_RE.finditer(shadow):
        d = _parse_date_strict(m.group(1), prefer_mdy)
        if d:
            ref_years.append(d.year)
    for m in _NURSING_DATE_PREFIX_RE.finditer(shadow):
        d = _parse_date_strict(m.group(1), prefer_mdy)
        if d:
            ref_years.append(d.year)

    for m in _DOB_LABEL_RE.finditer(shadow):
        d = _parse_date_strict(m.group(1), prefer_mdy)
        if d:
            ev.dobs.add(d)
            ev.est_birth_years.add(d.year)

    for m in _RELATIVE_LABEL_RE.finditer(shadow):
        cand = _clean_name_candidate(m.group(1))
        if _is_valid_name_candidate(cand):
            _add_relative_str(ev, cand)
    for m in _PATIENT_LABEL_RE.finditer(shadow):
        cand = _clean_name_candidate(m.group(1))
        if _is_valid_name_candidate(cand):
            ev.patient_names.append(cand)
    for m in _REPORT_OF_RE.finditer(shadow):
        cand = _clean_name_candidate(m.group(1))
        if _is_valid_name_candidate(cand):
            ev.patient_names.append(cand)
    for rx in (_HINGLISH_POSTPOS_RE, _DEVA_SENTENCE_SUBJ_RE, _NURSING_KCO_NAME_RE, _NOTE_WO_SO_RE, _FROM_ATTENDANT_RE, _DOC_FOR_NAME_RE):
        for m in rx.finditer(shadow):
            cand = _clean_name_candidate(m.group(1))
            if _is_valid_name_candidate(cand):
                ev.patient_names.append(cand)
    for m in _HINGLISH_HONORIFIC_RE.finditer(shadow):
        cand = _clean_name_candidate(m.group(1))
        if _is_valid_name_candidate(cand):
            # In WhatsApp sender lines, honorific is inside [..] sender -> skip here
            line_start = shadow.rfind("\n", 0, m.start()) + 1
            if not shadow[line_start:m.start()].lstrip().startswith("["):
                ev.patient_names.append(cand)
                hon = m.group(0).split()[-1].casefold()
                if hon in ("sahab", "saheb", "sahib", "bhai", "bhaiya", "bhayya", "babu", "mama", "chacha", "kaka"):
                    ev.genders.add("M")
                elif hon in ("behenji", "bahanji", "didi", "amma", "bua", "mausi"):
                    ev.genders.add("F")
    for m in _DEVA_HONORIFIC_RE.finditer(shadow):
        cand = _clean_name_candidate(m.group(1))
        if _is_valid_name_candidate(cand):
            ev.patient_names.append(cand)

    # Relative cues (including WhatsApp sender header "[date] <Relative>:")
    for m in _INLINE_REL_RE.finditer(shadow):
        cand = _clean_name_candidate(m.group(2))
        if _is_valid_name_candidate(cand):
            _add_relative_str(ev, f"{m.group(1)} {cand}")
    for m in _CARE_OF_REL_RE.finditer(shadow):
        cand = _clean_name_candidate(m.group(2))
        if _is_valid_name_candidate(cand):
            ev.relative_names.append(cand)
    for m in _WHATSAPP_HEADER_RE.finditer(shadow):
        cand = _clean_name_candidate(m.group(1))
        if _is_valid_name_candidate(cand):
            ev.relative_names.append(cand)

    # Identifiers
    for m in _MRN_LABEL_RE.finditer(shadow):
        _add_id_by_role(ev, "MRN", m.group(1), ev.hospital)
    for m in _MRN_RE.finditer(shadow):
        _add_id_by_role(ev, "MRN", m.group(0), ev.hospital)
    for m in _ID_LABEL_RE.finditer(shadow):
        lbl = m.group(1).casefold()
        role = "ABHA" if "abha" in lbl else ("PAN" if "pan" in lbl else "AADHAAR")
        _add_id_by_role(ev, role, m.group(2), ev.hospital)
    for m in _EMAIL_RE.finditer(shadow):
        _add_id_by_role(ev, "EMAIL", m.group(0), ev.hospital)
    for m in _LABELED_PHONE_RE.finditer(shadow):
        _add_id_by_role(ev, "PHONE", m.group(1), ev.hospital)
    for m in _PHONE_RE.finditer(shadow):
        _add_id_by_role(ev, "PHONE", m.group(0), ev.hospital)
    for m in _INTL_PHONE_RE.finditer(shadow):
        _add_id_by_role(ev, "PHONE", m.group(0), ev.hospital)

    # Ages & gender
    for m in _AGE_LABEL_RE.finditer(shadow):
        line_end = shadow.find("\n", m.start())
        seg = shadow[m.start(): line_end if line_end != -1 else len(shadow)]
        age_i = int(m.group(1))
        if 0 <= age_i <= 125:
            ev.ages.append(age_i)
            for ry in ref_years:
                ev.est_birth_years.add(ry - age_i)
        gm = re.search(r"/\s*([A-Za-z\u0900-\u097F]+)", seg)
        if gm:
            g = normalize_gender(gm.group(1))
            if g:
                ev.genders.add(g)
    for m in _INLINE_AGE_SEX_RE.finditer(shadow):
        age_i = int(m.group(1))
        if 0 <= age_i <= 125:
            ev.ages.append(age_i)
            for ry in ref_years:
                ev.est_birth_years.add(ry - age_i)
        gm = re.search(r"/\s*([MFmf])", m.group(2))
        if gm:
            ev.genders.add(gm.group(1).upper())

    # Village / District / PIN
    for m in _VILLAGE_LABEL_RE.finditer(shadow):
        ev.villages.append(m.group(1).strip())
    for m in _VILLAGE_INLINE_RE.finditer(shadow):
        raw_v = re.sub(r"^(?:Vill\.?|Village|Gram|ग्राम|गाँव)\s*", "", m.group(0), flags=re.IGNORECASE).strip(" ,.-")
        if raw_v:
            ev.villages.append(raw_v)
    for tm in re.finditer(r"(?:\bTehsil\s*:?|\bTahs[iī]l\s*:?|तहसील)\s*([^\n,;।-]+)", shadow, re.IGNORECASE):
        tval = re.split(r"\b(?:Distt\.?|District|जिला)\b", tm.group(1), flags=re.IGNORECASE)[0].strip(" .,-")
        if tval and "hospital" not in tval.casefold():
            ev.tehsils.append(tval)
    for dm in re.finditer(r"(?:\bDistt\.?|\bDistrict\s*:|जिला)\s*([^\n,;।-]+)", shadow, re.IGNORECASE):
        val = dm.group(1).strip(" .,-")
        if val and "hospital" not in val.casefold():
            ev.districts.append(val)


def extract_text_evidence(text: str, rel: str) -> RecordEvidence:
    """Extract RecordEvidence for a .txt clinical document."""
    has_patient_header = bool(
        _PATIENT_LABEL_RE.search(text)
        or _MRN_LABEL_RE.search(text)
        or _DOB_LABEL_RE.search(text)
    )
    is_non_patient = (
        (rel.startswith("clean/") and not has_patient_header)
        or rel == "misc/README_export.txt"
        or "visitor_log" in rel
        or "corrupt_bytes" in rel
    )
    hosp = infer_hospital_slug(rel + "\n" + text[:300])
    ev = RecordEvidence(rel=rel, loc="doc", kind="text", hospital=hosp, is_non_patient=is_non_patient)
    if is_non_patient:
        return ev

    _extract_freetext_clues_into(ev, text)
    # Also pick up hospital-scoped MRN from filename (e.g. nursing_adm000161.txt, Discharge_Summary_..._JJH-0076928.txt)
    for m in re.finditer(
        r"(?:UHID|MRN|JJH|SNJ|DHH\d*|IPD|IP|ADM)[-/]?(?:\d{2,4}[-/])*\d{4,}",
        rel,
        re.IGNORECASE,
    ):
        _add_id_by_role(ev, "MRN", m.group(0).upper(), hosp)
    return ev


def _extract_from_json_record(ev: RecordEvidence, node, normalize_fn, classify_fn, path: tuple[str, ...] = (), resource_type: str = "") -> None:
    """Recursively gather structured and free-text identity clues from a JSON record or FHIR Bundle."""
    if isinstance(node, dict):
        rt = str(node.get("resourceType") or resource_type)
        rt_norm = normalize_fn(rt)
        if rt_norm in ("practitioner", "organization"):
            return

        parent = normalize_fn(path[-1]) if path else ""
        # Handle FHIR special structures
        if parent == "identifier" and "value" in node:
            system = str(node.get("system", "")).casefold()
            is_mr = any(
                isinstance(c, dict) and str(c.get("code", "")).upper() == "MR"
                for c in (node.get("type") or {}).get("coding", [])
                if isinstance(node.get("type"), dict)
            )
            if "healthid" in system or "abdm" in system:
                _add_id_by_role(ev, "ABHA", node["value"], ev.hospital)
            elif rt_norm in ("patient", "encounter") or is_mr or any(t in system for t in ("uhid", "ipd", "mrn")):
                ns_hint = infer_hospital_slug(system) or ev.hospital
                _add_id_by_role(ev, "MRN", node["value"], ns_hint)
            return

        if parent == "telecom" and "value" in node:
            sk = str(node.get("system", "")).casefold()
            if sk in ("phone", "sms", "fax"):
                _add_id_by_role(ev, "PHONE", node["value"], ev.hospital)
            elif sk == "email":
                _add_id_by_role(ev, "EMAIL", node["value"], ev.hospital)
            return

        if parent == "extension" and isinstance(node.get("valueString"), str):
            url = str(node.get("url", "")).casefold()
            if "mother" in url:
                ev.relation_types.add("mother")
                _add_relative_str(ev, node["valueString"])
            elif "father" in url:
                ev.relation_types.add("father")
                _add_relative_str(ev, node["valueString"])
            elif any(k in url for k in ("spouse", "husband", "wife")):
                ev.relation_types.add("w/o")
                _add_relative_str(ev, node["valueString"])
            elif any(k in url for k in ("relative", "guardian")):
                _add_relative_str(ev, node["valueString"])
            return

        if (parent == "attachment" or "contentType" in node) and isinstance(node.get("data"), str) and node["data"].strip():
            try:
                ct = str(node.get("contentType", ""))
                clean_base64_payload(
                    node["data"],
                    ct,
                    clean_text_fn=lambda s: (_extract_freetext_clues_into(ev, s) or s),
                )
            except ValueError:
                pass
            return

        # Structured name object: combine first+last or given+family if inside a name dict
        ref_years: list[int] = []
        for rk in ("visit_date", "registered_on", "collected", "date", "recordedDate", "authoredOn", "performedDateTime"):
            if isinstance(node.get(rk), str):
                d = _parse_date_strict(node[rk])
                if d:
                    ref_years.append(d.year)
        if isinstance(node.get("period"), dict) and isinstance(node["period"].get("start"), str):
            d = _parse_date_strict(node["period"]["start"])
            if d:
                ref_years.append(d.year)

        # Combine first+last or given+family if inside a name dict
        # Combine first+last or given+family ONLY inside a `name` object (never on a Patient resource dict!)
        if parent == "name" and any(k in node for k in ("first", "last", "given", "family", "local", "text")) and (
            rt_norm == "patient" or "patient" in [normalize_fn(p) for p in path] or "patients" in [normalize_fn(p) for p in path]
        ):
            if any(k in [normalize_fn(p) for p in path] for k in ("guardian", "relative", "contact", "kin")):
                if isinstance(node.get("text"), str):
                    _add_relative_str(ev, node["text"])
            else:
                parts: list[str] = []
                if isinstance(node.get("first"), str):
                    parts.append(node["first"])
                if isinstance(node.get("last"), str):
                    parts.append(node["last"])
                if isinstance(node.get("given"), list):
                    parts.extend(str(x) for x in node["given"] if x)
                if isinstance(node.get("family"), str):
                    parts.append(node["family"])
                if parts:
                    ev.patient_names.append(" ".join(parts))
                if isinstance(node.get("text"), str):
                    ev.patient_names.append(node["text"])
                if isinstance(node.get("local"), str):
                    ev.patient_names.append(node["local"])
                return

        if parent == "contact" and isinstance(node.get("name"), dict):
            # FHIR Patient.contact[] relative
            for r_item in node.get("relationship", []) if isinstance(node.get("relationship"), list) else []:
                if isinstance(r_item, dict):
                    r_txt = str(r_item.get("text", "")).casefold()
                    if r_txt in ("husband", "wife", "spouse"):
                        ev.relation_types.add("w/o")
                    elif r_txt in ("father", "pita"):
                        ev.relation_types.add("father")
                    elif r_txt in ("mother", "mata"):
                        ev.relation_types.add("mother")
            rel_txt = node["name"].get("text")
            if isinstance(rel_txt, str):
                _add_relative_str(ev, rel_txt)
            return

        for k, v in node.items():
            kn = normalize_fn(k)
            new_path = path + (k,)
            if kn == "export meta" or kn == "_export_meta":
                continue
            role = classify_fn(k, path, rt)
            if role in ("GENDER", "TEHSIL", "DISTRICT", "STATE") or role == "MEDICAL_PRESERVE":
                if role == "GENDER" or kn in ("gender", "sex", "ling", "लिंग"):
                    if isinstance(v, str):
                        g = normalize_gender(v)
                        if g:
                            ev.genders.add(g)
                elif role == "TEHSIL" or kn in ("tehsil", "tahsil", "तहसील"):
                    if isinstance(v, str) and v.strip():
                        ev.tehsils.append(v.strip())
                elif role == "DISTRICT" or kn in ("district", "jila", "zila", "जिला"):
                    if isinstance(v, str) and v.strip():
                        ev.districts.append(v.strip())
                elif (role == "STATE" or kn in ("state", "rajya", "राज्य")) and isinstance(v, str) and v.strip() and rt_norm != "organization":
                    ev.states.append(v.strip())
                elif kn == "relation" and isinstance(v, str):
                    rl = v.strip().casefold()
                    if rl in ("s/o", "d/o", "w/o"):
                        ev.relation_types.add(rl)
                continue
            if role == "PATIENT_NAME" and isinstance(v, str) and v.strip():
                ev.patient_names.append(v.strip())
            elif role == "RELATIVE_NAME" and isinstance(v, str) and v.strip():
                _add_relative_str(ev, v)
            elif not isinstance(v, (dict, list)) and role in ("MRN", "PHONE", "EMAIL", "AADHAAR", "ABHA", "PAN", "INSURANCE_ID"):
                _add_id_by_role(ev, role, v, ev.hospital)
            elif role == "DOB" and isinstance(v, str):
                d = _parse_date_strict(v)
                if d:
                    ev.dobs.add(d)
                    ev.est_birth_years.add(d.year)
            elif role in ("AGE", "AGE_SEX"):
                _add_age_or_agesex(ev, v, ref_years)
            elif role == "VILLAGE" and isinstance(v, str) and v.strip():
                ev.villages.append(v.strip())
            elif role == "PIN" and isinstance(v, (str, int)):
                pm = _EXT_PIN_RE.search(str(v))
                if pm:
                    ev.pins.add(pm.group(1))
            elif kn in ("notes", "remarks", "clinical note", "discharge summary", "note text", "chief complaint", "address note") and isinstance(v, str):
                _extract_freetext_clues_into(ev, v)
            elif isinstance(v, (dict, list)):
                _extract_from_json_record(ev, v, normalize_fn, classify_fn, new_path, rt)
            elif isinstance(v, str):
                if is_probable_base64_field(k, v, parent):
                    try:
                        clean_base64_payload(v, "", clean_text_fn=lambda s: (_extract_freetext_clues_into(ev, s) or s))
                    except ValueError:
                        pass
                elif role is None and len(v) <= 8192 and ("@" in v or any(ch.isdigit() for ch in v)):
                    _extract_freetext_clues_into(ev, v)

    elif isinstance(node, list):
        for item in node:
            _extract_from_json_record(ev, item, normalize_fn, classify_fn, path, resource_type)


_NON_RECORD_LIST_KEYS = frozenset({
    "entry", "name", "identifier", "telecom", "address", "extension", "coding",
    "qualification", "line", "given", "contact", "relationship", "component",
    "interpretation", "category", "note", "medications", "allergies", "prescriptions",
    "panels", "diagnoses", "vitals", "observations", "tests", "orders", "sections",
    "problems", "procedures",
})
_RECORD_CONTAINER_HINTS = frozenset({
    "records", "patients", "visits", "results", "tickets", "entries", "items",
    "rows", "data", "documents", "cases", "encounters", "bundles", "dataset",
})
_ITEM_PATIENT_HINT_KEYS = frozenset({
    "patient", "patient_name", "patientname", "patient_ref", "uhid", "mrn",
    "phone", "mobile", "aadhaar", "abha", "dob", "age", "age_sex", "email",
})


def _escape_json_pointer(seg: str) -> str:
    return seg.replace("~", "~0").replace("/", "~1")


def discover_json_records(data) -> tuple[str, str, list[tuple[str, tuple[str, ...], object]], set[tuple[str, ...]]]:
    """Adapt arbitrary valid JSON (arrays, flat/nested envelopes, FHIR Bundles, single objects).

    Returns (mode, schema_kind, record_specs, container_paths) where:
      - mode: 'doc' | 'array_records' | 'dict_records'
      - record_specs: list of (loc, tuple_path_to_container, item_obj)
      - container_paths: set of tuple paths whose list elements are individual patient records
    """
    if isinstance(data, list):
        if data and any(isinstance(x, dict) for x in data):
            specs = [(f"/{i}", (), item) for i, item in enumerate(data) if isinstance(item, dict)]
            return "array_records", "top_level_array", specs, {()}
        return "doc", "array_doc", [("doc", (), data)], set()

    if not isinstance(data, dict):
        return "doc", "scalar_doc", [("doc", (), data)], set()

    if data.get("resourceType") == "Bundle":
        return "doc", "fhir_bundle", [("doc", (), data)], set()

    has_top_patient = isinstance(data.get("patient"), dict)
    top_list_keys = [
        (k, v) for k, v in data.items()
        if isinstance(v, list) and v and all(isinstance(x, dict) for x in v)
        and (
            k.casefold() not in _NON_RECORD_LIST_KEYS
            or (
                not has_top_patient
                and any(any(str(ik).casefold() in _ITEM_PATIENT_HINT_KEYS for ik in item.keys()) for item in v[:3])
            )
        )
    ]
    if top_list_keys:
        specs: list[tuple[str, tuple[str, ...], object]] = []
        containers: set[tuple[str, ...]] = set()
        for k, v in top_list_keys:
            pk = _escape_json_pointer(k)
            containers.add((k,))
            for i, item in enumerate(v):
                specs.append((f"/{pk}/{i}", (k,), item))
        schema_tag = str(data.get("schema") or f"envelope:{','.join(k for k, _ in top_list_keys[:3])}")
        return "dict_records", schema_tag, specs, containers

    # Bounded BFS for nested container envelopes like {"metadata": {...}, "payload": {"patients": [...]}}
    queue: deque[tuple[dict, tuple[str, ...]]] = deque()
    for k, v in data.items():
        if isinstance(v, dict) and k.casefold() not in _NON_RECORD_LIST_KEYS:
            queue.append((v, (k,)))
    inspected = 0
    while queue and inspected < 64:
        cur, path = queue.popleft()
        inspected += 1
        if len(path) > 3:
            continue
        nested_hits: list[tuple[str, list[dict]]] = []
        for k, v in cur.items():
            kl = k.casefold()
            if isinstance(v, list) and v and all(isinstance(x, dict) for x in v):
                if kl in _RECORD_CONTAINER_HINTS or (kl not in _NON_RECORD_LIST_KEYS and len(v) >= 2):
                    nested_hits.append((k, v))
            elif isinstance(v, dict) and kl not in _NON_RECORD_LIST_KEYS:
                queue.append((v, path + (k,)))
        if nested_hits:
            specs = []
            containers = set()
            for k, v in nested_hits:
                cpath = path + (k,)
                containers.add(cpath)
                prefix = "/".join(_escape_json_pointer(seg) for seg in cpath)
                for i, item in enumerate(v):
                    specs.append((f"/{prefix}/{i}", cpath, item))
            return "dict_records", f"nested:{'.'.join(next(iter(containers)))}", specs, containers

    return "doc", "single_object", [("doc", (), data)], set()


def extract_json_evidences(data, rel: str, normalize_fn, classify_fn) -> list[RecordEvidence]:
    """Extract RecordEvidence objects matching the exact locators generated by process_json()."""
    if not isinstance(data, (dict, list)):
        return [RecordEvidence(rel=rel, loc="doc", kind="json", is_non_patient=True)]

    hosp_hint = ""
    state_hint = ""
    if isinstance(data, dict):
        if isinstance(data.get("_export_meta"), dict):
            hosp_hint = infer_hospital_slug(str(data["_export_meta"].get("hospital", "")))
            if isinstance(data["_export_meta"].get("state"), str):
                state_hint = data["_export_meta"]["state"].strip()
        elif isinstance(data.get("facility"), dict):
            hosp_hint = infer_hospital_slug(str(data["facility"].get("name", "")))
            if isinstance(data["facility"].get("state"), str):
                state_hint = data["facility"]["state"].strip()
        elif isinstance(data.get("lab"), str):
            hosp_hint = infer_hospital_slug(data["lab"])
    if not hosp_hint:
        hosp_hint = infer_hospital_slug(rel)

    is_non_patient_file = (
        rel.startswith("clean/")
        or "patient_index" in rel
        or "scanned_consent_form" in rel
        or "helpdesk_tickets" in rel
    )

    mode, _schema_kind, specs, _containers = discover_json_records(data)
    if mode == "doc":
        is_fhir = isinstance(data, dict) and data.get("resourceType") == "Bundle"
        if isinstance(data, list) and not any(isinstance(x, dict) for x in data):
            is_non_patient_file = True
        ev = RecordEvidence(
            rel=rel,
            loc="doc",
            kind="fhir" if is_fhir else "json",
            hospital=hosp_hint,
            states=[state_hint] if state_hint else [],
            is_non_patient=is_non_patient_file,
        )
        if not is_non_patient_file:
            _extract_from_json_record(ev, data, normalize_fn, classify_fn)
        return [ev]

    evidences: list[RecordEvidence] = []
    has_top_patient = isinstance(data, dict) and isinstance(data.get("patient"), dict)
    for loc, cpath, item in specs:
        item_is_fhir = isinstance(item, dict) and item.get("resourceType") == "Bundle"
        item_hosp = hosp_hint
        if isinstance(item, dict) and not item_hosp:
            for hk in ("hospital_name", "hospital", "facility"):
                hv = item.get(hk)
                if isinstance(hv, str) and hv.strip():
                    item_hosp = infer_hospital_slug(hv)
                    break
        ev = RecordEvidence(
            rel=rel,
            loc=loc,
            kind="fhir" if item_is_fhir else "json",
            hospital=item_hosp or hosp_hint,
            states=[state_hint] if state_hint else [],
            is_non_patient=is_non_patient_file,
        )
        if not is_non_patient_file:
            if has_top_patient and cpath == ("panels",):
                _extract_from_json_record(ev, {kk: vv for kk, vv in data.items() if kk != "panels"}, normalize_fn, classify_fn)
            else:
                _extract_from_json_record(ev, item, normalize_fn, classify_fn, path=cpath)
        evidences.append(ev)
    return evidences


def extract_jsonl_evidences(lines_with_objs: list[tuple[int, object]], rel: str, normalize_fn, classify_fn) -> list[RecordEvidence]:
    """Extract per-line RecordEvidence entries from parsed JSONL objects (zero raw PII logged)."""
    hosp_hint = infer_hospital_slug(rel)
    evidences: list[RecordEvidence] = []
    for row_idx, obj in lines_with_objs:
        is_fhir = isinstance(obj, dict) and obj.get("resourceType") == "Bundle"
        ev = RecordEvidence(
            rel=rel,
            loc=f"row:{row_idx}",
            kind="fhir" if is_fhir else "jsonl",
            hospital=hosp_hint,
            is_non_patient=not isinstance(obj, (dict, list)),
        )
        if isinstance(obj, (dict, list)):
            _extract_from_json_record(ev, obj, normalize_fn, classify_fn)
        evidences.append(ev)
    return evidences

