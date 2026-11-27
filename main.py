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
import ast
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
import tokenize
import unicodedata
from functools import lru_cache
from pathlib import Path

from freetext_pii import clean_free_text
from hidden_pii import clean_base64_payload, is_probable_base64_field, sanitize_rel_path
from linkage import (
    build_patient_clusters,
    clear_linkage_caches,
    discover_json_records,
    extract_csv_evidences,
    extract_json_evidences,
    extract_jsonl_evidences,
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
    ("EMAIL", re.compile(r"(?<![\w.+-])[\w.+-]{1,64}@[\w-]{1,63}\.[\w.]{1,63}")),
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
    structured_fields_cleaned = 0
    heuristic_fields_matched = 0
    unknown_text_fields_scanned = 0
    py_literal_files = 0
    py_source_files = 0
    data_entities_detected = 0
    embedded_datasets_detected = 0

    @classmethod
    def reset(cls) -> None:
        cls.identifiers = 0
        cls.records = 0
        cls.linked = 0
        cls.generalized = 0
        cls.suppressed = 0
        cls.qi_suppressed = 0
        cls.structured_fields_cleaned = 0
        cls.heuristic_fields_matched = 0
        cls.unknown_text_fields_scanned = 0
        cls.py_literal_files = 0
        cls.py_source_files = 0
        cls.data_entities_detected = 0
        cls.embedded_datasets_detected = 0


_CUSTOM_FIELD_ROLES: dict[str, str] = {}
_ALLOWED_CUSTOM_ROLES = frozenset({
    "PATIENT_NAME", "RELATIVE_NAME", "PHONE", "EMAIL", "AADHAAR", "ABHA", "PAN",
    "INSURANCE_ID", "MRN", "ADDRESS", "LOCALITY", "VILLAGE", "PIN",
    "AGE", "AGE_SEX", "DOB", "DATE", "GENDER", "TEHSIL", "DISTRICT", "STATE",
    "MEDICAL_PRESERVE",
})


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
_MEDICAL_AND_SAFE_FIELDS = frozenset(unicodedata.normalize("NFKC", k) for k in {
    "diagnosis", "diagnoses", "disease", "rx", "medicine", "medicines",
    "medication", "drug", "drugs", "dosage", "dose", "strength",
    "frequency", "duration", "route", "form", "category", "schedule",
    "vitals", "bp", "blood pressure", "systolic", "diastolic", "pulse",
    "temp", "temp f", "temp c", "temperature", "spo2", "weight",
    "weight kg", "height", "bmi", "glucose", "blood sugar",
    "random blood sugar", "hba1c", "haemoglobin", "creatinine", "sodium",
    "laboratory values", "lab values", "panels", "panel", "test", "parameter",
    "test name", "loinc", "result", "value", "unit", "units",
    "ref range", "reference range", "range", "value quantity",
    "department", "procedure", "package code", "amount", "amount inr",
    "bill no", "visit id", "sample id", "doctor", "ref doctor",
    "referred by", "reviewed by", "physician", "practitioner", "author",
    "note author", "prescriber", "drug name", "note type", "review status",
    "payment status", "hospital name", "source system", "synthetic data",
    "record id", "invoice id", "prescription id", "result unit", "result value",
    "type", "resource type", "dataset name", "dataset type", "seed",
    "file count", "category counts", "notice",
    "hospital", "facility", "organization", "ward", "wards", "beds",
    "occupied", "dengue cases", "week", "tehsil", "district", "jila",
    "zila", "state", "country", "gender", "sex", "ling", "relation",
    "relationship", "status", "intent", "clinical status", "coding",
    "qualification", "report type", "schema", "system", "exported by",
    "exported at", "generated at", "generated", "export", "time",
    "full url", "reference", "profile", "url",
    # Devanagari medical/context headers (preserved verbatim)
    "निदान", "रोग", "बीमारी", "दवाई", "दवा", "दवाइयाँ", "दवाइयां", "खुराक",
    "जांच", "रिपोर्ट", "अस्पताल", "डॉक्टर", "वार्ड", "विभाग",
})

# Normalized field-name lookup -> structured PII / quasi-identifier role.
_FIELD_ROLE_MAP = {unicodedata.normalize("NFKC", k): v for k, v in {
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
    "मरीज का नाम": "PATIENT_NAME",
    "मरीज़ का नाम": "PATIENT_NAME",
    "रोगी का नाम": "PATIENT_NAME",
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
    "पिता का नाम": "RELATIVE_NAME",
    "पति का नाम": "RELATIVE_NAME",
    "माता का नाम": "RELATIVE_NAME",
    "अभिभावक का नाम": "RELATIVE_NAME",
    "रिश्तेदार का नाम": "RELATIVE_NAME",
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
    "फोन": "PHONE",
    "फ़ोन": "PHONE",
    "फोन नंबर": "PHONE",
    "फ़ोन नंबर": "PHONE",
    "मोबाइल": "PHONE",
    "मोबाइल नंबर": "PHONE",
    "संपर्क": "PHONE",
    "संपर्क नंबर": "PHONE",
    # Email
    "email": "EMAIL",
    "email id": "EMAIL",
    "email address": "EMAIL",
    "e mail": "EMAIL",
    "mail id": "EMAIL",
    "ईमेल": "EMAIL",
    "ईमेल आईडी": "EMAIL",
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
    "आधार": "AADHAAR",
    "आधार नंबर": "AADHAAR",
    "आधार संख्या": "AADHAAR",
    "abha": "ABHA",
    "abha no": "ABHA",
    "abha number": "ABHA",
    "abha id": "ABHA",
    "abha address": "ABHA",
    "health id": "ABHA",
    "ndhm id": "ABHA",
    "phr address": "ABHA",
    "आभा": "ABHA",
    "आभा आईडी": "ABHA",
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
    "patient mrn": "MRN",
    "hospital mrn": "MRN",
    "lab mrn": "MRN",
    "subject mrn": "MRN",
    "encounter mrn": "MRN",
    "visit mrn": "MRN",
    "emr id": "MRN",
    "patient ref": "MRN",
    "patient reference": "MRN",
    "ipd no": "MRN",
    "opd no": "MRN",
    "ipd id": "MRN",
    "case no": "MRN",
    "case id": "MRN",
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
    "पता": "ADDRESS",
    "घर का पता": "ADDRESS",
    "पूरा पता": "ADDRESS",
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
    "मोहल्ला": "LOCALITY",
    "कॉलोनी": "LOCALITY",
    "village": "VILLAGE",
    "gram": "VILLAGE",
    "gaon": "VILLAGE",
    "kasba": "VILLAGE",
    "गाँव": "VILLAGE",
    "गांव": "VILLAGE",
    "ग्राम": "VILLAGE",
    "कस्बा": "VILLAGE",
    "pin": "PIN",
    "pincode": "PIN",
    "pin code": "PIN",
    "postal code": "PIN",
    "postalcode": "PIN",
    "zip": "PIN",
    "zipcode": "PIN",
    "zip code": "PIN",
    "पिन": "PIN",
    "पिन कोड": "PIN",
    "पिनकोड": "PIN",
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
    "आयु": "AGE",
    "उम्र": "AGE",
    "age sex": "AGE_SEX",
    "age gender": "AGE_SEX",
    "dob": "DOB",
    "date of birth": "DOB",
    "birth date": "DOB",
    "birthdate": "DOB",
    "janm tithi": "DOB",
    "janmtithi": "DOB",
    "जन्म तिथि": "DOB",
    "जन्मदिन": "DOB",
    "visit date": "DATE",
    "admission date": "DATE",
    "discharge date": "DATE",
    "test date": "DATE",
    "sample date": "DATE",
    "collection date": "DATE",
    "report date": "DATE",
    "order date": "DATE",
    "encounter date": "DATE",
    "procedure date": "DATE",
    "specimen date": "DATE",
    "prescribed date": "DATE",
    "prescribed on": "DATE",
    "appointment date": "DATE",
    "scheduled date": "DATE",
    "follow up": "DATE",
    "issued on": "DATE",
    "created date": "DATE",
    "date of visit": "DATE",
    "date of admission": "DATE",
    "date of discharge": "DATE",
    "billing date": "DATE",
    "invoice date": "DATE",
    "follow up date": "DATE",
    "followup date": "DATE",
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
    "तारीख": "DATE",
    "दिनांक": "DATE",
    "रजिस्ट्रेशन तारीख": "DATE",
    "पंजीकरण तिथि": "DATE",
    "अपॉइंटमेंट तारीख": "DATE",
    "भर्ती तिथि": "DATE",
    "भर्ती की तारीख": "DATE",
    "छुट्टी तिथि": "DATE",
    "छुट्टी की तारीख": "DATE",
    "जांच तिथि": "DATE",
}.items()}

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


_NORM_PARENS_RE = re.compile(r"\([^)]*\)")
_NORM_CAMEL1_RE = re.compile(r"([a-z0-9])([A-Z])")
_NORM_CAMEL2_RE = re.compile(r"(?<![A-Z])([A-Z]+)([A-Z][a-z])")
_NORM_POSS_RE = re.compile(r"['’]s\b", re.IGNORECASE)
_NORM_NONWORD_RE = re.compile(r"[^\w\u0900-\u097F]+", re.UNICODE)


@lru_cache(maxsize=2048)
def normalize_field_name(name: str) -> str:
    """Normalize a column header or JSON key into lowercase space-separated words."""
    cleaned = _NORM_PARENS_RE.sub(" ", unicodedata.normalize("NFKC", name))
    cleaned = _NORM_CAMEL1_RE.sub(r"\1 \2", cleaned)
    cleaned = _NORM_CAMEL2_RE.sub(r"\1 \2", cleaned)
    cleaned = _NORM_POSS_RE.sub("", cleaned)
    cleaned = _NORM_NONWORD_RE.sub(" ", cleaned).replace("_", " ")
    return " ".join(cleaned.casefold().split())


def _heuristic_role_by_norm(norm: str) -> str | None:
    """Context-aware suffix heuristic for unfamiliar field/column names."""
    if not norm or norm in _FIELD_ROLE_MAP or norm in _MEDICAL_AND_SAFE_FIELDS:
        return None
    if norm.endswith((" phone", " mobile", " cell", " contact no", " contact number")) or norm in ("telno", "mobno"):
        return "PHONE"
    if norm.endswith((" email", " mail id", " email id")):
        return "EMAIL"
    if norm.endswith((" mrn", " uhid", " patient id")):
        return "MRN"
    if norm.endswith((" address", " addr", " residence")):
        return "ADDRESS"
    if norm.endswith((" dob", " birth date", " birthdate")):
        return "DOB"
    if (norm.endswith((" date", " तारीख", " दिनांक", " तिथि")) or norm.startswith("date of ")) and "update" not in norm:
        return "DATE"
    return None


@lru_cache(maxsize=4096)
def _classify_field_cached(raw_key: str, path: tuple[str, ...], resource_type: str) -> str | None:
    """Cached implementation of classify_field."""
    norm = normalize_field_name(raw_key)
    if not norm:
        return None
    norm_path = tuple(normalize_field_name(p) for p in path)
    rt_norm = normalize_field_name(resource_type)
    parent = norm_path[-1] if norm_path else ""

    if rt_norm in ("practitioner", "organization") or any(p in _PROTECTED_JSON_CONTAINERS for p in norm_path):
        return "MEDICAL_PRESERVE"

    if norm in ("tehsil", "tahsil", "तहसील"):
        return "TEHSIL"
    if norm in ("district", "jila", "zila", "जिला"):
        return "DISTRICT"
    if norm in ("state", "rajya", "राज्य"):
        return "STATE"
    if norm in ("gender", "sex", "ling", "लिंग"):
        return "GENDER"

    if norm in _MEDICAL_AND_SAFE_FIELDS:
        return "MEDICAL_PRESERVE"

    # Context-sensitive keys whose meaning depends on parent object / resource
    if norm in ("name", "first", "last", "local", "given", "family", "text", "नाम"):
        if any(k in norm_path for k in ("guardian", "relative", "contact", "kin")):
            return "RELATIVE_NAME"
        if "patient" in norm_path or "patients" in norm_path or "raised by" in norm_path or rt_norm == "patient":
            return "PATIENT_NAME"
        if not norm_path and norm in ("name", "नाम"):  # CSV/TSV column literally named "name"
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

    mapped = _FIELD_ROLE_MAP.get(norm)
    if mapped is not None:
        return mapped
    return _heuristic_role_by_norm(norm)


def classify_field(raw_key: str, path: tuple[str, ...] = (), resource_type: str = "") -> str | None:
    """Return a PII/quasi-identifier role, 'MEDICAL_PRESERVE', or None for free/other fields."""
    if _CUSTOM_FIELD_ROLES:
        norm = normalize_field_name(raw_key)
        custom = _CUSTOM_FIELD_ROLES.get(norm)
        if custom is not None:
            return custom
    key_path = path if type(path) is tuple else tuple(path)
    return _classify_field_cached(raw_key, key_path, resource_type)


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


def _collect_human_name_obj(obj: dict, names: list[str]) -> None:
    """Extract name strings and combined full name from a dict or FHIR HumanName object."""
    parts: list[str] = []
    for part_k in ("first", "last", "local", "text", "family"):
        pv = obj.get(part_k)
        if isinstance(pv, str) and pv.strip():
            s = pv.strip()
            names.append(s)
            if part_k in ("first", "last"):
                parts.append(s)
    gv = obj.get("given")
    if isinstance(gv, list):
        given_strs = [str(x).strip() for x in gv if isinstance(x, str) and x.strip()]
        names.extend(given_strs)
        if given_strs:
            fam = obj.get("family")
            if isinstance(fam, str) and fam.strip():
                names.append(" ".join(given_strs + [fam.strip()]))
    if len(parts) >= 2:
        names.append(" ".join(parts))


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
                _collect_human_name_obj(v, names)
            elif kn == "name" and isinstance(v, list):
                for item in v:
                    if isinstance(item, dict):
                        _collect_human_name_obj(item, names)
                    elif isinstance(item, str) and item.strip():
                        names.append(item.strip())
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
                    qi_policy_map: dict[tuple[str, str], QIPolicy] | None = None,
                    record_containers: set[tuple[str, ...]] | None = None,
                    in_record_item: bool = False):
    """Recursively sanitize nested JSON while preserving schema structure, medical values, and k-anon QIs."""
    if state is None:
        state = {"generalized": False}

    if isinstance(node, dict):
        rt = str(node.get("resourceType") or resource_type)
        special = _clean_fhir_special_dict(node, path, rt, shift_key, state, out_tokens, pid_state, qi_policy)
        if special is not None:
            return special

        local_names = known_names
        # Only collect patient names scoped to a single record/doc, NEVER across a multi-record envelope!
        is_single_doc_root = (not path and not record_containers)
        if local_names is None and (in_record_item or is_single_doc_root):
            collected = _collect_record_names(node, rt)
            local_names = collected if collected else None

        parent = normalize_field_name(path[-1]) if path else ""
        # Base64 attachment dictionaries (FHIR DocumentReference & standalone forms)
        if (parent == "attachment" or "contentType" in node) and isinstance(node.get("data"), str) and node["data"].strip():
            out = {}
            ct = str(node.get("contentType", ""))
            for k, v in node.items():
                if k == "data" and isinstance(v, str):
                    max_b64 = max(1024, int(POLICY.get("max_base64_bytes", 2 * 1024 * 1024)))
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
                        max_decoded_bytes=max_b64,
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
                if role != "MEDICAL_PRESERVE":
                    Stats.structured_fields_cleaned += 1
                    if _heuristic_role_by_norm(kn) == role:
                        Stats.heuristic_fields_matched += 1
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
                max_b64 = max(1024, int(POLICY.get("max_base64_bytes", 2 * 1024 * 1024)))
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
                    max_decoded_bytes=max_b64,
                )
            else:
                if isinstance(v, str) and v.strip():
                    Stats.unknown_text_fields_scanned += 1
                out[k] = clean_json_node(
                    v, new_path, rt, shift_key, state, local_names, out_tokens, pid_state,
                    rel, pid_map, shift_key_map, qi_policy, qi_policy_map,
                    record_containers=record_containers,
                )
        return out

    if isinstance(node, list):
        parent = normalize_field_name(path[-1]) if path else ""
        res = []
        if record_containers is not None:
            is_record_list = (path in record_containers) and all(isinstance(x, dict) for x in node)
        else:
            is_record_list = (
                len(path) == 1
                and normalize_field_name(resource_type) != "bundle"
                and all(isinstance(x, dict) for x in node)
            )
        pointer_prefix = (
            "/".join(p.replace("~", "~0").replace("/", "~1") for p in path)
            if is_record_list and path
            else ""
        )
        for idx, item in enumerate(node):
            item_shift_key = shift_key
            item_pid_state = pid_state
            item_qi = qi_policy
            if is_record_list and parent != "panels":
                loc = f"/{pointer_prefix}/{idx}" if pointer_prefix else f"/{idx}"
                if pid_map is not None:
                    rec_pid = pid_map.get((rel, loc))
                    if rec_pid:
                        slot = "MRN" if _record_has_mrn_role(item, path, resource_type) else "PATIENT_NAME"
                        item_pid_state = {"pid": rec_pid, "slot": slot, "placed": False}
                if shift_key_map is not None and (rel, loc) in shift_key_map:
                    item_shift_key = shift_key_map[(rel, loc)]
                if qi_policy_map is not None and (rel, loc) in qi_policy_map:
                    item_qi = qi_policy_map[(rel, loc)]

            if is_record_list and parent != "panels" and isinstance(item, dict):
                if shift_key_map is None:
                    local_id = item.get("patient_ref") or item.get("uhid") or item.get("hospital_uhid") or item.get("patient_mrn")
                    item_shift_key = f"{shift_key}|{local_id or f'idx:{idx}'}"
                item_state = {"generalized": False}
                res.append(clean_json_node(
                    item, path, resource_type, item_shift_key, item_state, None, out_tokens, item_pid_state,
                    rel, pid_map, shift_key_map, item_qi, qi_policy_map,
                    in_record_item=True,
                ))
                if item_state["generalized"]:
                    Stats.generalized += 1
            else:
                res.append(clean_json_node(
                    item, path, resource_type, item_shift_key, state, known_names, out_tokens, item_pid_state,
                    rel, pid_map, shift_key_map, item_qi, qi_policy_map,
                    record_containers=record_containers,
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
                 qi_policy_map: dict[tuple[str, str], QIPolicy] | None = None,
                 max_json_depth: int = 2048) -> str:
    data = json.loads(text)
    _check_json_depth(data, max_json_depth)
    mode, _schema_kind, specs, containers = discover_json_records(data)
    doc_pid_state = None
    doc_shift_key = shift_key_map.get((rel, "doc"), f"null|{rel}|doc") if shift_key_map is not None else rel
    doc_qi = qi_policy_map.get((rel, "doc")) if qi_policy_map is not None else None
    is_doc = (mode == "doc")
    if is_doc:  # FHIR Bundle, single object, or non-record list: one record for the whole file
        doc_pid = pid_map.get((rel, "doc")) if pid_map is not None else None
        records.append({"file": f"sanitized/{rel}", "loc": "doc", "patient": doc_pid})
        Stats.records += 1
        Stats.linked += doc_pid is not None
        if doc_pid:
            slot = "MRN" if _record_has_mrn_role(data) else "PATIENT_NAME"
            doc_pid_state = {"pid": doc_pid, "slot": slot, "placed": False}
    else:
        for loc, _cpath, _item in specs:
            rec_pid = pid_map.get((rel, loc)) if pid_map is not None else None
            records.append({"file": f"sanitized/{rel}", "loc": loc, "patient": rec_pid})
            Stats.records += 1
            Stats.linked += rec_pid is not None
        # Single-report JSON with top-level patient + panels[] (e.g., lab/report_*.json)
        if isinstance(data, dict) and isinstance(data.get("patient"), dict) and isinstance(data.get("panels"), list):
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
        record_containers=containers,
    )
    if is_doc and state["generalized"]:
        Stats.generalized += 1
    return json.dumps(cleaned, ensure_ascii=False, indent=2) + "\n"


