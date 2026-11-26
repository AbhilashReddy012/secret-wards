#!/usr/bin/env python3
"""Secret Wards starter: a correct *skeleton*, not a solution.

It already does the boring, contract-critical parts right:
  * walks every input file in a fixed order (deterministic output),
  * decodes UTF-8 / UTF-8-BOM / UTF-16 / cp1252 and writes UTF-8,
  * keeps CSV as CSV (same delimiter, same header), JSON as JSON (same structure),
  * quarantines anything it cannot parse instead of copying it,
  * writes report.json (SHA-256 per input file, honest counts, timing, memory),
  * writes records.jsonl with the right locators (row:N, /json/pointer, doc),
  * gives you keyed HMAC pseudonyms and per-patient date shifting helpers,
  * never prints, logs or stores personal data or RAKSHA_SECRET.

What it does NOT do is the actual challenge. Search for "TODO(team)".
As shipped it is roughly the "naive regex" level: it passes CONTRACT OK and scores low.

Usage: python main.py --input <input dir> --output <empty output dir>
Standard library only, Python 3.10+.
"""
from __future__ import annotations

import argparse
import csv
import datetime as dt
import hashlib
import hmac
import io
import json
import os
import re
import sys
import time
import unicodedata
from pathlib import Path

from freetext_pii import clean_free_text
from hidden_pii import clean_base64_payload, is_probable_base64_field, sanitize_rel_path
from linkage import (
    build_patient_clusters,
    extract_csv_evidences,
    extract_json_evidences,
    extract_text_evidence,
)
from privacy import QIPolicy, build_shift_key_map, solve_k_anonymity

# --------------------------------------------------------------------------- policy
def load_policy(path: Path) -> dict:
    """Tiny `key: value` reader for config/policy.yaml (no PyYAML needed)."""
    policy = {}
    if path.exists():
        for line in path.read_text(encoding="utf-8").splitlines():
            line = line.split("#", 1)[0].strip()
            if ":" in line:
                k, v = (x.strip() for x in line.split(":", 1))
                policy[k] = int(v) if v.lstrip("-").isdigit() else v
    return policy


HERE = Path(__file__).resolve().parent
POLICY = load_policy(HERE / "config" / "policy.yaml")
SECRET = os.environ.get("RAKSHA_SECRET", "").encode()  # never print or write this


# --------------------------------------------------------------------------- pseudonyms & dates
_ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ"  # Crockford base32: no I, L, O, U


def pseudonym(patient_key: str) -> str:
    """Stable, non-reversible ID: HMAC-SHA256 keyed with RAKSHA_SECRET (never a plain hash).

    Same key + same secret -> same ID in every file. A different secret -> a different ID.
    patient_key should be YOUR canonical identity for a cluster of records (see link_records).
    """
    digest = hmac.new(SECRET, patient_key.encode("utf-8"), hashlib.sha256).digest()
    n = int.from_bytes(digest[:5], "big")
    code = "".join(_ALPHABET[(n >> (5 * i)) & 31] for i in range(6))
    return f"PSN-{code}"


def date_shift_days(patient_key: str) -> int:
    """Per-patient shift in [-max, +max], never 0. Shift every date of one patient by the
    SAME amount and a 9-day stay stays 9 days."""
    if patient_key.startswith("off:"):
        return int(patient_key[4:])
    m = int(POLICY.get("date_shift_max_days", 180))
    d = hmac.new(SECRET, b"shift|" + patient_key.encode("utf-8"), hashlib.sha256).digest()
    v = int.from_bytes(d[:4], "big") % (2 * m) - m
    return v if v != 0 else 1


def shift_date(value: dt.date, patient_key: str) -> dt.date:
    return value + dt.timedelta(days=date_shift_days(patient_key))