def parse_jsonl_records(text: str, max_json_depth: int = 2048) -> list[tuple[int, object]]:
    """Parse non-empty JSONL lines cleanly, enforcing per-record depth limits."""
    items: list[tuple[int, object]] = []
    idx = 0
    for line in text.splitlines():
        trimmed = line.strip()
        if not trimmed:
            continue
        obj = json.loads(trimmed)
        _check_json_depth(obj, max_json_depth)
        items.append((idx, obj))
        idx += 1
    if not items:
        raise ValueError("empty_file")
    return items


def process_jsonl(text: str, rel: str, records: list,
                  out_tokens: set[str] | None = None,
                  pid_map: dict[tuple[str, str], str | None] | None = None,
                  shift_key_map: dict[tuple[str, str], str] | None = None,
                  qi_policy_map: dict[tuple[str, str], QIPolicy] | None = None,
                  max_json_depth: int = 2048) -> str:
    """De-identify raw JSONL streams line-by-line preserving per-record linkage & locators."""
    items = parse_jsonl_records(text, max_json_depth=max_json_depth)
    cleaned_lines: list[str] = []
    for row_idx, obj in items:
        loc = f"row:{row_idx}"
        rec_pid = pid_map.get((rel, loc)) if pid_map is not None else None
        rec_shift = shift_key_map.get((rel, loc), f"null|{rel}|{loc}") if shift_key_map is not None else f"{rel}|{loc}"
        rec_qi = qi_policy_map.get((rel, loc)) if qi_policy_map is not None else None
        pid_state = None
        if rec_pid:
            slot = "MRN" if _record_has_mrn_role(obj) else "PATIENT_NAME"
            pid_state = {"pid": rec_pid, "slot": slot, "placed": False}
        row_state = {"generalized": False}
        cleaned_obj = clean_json_node(
            obj,
            shift_key=rec_shift,
            state=row_state,
            out_tokens=out_tokens,
            pid_state=pid_state,
            rel=rel,
            qi_policy=rec_qi,
            in_record_item=True,
        )
        records.append({"file": f"sanitized/{rel}", "loc": loc, "patient": rec_pid})
        Stats.records += 1
        Stats.linked += rec_pid is not None
        if row_state["generalized"]:
            Stats.generalized += 1
        cleaned_lines.append(json.dumps(cleaned_obj, ensure_ascii=False))
    return "\n".join(cleaned_lines) + "\n"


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


_PY_KV_STRING_RE = re.compile(
    r"""(?:(?P<q1>["'])(?P<k1>[A-Za-z_][A-Za-z0-9_ \-/]{0,60})(?P=q1)\s*:\s*|(?P<k2>[A-Za-z_][A-Za-z0-9_]{0,60})\s*=\s*)(?P<vq>["'])(?P<val>[^"'\n\\]{1,500})(?P=vq)"""
)
_PY_KV_NUM_RE = re.compile(
    r"""(?:(?P<q1>["'])(?P<k1>[A-Za-z_][A-Za-z0-9_ \-/]{0,60})(?P=q1)\s*:\s*|(?P<k2>[A-Za-z_][A-Za-z0-9_]{0,60})\s*=\s*)(?P<val>\d{1,12})\b"""
)
_PY_STR_QUOTE_RE = re.compile(r'^([rRuUbBfF]{0,2})("""|\'\'\'|"|\')([\s\S]*)\2$')


def _merge_evidence_into(target_ev, extra_ev) -> None:
    """Merge extracted clues from an auxiliary evidence node into the target doc evidence."""
    if not extra_ev or extra_ev.is_non_patient:
        return
    if extra_ev.hospital and not target_ev.hospital:
        target_ev.hospital = extra_ev.hospital
    for attr in ("patient_names", "relative_names", "ages", "villages", "tehsils", "districts", "states"):
        getattr(target_ev, attr).extend(getattr(extra_ev, attr))
    for attr in ("relation_types", "strong_ids", "local_mrns", "phones", "dobs", "est_birth_years", "genders", "pins"):
        getattr(target_ev, attr).update(getattr(extra_ev, attr))


def _is_pure_literal_ast(node: ast.AST, *, max_depth: int = 64, depth: int = 1, budget: list[int] | None = None) -> bool:
    """Verify an AST subtree contains ONLY inert data literals (zero calls, names, or comprehensions)."""
    if budget is None:
        budget = [250_000]
    budget[0] -= 1
    if budget[0] <= 0 or depth > max_depth:
        raise ValueError("max_depth_exceeded" if depth > max_depth else "file_too_large")
    if isinstance(node, ast.Constant):
        return isinstance(node.value, (str, int, float, bool, type(None)))
    if isinstance(node, ast.UnaryOp) and isinstance(node.op, (ast.UAdd, ast.USub)):
        return isinstance(node.operand, ast.Constant) and isinstance(node.operand.value, (int, float)) and not isinstance(node.operand.value, bool)
    if isinstance(node, (ast.List, ast.Tuple)):
        nd = depth + 1
        return all(_is_pure_literal_ast(el, max_depth=max_depth, depth=nd, budget=budget) for el in node.elts)
    if isinstance(node, ast.Dict):
        nd = depth + 1
        for k, v in zip(node.keys, node.values):
            if k is None:
                return False
            if not _is_pure_literal_ast(k, max_depth=max_depth, depth=nd, budget=budget):
                return False
            if not _is_pure_literal_ast(v, max_depth=max_depth, depth=nd, budget=budget):
                return False
        return True
    return False


_PY_LOOP_RECORD_HINTS = (
    "patient", "uhid", "mrn", "phone", "mobile", "aadhaar", "abha",
    "diagnosis", "hospital", "opd", "lab", "billing", "bundle", "claim",
)


def _count_py_data_entities(tree: ast.Module) -> tuple[int, int]:
    """Count structured data entities/records and dataset containers inside a Python AST without executing code."""
    entity_count = 0
    container_count = 0
    visited = 0
    for node in ast.walk(tree):
        visited += 1
        if visited > 15000:
            break
        if isinstance(node, ast.Dict) and len(node.keys) >= 2:
            container_count += 1
            entity_count += 1
        elif isinstance(node, (ast.List, ast.Tuple)) and len(node.elts) >= 2:
            dict_elts = sum(1 for e in node.elts if isinstance(e, ast.Dict))
            delim_str_elts = sum(
                1
                for e in node.elts
                if isinstance(e, ast.Constant)
                and isinstance(e.value, str)
                and (e.value.count("|") >= 2 or e.value.count("\t") >= 2 or e.value.count(",") >= 3)
            )
            if dict_elts >= 2:
                container_count += 1
                entity_count += dict_elts
            elif delim_str_elts >= 2:
                container_count += 1
                entity_count += max(1, delim_str_elts - 1)
        elif isinstance(node, ast.For) and isinstance(node.iter, ast.Call):
            fn = node.iter.func
            if isinstance(fn, ast.Name) and fn.id == "range" and node.iter.args:
                bound_node = node.iter.args[-1] if len(node.iter.args) == 1 else (node.iter.args[1] if len(node.iter.args) >= 2 else None)
                if isinstance(bound_node, ast.Constant) and isinstance(bound_node.value, int) and 2 <= bound_node.value <= 50000:
                    start_val = node.iter.args[0].value if len(node.iter.args) >= 2 and isinstance(node.iter.args[0], ast.Constant) and isinstance(node.iter.args[0].value, int) else 0
                    iters = max(0, bound_node.value - start_val)
                    body_dump = ast.dump(ast.Module(body=node.body, type_ignores=[])).casefold()
                    if iters >= 2 and any(h in body_dump for h in _PY_LOOP_RECORD_HINTS):
                        container_count += 1
                        entity_count += iters
    return entity_count, container_count


def _extract_static_python_bindings(text: str, max_depth: int = 64) -> tuple[ast.Module, list[tuple[str, object]]] | None:
    """Extract top-level literal dataset bindings (Mode A) when module has only imports, docstrings, and pure literals."""
    try:
        tree = ast.parse(text)
    except SyntaxError as exc:
        raise ValueError("python_syntax_error") from exc
    bindings: list[tuple[str, object]] = []
    has_structured_container = False
    for stmt in tree.body:
        if isinstance(stmt, (ast.Import, ast.ImportFrom)):
            # Benign import declarations without executable code are preserved cleanly as header metadata
            continue
        if isinstance(stmt, ast.Expr) and isinstance(stmt.value, ast.Constant) and isinstance(stmt.value.value, str):
            continue
        if isinstance(stmt, ast.Assign) and len(stmt.targets) == 1 and isinstance(stmt.targets[0], ast.Name):
            var_name = stmt.targets[0].id
            val_node = stmt.value
        elif isinstance(stmt, ast.AnnAssign) and isinstance(stmt.target, ast.Name) and stmt.value is not None:
            var_name = stmt.target.id
            val_node = stmt.value
        else:
            return None
        if not _is_pure_literal_ast(val_node, max_depth=max_depth):
            return None
        val = ast.literal_eval(val_node)
        bindings.append((var_name, val))
        if isinstance(val, dict) or (isinstance(val, (list, tuple)) and any(isinstance(x, dict) for x in val)):
            has_structured_container = True
    if not bindings or not has_structured_container:
        return None
    return tree, bindings


def _tuple_lists_to_lists(obj):
    if isinstance(obj, tuple):
        return [_tuple_lists_to_lists(x) for x in obj]
    if isinstance(obj, list):
        return [_tuple_lists_to_lists(x) for x in obj]
    if isinstance(obj, dict):
        return {k: _tuple_lists_to_lists(v) for k, v in obj.items()}
    return obj


def extract_python_evidence(text: str, rel: str, max_json_depth: int = 2048) -> list:
    """Extract linkage and QI clues from .py dataset files cleanly (Mode A literal or Mode B source; never executed)."""
    static_res = _extract_static_python_bindings(text, max_depth=max_json_depth)
    if static_res is not None:
        _tree, bindings = static_res
        bundle = _tuple_lists_to_lists({name: val for name, val in bindings})
        evs = extract_json_evidences(bundle, rel, normalize_field_name, classify_field)
        comment_lines = [ln for ln in text.splitlines() if "#" in ln or '"""' in ln or "'''" in ln]
        if comment_lines and evs and len(evs) == 1 and not evs[0].is_non_patient:
            _merge_evidence_into(evs[0], extract_text_evidence("\n".join(comment_lines), rel))
        return evs

    ev = extract_text_evidence(text, rel)
    if ev.is_non_patient:
        return [ev]

    pairs: list[tuple[str, object]] = []
    for m in _PY_KV_STRING_RE.finditer(text):
        key = m.group("k1") or m.group("k2") or ""
        if classify_field(key) not in (None, "MEDICAL_PRESERVE"):
            pairs.append((key, m.group("val")))
    for m in _PY_KV_NUM_RE.finditer(text):
        key = m.group("k1") or m.group("k2") or ""
        if classify_field(key) not in (None, "MEDICAL_PRESERVE"):
            pairs.append((key, int(m.group("val"))))

    for key, val in pairs:
        for aux in extract_json_evidences({key: val}, rel, normalize_field_name, classify_field):
            _merge_evidence_into(ev, aux)
    return [ev]