def age_band(age: int) -> str:
    """5-year bands by default; the band must CONTAIN the true age."""
    w = int(POLICY.get("age_band_years", 5))
    lo = (age // w) * w
    return f"{lo}-{lo + w - 1}"


# --------------------------------------------------------------------------- detection
# TODO(team): this is the part that wins or loses the event. Ideas, in rough order of value:
#   * column-aware rules: a column named like a name/phone/address is PII whatever it contains
#     (but expect renamed columns on hidden data: "Patient's Name", "Gram/Mohalla", ...);
#   * a name gazetteer in Latin AND Devanagari, transliteration (Mohammad/Mohd/Md./मोहम्मद),
#     honorifics (ji, sahab, didi, श्री), relatives (S/o, D/o, W/o, C/O <name>);
#   * the meaning traps: "C/O fever" is a complaint, "Dr. Ramesh" stays, "Dolo 650", "5 mg",
#     "1-0-1" are doses, "Parkinson's disease" is not a person;
#   * JSON keys, CSV headers, file names and base64 attachments can all hold PII.
PATTERNS = [
    ("PHONE", re.compile(r"(?<!\d)(?:\+?91[\s-]?)?[6-9]\d{4}[\s-]?\d{5}(?!\d)")),
    ("AADHAAR", re.compile(r"(?<!\d)\d{4}[\s-]?\d{4}[\s-]?\d{4}(?!\d)")),
    ("EMAIL", re.compile(r"[\w.+-]+@[\w-]+\.[\w.]+")),
    ("PAN", re.compile(r"\b[A-Z]{5}\d{4}[A-Z]\b")),
    ("NAME", re.compile(r"(?i)(?<=name:)\s*[^\n,;|]+")),
]


class Stats:
    identifiers = 0
    records = 0
    linked = 0
    generalized = 0
    suppressed = 0
    qi_suppressed = 0

    @classmethod
    def reset(cls) -> None:
        cls.identifiers = 0
        cls.records = 0
        cls.linked = 0
        cls.generalized = 0
        cls.suppressed = 0
        cls.qi_suppressed = 0


# --------------------------------------------------------------------------- Stage 1: structured detection
_PLACEHOLDERS = {
    "PATIENT_NAME": "[NAME]",
    "RELATIVE_NAME": "[RELATIVE]",
    "PHONE": "[PHONE]",
    "EMAIL": "[EMAIL]",
    "AADHAAR": "[AADHAAR]",
    "ABHA": "[ABHA]",
    "PAN": "[PAN]",
    "INSURANCE_ID": "[INSURANCE_ID]",
    "MRN": "[MRN]",
    "ADDRESS": "[ADDRESS]",
    "LOCALITY": "[LOCALITY]",
    "VILLAGE": "[VILLAGE]",
    "PIN": "[PIN]",
    "SOURCE_PATH": "[REDACTED_PATH]",
}

# Medical, provider, and non-identifying context fields preserved verbatim.
_MEDICAL_AND_SAFE_FIELDS = {
    "diagnosis", "diagnoses", "disease", "rx", "medicine", "medicines",
    "medication", "drug", "drugs", "dosage", "dose", "strength",
    "frequency", "duration", "route", "form", "category", "schedule",
    "vitals", "bp", "blood pressure", "systolic", "diastolic", "pulse",
    "temp", "temp f", "temp c", "temperature", "spo2", "weight",
    "weight kg", "height", "bmi", "glucose", "blood sugar",
    "random blood sugar", "hba1c", "haemoglobin", "creatinine", "sodium",
    "laboratory values", "lab values", "panels", "panel", "test",
    "test name", "loinc", "result", "value", "unit", "units",
    "ref range", "reference range", "range", "value quantity",
    "department", "procedure", "package code", "amount", "amount inr",
    "bill no", "visit id", "sample id", "doctor", "ref doctor",
    "referred by", "reviewed by", "physician", "practitioner", "author",
    "hospital", "facility", "organization", "ward", "wards", "beds",
    "occupied", "dengue cases", "week", "tehsil", "district", "jila",
    "zila", "state", "country", "gender", "sex", "ling", "relation",
    "relationship", "status", "intent", "clinical status", "coding",
    "qualification", "report type", "schema", "system", "exported by",
    "exported at", "generated at", "generated", "export", "time",
    "full url", "reference", "profile", "url",
}

# Normalized field-name lookup -> structured PII / quasi-identifier role.
_FIELD_ROLE_MAP = {
    # Patient names
    "patient name": "PATIENT_NAME",
    "patients name": "PATIENT_NAME",
    "full name": "PATIENT_NAME",
    "fullname": "PATIENT_NAME",
    "pt name": "PATIENT_NAME",
    "naam": "PATIENT_NAME",
    "patient": "PATIENT_NAME",
    "first name": "PATIENT_NAME",
    "firstname": "PATIENT_NAME",
    "last name": "PATIENT_NAME",
    "lastname": "PATIENT_NAME",
    "middle name": "PATIENT_NAME",
    "middlename": "PATIENT_NAME",
    "given name": "PATIENT_NAME",
    "family name": "PATIENT_NAME",
    "surname": "PATIENT_NAME",
    "forename": "PATIENT_NAME",
    "person name": "PATIENT_NAME",
    "beneficiary name": "PATIENT_NAME",
    "attendant name": "PATIENT_NAME",
    # Relative / guardian names
    "relative name": "RELATIVE_NAME",
    "father name": "RELATIVE_NAME",
    "fathers name": "RELATIVE_NAME",
    "mother name": "RELATIVE_NAME",
    "mothers name": "RELATIVE_NAME",
    "husband name": "RELATIVE_NAME",
    "wife name": "RELATIVE_NAME",
    "spouse name": "RELATIVE_NAME",
    "guardian": "RELATIVE_NAME",
    "guardian name": "RELATIVE_NAME",
    "next of kin": "RELATIVE_NAME",
    "kin name": "RELATIVE_NAME",
    "pita pati ka naam": "RELATIVE_NAME",
    "pita ka naam": "RELATIVE_NAME",
    "pati ka naam": "RELATIVE_NAME",
    "mata ka naam": "RELATIVE_NAME",
    "care of": "RELATIVE_NAME",
    "son of": "RELATIVE_NAME",
    "daughter of": "RELATIVE_NAME",
    "wife of": "RELATIVE_NAME",
    # Phones
    "phone": "PHONE",
    "phone number": "PHONE",
    "phone no": "PHONE",
    "mobile": "PHONE",
    "mobile number": "PHONE",
    "mobile no": "PHONE",
    "mob": "PHONE",
    "mob no": "PHONE",
    "contact": "PHONE",
    "contact no": "PHONE",
    "contact number": "PHONE",
    "telephone": "PHONE",
    "tel": "PHONE",
    "tel no": "PHONE",
    "cell": "PHONE",
    "cellphone": "PHONE",
    "whatsapp": "PHONE",
    "whatsapp no": "PHONE",
    "callback": "PHONE",
    "callback number": "PHONE",
    # Email
    "email": "EMAIL",
    "email id": "EMAIL",
    "email address": "EMAIL",
    "e mail": "EMAIL",
    "mail id": "EMAIL",
    # National / Health / Tax / Insurance / Hospital IDs
    "aadhaar": "AADHAAR",
    "aadhar": "AADHAAR",
    "aadhaar no": "AADHAAR",
    "aadhar no": "AADHAAR",
    "aadhaar number": "AADHAAR",
    "aadhar number": "AADHAAR",
    "aadhaar id": "AADHAAR",
    "aadhar id": "AADHAAR",
    "uidai": "AADHAAR",
    "uid no": "AADHAAR",
    "uid number": "AADHAAR",
    "abha": "ABHA",
    "abha no": "ABHA",
    "abha number": "ABHA",
    "abha id": "ABHA",
    "abha address": "ABHA",
    "health id": "ABHA",
    "ndhm id": "ABHA",
    "phr address": "ABHA",
    "pan": "PAN",
    "payer pan": "PAN",
    "pan no": "PAN",
    "pan number": "PAN",
    "pan card": "PAN",
    "insurance id": "INSURANCE_ID",
    "insurance no": "INSURANCE_ID",
    "insurance number": "INSURANCE_ID",
    "pmjay id": "INSURANCE_ID",
    "pmjay no": "INSURANCE_ID",
    "policy no": "INSURANCE_ID",
    "policy number": "INSURANCE_ID",
    "policy id": "INSURANCE_ID",
    "ayushman id": "INSURANCE_ID",
    "health card no": "INSURANCE_ID",
    "tpa id": "INSURANCE_ID",
    "member id": "INSURANCE_ID",
    "subscriber id": "INSURANCE_ID",
    "mrn": "MRN",
    "medical record number": "MRN",
    "uhid": "MRN",
    "uhid no": "MRN",
    "hospital uhid": "MRN",
    "reg no": "MRN",
    "registration no": "MRN",
    "registration number": "MRN",
    "patient id": "MRN",
    "patient ref": "MRN",
    "patient reference": "MRN",
    "ipd no": "MRN",
    "opd no": "MRN",
    "ipd id": "MRN",
    "case no": "MRN",
    # Location / Address
    "address": "ADDRESS",
    "address line": "ADDRESS",
    "address note": "ADDRESS",
    "full address": "ADDRESS",
    "home address": "ADDRESS",
    "residential address": "ADDRESS",
    "permanent address": "ADDRESS",
    "present address": "ADDRESS",
    "pata": "ADDRESS",
    "street": "ADDRESS",
    "street address": "ADDRESS",
    "house": "ADDRESS",
    "house no": "ADDRESS",
    "h no": "ADDRESS",
    "makan no": "ADDRESS",
    "flat no": "ADDRESS",
    "door no": "ADDRESS",
    "landmark": "ADDRESS",
    "locality": "LOCALITY",
    "mohalla": "LOCALITY",
    "colony": "LOCALITY",
    "sector": "LOCALITY",
    "sublocality": "LOCALITY",
    "village mohalla": "LOCALITY",
    "gram mohalla": "LOCALITY",
    "tola": "LOCALITY",
    "basti": "LOCALITY",
    "village": "VILLAGE",
    "gram": "VILLAGE",
    "gaon": "VILLAGE",
    "kasba": "VILLAGE",
    "pin": "PIN",
    "pincode": "PIN",
    "pin code": "PIN",
    "postal code": "PIN",
    "postalcode": "PIN",
    "zip": "PIN",
    "zipcode": "PIN",
    "zip code": "PIN",
    # Metadata path leaks
    "source path": "SOURCE_PATH",
    "file path": "SOURCE_PATH",
    "filepath": "SOURCE_PATH",
    "export path": "SOURCE_PATH",
    "local path": "SOURCE_PATH",
    # Age & Dates
    "age": "AGE",
    "umar": "AGE",
    "patient age": "AGE",
    "age years": "AGE",
    "age yrs": "AGE",
    "age sex": "AGE_SEX",
    "age gender": "AGE_SEX",
    "dob": "DOB",
    "date of birth": "DOB",
    "birth date": "DOB",
    "birthdate": "DOB",
    "janm tithi": "DOB",
    "janmtithi": "DOB",
    "visit date": "DATE",
    "admission date": "DATE",
    "discharge date": "DATE",
    "collected on": "DATE",
    "reported on": "DATE",
    "collected": "DATE",
    "registered": "DATE",
    "registered on": "DATE",
    "registration date": "DATE",
    "reg date": "DATE",
    "authored on": "DATE",
    "recorded date": "DATE",
    "effective date time": "DATE",
    "performed date time": "DATE",
}

_PROTECTED_JSON_CONTAINERS = frozenset({
    "facility", "organization", "practitioner", "author", "doctor",
    "ref_doctor", "referred_by", "reviewed_by", "panels", "wards",
    "diagnosis", "rx", "vitals", "coding", "qualification",
})
_RELATIVE_PREFIX_RE = re.compile(r"^\s*((?:S/O|D/O|W/O|C/O)\b\.?\s*)(.+)$", re.IGNORECASE)
_AGE_RE = re.compile(r"^\s*(\d{1,3})\s*(?:yrs?|years?|y|वर्ष|साल)?\s*$", re.IGNORECASE)
_AGE_SEX_RE = re.compile(r"^\s*(\d{1,3})\s*([/\-\s])\s*([A-Za-z\u0900-\u097F]+)\s*$")
_ISO_DT_RE = re.compile(
    r"^(\d{4}-\d{2}-\d{2})([Tt ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?)$"
)
_ISO_DATE_RE = re.compile(r"^(\d{4})-(\d{2})-(\d{2})$")
_DMY_OR_MDY_RE = re.compile(r"^(\d{1,2})([/-])(\d{1,2})\2(\d{4})$")
_HEADER_MRN_RE = re.compile(r"\b[A-Z]{2,8}\d{0,4}(?:[-/]\d{2,}){2,}\b|\b[A-Z]{2,8}\d{0,4}[-/]\d{3,}\b")
_HEADER_TOKEN_RE = re.compile(r"[A-Za-z\u0900-\u097F]+")
_DIV_WRAPPER_RE = re.compile(r"^(<div\b[^>]*>)(.*?)(</div>)$", re.DOTALL | re.IGNORECASE)
_DIV_AGE_RE = re.compile(r"\b(\d{1,3})\s*(yrs?|years?)\b", re.IGNORECASE)
_DIV_GENDER_RE = re.compile(r"^(?:male|female|other|unknown|m|f)$", re.IGNORECASE)


def normalize_field_name(name: str) -> str:
    """Normalize a column header or JSON key into lowercase space-separated words."""
    cleaned = re.sub(r"\([^)]*\)", " ", unicodedata.normalize("NFKC", name))
    cleaned = re.sub(r"([a-z0-9])([A-Z])", r"\1 \2", cleaned)
    cleaned = re.sub(r"([A-Z]+)([A-Z][a-z])", r"\1 \2", cleaned)
    cleaned = re.sub(r"['’]s\b", "", cleaned, flags=re.IGNORECASE)
    cleaned = re.sub(r"[^\w]+", " ", cleaned, flags=re.UNICODE).replace("_", " ")
    return " ".join(cleaned.casefold().split())


def classify_field(raw_key: str, path: tuple[str, ...] = (), resource_type: str = "") -> str | None:
    """Return a PII/quasi-identifier role, 'MEDICAL_PRESERVE', or None for free/other fields."""
    norm = normalize_field_name(raw_key)
    if not norm:
        return None
    norm_path = [normalize_field_name(p) for p in path]
    rt_norm = normalize_field_name(resource_type)
    parent = norm_path[-1] if norm_path else ""

    if rt_norm in ("practitioner", "organization") or any(p in _PROTECTED_JSON_CONTAINERS for p in norm_path):
        return "MEDICAL_PRESERVE"

    if norm in ("tehsil", "tahsil"):
        return "TEHSIL"
    if norm in ("district", "jila", "zila"):
        return "DISTRICT"
    if norm in ("state", "rajya"):
        return "STATE"
    if norm in ("gender", "sex", "ling"):
        return "GENDER"

    if norm in _MEDICAL_AND_SAFE_FIELDS:
        return "MEDICAL_PRESERVE"

    # Context-sensitive keys whose meaning depends on parent object / resource
    if norm in ("name", "first", "last", "local", "given", "family", "text"):
        if any(k in norm_path for k in ("guardian", "relative", "contact", "kin")):
            return "RELATIVE_NAME"
        if "patient" in norm_path or "patients" in norm_path or "raised by" in norm_path or rt_norm == "patient":
            return "PATIENT_NAME"
        if not norm_path and norm == "name":  # CSV/TSV column literally named "name"
            return "PATIENT_NAME"
        return None

    if norm == "display":
        return "PATIENT_NAME" if parent == "subject" else "MEDICAL_PRESERVE"

    if norm == "line":
        return "ADDRESS" if "address" in norm_path else None

    if norm in ("city", "town"):
        if not norm_path or ("address" in norm_path and rt_norm != "organization"):
            return "VILLAGE"
        return "MEDICAL_PRESERVE"

    if norm == "ward":
        if not norm_path or "address" in norm_path or "patient" in norm_path or "patients" in norm_path:
            return "LOCALITY"
        return "MEDICAL_PRESERVE"

    if norm == "source" and parent == "meta" and rt_norm == "bundle":
        return "MRN"

    if norm in ("start", "end") and parent == "period":
        return "DATE"

    if norm in ("date", "timestamp", "last updated"):
        if rt_norm == "bundle" or parent in ("results", "composition", "meta"):
            return "DATE"
        return None

    if norm == "id":
        return "MEDICAL_PRESERVE"

    return _FIELD_ROLE_MAP.get(norm)


def _is_empty_val(v) -> bool:
    return v is None or (isinstance(v, str) and not v.strip())


def _record_scalar_tokens(v, out_tokens: set[str] | None) -> None:
    if out_tokens is None:
        return
    for tok in re.split(r"[^A-Za-z0-9\u0900-\u097F]+", str(v)):
        if len(tok) >= 3:
            out_tokens.add(tok.casefold())


def mask_structured_scalar(v, role: str, out_tokens: set[str] | None = None):
    """Replace a structured scalar PII value with its typed placeholder."""
    if _is_empty_val(v):
        return v
    if role in ("PATIENT_NAME", "RELATIVE_NAME", "PHONE", "EMAIL", "AADHAAR", "ABHA", "PAN", "INSURANCE_ID", "MRN"):
        _record_scalar_tokens(v, out_tokens)
    if role == "RELATIVE_NAME" and isinstance(v, str):
        m = _RELATIVE_PREFIX_RE.match(v)
        if m:
            Stats.identifiers += 1
            return f"{m.group(1).strip()} [RELATIVE]"
    Stats.identifiers += 1
    return _PLACEHOLDERS[role]


def _make_age_fn(qi_policy: QIPolicy | None):
    if qi_policy is None:
        return age_band
    return lambda a: qi_policy.format_age(a, age_band)


def clean_age_value(v, age_fn=age_band, qi_policy: QIPolicy | None = None):
    """Convert an age scalar into a policy age band; returns (new_val, changed)."""
    if isinstance(v, bool) or _is_empty_val(v):
        return v, False
    if isinstance(v, (int, float)):
        age_i = int(round(v))
        if 0 <= age_i <= 125:
            if qi_policy and qi_policy.age_suppressed:
                Stats.qi_suppressed += 1
            return age_fn(age_i), True
        return v, False
    if isinstance(v, str):
        m = _AGE_RE.match(v)
        if m:
            age_i = int(m.group(1))
            if 0 <= age_i <= 125:
                if qi_policy and qi_policy.age_suppressed:
                    Stats.qi_suppressed += 1
                return age_fn(age_i), True
    return v, False


def clean_age_sex_value(v, age_fn=age_band, qi_policy: QIPolicy | None = None):
    """Band the age portion of an age/sex string like '65/F' -> '65-69/F' (or k-anon widened)."""
    if not isinstance(v, str) or _is_empty_val(v):
        return v, False
    m = _AGE_SEX_RE.match(v)
    if m:
        age_i = int(m.group(1))
        if 0 <= age_i <= 125:
            a_str = age_fn(age_i)
            if qi_policy and qi_policy.age_suppressed:
                Stats.qi_suppressed += 1
            g_str = m.group(3)
            if qi_policy and qi_policy.gender_suppressed:
                g_str = "[GENDER]"
                Stats.qi_suppressed += 1
            return f"{a_str}{m.group(2)}{g_str}", True
    return v, False


def infer_mdy_preference(header_name: str, values: list[str]) -> bool:
    """Infer whether slash/dash dates in a column/list use MM/DD/YYYY over DD/MM/YYYY."""
    low = header_name.casefold()
    if "mm/dd" in low or "mm-dd" in low:
        return True
    if "dd/mm" in low or "dd-mm" in low:
        return False
    saw_first_gt_12 = False
    saw_second_gt_12 = False
    for raw in values:
        m = _DMY_OR_MDY_RE.match(raw.strip())
        if not m:
            continue
        a, b = int(m.group(1)), int(m.group(3))
        if a > 12:
            saw_first_gt_12 = True
        if b > 12:
            saw_second_gt_12 = True
    if saw_second_gt_12 and not saw_first_gt_12:
        return True
    return False


def shift_date_string(value: str, shift_key: str, prefer_mdy: bool = False) -> tuple[str, bool]:
    """Shift a date or ISO datetime string using policy shift_date(), preserving format."""
    if not isinstance(value, str) or _is_empty_val(value):
        return value, False
    s = value.strip()

    m = _ISO_DT_RE.match(s)
    if m:
        try:
            d = dt.date.fromisoformat(m.group(1))
            return f"{shift_date(d, shift_key).isoformat()}{m.group(2)}", True
        except ValueError:
            return value, False

    m = _ISO_DATE_RE.match(s)
    if m:
        try:
            d = dt.date(int(m.group(1)), int(m.group(2)), int(m.group(3)))
            return shift_date(d, shift_key).isoformat(), True
        except ValueError:
            return value, False

    m = _DMY_OR_MDY_RE.match(s)
    if m:
        a, sep, b, year = int(m.group(1)), m.group(2), int(m.group(3)), int(m.group(4))
        use_mdy = prefer_mdy
        if a > 12 and b <= 12:
            use_mdy = False
        elif b > 12 and a <= 12:
            use_mdy = True
        try:
            if use_mdy:
                d = dt.date(year, a, b)
                sd = shift_date(d, shift_key)
                return f"{sd.month:02d}{sep}{sd.day:02d}{sep}{sd.year:04d}", True
            d = dt.date(year, b, a)
            sd = shift_date(d, shift_key)
            return f"{sd.day:02d}{sep}{sd.month:02d}{sep}{sd.year:04d}", True
        except ValueError:
            # Fallback to opposite order if the chosen order failed calendar validation
            try:
                if use_mdy:
                    d = dt.date(year, b, a)
                    sd = shift_date(d, shift_key)
                    return f"{sd.day:02d}{sep}{sd.month:02d}{sep}{sd.year:04d}", True
                d = dt.date(year, a, b)
                sd = shift_date(d, shift_key)
                return f"{sd.month:02d}{sep}{sd.day:02d}{sep}{sd.year:04d}", True
            except ValueError:
                return value, False

    return value, False


def clean_header_cell(cell: str) -> str:
    """Clean a CSV/TSV column header ONLY when it contains actual personal information."""
    norm = normalize_field_name(cell)
    if norm in _FIELD_ROLE_MAP or norm in _MEDICAL_AND_SAFE_FIELDS:
        return cell

    cleaned = cell
    found_pii = False
    for kind, rx in PATTERNS:
        cleaned, n = rx.subn(f"[{kind}]" if kind != "NAME" else " [NAME]", cleaned)
        if n:
            Stats.identifiers += n
            found_pii = True

    cleaned, n_mrn = _HEADER_MRN_RE.subn("[MRN]", cleaned)
    if n_mrn:
        Stats.identifiers += n_mrn
        found_pii = True

    if not found_pii:
        return cell

    # If the header contained an ID/phone/email, also mask accompanying person-name words
    # (e.g. "JJH-0077112 Zainab" -> "[MRN] [NAME]").
    parts = []
    for tok in cleaned.split():
        if tok.startswith("[") and tok.endswith("]"):
            parts.append(tok)
        elif _HEADER_TOKEN_RE.fullmatch(tok) and tok.casefold() not in _MEDICAL_AND_SAFE_FIELDS:
            if not parts or parts[-1] != "[NAME]":
                parts.append("[NAME]")
                Stats.identifiers += 1
        else:
            parts.append(tok)
    return " ".join(parts)


def clean_fhir_patient_narrative(div: str, state: dict, pid: str | None = None, qi_policy: QIPolicy | None = None) -> str:
    """Sanitize XHTML Patient.text.div while preserving tags and applying k-anon age/gender rules."""
    m = _DIV_WRAPPER_RE.match(div.strip())
    if not m:
        return clean_text(div, qi_policy=qi_policy)
    open_tag, inner, close_tag = m.group(1), m.group(2), m.group(3)
    age_fn = _make_age_fn(qi_policy)
    segments = []
    mrn_placed = False
    for seg in inner.split(","):
        s = seg.strip()
        if not s:
            continue
        age_m = _DIV_AGE_RE.search(s)
        if age_m:
            age_i = int(age_m.group(1))
            if 0 <= age_i <= 125:
                if qi_policy and qi_policy.age_suppressed:
                    Stats.qi_suppressed += 1
                s = _DIV_AGE_RE.sub(f"{age_fn(age_i)} {age_m.group(2)}", s, count=1)
                state["generalized"] = True
            segments.append(s)
        elif _DIV_GENDER_RE.match(s):
            if qi_policy and qi_policy.gender_suppressed:
                Stats.qi_suppressed += 1
                state["generalized"] = True
                segments.append("unknown")
            else:
                segments.append(s)
        elif _HEADER_MRN_RE.search(s):
            Stats.identifiers += 1
            if pid and not mrn_placed:
                segments.append(pid)
                mrn_placed = True
            else:
                segments.append("[MRN]")
        else:
            Stats.identifiers += 1
            segments.append("[NAME]")
    return f"{open_tag}{', '.join(segments)}{close_tag}"


def _add_identifiers(n: int) -> None:
    Stats.identifiers += n


def _add_qi_suppressed(n: int) -> None:
    Stats.qi_suppressed += n


def clean_text(
    text: str,
    *,
    known_names: list[str] | None = None,
    out_tokens: set[str] | None = None,
    shift_key: str = "",
    shift_date_fn=None,
    age_band_fn=None,
    qi_policy: QIPolicy | None = None,
    state: dict | None = None,
) -> str:
    """Replace detected identifiers in free text using Stage 2/3/5 rules."""
    cleaned, gen = clean_free_text(
        text,
        shift_key=shift_key,
        shift_date_fn=shift_date_fn,
        age_band_fn=age_band_fn,
        known_names=known_names,
        on_identifier=_add_identifiers,
        out_tokens=out_tokens,
        qi_policy=qi_policy,
        on_qi_suppressed=_add_qi_suppressed,
    )
    if gen and state is not None:
        state["generalized"] = True
    return cleaned


def _record_has_mrn_role(node, path: tuple[str, ...] = (), resource_type: str = "") -> bool:
    """Return True if a JSON record subtree contains a patient-MRN field."""
    if isinstance(node, dict):
        rt = str(node.get("resourceType") or resource_type)
        parent = normalize_field_name(path[-1]) if path else ""
        if parent == "identifier" and "value" in node:
            return True
        for k, v in node.items():
            role = classify_field(k, path, rt)
            if role == "MRN" and not _is_empty_val(v):
                return True
            if isinstance(v, (dict, list)) and _record_has_mrn_role(v, path + (k,), rt):
                return True
    elif isinstance(node, list):
        for item in node:
            if _record_has_mrn_role(item, path, resource_type):
                return True
    return False


def _maybe_consume_pid(role: str, val, pid_state: dict | None):
    """Return pseudonym ID when this role matches the record's designated PID slot."""
    if not pid_state or not pid_state.get("pid") or pid_state.get("placed") or _is_empty_val(val):
        return None
    if role == pid_state.get("slot"):
        pid_state["placed"] = True
        return pid_state["pid"]
    return None


def _apply_geo_policy(val, role: str, qi_policy: QIPolicy | None, state: dict, has_state_sibling: bool = False):
    """Apply Stage 5 hierarchical location/gender/DOB policy to a scalar field."""
    if _is_empty_val(val) or qi_policy is None:
        return val
    if role == "TEHSIL" and qi_policy.geo_tier >= 1:
        Stats.qi_suppressed += 1
        state["generalized"] = True
        return "[TEHSIL]"
    if role == "DISTRICT":
        if qi_policy.geo_tier >= 3:
            Stats.qi_suppressed += 1
            state["generalized"] = True
            return "[DISTRICT]"
        if qi_policy.geo_tier == 2:
            state["generalized"] = True
            if has_state_sibling or not qi_policy.broader_region or qi_policy.broader_region.startswith("["):
                Stats.qi_suppressed += 1
                return "[DISTRICT]"
            return qi_policy.broader_region
    if role == "STATE" and qi_policy.geo_tier >= 3:
        Stats.qi_suppressed += 1
        state["generalized"] = True
        return "[STATE]"
    if role == "GENDER" and qi_policy.gender_suppressed:
        Stats.qi_suppressed += 1
        state["generalized"] = True
        return "[GENDER]"
    return val


def _clean_json_role_value(val, role: str, path: tuple[str, ...], resource_type: str,
                           shift_key: str, state: dict, known_names: list[str] | None = None,
                           out_tokens: set[str] | None = None,
                           pid_state: dict | None = None,
                           qi_policy: QIPolicy | None = None,
                           has_state_sibling: bool = False):
    """Apply a classified Stage 1/5 role to a JSON scalar, list, or nested dict."""
    if role == "MEDICAL_PRESERVE":
        return val
    if role in ("TEHSIL", "DISTRICT", "STATE", "GENDER"):
        if role == "GENDER" and normalize_field_name(resource_type) == "patient" and qi_policy and qi_policy.gender_suppressed and isinstance(val, str):
            Stats.qi_suppressed += 1
            state["generalized"] = True
            return "unknown"
        return _apply_geo_policy(val, role, qi_policy, state, has_state_sibling=has_state_sibling)
    if role == "AGE":
        out, changed = clean_age_value(val, age_fn=_make_age_fn(qi_policy), qi_policy=qi_policy)
        if changed:
            state["generalized"] = True
        return out
    if role == "AGE_SEX":
        out, changed = clean_age_sex_value(val, age_fn=_make_age_fn(qi_policy), qi_policy=qi_policy)
        if changed:
            state["generalized"] = True
        return out
    if role == "DOB":
        if qi_policy and qi_policy.dob_suppressed and isinstance(val, str) and not _is_empty_val(val):
            Stats.qi_suppressed += 1
            state["generalized"] = True
            return "[DOB]"
        if isinstance(val, str) and shift_key:
            out, changed = shift_date_string(val, shift_key)
            if changed:
                state["generalized"] = True
            return out
        return val
    if role == "DATE":
        if isinstance(val, str) and shift_key:
            out, changed = shift_date_string(val, shift_key)
            if changed:
                state["generalized"] = True
            return out
        return val
    if role in _PLACEHOLDERS:
        if isinstance(val, (str, int, float)) and not isinstance(val, bool):
            masked = mask_structured_scalar(val, role, out_tokens)
            pid_override = _maybe_consume_pid(role, val, pid_state)
            return pid_override if pid_override is not None else masked
        if isinstance(val, list):
            res = []
            for x in val:
                if isinstance(x, (str, int, float)) and not isinstance(x, bool):
                    masked = mask_structured_scalar(x, role, out_tokens)
                    pid_override = _maybe_consume_pid(role, x, pid_state)
                    res.append(pid_override if pid_override is not None else masked)
                else:
                    res.append(clean_json_node(x, path, resource_type, shift_key, state, known_names, out_tokens, pid_state, qi_policy=qi_policy))
            return res
        if isinstance(val, dict):
            return clean_json_node(val, path, resource_type, shift_key, state, known_names, out_tokens, pid_state, qi_policy=qi_policy)
    return clean_json_node(val, path, resource_type, shift_key, state, known_names, out_tokens, pid_state, qi_policy=qi_policy)


def _clean_fhir_special_dict(node: dict, path: tuple[str, ...], resource_type: str,
                             shift_key: str, state: dict,
                             out_tokens: set[str] | None = None,
                             pid_state: dict | None = None,
                             qi_policy: QIPolicy | None = None) -> dict | None:
    """Handle FHIR identifier, telecom, extension, and Patient.text structures."""
    parent = normalize_field_name(path[-1]) if path else ""
    rt_norm = normalize_field_name(resource_type)
    doc_pid = pid_state.get("pid") if pid_state else None

    if parent == "text" and rt_norm == "patient" and isinstance(node.get("div"), str):
        out = dict(node)
        out["div"] = clean_fhir_patient_narrative(node["div"], state, pid=doc_pid, qi_policy=qi_policy)
        return out

    if parent == "identifier" and "value" in node:
        system = str(node.get("system", "")).casefold()
        is_mr = any(
            isinstance(c, dict) and str(c.get("code", "")).upper() == "MR"
            for c in (node.get("type") or {}).get("coding", [])
            if isinstance(node.get("type"), dict)
        )
        if "healthid" in system or "abdm" in system:
            out = dict(node)
            out["value"] = mask_structured_scalar(node["value"], "ABHA", out_tokens)
            return out
        if rt_norm == "patient" and (is_mr or "uhid" in system or "mrn" in system):
            out = dict(node)
            masked = mask_structured_scalar(node["value"], "MRN", out_tokens)
            out["value"] = doc_pid if doc_pid else masked
            if doc_pid and pid_state is not None:
                pid_state["placed"] = True
            return out
        if rt_norm in ("patient", "encounter") or is_mr or any(t in system for t in ("uhid", "ipd", "mrn")):
            out = dict(node)
            masked = mask_structured_scalar(node["value"], "MRN", out_tokens)
            if rt_norm == "patient" and doc_pid:
                out["value"] = doc_pid
                if pid_state is not None:
                    pid_state["placed"] = True
            else:
                out["value"] = masked
            return out

    if parent == "telecom" and "value" in node:
        sys_kind = str(node.get("system", "")).casefold()
        if sys_kind in ("phone", "sms", "fax", "pager"):
            out = dict(node)
            out["value"] = mask_structured_scalar(node["value"], "PHONE", out_tokens)
            return out
        if sys_kind == "email":
            out = dict(node)
            out["value"] = mask_structured_scalar(node["value"], "EMAIL", out_tokens)
            return out

    if parent == "extension" and "valueString" in node:
        url = str(node.get("url", "")).casefold()
        if any(k in url for k in ("mother", "father", "relative", "spouse", "guardian")):
            out = dict(node)
            out["valueString"] = mask_structured_scalar(node["valueString"], "RELATIVE_NAME", out_tokens)
            return out

    return None


def _collect_record_names(node, resource_type: str = "") -> list[str]:
    """Collect raw patient/relative name strings inside one JSON record for local propagation."""
    names: list[str] = []
    if isinstance(node, dict):
        rt = str(node.get("resourceType") or resource_type)
        if normalize_field_name(rt) in ("practitioner", "organization"):
            return names
        for k, v in node.items():
            kn = normalize_field_name(k)
            if kn in ("facility", "organization", "practitioner", "author", "doctor", "ref doctor", "referred by", "reviewed by"):
                continue
            if kn in ("patient name", "patients name", "full name", "naam", "first name", "last name", "relative name", "father name", "mother name") and isinstance(v, str) and v.strip():
                names.append(v.strip())
            elif kn == "patient" and isinstance(v, dict) and isinstance(v.get("name"), str) and v["name"].strip():
                names.append(v["name"].strip())
            elif kn == "name" and isinstance(v, dict):
                for part_k in ("first", "last", "local", "text"):
                    pv = v.get(part_k)
                    if isinstance(pv, str) and pv.strip():
                        names.append(pv.strip())
            elif isinstance(v, (dict, list)):
                names.extend(_collect_record_names(v, rt))
    elif isinstance(node, list):
        for item in node:
            names.extend(_collect_record_names(item, resource_type))
    return names


def clean_json_node(node, path: tuple[str, ...] = (), resource_type: str = "",
                    shift_key: str = "", state: dict | None = None,
                    known_names: list[str] | None = None,
                    out_tokens: set[str] | None = None,
                    pid_state: dict | None = None,
                    rel: str = "",
                    pid_map: dict[tuple[str, str], str | None] | None = None,
                    shift_key_map: dict[tuple[str, str], str] | None = None,
                    qi_policy: QIPolicy | None = None,
                    qi_policy_map: dict[tuple[str, str], QIPolicy] | None = None):
    """Recursively sanitize nested JSON while preserving schema structure, medical values, and k-anon QIs."""
    if state is None:
        state = {"generalized": False}

    if isinstance(node, dict):
        rt = str(node.get("resourceType") or resource_type)
        special = _clean_fhir_special_dict(node, path, rt, shift_key, state, out_tokens, pid_state, qi_policy)
        if special is not None:
            return special

        local_names = known_names
        if local_names is None and (not path or (len(path) == 1 and normalize_field_name(path[0]) in ("visits", "patients", "results", "tickets"))):
            collected = _collect_record_names(node, rt)
            local_names = collected if collected else None

        parent = normalize_field_name(path[-1]) if path else ""
        # Base64 attachment dictionaries (FHIR DocumentReference & standalone forms)
        if (parent == "attachment" or "contentType" in node) and isinstance(node.get("data"), str) and node["data"].strip():
            out = {}
            ct = str(node.get("contentType", ""))
            for k, v in node.items():
                if k == "data" and isinstance(v, str):
                    out[k] = clean_base64_payload(
                        v,
                        ct,
                        clean_text_fn=lambda s: clean_text(
                            s, known_names=local_names, out_tokens=out_tokens,
                            shift_key=shift_key, shift_date_fn=shift_date,
                            age_band_fn=_make_age_fn(qi_policy), qi_policy=qi_policy, state=state,
                        ),
                        clean_json_fn=lambda obj: clean_json_node(
                            obj, path + (k,), rt, shift_key, state, local_names, out_tokens, pid_state,
                            rel, pid_map, shift_key_map, qi_policy, qi_policy_map,
                        ),
                    )
                else:
                    out[k] = clean_json_node(
                        v, path + (k,), rt, shift_key, state, local_names, out_tokens, pid_state,
                        rel, pid_map, shift_key_map, qi_policy, qi_policy_map,
                    )
            return out

        if parent in ("by uhid", "by mrn", "by patient id"):
            out = {}
            for idx, (k, v) in enumerate(node.items(), 1):
                Stats.identifiers += 1
                _record_scalar_tokens(k, out_tokens)
                out[f"[MRN_{idx}]"] = clean_json_node(
                    v, path + (k,), rt, shift_key, state, local_names, out_tokens, pid_state,
                    rel, pid_map, shift_key_map, qi_policy, qi_policy_map,
                )
            return out
        if parent in ("by name", "by patient", "patients by name"):
            out = {}
            for idx, (k, v) in enumerate(node.items(), 1):
                Stats.identifiers += 1
                _record_scalar_tokens(k, out_tokens)
                cleaned_v = mask_structured_scalar(v, "MRN", out_tokens) if isinstance(v, str) else clean_json_node(
                    v, path + (k,), rt, shift_key, state, local_names, out_tokens, pid_state,
                    rel, pid_map, shift_key_map, qi_policy, qi_policy_map,
                )
                out[f"[NAME_{idx}]"] = cleaned_v
            return out

        rt_norm = normalize_field_name(rt)
        has_state_sibling = any(normalize_field_name(kk) in ("state", "rajya") and not _is_empty_val(vv) for kk, vv in node.items())
        out = {}
        for k, v in node.items():
            kn = normalize_field_name(k)
            # In FHIR R4 Patient, omit birthDate when exact birth year must be suppressed for k-anonymity
            # (FHIR R4 date syntax forbids non-date strings like "[DOB]", while birthDate is optional).
            if rt_norm == "patient" and kn == "birth date" and qi_policy and qi_policy.dob_suppressed and not _is_empty_val(v):
                Stats.qi_suppressed += 1
                state["generalized"] = True
                continue
            role = classify_field(k, path, rt)
            new_path = path + (k,)
            if role is not None:
                # Special handling for FHIR Bundle.meta.source when linked
                if rt == "Bundle" and parent == "meta" and kn == "source" and pid_state and pid_state.get("pid"):
                    mask_structured_scalar(v, role, out_tokens)
                    out[k] = f"#{pid_state['pid']}"
                else:
                    out[k] = _clean_json_role_value(
                        v, role, new_path, rt, shift_key, state, local_names, out_tokens, pid_state,
                        qi_policy=qi_policy, has_state_sibling=has_state_sibling,
                    )
            elif isinstance(v, str) and is_probable_base64_field(k, v, parent):
                out[k] = clean_base64_payload(
                    v,
                    "",
                    clean_text_fn=lambda s: clean_text(
                        s, known_names=local_names, out_tokens=out_tokens,
                        shift_key=shift_key, shift_date_fn=shift_date,
                        age_band_fn=_make_age_fn(qi_policy), qi_policy=qi_policy, state=state,
                    ),
                    clean_json_fn=lambda obj: clean_json_node(
                        obj, new_path, rt, shift_key, state, local_names, out_tokens, pid_state,
                        rel, pid_map, shift_key_map, qi_policy, qi_policy_map,
                    ),
                )
            else:
                out[k] = clean_json_node(
                    v, new_path, rt, shift_key, state, local_names, out_tokens, pid_state,
                    rel, pid_map, shift_key_map, qi_policy, qi_policy_map,
                )
        return out

    if isinstance(node, list):
        parent = normalize_field_name(path[-1]) if path else ""
        res = []
        is_top_record_list = (
            len(path) == 1
            and normalize_field_name(resource_type) != "bundle"
            and all(isinstance(x, dict) for x in node)
        )
        pointer_key = path[0].replace("~", "~0").replace("/", "~1") if is_top_record_list else ""
        for idx, item in enumerate(node):
            item_shift_key = shift_key
            item_pid_state = pid_state
            item_qi = qi_policy
            if is_top_record_list and parent != "panels":
                loc = f"/{pointer_key}/{idx}"
                if pid_map is not None:
                    rec_pid = pid_map.get((rel, loc))
                    if rec_pid:
                        slot = "MRN" if _record_has_mrn_role(item, path, resource_type) else "PATIENT_NAME"
                        item_pid_state = {"pid": rec_pid, "slot": slot, "placed": False}
                if shift_key_map is not None and (rel, loc) in shift_key_map:
                    item_shift_key = shift_key_map[(rel, loc)]
                if qi_policy_map is not None and (rel, loc) in qi_policy_map:
                    item_qi = qi_policy_map[(rel, loc)]

            if isinstance(item, dict) and parent in ("visits", "patients", "results", "tickets"):
                if shift_key_map is None:
                    local_id = item.get("patient_ref") or item.get("uhid") or item.get("hospital_uhid")
                    item_shift_key = f"{shift_key}|{local_id or f'idx:{idx}'}"
                item_state = {"generalized": False}
                res.append(clean_json_node(
                    item, path, resource_type, item_shift_key, item_state, None, out_tokens, item_pid_state,
                    rel, pid_map, shift_key_map, item_qi, qi_policy_map,
                ))
                if item_state["generalized"]:
                    Stats.generalized += 1
            else:
                res.append(clean_json_node(
                    item, path, resource_type, item_shift_key, state, known_names, out_tokens, item_pid_state,
                    rel, pid_map, shift_key_map, item_qi, qi_policy_map,
                ))
        return res

    if isinstance(node, str):
        return clean_text(
            node, known_names=known_names, out_tokens=out_tokens,
            shift_key=shift_key, shift_date_fn=shift_date,
            age_band_fn=_make_age_fn(qi_policy), qi_policy=qi_policy, state=state,
        )
    return node


def clean_value(v):
    if isinstance(v, str):
        return clean_text(v)
    if isinstance(v, list):
        return [clean_value(x) for x in v]
    if isinstance(v, dict):
        # JSON keys can be PII too (for example a dict keyed by patient name)
        return {clean_text(k): clean_value(x) for k, x in v.items()}
    return v  # numbers, booleans, null keep their type


# --------------------------------------------------------------------------- linkage
def link_records(_record_text: str):
    """Return a canonical patient key for a record, or None when the evidence is too weak.

    TODO(team): blocking + fuzzy/phonetic + cross-script matching across ALL files, then cluster
    without transitive over-merging. Two different people with the same name must stay apart.
    A wrong link costs more than no link, so the starter links nothing.
    """
    return None


# --------------------------------------------------------------------------- I/O
def decode(raw: bytes) -> str | None:
    if raw.startswith(b"\xef\xbb\xbf"):
        return raw[3:].decode("utf-8", errors="strict")
    if raw.startswith((b"\xff\xfe", b"\xfe\xff")):
        return raw.decode("utf-16")
    for enc in ("utf-8", "cp1252"):
        try:
            return raw.decode(enc)
        except UnicodeDecodeError:
            continue
    return None


def _pick_csv_shift_key(row: list[str], col_roles: list[str | None], rel: str, row_idx: int) -> str:
    """Pick a row-local key for consistent date shifting without cross-file linking."""
    for idx, role in enumerate(col_roles):
        if idx < len(row) and role == "MRN" and row[idx].strip():
            return f"{rel}|{row[idx].strip()}"
    return f"{rel}|row:{row_idx}"


def process_csv(text: str, delimiter: str, rel: str, records: list,
                out_tokens: set[str] | None = None,
                pid_map: dict[tuple[str, str], str | None] | None = None,
                shift_key_map: dict[tuple[str, str], str] | None = None,
                qi_policy_map: dict[tuple[str, str], QIPolicy] | None = None) -> str:
    rows = list(csv.reader(io.StringIO(text, newline=""), delimiter=delimiter))
    if not rows:
        return ""
    header, body = rows[0], rows[1:]
    col_roles = [classify_field(col) for col in header]
    col_mdy = [
        infer_mdy_preference(
            header[idx],
            [r[idx] for r in body if idx < len(r) and r[idx].strip()],
        )
        if col_roles[idx] in ("DOB", "DATE")
        else False
        for idx in range(len(header))
    ]
    has_state_col = any(r == "STATE" for r in col_roles)
    cleaned_header = [clean_header_cell(col) for col in header]
    pid_col_idx = next((idx for idx, r in enumerate(col_roles) if r == "MRN"), None)
    if pid_col_idx is None:
        pid_col_idx = next((idx for idx, r in enumerate(col_roles) if r == "PATIENT_NAME"), None)

    buf = io.StringIO()
    w = csv.writer(buf, delimiter=delimiter, lineterminator="\n")
    w.writerow(cleaned_header)

    for i, row in enumerate(body):
        loc = f"row:{i}"
        if pid_map is not None:
            pid = pid_map.get((rel, loc))
        else:
            key = link_records(delimiter.join(row))
            pid = pseudonym(key) if key else None
        if shift_key_map is not None:
            shift_key = shift_key_map.get((rel, loc), f"null|{rel}|{loc}")
        else:
            shift_key = _pick_csv_shift_key(row, col_roles, rel, i)
        row_qi = qi_policy_map.get((rel, loc)) if qi_policy_map is not None else None
        row_state = {"generalized": False}
        age_fn = _make_age_fn(row_qi)
        cleaned_row = []

        for col_idx, cell in enumerate(row):
            role = col_roles[col_idx] if col_idx < len(col_roles) else None
            if role == "MEDICAL_PRESERVE":
                cleaned_row.append(cell)
            elif role in ("TEHSIL", "DISTRICT", "STATE", "GENDER"):
                cleaned_row.append(_apply_geo_policy(cell, role, row_qi, row_state, has_state_sibling=has_state_col))
            elif role == "AGE":
                val, changed = clean_age_value(cell, age_fn=age_fn, qi_policy=row_qi)
                if changed:
                    row_state["generalized"] = True
                cleaned_row.append(val)
            elif role == "AGE_SEX":
                val, changed = clean_age_sex_value(cell, age_fn=age_fn, qi_policy=row_qi)
                if changed:
                    row_state["generalized"] = True
                cleaned_row.append(val)
            elif role == "DOB":
                if row_qi and row_qi.dob_suppressed and not _is_empty_val(cell):
                    Stats.qi_suppressed += 1
                    row_state["generalized"] = True
                    cleaned_row.append("[DOB]")
                else:
                    val, changed = shift_date_string(cell, shift_key, prefer_mdy=col_mdy[col_idx])
                    if changed:
                        row_state["generalized"] = True
                    cleaned_row.append(val)
            elif role == "DATE":
                val, changed = shift_date_string(cell, shift_key, prefer_mdy=col_mdy[col_idx])
                if changed:
                    row_state["generalized"] = True
                cleaned_row.append(val)
            elif role in _PLACEHOLDERS:
                masked = mask_structured_scalar(cell, role, out_tokens)
                if pid is not None and col_idx == pid_col_idx:
                    cleaned_row.append(pid)
                else:
                    cleaned_row.append(masked)
            else:
                cleaned_row.append(
                    clean_text(
                        cell, out_tokens=out_tokens, shift_key=shift_key, shift_date_fn=shift_date,
                        age_band_fn=age_fn, qi_policy=row_qi, state=row_state,
                    )
                )

        w.writerow(cleaned_row)
        records.append({"file": f"sanitized/{rel}", "loc": loc, "patient": pid})
        Stats.records += 1
        Stats.linked += pid is not None
        if row_state["generalized"]:
            Stats.generalized += 1
    return buf.getvalue()


def process_json(text: str, rel: str, records: list,
                 out_tokens: set[str] | None = None,
                 pid_map: dict[tuple[str, str], str | None] | None = None,
                 shift_key_map: dict[tuple[str, str], str] | None = None,
                 qi_policy_map: dict[tuple[str, str], QIPolicy] | None = None) -> str:
    data = json.loads(text)
    is_doc = not isinstance(data, dict) or data.get("resourceType") == "Bundle" or not any(
        isinstance(v, list) and v and all(isinstance(x, dict) for x in v) for v in data.values())
    doc_pid_state = None
    doc_shift_key = shift_key_map.get((rel, "doc"), f"null|{rel}|doc") if shift_key_map is not None else rel
    doc_qi = qi_policy_map.get((rel, "doc")) if qi_policy_map is not None else None
    if is_doc:  # FHIR Bundle or single object: one record for the whole file
        doc_pid = pid_map.get((rel, "doc")) if pid_map is not None else None
        records.append({"file": f"sanitized/{rel}", "loc": "doc", "patient": doc_pid})
        Stats.records += 1
        Stats.linked += doc_pid is not None
        if doc_pid:
            slot = "MRN" if _record_has_mrn_role(data) else "PATIENT_NAME"
            doc_pid_state = {"pid": doc_pid, "slot": slot, "placed": False}
    else:
        for k, v in data.items():
            if isinstance(v, list) and v and all(isinstance(x, dict) for x in v):
                pointer_key = k.replace("~", "~0").replace("/", "~1")
                for i, _ in enumerate(v):
                    loc = f"/{pointer_key}/{i}"
                    rec_pid = pid_map.get((rel, loc)) if pid_map is not None else None
                    records.append({"file": f"sanitized/{rel}", "loc": loc, "patient": rec_pid})
                    Stats.records += 1
                    Stats.linked += rec_pid is not None
        # Single-report JSON with top-level patient + panels[] (e.g., lab/report_*.json)
        if isinstance(data.get("patient"), dict) and isinstance(data.get("panels"), list):
            if pid_map is not None:
                rep_pid = pid_map.get((rel, "/panels/0"))
                if rep_pid:
                    slot = "MRN" if _record_has_mrn_role(data["patient"]) else "PATIENT_NAME"
                    doc_pid_state = {"pid": rep_pid, "slot": slot, "placed": False}
            if shift_key_map is not None:
                doc_shift_key = shift_key_map.get((rel, "/panels/0"), f"null|{rel}|/panels/0")
            if qi_policy_map is not None:
                doc_qi = qi_policy_map.get((rel, "/panels/0"))

    state = {"generalized": False}
    cleaned = clean_json_node(
        data,
        shift_key=doc_shift_key,
        state=state,
        out_tokens=out_tokens,
        pid_state=doc_pid_state,
        rel=rel,
        pid_map=pid_map,
        shift_key_map=shift_key_map,
        qi_policy=doc_qi,
        qi_policy_map=qi_policy_map,
    )
    if is_doc and state["generalized"]:
        Stats.generalized += 1
    return json.dumps(cleaned, ensure_ascii=False, indent=2) + "\n"


def process_text(text: str, rel: str, records: list,
                 out_tokens: set[str] | None = None,
                 pid_map: dict[tuple[str, str], str | None] | None = None,
                 shift_key_map: dict[tuple[str, str], str] | None = None,
                 qi_policy_map: dict[tuple[str, str], QIPolicy] | None = None) -> str:
    doc_pid = pid_map.get((rel, "doc")) if pid_map is not None else None
    doc_shift_key = shift_key_map.get((rel, "doc"), f"null|{rel}|doc") if shift_key_map is not None else rel
    doc_qi = qi_policy_map.get((rel, "doc")) if qi_policy_map is not None else None
    records.append({"file": f"sanitized/{rel}", "loc": "doc", "patient": doc_pid})
    Stats.records += 1
    Stats.linked += doc_pid is not None
    cleaned, generalized = clean_free_text(
        text,
        shift_key=doc_shift_key,
        shift_date_fn=shift_date,
        age_band_fn=_make_age_fn(doc_qi),
        on_identifier=_add_identifiers,
        out_tokens=out_tokens,
        qi_policy=doc_qi,
        on_qi_suppressed=_add_qi_suppressed,
    )
    if doc_pid is not None:
        if "[MRN]" in cleaned:
            cleaned = cleaned.replace("[MRN]", doc_pid, 1)
        elif "[NAME]" in cleaned:
            cleaned = cleaned.replace("[NAME]", doc_pid, 1)
        else:
            cleaned = f"Patient: {doc_pid}\n{cleaned}"
    if generalized:
        Stats.generalized += 1
    return cleaned


def peak_rss_mb() -> float:
    try:
        import resource
        r = resource.getrusage(resource.RUSAGE_SELF).ru_maxrss
        return round(r / 1024 if sys.platform != "darwin" else r / 1048576, 1)
    except Exception:  # noqa: BLE001 - not available on every OS
        return 0.0


def main() -> int:
    ap = argparse.ArgumentParser(description="Secret Wards starter pipeline")
    ap.add_argument("--input", required=True)
    ap.add_argument("--output", required=True)
    a = ap.parse_args()
    t0 = time.monotonic()
    Stats.reset()
    inp, out = Path(a.input), Path(a.output)
    san = out / "sanitized"
    san.mkdir(parents=True, exist_ok=True)
    inp_resolved = inp.resolve()
    san_resolved = san.resolve()
    files, records = [], []
    used_out_paths: set[str] = set()
    sys.setrecursionlimit(5000)
    csv.field_size_limit(min(sys.maxsize, 2 * 1024 * 1024))

    input_paths = sorted(p for p in inp.rglob("*") if p.is_file() or p.is_symlink())

    # ---- Pass 1: Read supported records and extract identity evidence in memory ----
    all_evidences = []
    pass1_meta: dict[str, dict] = {}
    for path in input_paths:
        rel = path.relative_to(inp).as_posix()
        sha = hashlib.sha256(b"").hexdigest()
        ext = path.suffix.lower()
        try:
            if path.is_symlink() or not path.resolve().is_relative_to(inp_resolved):
                raise ValueError("unsafe_symlink")
            raw = path.read_bytes()
            sha = hashlib.sha256(raw).hexdigest()
            if ext not in (".csv", ".tsv", ".json", ".txt"):
                raise ValueError("unsupported_format")
            if not raw.strip():
                raise ValueError("empty_file")
            text = decode(raw)
            if text is None:
                raise ValueError("undecodable_text")
            if ext in (".csv", ".tsv"):
                if text.lstrip().startswith(("{", "[")):
                    data = json.loads(text)
                    all_evidences.extend(extract_json_evidences(data, rel, normalize_field_name, classify_field))
                else:
                    delim = "\t" if ext == ".tsv" else ","
                    rows = list(csv.reader(io.StringIO(text, newline=""), delimiter=delim))
                    if rows:
                        hdr, bdy = rows[0], rows[1:]
                        c_roles = [classify_field(c) for c in hdr]
                        c_mdy = [
                            infer_mdy_preference(hdr[idx], [r[idx] for r in bdy if idx < len(r) and r[idx].strip()])
                            if c_roles[idx] in ("DOB", "DATE")
                            else False
                            for idx in range(len(hdr))
                        ]
                        all_evidences.extend(extract_csv_evidences(rows, rel, c_roles, c_mdy, normalize_field_name))
            elif ext == ".json":
                data = json.loads(text)
                all_evidences.extend(extract_json_evidences(data, rel, normalize_field_name, classify_field))
            else:
                all_evidences.append(extract_text_evidence(text, rel))
            pass1_meta[rel] = {"sha": sha, "ok": True}
        except (ValueError, RecursionError, UnicodeError, csv.Error, OSError) as exc:
            reason = str(exc) if isinstance(exc, ValueError) and str(exc).isidentifier() else type(exc).__name__
            pass1_meta[rel] = {"sha": sha, "ok": False, "reason": reason}

    # ---- Build high-precision clusters, opaque shift offsets, HMAC pseudonyms, and k-anon policies ----
    cluster_map = build_patient_clusters(all_evidences)
    pid_map = {k: (pseudonym(v) if v else None) for k, v in cluster_map.items()}
    raw_shift_map = build_shift_key_map(all_evidences, cluster_map)
    # Pre-resolve date shifts to opaque day offsets so zero raw PII anchors persist into Pass 2 RAM.
    shift_key_map = {k: f"off:{date_shift_days(v)}" for k, v in raw_shift_map.items()}
    qi_policy_map, privacy_audit = solve_k_anonymity(
        all_evidences,
        cluster_map,
        min_group_size=int(POLICY.get("min_group_size", 5)),
        base_age_width=int(POLICY.get("age_band_years", 5)),
    )
    del all_evidences, cluster_map, raw_shift_map

    # ---- Pass 2: Sanitize, insert pseudonyms inside records, and write outputs ----
    for path in input_paths:
        rel = path.relative_to(inp).as_posix()
        meta = pass1_meta[rel]
        entry = {"input_sha256": meta["sha"]}
        if not meta["ok"]:
            entry.update(output=None, status="quarantined", reason=meta["reason"])
            files.append(entry)
            continue

        ext = path.suffix.lower()
        try:
            text = decode(path.read_bytes())
            if text is None:
                raise ValueError("undecodable_text")
            file_records: list = []
            file_tokens: set[str] = set()
            if ext in (".csv", ".tsv"):
                if text.lstrip().startswith(("{", "[")):
                    result = process_json(
                        text, rel, file_records, out_tokens=file_tokens,
                        pid_map=pid_map, shift_key_map=shift_key_map, qi_policy_map=qi_policy_map,
                    )
                else:
                    result = process_csv(
                        text, "\t" if ext == ".tsv" else ",", rel, file_records, out_tokens=file_tokens,
                        pid_map=pid_map, shift_key_map=shift_key_map, qi_policy_map=qi_policy_map,
                    )
            elif ext == ".json":
                result = process_json(
                    text, rel, file_records, out_tokens=file_tokens,
                    pid_map=pid_map, shift_key_map=shift_key_map, qi_policy_map=qi_policy_map,
                )
            else:
                result = process_text(
                    text, rel, file_records, out_tokens=file_tokens,
                    pid_map=pid_map, shift_key_map=shift_key_map, qi_policy_map=qi_policy_map,
                )

            out_rel = sanitize_rel_path(
                rel,
                extra_pii_tokens=file_tokens,
                secret=SECRET,
                used_paths=used_out_paths,
            )
            if out_rel != rel:
                Stats.identifiers += 1
                for rec in file_records:
                    rec["file"] = f"sanitized/{out_rel}"

            dest = (san / out_rel).resolve()
            if not dest.is_relative_to(san_resolved):
                raise ValueError("unsafe_output_path")
            dest.parent.mkdir(parents=True, exist_ok=True)
            dest.write_text(result, encoding="utf-8", newline="")
            records.extend(file_records)
            entry.update(output=f"sanitized/{out_rel}", status="sanitized")
        except (ValueError, RecursionError, UnicodeError, csv.Error, OSError) as exc:
            # Fail safe: never copy what we could not clean. The reason holds no file content.
            reason = str(exc) if isinstance(exc, ValueError) and str(exc).isidentifier() else type(exc).__name__
            entry.update(output=None, status="quarantined", reason=reason)
        files.append(entry)

    # Records whose file ended up quarantined must not be listed
    exported = {e["output"] for e in files if e["output"]}
    records = [r for r in records if r["file"] in exported]

    with open(out / "records.jsonl", "w", encoding="utf-8") as f:
        for r in records:
            f.write(json.dumps(r, ensure_ascii=False, sort_keys=True) + "\n")

    n_san = sum(e["status"] == "sanitized" for e in files)
    privacy_audit["suppressed_qi_count"] = Stats.qi_suppressed
    privacy_audit["records_generalized"] = Stats.generalized
    report = {
        "schema": "raksha-report/1",
        "files": files,
        "counts": {
            "files_total": len(files), "files_sanitized": n_san, "files_quarantined": len(files) - n_san,
            "records_processed": len(records), "identifiers_detected": Stats.identifiers,
            "records_linked": sum(r["patient"] is not None for r in records),
            "records_generalized": Stats.generalized, "records_suppressed": Stats.suppressed,
            "records_quarantined": 0,
        },
        "privacy_audit": privacy_audit,
        "timing": {"seconds": round(time.monotonic() - t0, 2)},
        "resources": {"peak_rss_mb": peak_rss_mb()},
    }
    (out / "report.json").write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")
    # Only counts go to stdout: stdout and stderr are scanned for PII.
    print(f"files {len(files)} sanitized {n_san} quarantined {len(files) - n_san} records {len(records)}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