def _offset_to_linecol(text: str) -> list[int]:
    starts = [0]
    for idx, ch in enumerate(text):
        if ch == "\n":
            starts.append(idx + 1)
    return starts


def _to_char_offset(line_starts: list[int], row: int, col: int) -> int:
    return line_starts[row - 1] + col


def process_python(text: str, rel: str, records: list,
                   out_tokens: set[str] | None = None,
                   pid_map: dict[tuple[str, str], str | None] | None = None,
                   shift_key_map: dict[tuple[str, str], str] | None = None,
                   qi_policy_map: dict[tuple[str, str], QIPolicy] | None = None,
                   max_json_depth: int = 2048) -> str:
    """De-identify Python files strictly without execution: Mode A static literal dataset or Mode B source inspection."""
    import pprint

    static_res = _extract_static_python_bindings(text, max_depth=max_json_depth)
    if static_res is not None:
        tree, bindings = static_res
        bundle = _tuple_lists_to_lists({name: val for name, val in bindings})
        mode, _schema_kind, specs, containers = discover_json_records(bundle)
        doc_pid_state = None
        doc_shift_key = shift_key_map.get((rel, "doc"), f"null|{rel}|doc") if shift_key_map is not None else rel
        doc_qi = qi_policy_map.get((rel, "doc")) if qi_policy_map is not None else None
        is_doc = (mode == "doc")
        if is_doc:
            doc_pid = pid_map.get((rel, "doc")) if pid_map is not None else None
            records.append({"file": f"sanitized/{rel}", "loc": "doc", "patient": doc_pid})
            Stats.records += 1
            Stats.linked += doc_pid is not None
            if doc_pid:
                slot = "MRN" if _record_has_mrn_role(bundle) else "PATIENT_NAME"
                doc_pid_state = {"pid": doc_pid, "slot": slot, "placed": False}
        else:
            for loc, _cpath, _item in specs:
                rec_pid = pid_map.get((rel, loc)) if pid_map is not None else None
                records.append({"file": f"sanitized/{rel}", "loc": loc, "patient": rec_pid})
                Stats.records += 1
                Stats.linked += rec_pid is not None

        # Collect bounded record names before masking for cleaning leading docstrings/comments
        header_known_names = _collect_record_names(bundle)[:200]
        state = {"generalized": False}
        cleaned_bundle = clean_json_node(
            bundle,
            shift_key=doc_shift_key,
            state=state,
            out_tokens=out_tokens,
            pid_state=doc_pid_state,
            rel=rel,
            pid_map=pid_map,
            shift_key_map=shift_key_map,
            qi_policy=doc_qi,
            qi_policy_map=qi_policy_map,
            record_containers=containers,
        )
        if is_doc and state["generalized"]:
            Stats.generalized += 1

        _mode_a_date_pat = re.compile(r"\b(\d{4}-\d{2}-\d{2}|\d{1,2}[/-]\d{1,2}[/-](?:19|20)\d{2})\b")
        out_parts: list[str] = []
        # Preserve top-level static import statements cleanly (never executed)
        for stmt in tree.body:
            if isinstance(stmt, (ast.Import, ast.ImportFrom)):
                imp_src = ast.get_source_segment(text, stmt)
                if imp_src:
                    out_parts.append(imp_src + "\n")
        # Clean leading module docstring safely
        for stmt in tree.body:
            if isinstance(stmt, ast.Expr) and isinstance(stmt.value, ast.Constant) and isinstance(stmt.value.value, str):
                doc_clean = clean_text(
                    stmt.value.value,
                    known_names=header_known_names or None,
                    out_tokens=out_tokens,
                    shift_key=doc_shift_key,
                    shift_date_fn=shift_date,
                    age_band_fn=_make_age_fn(doc_qi),
                    qi_policy=doc_qi,
                    state=state,
                )
                doc_clean = _mode_a_date_pat.sub(lambda dm: shift_date_string(dm.group(1), doc_shift_key)[0], doc_clean)
                safe_doc = doc_clean.replace('"""', "'''")
                out_parts.append(f'"""{safe_doc}"""\n')
                break
        for var_name, _orig_val in bindings:
            formatted = pprint.pformat(cleaned_bundle[var_name], width=100, sort_dicts=False)
            out_parts.append(f"{var_name} = {formatted}\n")
        cleaned_py = "\n".join(out_parts)
        try:
            ast.parse(cleaned_py)
        except SyntaxError as exc:
            raise ValueError("python_syntax_error") from exc
        Stats.py_literal_files += 1
        _lit_entities = len(specs) if not is_doc else 1
        Stats.data_entities_detected += _lit_entities
        Stats.embedded_datasets_detected += max(1, len(containers) if containers else 1)
        return cleaned_py

    try:
        py_ast = ast.parse(text)
    except SyntaxError as exc:
        raise ValueError("python_syntax_error") from exc
    id_before = Stats.identifiers
    ast_entities, ast_containers = _count_py_data_entities(py_ast)
    doc_pid = pid_map.get((rel, "doc")) if pid_map is not None else None
    doc_shift_key = shift_key_map.get((rel, "doc"), f"null|{rel}|doc") if shift_key_map is not None else rel
    doc_qi = qi_policy_map.get((rel, "doc")) if qi_policy_map is not None else None
    records.append({"file": f"sanitized/{rel}", "loc": "doc", "patient": doc_pid})
    Stats.records += 1
    Stats.linked += doc_pid is not None

    state = {"generalized": False}
    pid_state = {"pid": doc_pid, "slot": "PATIENT_NAME", "placed": False} if doc_pid else None
    age_fn = _make_age_fn(doc_qi)
    py_known_names: list[str] = []
    preserved_value_spans: list[tuple[int, int]] = []
    handled_kv_ranges: list[tuple[int, int]] = []

    def _clean_kv_scalar(key: str, raw_val, is_numeric: bool = False):
        role = classify_field(key)
        if role is None:
            return raw_val, False, False
        if role == "MEDICAL_PRESERVE":
            return raw_val, False, True
        if role in ("DOB", "DATE"):
            s_val, changed = shift_date_string(str(raw_val), doc_shift_key)
            if changed and doc_qi and doc_qi.dob_suppressed and role == "DOB":
                ym = re.search(r"\b(19\d\d|20\d\d)\b", s_val)
                s_val = ym.group(1) if ym else "[DOB]"
                Stats.qi_suppressed += 1
                state["generalized"] = True
            return (s_val if changed else "[DATE]"), True, False
        if role == "AGE":
            new_v, changed = clean_age_value(raw_val, age_fn=age_fn, qi_policy=doc_qi)
            if changed:
                state["generalized"] = True
                return (f'"{new_v}"' if is_numeric else new_v), True, False
            return raw_val, False, False
        if role == "AGE_SEX":
            new_v, changed = clean_age_sex_value(str(raw_val), age_fn=age_fn, qi_policy=doc_qi)
            if changed:
                state["generalized"] = True
                return new_v, True, False
            return raw_val, False, False
        if role == "GENDER":
            if doc_qi and doc_qi.gender_suppressed:
                Stats.qi_suppressed += 1
                state["generalized"] = True
                return "unknown", True, False
            return raw_val, False, False
        if role in ("VILLAGE", "TEHSIL", "DISTRICT", "STATE", "PIN"):
            new_v = _apply_geo_policy(str(raw_val), role, doc_qi, state)
            if new_v != raw_val:
                return (f'"{new_v}"' if is_numeric else new_v), True, False
            if role in ("VILLAGE", "TEHSIL", "DISTRICT"):
                return mask_structured_scalar(str(raw_val), role, out_tokens), True, False
            return raw_val, False, False
        if role in ("PATIENT_NAME", "RELATIVE_NAME", "PHONE", "EMAIL", "AADHAAR", "ABHA", "PAN", "INSURANCE_ID", "MRN"):
            if role in ("PATIENT_NAME", "RELATIVE_NAME") and isinstance(raw_val, str) and raw_val.strip():
                py_known_names.append(raw_val.strip())
            if doc_pid and pid_state and not pid_state["placed"] and role in ("MRN", "PATIENT_NAME"):
                _record_scalar_tokens(raw_val, out_tokens)
                Stats.identifiers += 1
                pid_state["placed"] = True
                return doc_pid, True, False
            masked = mask_structured_scalar(str(raw_val), role, out_tokens)
            return masked, True, False
        return raw_val, False, False

    out_chunks: list[str] = []
    pos = 0
    # Process string key-values and numeric key-values in positional order
    kv_matches: list[tuple[int, int, re.Match, bool]] = []
    for m in _PY_KV_STRING_RE.finditer(text):
        kv_matches.append((m.start(), m.end(), m, False))
    for m in _PY_KV_NUM_RE.finditer(text):
        kv_matches.append((m.start(), m.end(), m, True))
    kv_matches.sort(key=lambda t: t[0])

    for s_idx, e_idx, m, is_num in kv_matches:
        if s_idx < pos:
            continue
        key = m.group("k1") or m.group("k2") or ""
        raw_val = int(m.group("val")) if is_num else m.group("val")
        new_val, replaced, is_medical = _clean_kv_scalar(key, raw_val, is_numeric=is_num)
        v_start = m.start("vq") if not is_num else m.start("val")
        v_end = m.end("vq") if not is_num else m.end("val")
        if is_medical and not is_num:
            out_chunks.append(text[pos:e_idx])
            preserved_value_spans.append((v_start, v_end))
            pos = e_idx
        elif replaced:
            prefix = text[pos:m.start("val")]
            if is_num and isinstance(new_val, str) and not (new_val.startswith('"') or new_val.startswith("'")):
                rep_s = f'"{new_val}"'
            else:
                rep_s = str(new_val)
            handled_s = len("".join(out_chunks)) + len(prefix)
            if not is_num:
                out_chunks.append(prefix + rep_s + m.group("vq"))
                handled_kv_ranges.append((handled_s - 1, handled_s + len(rep_s) + 1))
                pos = e_idx
            else:
                out_chunks.append(prefix + rep_s)
                handled_kv_ranges.append((handled_s, handled_s + len(rep_s)))
                pos = e_idx
        else:
            out_chunks.append(text[pos:e_idx])
            pos = e_idx
    out_chunks.append(text[pos:])
    stage1_text = "".join(out_chunks)

    # Seed py_known_names from any labeled patient/relative names inside comments, docstrings, or source lines
    _py_pre_ev = extract_text_evidence(stage1_text, rel)
    for _pn in (_py_pre_ev.patient_names + _py_pre_ev.relative_names)[:40]:
        if _pn and _pn not in py_known_names:
            py_known_names.append(_pn)

    # Second pass over comments and string literals using pure stdlib lexical tokenize (zero execution)
    _py_date_pat = re.compile(r"\b(\d{4}-\d{2}-\d{2}|\d{1,2}[/-]\d{1,2}[/-](?:19|20)\d{2})\b")

    def _clean_body(snippet: str) -> str:
        txt = clean_text(
            snippet,
            known_names=py_known_names or None,
            out_tokens=out_tokens,
            shift_key=doc_shift_key,
            shift_date_fn=shift_date,
            age_band_fn=age_fn,
            qi_policy=doc_qi,
            state=state,
        )
        return _py_date_pat.sub(lambda dm: shift_date_string(dm.group(1), doc_shift_key)[0], txt)

    def _span_overlaps(start_off: int, end_off: int, spans: list[tuple[int, int]]) -> bool:
        return any(start_off < b and end_off > a for a, b in spans)

    try:
        line_starts = _offset_to_linecol(stage1_text)
        tokens = list(tokenize.generate_tokens(io.StringIO(stage1_text).readline))
        pieces: list[str] = []
        cursor = 0
        # Shift preserved medical string positions conservatively by skipping strings matching MEDICAL_PRESERVE keys
        skip_spans = handled_kv_ranges
        for tok in tokens:
            if tok.type not in (tokenize.COMMENT, tokenize.STRING):
                continue
            t_start = _to_char_offset(line_starts, *tok.start)
            t_end = _to_char_offset(line_starts, *tok.end)
            if t_start < cursor:
                continue
            if tok.type == tokenize.COMMENT:
                raw_comment = tok.string
                body = raw_comment[1:]
                cleaned_body = _clean_body(body)
                if cleaned_body != body:
                    pieces.append(stage1_text[cursor:t_start])
                    pieces.append("#" + cleaned_body)
                    cursor = t_end
            elif tok.type == tokenize.STRING and not _span_overlaps(t_start, t_end, skip_spans):
                # Also skip string if preceding non-whitespace is ':' for a MEDICAL_PRESERVE dict key
                before_slice = stage1_text[max(0, t_start - 80):t_start]
                med_m = re.search(r"""["']([A-Za-z_][A-Za-z0-9_ \-/]{0,60})["']\s*:\s*$""", before_slice)
                eq_m = re.search(r"""([A-Za-z_][A-Za-z0-9_]{0,60})\s*=\s*$""", before_slice)
                ctx_key = (med_m.group(1) if med_m else (eq_m.group(1) if eq_m else ""))
                if ctx_key and classify_field(ctx_key) == "MEDICAL_PRESERVE":
                    continue
                qm = _PY_STR_QUOTE_RE.match(tok.string)
                if not qm or "f" in qm.group(1).lower() or "b" in qm.group(1).lower():
                    continue
                pref, quote, inner = qm.group(1), qm.group(2), qm.group(3)
                if not inner.strip():
                    continue
                # Scrub PII embedded in Python dict keys (e.g. "Devvrath_Kulkarni_meta": ...) without harming known schema keys
                after_slice = stage1_text[t_end:min(len(stage1_text), t_end + 8)]
                is_dict_key = after_slice.lstrip().startswith(":")
                if is_dict_key:
                    if classify_field(inner) is not None:
                        continue
                    norm_key_text = inner.replace("_", " ").strip()
                    key_has_explicit_pii = any(
                        rx.search(norm_key_text)
                        for rx in (
                            re.compile(r"(?<!\d)[6-9]\d{4}[\s-]?\d{5}(?!\d)"),
                            re.compile(r"[\w.+-]+@[\w-]+\.[\w.]+"),
                            re.compile(r"\b[A-Z]{5}\d{4}[A-Z]\b"),
                        )
                    ) or any(kn.casefold() in norm_key_text.casefold() for kn in py_known_names if len(kn) >= 4)
                    if key_has_explicit_pii:
                        cleaned_k = _clean_body(norm_key_text).replace(" ", "_")
                        if cleaned_k != inner:
                            pieces.append(stage1_text[cursor:t_start])
                            pieces.append(f"{pref}{quote}{cleaned_k}{quote}")
                            cursor = t_end
                    continue
                is_raw_str = "r" in pref.lower() or len(quote) != 1
                if is_raw_str:
                    cleaned_inner = _clean_body(inner)
                else:
                    # Temporarily decode escaped \t / \n delimiters in single-line strings so word boundaries apply inside CSV/TSV literals
                    decoded_inner = re.sub(r"(?<!\\)\\t", "\t", inner)
                    decoded_inner = re.sub(r"(?<!\\)\\n", "\n", decoded_inner)
                    cleaned_decoded = _clean_body(decoded_inner)
                    cleaned_inner = cleaned_decoded.replace("\t", "\\t").replace("\n", "\\n")
                if cleaned_inner != inner:
                    cleaned_inner = cleaned_inner.replace(quote, "'" if quote == '"' else '"') if len(quote) == 1 else cleaned_inner
                    pieces.append(stage1_text[cursor:t_start])
                    pieces.append(f"{pref}{quote}{cleaned_inner}{quote}")
                    cursor = t_end
        pieces.append(stage1_text[cursor:])
        cleaned = "".join(pieces)
    except (tokenize.TokenError, IndentationError, IndexError) as exc:
        raise ValueError("python_syntax_error") from exc

    if doc_pid is not None and not (pid_state and pid_state["placed"]):
        if "[MRN]" in cleaned:
            cleaned = cleaned.replace("[MRN]", doc_pid, 1)
        elif "[NAME]" in cleaned:
            cleaned = cleaned.replace("[NAME]", doc_pid, 1)
        else:
            cleaned = f"# Patient: {doc_pid}\n{cleaned}"

    if state["generalized"]:
        Stats.generalized += 1
    try:
        ast.parse(cleaned)
    except SyntaxError as exc:
        raise ValueError("python_syntax_error") from exc
    Stats.py_source_files += 1
    py_id_delta = max(0, Stats.identifiers - id_before)
    Stats.data_entities_detected += max(1, ast_entities, py_id_delta)
    Stats.embedded_datasets_detected += max(1, ast_containers)
    return cleaned


def _compute_runtime_self_audit(san_dir: Path, files_meta: list[dict], secret_bytes: bytes, total_scrubbed: int) -> dict:
    """Post-sanitization verification across emitted artifacts (offline stdlib, zero ground-truth dependency)."""
    residual_hits = 0
    secret_str = secret_bytes.decode("utf-8", errors="ignore") if len(secret_bytes) >= 6 else ""
    secret_leaked = False
    quarantined_copied = sum(1 for e in files_meta if e.get("status") != "sanitized" and e.get("output"))
    fhir_bundles = 0
    fhir_unresolved = 0

    _audit_phone_re = re.compile(r"(?:Mob(?:ile)?|Ph(?:one)?|Tel)\s*[:.]?\s*(?:\+?91[\s-]?)?0?[6-9]\d{4}[\s-]?\d{5}\b", re.IGNORECASE)
    _audit_pan_re = re.compile(r"\b[A-Z]{5}\d{4}[A-Z]\b")
    _audit_abha_re = re.compile(r"(?<![\w.-])[\w.-]{1,64}@(?:abdm|sbx|ndhm)\b", re.IGNORECASE)

    if san_dir.is_dir():
        for p in sorted(san_dir.rglob("*")):
            if not p.is_file():
                continue
            try:
                txt = p.read_text(encoding="utf-8", errors="replace")
            except OSError:
                continue
            if secret_str and secret_str in txt:
                secret_leaked = True
            residual_hits += len(_audit_phone_re.findall(txt))
            residual_hits += len(_audit_pan_re.findall(txt))
            residual_hits += len(_audit_abha_re.findall(txt))
            if p.suffix.lower() == ".json":
                try:
                    obj = json.loads(txt)
                    if isinstance(obj, dict) and obj.get("resourceType") == "Bundle":
                        fhir_bundles += 1
                        urls = {
                            e.get("fullUrl")
                            for e in (obj.get("entry") or [])
                            if isinstance(e, dict) and e.get("fullUrl")
                        }
                        for e in (obj.get("entry") or []):
                            if isinstance(e, dict):
                                res = e.get("resource") or {}
                                ref = (res.get("subject") or {}).get("reference") if isinstance(res, dict) else None
                                if isinstance(ref, str) and ref.startswith("urn:uuid:") and ref not in urls:
                                    fhir_unresolved += 1
                except Exception:  # noqa: BLE001
                    pass

    total_audited = max(1, total_scrubbed + residual_hits)
    trap_leaks = (1 if secret_leaked else 0) + (1 if quarantined_copied > 0 else 0) + (1 if residual_hits > 0 else 0) + (1 if fhir_unresolved > 0 else 0)
    return {
        "mode": "runtime_post_sanitization_audit",
        "pii_spans_audited": total_scrubbed + residual_hits,
        "residual_pii_hits": residual_hits,
        "residual_pii_leak_pct": round(100.0 * residual_hits / total_audited, 2),
        "traps_and_secrets_checked": 4,
        "traps_and_secrets_leaked": trap_leaks,
        "raw_quarantine_copies": quarantined_copied,
        "fhir_bundles_checked": fhir_bundles,
        "fhir_unresolved_references": fhir_unresolved,
    }


def peak_rss_mb() -> float:
    try:
        import resource
        r = resource.getrusage(resource.RUSAGE_SELF).ru_maxrss
        return round(r / 1024 if sys.platform != "darwin" else r / 1048576, 1)
    except Exception:  # noqa: BLE001 - not available on every OS
        return 0.0


_SAFE_PROGRESS_CATEGORIES = frozenset({
    "billing", "clean", "discharge", "fhir", "lab", "misc",
    "notes", "opd", "prescriptions", "registration", "root",
})
_MAX_PASS1_FILE_CHARS = 262_144
_MAX_PASS1_CACHE_CHARS = 4 * 1024 * 1024
_EXPECTED_QUARANTINE_REASONS = frozenset({
    "unsupported_format", "empty_file", "undecodable_text", "unsafe_symlink",
    "JSONDecodeError", "UnicodeDecodeError", "file_too_large", "max_depth_exceeded",
    "base64_too_large", "corrupt_base64_attachment", "binary_attachment_quarantined",
    "python_syntax_error", "Error", "RecursionError",
})


def _harden_permissions(target: Path, *, is_dir: bool = False) -> None:
    """Apply restrictive POSIX permissions where supported without failing across platforms."""
    if os.name != "posix":
        return
    try:
        os.chmod(target, 0o700 if is_dir else 0o600)
    except OSError:
        pass


def _check_json_depth(node: object, max_depth: int) -> None:
    """Iteratively verify JSON nesting depth does not exceed configurable bound."""
    if max_depth <= 0:
        return
    stack: list[tuple[object, int]] = [(node, 1)]
    while stack:
        cur, depth = stack.pop()
        if depth > max_depth:
            raise ValueError("max_depth_exceeded")
        if isinstance(cur, dict):
            nd = depth + 1
            for v in cur.values():
                if isinstance(v, (dict, list)):
                    stack.append((v, nd))
        elif isinstance(cur, list):
            nd = depth + 1
            for item in cur:
                if isinstance(item, (dict, list)):
                    stack.append((item, nd))


def _safe_category_label(rel: str) -> str:
    """Return a non-identifying top-level folder label for live progress telemetry."""
    if "/" not in rel:
        return "root"
    top = rel.split("/", 1)[0].casefold()
    return top if top in _SAFE_PROGRESS_CATEGORIES else "other"


def _dir_size_bytes(root: Path) -> int:
    """Compute total byte size of regular files inside root for live telemetry."""
    total = 0
    if not root.exists():
        return 0
    for dp, _dn, fn in os.walk(root):
        for name in fn:
            try:
                total += (Path(dp) / name).stat().st_size
            except OSError:
                pass
    return total


def _process_cpu_seconds() -> float:
    try:
        import resource
        r = resource.getrusage(resource.RUSAGE_SELF)
        return float(r.ru_utime + r.ru_stime)
    except Exception:  # noqa: BLE001
        return 0.0


def _current_rss_mb(fallback_mb: float) -> float:
    statm = Path("/proc/self/statm")
    if statm.is_file():
        try:
            parts = statm.read_text(encoding="utf-8").split()
            if len(parts) >= 2:
                pages = int(parts[1])
                page_size = os.sysconf("SC_PAGE_SIZE")
                return round((pages * page_size) / 1048576, 1)
        except Exception:  # noqa: BLE001
            pass
    return fallback_mb


def _read_control_command(control_path: Path | None) -> str:
    if control_path is None or not control_path.is_file():
        return "run"
    try:
        data = json.loads(control_path.read_text(encoding="utf-8"))
        cmd = str(data.get("command", "run")).strip().lower()
        if cmd in ("run", "pause", "cancel"):
            return cmd
    except (OSError, ValueError):
        pass
    return "run"


_STAGE_TO_STATE = {
    "scanning": "SCANNING",
    "pass1_evidence": "PASS_1_EVIDENCE",
    "clustering": "CLUSTERING",
    "pass2_sanitize": "PASS_2_SANITIZE",
    "writing_outputs": "WRITING_OUTPUTS",
    "pausing": "PAUSING",
    "paused": "PAUSED",
    "resuming": "RESUMING",
    "cancelling": "CANCELLING",
    "cancelled": "CANCELLED",
    "completed": "COMPLETED",
    "failed": "FAILED",
}
_ORDERED_STAGES = ("scanning", "pass1_evidence", "clustering", "pass2_sanitize", "writing_outputs")


def _write_progress(progress_path: Path | None, payload: dict) -> None:
    """Atomically write aggregate-only progress JSON (zero PII, filenames, or secrets)."""
    if progress_path is None:
        return
    try:
        progress_path.parent.mkdir(parents=True, exist_ok=True)
        _harden_permissions(progress_path.parent, is_dir=True)
        tmp = progress_path.with_name(f"{progress_path.name}.tmp")
        tmp.write_text(json.dumps(payload, indent=2) + "\n", encoding="utf-8")
        _harden_permissions(tmp, is_dir=False)
        os.replace(tmp, progress_path)
    except OSError:
        pass


def main() -> int:
    import shutil

    ap = argparse.ArgumentParser(description="Secret Wards privacy pipeline")
    ap.add_argument("--input", required=True)
    ap.add_argument("--output", required=True)
    ap.add_argument("--progress-file", default=None, help="Optional aggregate-only JSON path for live progress telemetry")
    ap.add_argument("--control-file", default=None, help="Optional JSON control path for cooperative pause/resume/cancel")
    ap.add_argument("--run-id", default=None, help="Optional run identifier echoed in live progress telemetry")
    ap.add_argument("--field-map-file", default=None, help="Optional validated JSON file overriding unknown field-to-role mappings")
    a = ap.parse_args()

    if not SECRET:
        print("Error: RAKSHA_SECRET environment variable must be set and non-empty.", file=sys.stderr)
        return 2

    t0 = time.monotonic()
    cpu0 = _process_cpu_seconds()
    paused_total = 0.0
    n_cpus = max(1, os.cpu_count() or 1)
    Stats.reset()
    _CUSTOM_FIELD_ROLES.clear()
    _classify_field_cached.cache_clear()
    normalize_field_name.cache_clear()
    if a.field_map_file:
        try:
            fm_raw = json.loads(Path(a.field_map_file).read_text(encoding="utf-8"))
            if isinstance(fm_raw, dict):
                for raw_k, raw_role in list(fm_raw.items())[:200]:
                    if isinstance(raw_k, str) and isinstance(raw_role, str):
                        nk = normalize_field_name(raw_k)
                        rk = raw_role.strip().upper()
                        if nk and rk in _ALLOWED_CUSTOM_ROLES:
                            _CUSTOM_FIELD_ROLES[nk] = rk
        except (OSError, ValueError):
            print("Error: invalid --field-map-file.", file=sys.stderr)
            return 2
    inp, out = Path(a.input), Path(a.output)
    inp_resolved = inp.resolve()
    out_resolved = out.resolve()
    if not inp_resolved.is_dir():
        print("Error: input path does not exist or is not a directory.", file=sys.stderr)
        return 2
    if inp_resolved == out_resolved or out_resolved.is_relative_to(inp_resolved) or inp_resolved.is_relative_to(out_resolved):
        print("Error: output directory must not overlap with input directory.", file=sys.stderr)
        return 2

    max_files = max(1, int(POLICY.get("max_files", 10000)))
    max_file_bytes = max(1024, int(POLICY.get("max_file_bytes", 10 * 1024 * 1024)))
    max_json_depth = max(8, int(POLICY.get("max_json_depth", 64)))
    max_csv_field_bytes = max(1024, int(POLICY.get("max_csv_field_bytes", 2 * 1024 * 1024)))

    san = out / "sanitized"
    san.mkdir(parents=True, exist_ok=True)
    _harden_permissions(out, is_dir=True)
    _harden_permissions(san, is_dir=True)
    san_resolved = san.resolve()
    prog_arg = a.progress_file or os.environ.get("RAKSHA_PROGRESS_FILE", "")
    progress_path = Path(prog_arg).expanduser() if prog_arg else None
    ctrl_arg = a.control_file or os.environ.get("RAKSHA_CONTROL_FILE", "")
    control_path = Path(ctrl_arg).expanduser() if ctrl_arg else None
    run_id = (a.run_id or "").strip() or None
    files, records = [], []
    used_out_paths: set[str] = set()
    sys.setrecursionlimit(5000)
    csv.field_size_limit(min(sys.maxsize, max_csv_field_bytes))

    input_paths = sorted(p for p in inp.rglob("*") if p.is_file() or p.is_symlink())
    total_files = len(input_paths)
    if total_files > max_files:
        print(f"Error: input file count ({total_files}) exceeds max_files policy limit ({max_files}).", file=sys.stderr)
        return 2
    progress_history: list[dict] = []
    quarantine_breakdown: dict[str, int] = {}
    last_prog_write = 0.0
    stage_stats: dict[str, dict] = {
        s: {"status": "pending", "elapsed_seconds": 0.0} for s in _ORDERED_STAGES
    }
    stage_started_active: dict[str, float] = {}
    current_work_stage = "scanning"

    def _sync_stage_states(stage: str, active_elapsed: float) -> None:
        nonlocal current_work_stage
        if stage in _ORDERED_STAGES:
            for prev_stage in _ORDERED_STAGES:
                if prev_stage == stage:
                    break
                if stage_stats[prev_stage]["status"] in ("pending", "running", "paused"):
                    st_t = stage_started_active.get(prev_stage, active_elapsed)
                    stage_stats[prev_stage]["status"] = "completed"
                    stage_stats[prev_stage]["elapsed_seconds"] = round(max(0.0, active_elapsed - st_t), 2)
            current_work_stage = stage
            stage_started_active.setdefault(stage, active_elapsed)
            stage_stats[stage]["status"] = "running"
            stage_stats[stage]["elapsed_seconds"] = round(max(0.0, active_elapsed - stage_started_active[stage]), 2)
        elif stage == "paused":
            if current_work_stage in stage_stats:
                stage_stats[current_work_stage]["status"] = "paused"
                st_t = stage_started_active.get(current_work_stage, active_elapsed)
                stage_stats[current_work_stage]["elapsed_seconds"] = round(max(0.0, active_elapsed - st_t), 2)
        elif stage in ("cancelling", "cancelled"):
            if current_work_stage in stage_stats and stage_stats[current_work_stage]["status"] != "completed":
                stage_stats[current_work_stage]["status"] = "cancelled"
        elif stage == "completed":
            for s in _ORDERED_STAGES:
                if s not in stage_started_active:
                    stage_started_active[s] = active_elapsed
                st_t = stage_started_active[s]
                stage_stats[s]["status"] = "completed"
                stage_stats[s]["elapsed_seconds"] = round(
                    stage_stats[s]["elapsed_seconds"] if s != current_work_stage and stage_stats[s]["elapsed_seconds"] > 0 else max(0.0, active_elapsed - st_t),
                    2,
                )
        elif stage == "failed":
            if current_work_stage in stage_stats and stage_stats[current_work_stage]["status"] != "completed":
                stage_stats[current_work_stage]["status"] = "failed"

    def emit_progress(
        stage: str,
        *,
        processed_files: int,
        pass1_processed: int,
        sanitized_files: int,
        quarantined_files: int,
        error_count: int,
        records_processed: int,
        current_category: str,
        pass2_active_elapsed: float | None = None,
        paused_extra: float = 0.0,
        force: bool = False,
        error_code: str | None = None,
    ) -> None:
        nonlocal last_prog_write
        if progress_path is None:
            return
        now = time.monotonic()
        if not force and (now - last_prog_write) < 0.12:
            return
        last_prog_write = now
        wall_elapsed = max(0.0, now - t0)
        eff_paused = paused_total + paused_extra
        active_elapsed = max(0.0, wall_elapsed - eff_paused)
        elapsed = round(active_elapsed, 2)
        _sync_stage_states(stage, active_elapsed)

        fps = None
        eta = None
        if stage == "completed":
            fps = round(processed_files / active_elapsed, 2) if active_elapsed >= 0.01 and processed_files > 0 else None
            eta = 0.0 if total_files > 0 else None
        elif stage == "pass2_sanitize" and processed_files >= 5 and active_elapsed >= 0.05:
            fps = round(processed_files / active_elapsed, 2)
            rate_base = (processed_files / pass2_active_elapsed) if (pass2_active_elapsed and pass2_active_elapsed >= 0.05) else fps
            if rate_base > 0:
                eta = round(max(0.0, (total_files - processed_files) / rate_base), 1)
        elif stage == "pass1_evidence" and pass1_processed >= 10 and active_elapsed >= 0.05:
            fps = round(pass1_processed / active_elapsed, 2)

        peak_rss = peak_rss_mb()
        cur_rss = _current_rss_mb(peak_rss)
        cpu_pct = None
        if active_elapsed >= 0.05:
            cpu_used = max(0.0, _process_cpu_seconds() - cpu0)
            cpu_pct = round(min(100.0 * n_cpus, (cpu_used / active_elapsed) * 100.0), 1)

        out_bytes = _dir_size_bytes(out) if (force or stage in ("pass2_sanitize", "writing_outputs", "completed", "cancelled")) else 0
        state_name = _STAGE_TO_STATE.get(stage, stage.upper())

        snap = {
            "t": elapsed,
            "stage": stage,
            "state": state_name,
            "processed_files": processed_files,
            "pass1_processed": pass1_processed,
            "sanitized_files": sanitized_files,
            "quarantined_files": quarantined_files,
            "records_processed": records_processed,
            "files_per_sec": fps,
            "peak_rss_mb": peak_rss,
        }
        if not progress_history or progress_history[-1]["stage"] != stage or progress_history[-1]["processed_files"] != processed_files or (elapsed - progress_history[-1]["t"]) >= 0.15:
            if len(progress_history) < 200:
                progress_history.append(snap)
        _write_progress(
            progress_path,
            {
                "run_id": run_id,
                "stage": stage,
                "state": state_name,
                "active_stage": current_work_stage,
                "total_files": total_files,
                "processed_files": processed_files,
                "pass1_processed": pass1_processed,
                "sanitized_files": sanitized_files,
                "quarantined_files": quarantined_files,
                "error_count": error_count,
                "quarantine_breakdown": dict(sorted(quarantine_breakdown.items())),
                "records_processed": records_processed,
                "current_category": current_category,
                "elapsed_seconds": elapsed,
                "wall_seconds": round(wall_elapsed, 2),
                "paused_seconds": round(eff_paused, 2),
                "files_per_sec": fps,
                "eta_seconds": eta,
                "current_rss_mb": cur_rss,
                "peak_rss_mb": peak_rss,
                "cpu_percent": cpu_pct,
                "output_bytes": out_bytes,
                "stages": {k: dict(v) for k, v in stage_stats.items()},
                "error_code": error_code,
                "timestamp": round(time.time(), 3),
                "history": progress_history,
            },
        )

    def _cleanup_cancelled() -> None:
        if san.exists():
            shutil.rmtree(san, ignore_errors=True)
        for stale in (out / "report.json", out / "records.jsonl"):
            if stale.exists():
                try:
                    stale.unlink()
                except OSError:
                    pass
        try:
            cancel_marker = out / "cancelled.json"
            cancel_marker.write_text(
                json.dumps({"run_id": run_id, "status": "cancelled", "timestamp": round(time.time(), 3)}, indent=2) + "\n",
                encoding="utf-8",
            )
            _harden_permissions(cancel_marker, is_dir=False)
        except OSError:
            pass

    def _checkpoint_control(
        resume_stage: str,
        *,
        processed_files: int,
        pass1_processed: int,
        sanitized_files: int,
        quarantined_files: int,
        error_count: int,
        records_processed: int,
        current_category: str,
        pass2_active_elapsed: float | None = None,
    ) -> bool:
        """Return True if run was cancelled cooperatively; handles genuine pause/resume loop."""
        nonlocal paused_total, last_prog_write
        if control_path is None:
            return False
        cmd = _read_control_command(control_path)
        if cmd == "cancel":
            emit_progress(
                "cancelling",
                processed_files=processed_files,
                pass1_processed=pass1_processed,
                sanitized_files=sanitized_files,
                quarantined_files=quarantined_files,
                error_count=error_count,
                records_processed=records_processed,
                current_category=current_category,
                pass2_active_elapsed=pass2_active_elapsed,
                force=True,
            )
            _cleanup_cancelled()
            emit_progress(
                "cancelled",
                processed_files=processed_files,
                pass1_processed=pass1_processed,
                sanitized_files=sanitized_files,
                quarantined_files=quarantined_files,
                error_count=error_count,
                records_processed=records_processed,
                current_category=current_category,
                pass2_active_elapsed=pass2_active_elapsed,
                force=True,
            )
            return True
        if cmd == "pause":
            p_start = time.monotonic()
            last_hb = 0.0
            emit_progress(
                "paused",
                processed_files=processed_files,
                pass1_processed=pass1_processed,
                sanitized_files=sanitized_files,
                quarantined_files=quarantined_files,
                error_count=error_count,
                records_processed=records_processed,
                current_category=current_category,
                pass2_active_elapsed=pass2_active_elapsed,
                paused_extra=0.0,
                force=True,
            )
            while True:
                time.sleep(0.12)
                cmd = _read_control_command(control_path)
                now_p = time.monotonic()
                p_dur = now_p - p_start
                if cmd == "cancel":
                    paused_total += p_dur
                    emit_progress(
                        "cancelling",
                        processed_files=processed_files,
                        pass1_processed=pass1_processed,
                        sanitized_files=sanitized_files,
                        quarantined_files=quarantined_files,
                        error_count=error_count,
                        records_processed=records_processed,
                        current_category=current_category,
                        pass2_active_elapsed=pass2_active_elapsed,
                        force=True,
                    )
                    _cleanup_cancelled()
                    emit_progress(
                        "cancelled",
                        processed_files=processed_files,
                        pass1_processed=pass1_processed,
                        sanitized_files=sanitized_files,
                        quarantined_files=quarantined_files,
                        error_count=error_count,
                        records_processed=records_processed,
                        current_category=current_category,
                        pass2_active_elapsed=pass2_active_elapsed,
                        force=True,
                    )
                    return True
                if cmd != "pause":
                    paused_total += p_dur
                    emit_progress(
                        "resuming",
                        processed_files=processed_files,
                        pass1_processed=pass1_processed,
                        sanitized_files=sanitized_files,
                        quarantined_files=quarantined_files,
                        error_count=error_count,
                        records_processed=records_processed,
                        current_category=current_category,
                        pass2_active_elapsed=pass2_active_elapsed,
                        force=True,
                    )
                    last_prog_write = 0.0
                    emit_progress(
                        resume_stage,
                        processed_files=processed_files,
                        pass1_processed=pass1_processed,
                        sanitized_files=sanitized_files,
                        quarantined_files=quarantined_files,
                        error_count=error_count,
                        records_processed=records_processed,
                        current_category=current_category,
                        pass2_active_elapsed=pass2_active_elapsed,
                        force=True,
                    )
                    break
                if (now_p - last_hb) >= 0.45:
                    last_hb = now_p
                    emit_progress(
                        "paused",
                        processed_files=processed_files,
                        pass1_processed=pass1_processed,
                        sanitized_files=sanitized_files,
                        quarantined_files=quarantined_files,
                        error_count=error_count,
                        records_processed=records_processed,
                        current_category=current_category,
                        pass2_active_elapsed=pass2_active_elapsed,
                        paused_extra=p_dur,
                        force=True,
                    )
        return False

    emit_progress(
        "scanning",
        processed_files=0,
        pass1_processed=0,
        sanitized_files=0,
        quarantined_files=0,
        error_count=0,
        records_processed=0,
        current_category="root",
        force=True,
    )

    try:
        # ---- Pass 1: Read supported records and extract identity evidence in memory ----
        all_evidences = []
        pass1_meta: dict[str, dict] = {}
        pass1_texts: dict[str, str] = {}
        cached_chars = 0
        pass1_quarantined = 0
        pass1_unexpected_errors = 0
        for idx, path in enumerate(input_paths, 1):
            rel = path.relative_to(inp).as_posix()
            cat_label = _safe_category_label(rel)
            if _checkpoint_control(
                "pass1_evidence",
                processed_files=0,
                pass1_processed=idx - 1,
                sanitized_files=0,
                quarantined_files=pass1_quarantined,
                error_count=pass1_unexpected_errors,
                records_processed=len(all_evidences),
                current_category=cat_label,
            ):
                clear_linkage_caches()
                return 130
            sha = hashlib.sha256(b"").hexdigest()
            ext = path.suffix.lower()
            try:
                if path.is_symlink() or not path.resolve().is_relative_to(inp_resolved):
                    raise ValueError("unsafe_symlink")
                st = path.stat()
                if st.st_size > max_file_bytes:
                    raise ValueError("file_too_large")
                raw = path.read_bytes()
                sha = hashlib.sha256(raw).hexdigest()
                if ext not in (".csv", ".tsv", ".json", ".jsonl", ".txt", ".py"):
                    raise ValueError("unsupported_format")
                if not raw.strip():
                    raise ValueError("empty_file")
                text = decode(raw)
                if text is None:
                    raise ValueError("undecodable_text")
                if ext in (".csv", ".tsv"):
                    if text.lstrip().startswith(("{", "[")):
                        data = json.loads(text)
                        _check_json_depth(data, max_json_depth)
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
                    _check_json_depth(data, max_json_depth)
                    all_evidences.extend(extract_json_evidences(data, rel, normalize_field_name, classify_field))
                elif ext == ".jsonl":
                    jsonl_items = parse_jsonl_records(text, max_json_depth=max_json_depth)
                    all_evidences.extend(extract_jsonl_evidences(jsonl_items, rel, normalize_field_name, classify_field))
                elif ext == ".py":
                    all_evidences.extend(extract_python_evidence(text, rel, max_json_depth=max_json_depth))
                else:
                    all_evidences.append(extract_text_evidence(text, rel))
                pass1_meta[rel] = {"sha": sha, "ok": True}
                if len(text) <= _MAX_PASS1_FILE_CHARS and (cached_chars + len(text)) <= _MAX_PASS1_CACHE_CHARS:
                    pass1_texts[rel] = text
                    cached_chars += len(text)
            except (ValueError, RecursionError, UnicodeError, csv.Error, OSError) as exc:
                reason = str(exc) if isinstance(exc, ValueError) and str(exc).isidentifier() else type(exc).__name__
                pass1_meta[rel] = {"sha": sha, "ok": False, "reason": reason}
                pass1_quarantined += 1
                if reason not in _EXPECTED_QUARANTINE_REASONS:
                    pass1_unexpected_errors += 1
            if idx == 1 or idx == total_files or idx % 10 == 0:
                emit_progress(
                    "pass1_evidence",
                    processed_files=0,
                    pass1_processed=idx,
                    sanitized_files=0,
                    quarantined_files=pass1_quarantined,
                    error_count=pass1_unexpected_errors,
                    records_processed=len(all_evidences),
                    current_category=cat_label,
                    force=(idx == total_files),
                )

        if _checkpoint_control(
            "clustering",
            processed_files=0,
            pass1_processed=total_files,
            sanitized_files=0,
            quarantined_files=pass1_quarantined,
            error_count=pass1_unexpected_errors,
            records_processed=len(all_evidences),
            current_category="all",
        ):
            clear_linkage_caches()
            return 130

        emit_progress(
            "clustering",
            processed_files=0,
            pass1_processed=total_files,
            sanitized_files=0,
            quarantined_files=pass1_quarantined,
            error_count=pass1_unexpected_errors,
            records_processed=len(all_evidences),
            current_category="all",
            force=True,
        )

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
        clear_linkage_caches()

        # ---- Pass 2: Sanitize, insert pseudonyms inside records, and write outputs ----
        t_pass2 = time.monotonic()
        paused_at_pass2_start = paused_total
        p2_sanitized = 0
        p2_quarantined = 0
        p2_unexpected_errors = 0
        for idx, path in enumerate(input_paths, 1):
            rel = path.relative_to(inp).as_posix()
            cat_label = _safe_category_label(rel)
            p2_active = max(0.0, (time.monotonic() - t_pass2) - (paused_total - paused_at_pass2_start))
            if _checkpoint_control(
                "pass2_sanitize",
                processed_files=idx - 1,
                pass1_processed=total_files,
                sanitized_files=p2_sanitized,
                quarantined_files=p2_quarantined,
                error_count=p2_unexpected_errors,
                records_processed=len(records),
                current_category=cat_label,
                pass2_active_elapsed=p2_active,
            ):
                pass1_texts.clear()
                clear_linkage_caches()
                return 130

            meta = pass1_meta[rel]
            entry = {"input_sha256": meta["sha"]}
            if not meta["ok"]:
                pass1_texts.pop(rel, None)
                reason = meta["reason"]
                entry.update(output=None, status="quarantined", reason=reason)
                files.append(entry)
                p2_quarantined += 1
                quarantine_breakdown[reason] = quarantine_breakdown.get(reason, 0) + 1
                if reason not in _EXPECTED_QUARANTINE_REASONS:
                    p2_unexpected_errors += 1
                if idx == total_files or idx % 8 == 0:
                    p2_active = max(0.0, (time.monotonic() - t_pass2) - (paused_total - paused_at_pass2_start))
                    emit_progress(
                        "pass2_sanitize",
                        processed_files=idx,
                        pass1_processed=total_files,
                        sanitized_files=p2_sanitized,
                        quarantined_files=p2_quarantined,
                        error_count=p2_unexpected_errors,
                        records_processed=len(records),
                        current_category=cat_label,
                        pass2_active_elapsed=p2_active,
                        force=(idx == total_files),
                    )
                continue

            ext = path.suffix.lower()
            try:
                text = pass1_texts.pop(rel, None)
                if text is None:
                    if path.stat().st_size > max_file_bytes:
                        raise ValueError("file_too_large")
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
                            max_json_depth=max_json_depth,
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
                        max_json_depth=max_json_depth,
                    )
                elif ext == ".jsonl":
                    result = process_jsonl(
                        text, rel, file_records, out_tokens=file_tokens,
                        pid_map=pid_map, shift_key_map=shift_key_map, qi_policy_map=qi_policy_map,
                        max_json_depth=max_json_depth,
                    )
                elif ext == ".py":
                    result = process_python(
                        text, rel, file_records, out_tokens=file_tokens,
                        pid_map=pid_map, shift_key_map=shift_key_map, qi_policy_map=qi_policy_map,
                        max_json_depth=max_json_depth,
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
                _harden_permissions(dest.parent, is_dir=True)
                dest.write_text(result, encoding="utf-8", newline="")
                _harden_permissions(dest, is_dir=False)
                records.extend(file_records)
                entry.update(output=f"sanitized/{out_rel}", status="sanitized")
                p2_sanitized += 1
            except (ValueError, RecursionError, UnicodeError, csv.Error, OSError) as exc:
                # Fail safe: never copy what we could not clean. The reason holds no file content.
                reason = str(exc) if isinstance(exc, ValueError) and str(exc).isidentifier() else type(exc).__name__
                entry.update(output=None, status="quarantined", reason=reason)
                p2_quarantined += 1
                quarantine_breakdown[reason] = quarantine_breakdown.get(reason, 0) + 1
                if reason not in _EXPECTED_QUARANTINE_REASONS:
                    p2_unexpected_errors += 1
            files.append(entry)
            if idx == 1 or idx == total_files or idx % 8 == 0:
                p2_active = max(0.0, (time.monotonic() - t_pass2) - (paused_total - paused_at_pass2_start))
                emit_progress(
                    "pass2_sanitize",
                    processed_files=idx,
                    pass1_processed=total_files,
                    sanitized_files=p2_sanitized,
                    quarantined_files=p2_quarantined,
                    error_count=p2_unexpected_errors,
                    records_processed=len(records),
                    current_category=cat_label,
                    pass2_active_elapsed=p2_active,
                    force=(idx == total_files),
                )

        pass1_texts.clear()
        p2_active = max(0.0, (time.monotonic() - t_pass2) - (paused_total - paused_at_pass2_start))
        emit_progress(
            "writing_outputs",
            processed_files=total_files,
            pass1_processed=total_files,
            sanitized_files=p2_sanitized,
            quarantined_files=p2_quarantined,
            error_count=p2_unexpected_errors,
            records_processed=len(records),
            current_category="reports",
            pass2_active_elapsed=p2_active,
            force=True,
        )

        # Records whose file ended up quarantined must not be listed
        exported = {e["output"] for e in files if e["output"]}
        records = [r for r in records if r["file"] in exported]

        rec_path = out / "records.jsonl"
        with open(rec_path, "w", encoding="utf-8") as f:
            for r in records:
                f.write(json.dumps(r, ensure_ascii=False, sort_keys=True) + "\n")
        _harden_permissions(rec_path, is_dir=False)

        n_san = sum(e["status"] == "sanitized" for e in files)
        n_quar = len(files) - n_san
        self_audit = _compute_runtime_self_audit(out / "sanitized", files, SECRET, Stats.identifiers)
        privacy_audit["suppressed_qi_count"] = Stats.qi_suppressed
        privacy_audit["records_generalized"] = Stats.generalized
        privacy_audit["secret_strength"] = "strong" if len(SECRET) >= 16 else "short_key"
        report = {
            "schema": "raksha-report/1",
            "files": files,
            "counts": {
                "files_total": len(files), "files_sanitized": n_san, "files_quarantined": n_quar,
                "records_processed": len(records), "identifiers_detected": Stats.identifiers,
                "records_linked": sum(r["patient"] is not None for r in records),
                "records_generalized": Stats.generalized, "records_suppressed": Stats.suppressed,
                "records_quarantined": 0,
            },
            "ingestion_summary": {
                "structured_fields_cleaned": Stats.structured_fields_cleaned,
                "heuristic_fields_matched": Stats.heuristic_fields_matched,
                "unknown_text_fields_scanned": Stats.unknown_text_fields_scanned,
                "custom_field_mappings_applied": len(_CUSTOM_FIELD_ROLES),
                "py_literal_files": Stats.py_literal_files,
                "py_source_inspected_files": Stats.py_source_files,
                "data_entities_detected": max(len(records), Stats.data_entities_detected),
                "embedded_datasets_detected": Stats.embedded_datasets_detected,
                "py_execution_permitted": False,
            },
            "privacy_audit": privacy_audit,
            "self_audit": self_audit,
            "timing": {"seconds": round(max(0.0, (time.monotonic() - t0) - paused_total), 2)},
            "resources": {"peak_rss_mb": peak_rss_mb()},
        }
        rep_path = out / "report.json"
        rep_path.write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")
        _harden_permissions(rep_path, is_dir=False)
        emit_progress(
            "completed",
            processed_files=len(files),
            pass1_processed=total_files,
            sanitized_files=n_san,
            quarantined_files=n_quar,
            error_count=p2_unexpected_errors,
            records_processed=len(records),
            current_category="completed",
            pass2_active_elapsed=p2_active,
            force=True,
        )
        _CUSTOM_FIELD_ROLES.clear()
        normalize_field_name.cache_clear()
        _classify_field_cached.cache_clear()
        # Only counts go to stdout: stdout and stderr are scanned for PII.
        print(f"files {len(files)} sanitized {n_san} quarantined {len(files) - n_san} records {len(records)}")
        return 0
    except Exception as exc:  # noqa: BLE001
        emit_progress(
            "failed",
            processed_files=len(files),
            pass1_processed=len(pass1_meta) if "pass1_meta" in locals() else 0,
            sanitized_files=p2_sanitized if "p2_sanitized" in locals() else 0,
            quarantined_files=p2_quarantined if "p2_quarantined" in locals() else 0,
            error_count=(p2_unexpected_errors if "p2_unexpected_errors" in locals() else 0) + 1,
            records_processed=len(records),
            current_category="failed",
            force=True,
            error_code=type(exc).__name__,
        )
        clear_linkage_caches()
        print(f"Error: pipeline failed ({type(exc).__name__})", file=sys.stderr)
        return 1


if __name__ == "__main__":
    sys.exit(main())
