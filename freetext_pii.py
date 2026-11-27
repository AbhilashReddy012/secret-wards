"""Stage 2: Multilingual free-text PII detection and meaning-trap protection.

Handles Latin, Devanagari, and Hinglish clinical text offline with standard-library
deterministic rules:
  * protects doctors, medical eponyms, C/O complaints, K/C/O & H/O history,
    hospital wards/beds, medications/doses, vitals, and lab values;
  * normalizes Indic/Devanagari digits on a 1:1 shadow string so digit identifiers,
    dates, and ages match uniformly;
  * applies policy age_band() and shift_date() to free-text ages and dates;
  * propagates labeled/contextual names locally within the same document/record
    (catching unseen names and canaries without hardcoding any identities).
"""
from __future__ import annotations

import bisect
import datetime as dt
import re
import unicodedata
from functools import lru_cache
from typing import Callable

from hidden_pii import build_detection_shadow

# --------------------------------------------------------------------------- Constants & Regexes
_NON_NAME_WORDS = frozenset({
    "patient", "mareez", "rogi", "doctor", "dr", "prof", "consultant", "sir", "madam",
    "hospital", "clinic", "ward", "bed", "room", "medicine", "medications", "tab", "cap",
    "inj", "syr", "sachet", "inh", "rx", "advice", "adv", "review", "report",
    "diagnosis", "history", "course", "presenting", "complaints", "vitals", "bp", "pulse",
    "temp", "spo2", "rbs", "hba1c", "haemoglobin", "the", "a", "an", "this", "that",
    "abhi", "theek", "raat", "subah", "aaj", "kal", "next", "morning", "evening",
    "मरीज़", "मरीज", "रोगी", "बच्चे", "व्यक्ति", "महिला", "पुरुष", "डॉक्टर", "अस्पताल",
    "दवा", "वार्ड", "बेड", "तारीख", "उम्र", "आयु", "नाम", "पता", "ग्राम", "निदान",
})

# Tokens too generic to propagate alone (still propagated as part of full multi-word names).
_GENERIC_SINGLE_NAME_TOKENS = frozenset({
    "devi", "kumar", "kumari", "singh", "bano", "begum", "khatoon", "khatun",
    "bai", "lal", "ram", "prasad", "sharma", "verma", "yadav", "patel",
    "khan", "ahmed", "ali", "md", "mohd", "mohammad", "sri", "smt",
    "synthetic", "fictional", "sample", "demo", "test", "case", "subject",
    "record", "relative", "guardian", "contact", "person", "patient",
    "देवी", "कुमार", "कुमारी", "सिंह", "बानो", "बेगम", "खातून", "लाल", "राम",
    "प्रसाद", "शर्मा", "वर्मा", "यादव", "पटेल", "खान", "अहमद", "अली", "मोहम्मद",
    "काल्पनिक", "नमूना", "परीक्षण", "डेमो", "मरीज", "रोगी", "व्यक्ति",
})

_MONTH_MAP = {
    "january": 1, "jan": 1, "february": 2, "feb": 2, "march": 3, "mar": 3,
    "april": 4, "apr": 4, "may": 5, "june": 6, "jun": 6, "july": 7, "jul": 7,
    "august": 8, "aug": 8, "september": 9, "sep": 9, "sept": 9,
    "october": 10, "oct": 10, "november": 11, "nov": 11, "december": 12, "dec": 12,
}

# Protected medical/provider patterns (never redacted as PII).
_PROTECTED_PATTERNS = [
    # Doctors & consultants (Latin & Devanagari)
    re.compile(r"\b(?:Dr\.?|Doctor|Prof\.?)\s+[A-Z][a-zA-Z.'-]*(?:\s+[A-Z][a-zA-Z.'-]*){0,3}"),
    re.compile(r"डॉ\.?\s*[\u0900-\u097F]+(?:\s+[\u0900-\u097F]+){0,2}"),
    re.compile(r"\bConsultant\s*:\s*[^\n]+", re.IGNORECASE),
    re.compile(r"\bDr\s+ne\s+bola\b", re.IGNORECASE),
    # Medical history: K/C/O and H/O are always clinical history, never Care-Of names
    re.compile(r"\b(?:K/C/O|H/O)\s*:?\s*[^\n.;]+", re.IGNORECASE),
    # Medical complaint: C/O followed by clinical symptom words (case-insensitive) or any lowercase word
    re.compile(
        r"\bC/O\s*:?\s*(?=(?:fever|pain|cough|cold|headache|giddiness|vomiting|nausea|"
        r"diarrhoea|diarrhea|loose|weakness|generalised|generalized|malaise|fatigue|"
        r"anorexia|insomnia|palpitations|rigors|chills|body|breathlessness|chest|"
        r"abdomen|abdominal|burning|swelling|dysuria|rash|itching|joint|back|throat|"
        r"sore|shortness|dizziness|lethargy|loss|decreased|high|low|bukhar|dard|"
        r"ulti|khansi|chakkar|kamzori|saans|pet)\b)[^\n.;]+",
        re.IGNORECASE,
    ),
    re.compile(r"\b[Cc]/[Oo]\s*:?\s*(?=[a-z]{3,}\b)[^\n.;]+"),
    # Medical eponyms (e.g., Parkinson's disease, Addison's disease crisis)
    re.compile(
        r"\b[A-Z][a-zA-Z'’.-]{2,}(?:'s|’s)?\s+(?:disease|syndrome|lymphoma|palsy|"
        r"crisis|triad|sign|phenomenon|neuropathy|dystrophy|anemia|anaemia)\b"
    ),
    # ASHA community health worker mentions
    re.compile(r"\bASHA\s+(?:workers?|didi|sister|behen|karyakarta)\b", re.IGNORECASE),
    # Prescription lines starting with "1. Tab/Cap/Inj/..."
    re.compile(r"^\s*\d+\.\s+(?:Tab|Cap|Inj|Syr|Sachet|Inh|Drop|Oint|Gel|Cream|Susp)\b[^\n]+", re.MULTILINE | re.IGNORECASE),
    re.compile(r"^\s*Medicine\s*:\s*[^\n]+", re.MULTILINE | re.IGNORECASE),
    # Clinical measurement phrases (avoid capturing preceding person name)
    re.compile(
        r"\b(?:BP|Pulse|Temp|SpO2|RBS|HbA1c|Haemoglobin|Random Blood Sugar|"
        r"Serum Creatinine|Serum Sodium|Platelet Count|Total WBC Count|TSH)\s*"
        r"(?:\([^)]+\))?\s*:?\s*\d[\d./\s-]*(?:mmHg|/min|%|mg/dL|g/dL|mmol/L|/uL|mIU/L|F\b|C\b)?",
        re.IGNORECASE,
    ),
    # FHIR / standard UUID URNs must never be corrupted by PIN or phone regexes
    re.compile(r"\burn:uuid:[0-9a-fA-F-]+\b"),
]

_HOSPITAL_WARD_LINE_RE = re.compile(
    r"(?:Ward/Bed\s*:\s*[^\n]+|\bWard\s*:?\s*\d+(?:\s*\([^)]+\))?|\bBed\s*:?\s*\d+)",
    re.IGNORECASE,
)
_ADDRESS_CONTEXT_RE = re.compile(r"(?:Address|पता|H\.?\s*No|House|Makan|मकान|C/O)", re.IGNORECASE)

# Labeled fields in clinical notes / discharge summaries / prescriptions
_PATIENT_LABEL_RE = re.compile(
    r"(?:^|(?<=[\s,;|(#]))"
    r"(?:Patient(?:\s*Name)?|Pt\.?(?:\s*Name)?|Full\s*Name|मरीज़\s*का\s*नाम|मरीज\s*का\s*नाम|रोगी\s*का\s*नाम|(?<!का\s)नाम|(?<!Father's\s)(?<!Mother's\s)(?<!Relative\s)(?<!Guardian\s)(?<!Husband's\s)(?<!Wife's\s)Name)\s*:\s*"
    r"([^\n,;|]+?)"
    r"(?=\s{2,}(?:[A-Z\u0900-\u097F][^:\n]{0,28}:)|\s+\b(?:Age(?:/Sex)?|Sex|Gender|UHID|Reg\.?\s*No|IPD|Mob(?:ile)?|Ph(?:one)?|DOB|Date|आयु|उम्र|पंजीकरण)\b|\s+(?:\+?91[\s-]?)?[6-9]\d{4}[\s-]?\d{5}\b|[,;\n|]|$)",
    re.IGNORECASE,
)
_RELATIVE_LABEL_RE = re.compile(
    r"(?:(?:Father(?:'s)?|Mother(?:'s)?|Husband(?:'s)?|Wife(?:'s)?|Spouse|Guardian|Relative)\s*Name|"
    r"(?:पिता|माता|पति|पत्नी|अभिभावक|परिजन)\s*का\s*नाम|Attendant|Guardian|Next\s*of\s*Kin|परिचारक)\s*:\s*"
    r"([^\n,;(|]+?)"
    r"(?=\s{2,}(?:[A-Z\u0900-\u097F][^:\n]{0,28}:)|\s*\b(?:Mob(?:ile)?|Ph(?:one)?|Tel)\b|[,;(\n|]|$)",
    re.IGNORECASE,
)
_INLINE_REL_RE = re.compile(
    r"(?<![A-Za-z/])([SDW]/[Oo])\s+([^\n\t,();|]{2,45}?)"
    r"(?=\s*(?:[\t,();\n|]|$|\b(?:Mob(?:ile)?|Ph(?:one)?|Tel|Ward|House|H\.?\s*No|Makan|Address|Vill|Gram|Tehsil|Distt)\b))",
    re.IGNORECASE,
)
_CARE_OF_REL_RE = re.compile(
    r"(?<![A-Za-z/])([Cc]/[Oo])\s+([A-Z\u0900-\u097F][^\n,();|]{1,45}?)"
    r"(?=\s*(?:[,();\n|]|$|\b(?:Ward|House|H\.?\s*No|Makan|Vill|Gram|Tehsil|Distt)\b))"
)
_MRN_LABEL_RE = re.compile(
    r"(?:UHID|MRN|Reg\.?\s*No\.?|Registration\s*No\.?|IPD\s*No\.?|OPD\s*No\.?|पंजीकरण\s*सं\.?|आईपीडी\s*सं\.?)\s*:\s*(\S+)",
    re.IGNORECASE,
)
_ID_LABEL_RE = re.compile(
    r"\b(ABHA\s*(?:No\.?|Number|ID)?|Aadhaar\s*(?:No\.?|Number)?|Aadhar\s*(?:No\.?|Number)?|PAN)\s*:\s*"
    r"([A-Za-z0-9Xx* /-]{4,30}?)(?=\s{2,}|\n|,|;|$)",
    re.IGNORECASE,
)
_ADDRESS_LINE_RE = re.compile(r"(?:Address(?:\s*\([^)]*\))?|पता)\s*:\s*([^\n]+)", re.IGNORECASE)
_VILLAGE_LABEL_RE = re.compile(r"(?:Village|Vill\.?|ग्राम|गाँव)\s*:\s*([^\n,;]+)", re.IGNORECASE)
_LOCALITY_LABEL_RE = re.compile(r"(?:Mohalla|Locality|मोहल्ला)\s*:\s*([^\n,;]+)", re.IGNORECASE)

_AGE_LABEL_RE = re.compile(
    r"\b(?:Age/Sex|Age|आयु|उम्र)\s*:\s*(\d{1,3})\s*(?:(?:Yrs?|Years?|Y|वर्ष|साल)(?:\s*/\s*[A-Za-z\u0900-\u097F]+)?|/\s*[A-Za-z\u0900-\u097F]+)?",
    re.IGNORECASE,
)
_INLINE_AGE_SEX_RE = re.compile(r"\b(\d{1,3})\s*(Yrs?\s*/\s*[MFmf]|Y\s*/\s*[MFmf])\b")
_DOB_LABEL_RE = re.compile(r"(?:DOB|Date\s+of\s+Birth|Birth\s*Date|जन्म\s*तिथि)\s*:\s*([^\s,\n]+)", re.IGNORECASE)
_DATE_LABEL_RE = re.compile(
    r"(?:Date\s+of\s+Admission|Date\s+of\s+Discharge|Date|Visit|भर्ती\s*की\s*तारीख|छुट्टी\s*की\s*तारीख|तारीख)\s*:\s*"
    r"((?:\d{4}-\d{2}-\d{2}|\d{1,2}[./-]\d{1,2}[./-]\d{4}|\d{1,2}\s+(?:January|February|March|April|May|June|July|August|September|October|November|December)(?:\s+\d{4})?|[^\s.,;)|\]\n]+))",
    re.IGNORECASE,
)
_NURSING_DATE_PREFIX_RE = re.compile(r"(?m)^\s*(\d{1,2}[./-]\d{1,2}[./-]\d{4})\b")
_WHATSAPP_DATE_RE = re.compile(r"\[(\d{1,2}/\d{1,2}/\d{2}),")
_DAY_MONTH_RE = re.compile(
    r"\b(\d{1,2})\s+(January|February|March|April|May|June|July|August|September|October|November|December)\b",
    re.IGNORECASE,
)
_ANY_NUMERIC_DATE_RE = re.compile(r"\b(\d{1,2})([./-])(\d{1,2})\2(\d{4})\b")

# Direct identifier patterns (run on digit-normalized shadow string)
_EMAIL_RE = re.compile(r"(?<![\w.+-])[\w.+-]{1,64}@[\w-]{1,63}\.[\w.]{1,63}")
_ABHA_14_RE = re.compile(r"(?<!\d)\d{2}[\s-]?\d{4}[\s-]?\d{4}[\s-]?\d{4}(?!\d)")
_ABHA_ADDR_RE = re.compile(r"(?<![\w.-])[\w.-]{1,64}@(?:abdm|sbx|ndhm)\b", re.IGNORECASE)
_AADHAAR_12_RE = re.compile(r"(?<!\d)\d{4}[\s-]?\d{4}[\s-]?\d{4}(?!\d)")
_AADHAAR_MASKED_RE = re.compile(r"\b[Xx*]{4}[\s-]?[Xx*]{4}[\s-]?\d{4}\b")
_PAN_RE = re.compile(r"\b[A-Z]{5}\d{4}[A-Z]\b")
_INSURANCE_RE = re.compile(r"\b(?:PMJAY[-/][A-Z]{2}[-/]\d{6,14}|POL[-/]\d{2,}[-/]\d{4,})\b")
_MRN_RE = re.compile(
    r"\b(?:UHID|MRN|JJH|SNJ|DHH\d*|IPD|IP|ADM|REG)(?:(?:[-/][A-Z]{2,5})?[-/](?:\d{2,4}[-/])*\d{3,}|\d{5,})\b"
)
_LABELED_PHONE_RE = re.compile(
    r"(?:Mob(?:ile)?|Ph(?:one)?|Tel(?:ephone)?|Call(?:\s+karo)?|मोबाइल|फ़ोन)\s*[:.]?\s*"
    r"((?:\+?91[\s-]?)?0?[6-9]\d{2,4}[\s-]?\d{3,5}(?:[\s-]?\d{3,4})?|\+\d{1,3}[-.\s]?(?:\(\d{3}\)|\d{3})[-.\s]?\d{3}[-.\s]?\d{4})",
    re.IGNORECASE,
)
_PHONE_RE = re.compile(r"(?<![A-Za-z0-9])(?:\+?91[\s-]?)?0?[6-9]\d{4}[\s-]?\d{5}(?![A-Za-z0-9])")
_INTL_PHONE_RE = re.compile(r"(?<!\d)\+\d{1,3}[-.\s](?:\(\d{3}\)|\d{3})[-.\s]\d{3}[-.\s]\d{4}(?!\d)")

# Inline address / location fragments
_HOUSE_INLINE_RE = re.compile(
    r"(?:\bMakan\s*No\.?|\bH\.?\s*No\.?|\bHouse(?:\s*No\.?)?|मकान\s*नं\.?)\s*\d+[A-Za-z0-9/-]*",
    re.IGNORECASE,
)
_MOHALLA_INLINE_RE = re.compile(r"(?:\bMohalla|मोहल्ला)\s+[^\n,;।-]+", re.IGNORECASE)
_VILLAGE_INLINE_RE = re.compile(r"(?:\bVill\.?|\bVillage|\bGram|ग्राम|गाँव)\s+[^\n,;।-]+", re.IGNORECASE)
_LANDMARK_INLINE_RE = re.compile(
    r"(?:\b(?:near|opp\.?|opposite)\s+[A-Z][^\n,;]+|"
    r"[\u0900-\u097F]+(?:\s+[\u0900-\u097F]+){0,4}\s+के\s+(?:पास|पीछे|सामने))",
    re.IGNORECASE,
)
_PIN_INLINE_RE = re.compile(r"(?<=[-\s,])([1-8]\d{5})(?![A-Za-z0-9])(?!\s*(?:/uL|/mm|cells|mg))")

# Contextual person-name patterns in free text (Latin, Devanagari, Hinglish)
_WHATSAPP_HEADER_RE = re.compile(
    r"\[\d{1,2}/\d{1,2}/\d{2,4},\s*\d{1,2}:\d{2}\s*(?:am|pm)\]\s*([^:\n]{2,40}?):",
    re.IGNORECASE,
)
_REPORT_OF_RE = re.compile(r"\bReport\s+of\s+([^\n\d]{2,40}?)(?=\s{2,}|\s+\d|\n|$)", re.IGNORECASE)
_HINGLISH_HONORIFIC_RE = re.compile(
    r"\b([A-Z][a-zA-Z]{1,25}(?:\s+[A-Z][a-zA-Z]{1,25})?)\s+"
    r"(?i:ji|sahab|saheb|sahib|behenji|bahanji|bhaiya|bhayya|bhai|didi|amma|mama|chacha|kaka|babu|bua|mausi|uncle|aunty)\b"
)
_DEVA_HONORIFIC_RE = re.compile(
    r"([\u0900-\u097F]{2,20}(?:\s+[\u0900-\u097F]{2,20})?)\s+"
    r"(?:जी|साहब|भाई|बहनजी|दीदी|अम्मा|मामा|चाचा|बाबू)(?=[\s,।!?]|$)"
)
_DEVA_TITLE_RE = re.compile(r"(?:श्री|श्रीमती|सुश्री)\s+([\u0900-\u097F]{2,20}(?:\s+[\u0900-\u097F]{2,20})?)")
_HINGLISH_POSTPOS_RE = re.compile(
    r"\b([A-Z][a-zA-Z]{2,25}(?:\s+[A-Z][a-zA-Z]{2,25})?)\s+"
    r"(?=(?:ka|ki|ke|ko)\s+(?:BP|bp|sugar|condition|tabiyat|bukhar|fever|pulse|temp|spo2|weight|report)\b)"
)
_DEVA_SENTENCE_SUBJ_RE = re.compile(
    r"(?:^|\n)\s*([\u0900-\u097F]{2,20}(?:\s+[\u0900-\u097F]{2,20}){0,2})\s+(?=को\s+\d+\s+दिन\s+से)"
)
_NURSING_KCO_NAME_RE = re.compile(
    r"\d{1,2}:\d{2}\s*-\s*(?!Patient\b|Dr\.?)([A-Z][^\n-]{1,40}?)(?=\s*-\s*(?:K/C/O|H/O|C/O)\b)"
)
_VISITOR_ATTENDANT_RE = re.compile(
    r"\d{1,2}:\d{2}\s*-\s*(?!Dr\.?)([A-Z][^\n(]{1,40}?)(?=\s*\(\s*attendant\b)",
    re.IGNORECASE,
)
_NOTE_WO_SO_RE = re.compile(
    r"(?:^|\n)\s*([A-Z][a-zA-Z]{1,25}(?:\s+[A-Z][a-zA-Z]{1,25})?)(?=\s*,\s*(?:S/o|D/o|W/o)\b)",
    re.IGNORECASE,
)
_FROM_ATTENDANT_RE = re.compile(
    r"\bfrom\s+([A-Z][a-zA-Z]{1,25}(?:\s+[A-Z][a-zA-Z]{1,25})?)(?=(?:'s|’s)\s+attendant\b)"
)
_CALLED_BY_RE = re.compile(
    r"\b(?:called|brought|accompanied)\s+by\s+(?!Dr\.?)([A-Z][a-zA-Z]{1,25}(?:\s+[A-Z][a-zA-Z]{1,25}){0,2})"
)
_DOC_FOR_NAME_RE = re.compile(
    r"\b(?:note|summary|report|letter|prescription)\s+for\s+(?!Dr\.?|the\b|a\b|an\b)([A-Z][a-zA-Z]{1,25}(?:\s+[A-Z][a-zA-Z]{1,25}){0,2})"
)
_REFERRAL_NAME_RE = re.compile(
    r"\bReferral\s*:\s*(?!Dr\.?)([A-Z\u0900-\u097F][^\n(,;|]{1,45}?)(?=\s*\(|\s*,|\s*;|\s*$)"
)
_WITNESSED_BY_RE = re.compile(
    r"\b(?:witnessed|signed|attested|verified)\s+by\s+(?!Dr\.?|the\b|a\b|an\b)"
    r"([A-Z\u0900-\u097F][a-zA-Z\u0900-\u097F.'-]{1,25}(?:\s+[A-Z\u0900-\u097F][a-zA-Z\u0900-\u097F.'-]{1,25}){0,3})"
)

_TEHSIL_DIST_SPLIT_RE = re.compile(r"\b(Tehsil|Distt\.?|District)\b|(तहसील|जिला)", re.IGNORECASE)
_HAS_DIGIT_RE = re.compile(r"\d")
_TOK_SPLIT_RE = re.compile(r"[^A-Za-z0-9\u0900-\u097F]+")


def shadow_ascii_digits(text: str) -> str:
    """Return a same-length string with Unicode decimal digits mapped to ASCII '0'-'9'."""
    out = []
    changed = False
    for ch in text:
        if "0" <= ch <= "9":
            out.append(ch)
        else:
            d = unicodedata.digit(ch, -1)
            if d != -1:
                out.append(str(d))
                changed = True
            else:
                out.append(ch)
    return "".join(out) if changed else text


def _merge_spans(spans: list[tuple[int, int]]) -> list[tuple[int, int]]:
    if not spans:
        return []
    spans.sort()
    merged = [spans[0]]
    for s, e in spans[1:]:
        ps, pe = merged[-1]
        if s <= pe:
            merged[-1] = (ps, max(pe, e))
        else:
            merged.append((s, e))
    return merged


def _overlaps(s: int, e: int, spans: list[tuple[int, int]]) -> bool:
    for ps, pe in spans:
        if pe <= s:
            continue
        if ps >= e:
            break
        return True
    return False


def find_protected_spans(text: str, shadow: str) -> list[tuple[int, int]]:
    """Find spans of doctors, medical eponyms, complaints, history, drugs, and labs to preserve."""
    spans: list[tuple[int, int]] = []
    for rx in _PROTECTED_PATTERNS:
        for m in rx.finditer(shadow):
            spans.append((m.start(), m.end()))
    for m in _HOSPITAL_WARD_LINE_RE.finditer(shadow):
        line_start = shadow.rfind("\n", 0, m.start()) + 1
        prefix = shadow[line_start:m.start()]
        if not _ADDRESS_CONTEXT_RE.search(prefix):
            spans.append((m.start(), m.end()))
    return _merge_spans(spans)


def _infer_doc_mdy(shadow: str) -> bool:
    saw_first_gt_12 = False
    saw_second_gt_12 = False
    for m in _ANY_NUMERIC_DATE_RE.finditer(shadow):
        a, b = int(m.group(1)), int(m.group(3))
        if a > 12:
            saw_first_gt_12 = True
        if b > 12:
            saw_second_gt_12 = True
    return saw_second_gt_12 and not saw_first_gt_12


_LEADING_DATE_SPAN_RE = re.compile(
    r"^(?:\d{4}-\d{2}-\d{2}|\d{1,2}[./-]\d{1,2}[./-]\d{4}|\d{1,2}\s+"
    r"(?:January|February|March|April|May|June|July|August|September|October|November|December))"
    r"(?=$|[\s.,;)|\]])",
    re.IGNORECASE,
)


def _leading_date_token(raw: str) -> tuple[int, int] | None:
    """Return (start, end) offsets of a leading date token inside raw, keeping trailing punctuation/text."""
    lstripped = raw.lstrip()
    lead_ws = len(raw) - len(lstripped)
    m = _LEADING_DATE_SPAN_RE.match(shadow_ascii_digits(lstripped))
    if not m:
        return None
    return lead_ws, lead_ws + m.end()


def _shift_any_date_in_text(
    raw: str,
    shift_key: str,
    prefer_mdy: bool,
    shift_date_fn: Callable[[dt.date, str], dt.date],
) -> tuple[str, bool]:
    """Shift YYYY-MM-DD, DD/MM/YYYY, MM/DD/YYYY, DD-MM-YYYY, or DD.MM.YYYY inside a value."""
    s = shadow_ascii_digits(raw.strip())
    # ISO YYYY-MM-DD
    m = re.match(r"^(\d{4})-(\d{2})-(\d{2})$", s)
    if m:
        try:
            d = dt.date(int(m.group(1)), int(m.group(2)), int(m.group(3)))
            return shift_date_fn(d, shift_key).isoformat(), True
        except ValueError:
            return raw, False

    m = _ANY_NUMERIC_DATE_RE.match(s)
    if m:
        a, sep, b, year = int(m.group(1)), m.group(2), int(m.group(3)), int(m.group(4))
        use_mdy = prefer_mdy
        if a > 12 and b <= 12:
            use_mdy = False
        elif b > 12 and a <= 12:
            use_mdy = True
        try:
            d = dt.date(year, a, b) if use_mdy else dt.date(year, b, a)
            sd = shift_date_fn(d, shift_key)
            return (
                f"{sd.month:02d}{sep}{sd.day:02d}{sep}{sd.year:04d}" if use_mdy
                else f"{sd.day:02d}{sep}{sd.month:02d}{sep}{sd.year:04d}"
            ), True
        except ValueError:
            try:
                d = dt.date(year, b, a) if use_mdy else dt.date(year, a, b)
                sd = shift_date_fn(d, shift_key)
                return (
                    f"{sd.day:02d}{sep}{sd.month:02d}{sep}{sd.year:04d}" if use_mdy
                    else f"{sd.month:02d}{sep}{sd.day:02d}{sep}{sd.year:04d}"
                ), True
            except ValueError:
                return raw, False

    # Day Month (e.g. "5 September")
    m = _DAY_MONTH_RE.match(s)
    if m:
        day = int(m.group(1))
        month_name = m.group(2)
        month = _MONTH_MAP.get(month_name.casefold())
        if month:
            try:
                d = dt.date(2026, month, day)
                sd = shift_date_fn(d, shift_key)
                return f"{sd.day} {sd.strftime('%B')}", True
            except ValueError:
                return raw, False

    return raw, False


def _clean_address_body(
    body: str,
    *,
    geo_tier: int = 0,
    broader_region: str = "[DISTRICT]",
    on_qi_suppressed: Callable[[int], None] | None = None,
) -> tuple[str, bool]:
    """Redact house/mohalla/landmark/village/PIN in an Address line, applying k-anon geo tier."""
    out = body
    gen = False
    # Replace trailing or inline 6-digit PIN
    out = re.sub(r"-\s*[1-8]\d{5}\b", "- [PIN]", shadow_ascii_digits(out))
    # Preserve Tehsil / District suffix if present (subject to Stage 5 geo_tier)
    split_m = _TEHSIL_DIST_SPLIT_RE.search(out)
    if split_m:
        prefix = out[: split_m.start()].strip(" ,")
        suffix = out[split_m.start():]
        if geo_tier >= 1:
            gen = True
            new_suffix, n_teh = re.subn(
                r"(?:\bTehsil\s*:?|\bTahs[iī]l\s*:?|तहसील)\s+[^\n,;।-]+?(?=\s*(?:,|;|।|\bDistt?\.?|\bDistrict|जिला|-|$))",
                "[TEHSIL]",
                suffix,
                flags=re.IGNORECASE,
            )
            if n_teh and on_qi_suppressed is not None:
                on_qi_suppressed(n_teh)
            suffix = new_suffix
        if geo_tier >= 2:
            gen = True
            repl_dist = f"Region: {broader_region}" if (geo_tier == 2 and broader_region and not broader_region.startswith("[")) else "[DISTRICT]"
            new_suffix, n_dist = re.subn(
                r"(?:\bDistt?\.?|\bDistrict\s*:?|जिला)\s*[^\n,;।-]+?(?=\s*(?:,|;|।|-|$))",
                repl_dist,
                suffix,
                flags=re.IGNORECASE,
            )
            if n_dist and (geo_tier >= 3 or repl_dist == "[DISTRICT]") and on_qi_suppressed is not None:
                on_qi_suppressed(n_dist)
            suffix = new_suffix
        # Preserve C/O relation prefix if present, otherwise mask prefix as [ADDRESS]
        if prefix:
            out = f"[ADDRESS], {suffix}"
        else:
            out = suffix
    else:
        # Handle "C/O Ramesh Yadav, Ward 8"
        c_o = _CARE_OF_REL_RE.match(out.strip())
        if c_o:
            rest = re.sub(r"\bWard\s*\d+\b", "[LOCALITY]", out[c_o.end():], flags=re.IGNORECASE)
            out = f"{c_o.group(1)} [RELATIVE]{rest}"
        else:
            out = "[ADDRESS]"
    return out, gen


def _clean_name_candidate(raw: str) -> str:
    return " ".join(raw.strip(" .,:;\"'()[]").split())


def _is_valid_name_candidate(name: str) -> bool:
    if len(name) < 2:
        return False
    low = name.casefold()
    if low in _NON_NAME_WORDS:
        return False
    words = [w.strip(".,'’").casefold() for w in name.split()]
    if not words or all(w in _NON_NAME_WORDS for w in words):
        return False
    return True


@lru_cache(maxsize=1024)
def _compile_prop_regex(tokens: tuple[str, ...]) -> re.Pattern:
    """Cache combined local-name propagation pattern per unique token set (bounded LRU)."""
    alts = "|".join(re.escape(tok) for tok in tokens)
    return re.compile(rf"(?<!\w)({alts})(?:'s|’s)?(?!\w)", re.IGNORECASE)


def _extract_relative_replacement(raw: str) -> str:
    m = re.match(r"^\s*((?:[SDW]/[Oo]|C/[Oo])\s+)(.+)$", raw, re.IGNORECASE)
    if m:
        return f"{m.group(1).strip()} [RELATIVE]"
    return "[RELATIVE]"


def clean_free_text(
    text: str,
    *,
    shift_key: str = "",
    prefer_mdy: bool | None = None,
    shift_date_fn: Callable[[dt.date, str], dt.date] | None = None,
    age_band_fn: Callable[[int], str] | None = None,
    known_names: list[str] | None = None,
    on_identifier: Callable[[int], None] | None = None,
    out_tokens: set[str] | None = None,
    qi_policy=None,
    on_qi_suppressed: Callable[[int], None] | None = None,
) -> tuple[str, bool]:
    """Detect and mask/generalize multilingual PII in free text while protecting medical spans.

    Returns (sanitized_text, generalized_flag).
    """
    if not text or not text.strip():
        return text, False

    shadow, orig_starts, orig_ends = build_detection_shadow(text)
    if not shadow or not shadow.strip():
        return text, False

    has_digit = bool(_HAS_DIGIT_RE.search(shadow))
    has_at = "@" in shadow
    is_ascii = shadow.isascii()

    protected_shadow = find_protected_spans(shadow, shadow)
    protected = _merge_spans([
        (orig_starts[ps], orig_ends[pe - 1])
        for ps, pe in protected_shadow
        if 0 <= ps < pe <= len(shadow)
    ])
    if prefer_mdy is None:
        prefer_mdy = _infer_doc_mdy(shadow) if has_digit else False

    claimed: list[tuple[int, int]] = list(protected)
    edits: list[tuple[int, int, str]] = []
    extracted_names: list[tuple[str, str]] = []  # (name_surface, "[NAME]" | "[RELATIVE]")
    ident_count = 0
    generalized = False

    def add_edit(ss: int, se: int, repl: str, *, count_ident: bool = True, is_gen: bool = False) -> bool:
        nonlocal ident_count, generalized
        if ss >= se or ss < 0 or se > len(shadow):
            return False
        s, e = orig_starts[ss], orig_ends[se - 1]
        if s >= e or _overlaps(s, e, claimed):
            return False
        bisect.insort(claimed, (s, e))
        edits.append((s, e, repl))
        if out_tokens is not None and count_ident:
            for tok in _TOK_SPLIT_RE.split(shadow[ss:se]):
                if len(tok) >= 3:
                    out_tokens.add(tok.casefold())
        if count_ident:
            ident_count += 1
        if is_gen:
            generalized = True
        return True

    # ---- 1. Labeled fields & inline relative/address/age/date cues ----
    for m in _RELATIVE_LABEL_RE.finditer(shadow):
        val = _clean_name_candidate(m.group(1))
        if _is_valid_name_candidate(val):
            repl = _extract_relative_replacement(m.group(1))
            if add_edit(m.start(1), m.end(1), repl):
                extracted_names.append((re.sub(r"^(?:[SDW]/[Oo]|C/[Oo])\s+", "", val, flags=re.IGNORECASE), "[RELATIVE]"))

    for m in _PATIENT_LABEL_RE.finditer(shadow):
        val = _clean_name_candidate(m.group(1))
        if _is_valid_name_candidate(val):
            if add_edit(m.start(1), m.end(1), "[NAME]"):
                extracted_names.append((val, "[NAME]"))

    for m in _ADDRESS_LINE_RE.finditer(shadow):
        body = m.group(1)
        c_o = _CARE_OF_REL_RE.match(body.strip())
        if c_o:
            rel_name = _clean_name_candidate(c_o.group(2))
            if _is_valid_name_candidate(rel_name):
                extracted_names.append((rel_name, "[RELATIVE]"))
        gtier = getattr(qi_policy, "geo_tier", 0) if qi_policy is not None else 0
        breg = getattr(qi_policy, "broader_region", "[DISTRICT]") if qi_policy is not None else "[DISTRICT]"
        cleaned_addr, addr_gen = _clean_address_body(
            body, geo_tier=gtier, broader_region=breg, on_qi_suppressed=on_qi_suppressed
        )
        add_edit(m.start(1), m.end(1), cleaned_addr, is_gen=addr_gen)

    for m in _VILLAGE_LABEL_RE.finditer(shadow):
        add_edit(m.start(1), m.end(1), "[VILLAGE]")

    for m in _LOCALITY_LABEL_RE.finditer(shadow):
        add_edit(m.start(1), m.end(1), "[LOCALITY]")

    for m in _INLINE_REL_RE.finditer(shadow):
        val = _clean_name_candidate(m.group(2))
        if _is_valid_name_candidate(val):
            if add_edit(m.start(2), m.end(2), "[RELATIVE]"):
                extracted_names.append((val, "[RELATIVE]"))

    for m in _CARE_OF_REL_RE.finditer(shadow):
        val = _clean_name_candidate(m.group(2))
        if _is_valid_name_candidate(val):
            if add_edit(m.start(2), m.end(2), "[RELATIVE]"):
                extracted_names.append((val, "[RELATIVE]"))

    for m in _MRN_LABEL_RE.finditer(shadow):
        add_edit(m.start(1), m.end(1), "[MRN]")

    for m in _ID_LABEL_RE.finditer(shadow):
        lbl = m.group(1).casefold()
        tag = "[ABHA]" if "abha" in lbl else ("[PAN]" if "pan" in lbl else "[AADHAAR]")
        add_edit(m.start(2), m.end(2), tag)

    gender_suppressed = bool(getattr(qi_policy, "gender_suppressed", False)) if qi_policy is not None else False
    dob_suppressed = bool(getattr(qi_policy, "dob_suppressed", False)) if qi_policy is not None else False
    age_suppressed = bool(getattr(qi_policy, "age_suppressed", False)) if qi_policy is not None else False

    if age_band_fn is not None and has_digit:
        for m in _AGE_LABEL_RE.finditer(shadow):
            age_i = int(m.group(1))
            if 0 <= age_i <= 125:
                if add_edit(m.start(1), m.end(1), age_band_fn(age_i), count_ident=False, is_gen=True):
                    if age_suppressed and on_qi_suppressed is not None:
                        on_qi_suppressed(1)
                if gender_suppressed:
                    gm = re.search(r"/\s*([A-Za-z\u0900-\u097F]+)", shadow[m.end(1):m.end()])
                    if gm and add_edit(m.end(1) + gm.start(1), m.end(1) + gm.end(1), "[GENDER]", count_ident=False, is_gen=True):
                        if on_qi_suppressed is not None:
                            on_qi_suppressed(1)
        for m in _INLINE_AGE_SEX_RE.finditer(shadow):
            age_i = int(m.group(1))
            if 0 <= age_i <= 125:
                if add_edit(m.start(1), m.end(1), age_band_fn(age_i), count_ident=False, is_gen=True):
                    if age_suppressed and on_qi_suppressed is not None:
                        on_qi_suppressed(1)
                if gender_suppressed:
                    gm = re.search(r"([MFmf])\b", shadow[m.start(2):m.end(2)])
                    if gm and add_edit(m.start(2) + gm.start(1), m.start(2) + gm.end(1), "[GENDER]", count_ident=False, is_gen=True):
                        if on_qi_suppressed is not None:
                            on_qi_suppressed(1)

    if dob_suppressed:
        for m in _DOB_LABEL_RE.finditer(shadow):
            if add_edit(m.start(1), m.end(1), "[DOB]", count_ident=False, is_gen=True):
                if on_qi_suppressed is not None:
                    on_qi_suppressed(1)

    if shift_date_fn is not None and shift_key:
        if not dob_suppressed:
            for m in _DOB_LABEL_RE.finditer(shadow):
                span = _leading_date_token(m.group(1))
                if span:
                    s_off, e_off = m.start(1) + span[0], m.start(1) + span[1]
                    shifted, ok = _shift_any_date_in_text(shadow[s_off:e_off], shift_key, prefer_mdy, shift_date_fn)
                    add_edit(s_off, e_off, shifted if ok else "[DOB]", count_ident=not ok, is_gen=ok)
                else:
                    shifted, ok = _shift_any_date_in_text(m.group(1), shift_key, prefer_mdy, shift_date_fn)
                    add_edit(m.start(1), m.end(1), shifted if ok else "[DOB]", count_ident=not ok, is_gen=ok)
        for m in _DATE_LABEL_RE.finditer(shadow):
            raw_dt = m.group(1)
            span = _leading_date_token(raw_dt)
            if span:
                s_off, e_off = m.start(1) + span[0], m.start(1) + span[1]
                shifted, ok = _shift_any_date_in_text(shadow[s_off:e_off], shift_key, prefer_mdy, shift_date_fn)
                if ok:
                    add_edit(s_off, e_off, shifted, count_ident=False, is_gen=True)
            else:
                shifted, ok = _shift_any_date_in_text(raw_dt.strip(), shift_key, prefer_mdy, shift_date_fn)
                if ok:
                    add_edit(m.start(1), m.end(1), shifted, count_ident=False, is_gen=True)
        if has_digit:
            for m in _NURSING_DATE_PREFIX_RE.finditer(shadow):
                shifted, ok = _shift_any_date_in_text(m.group(1), shift_key, prefer_mdy, shift_date_fn)
                if ok:
                    add_edit(m.start(1), m.end(1), shifted, count_ident=False, is_gen=True)
            for m in _WHATSAPP_DATE_RE.finditer(shadow):
                parts = m.group(1).split("/")
                if len(parts) == 3:
                    try:
                        d = dt.date(2000 + int(parts[2]), int(parts[1]), int(parts[0]))
                        sd = shift_date_fn(d, shift_key)
                        add_edit(
                            m.start(1), m.end(1),
                            f"{sd.day:02d}/{sd.month:02d}/{sd.year % 100:02d}",
                            count_ident=False, is_gen=True,
                        )
                    except ValueError:
                        pass

    # ---- 2. Direct identifiers anywhere in free text (on shadow) ----
    if has_at:
        for m in _EMAIL_RE.finditer(shadow):
            add_edit(m.start(), m.end(), "[EMAIL]")
        for m in _ABHA_ADDR_RE.finditer(shadow):
            add_edit(m.start(), m.end(), "[ABHA]")
    if has_digit:
        for m in _ABHA_14_RE.finditer(shadow):
            add_edit(m.start(), m.end(), "[ABHA]")
        for m in _AADHAAR_MASKED_RE.finditer(shadow):
            add_edit(m.start(), m.end(), "[AADHAAR]")
        for m in _AADHAAR_12_RE.finditer(shadow):
            add_edit(m.start(), m.end(), "[AADHAAR]")
        for m in _PAN_RE.finditer(shadow):
            add_edit(m.start(), m.end(), "[PAN]")
        for m in _INSURANCE_RE.finditer(shadow):
            add_edit(m.start(), m.end(), "[INSURANCE_ID]")
        for m in _MRN_RE.finditer(shadow):
            add_edit(m.start(), m.end(), "[MRN]")
        for m in _LABELED_PHONE_RE.finditer(shadow):
            digits = re.sub(r"\D", "", m.group(1))
            if len(digits) in (10, 11, 12):
                add_edit(m.start(1), m.end(1), "[PHONE]")
        for m in _PHONE_RE.finditer(shadow):
            add_edit(m.start(), m.end(), "[PHONE]")
        for m in _INTL_PHONE_RE.finditer(shadow):
            add_edit(m.start(), m.end(), "[PHONE]")

    # ---- 3. Inline address fragments ----
    if has_digit:
        for m in _HOUSE_INLINE_RE.finditer(shadow):
            add_edit(m.start(), m.end(), "[HOUSE]")
        for m in _PIN_INLINE_RE.finditer(shadow):
            add_edit(m.start(1), m.end(1), "[PIN]")
    for m in _MOHALLA_INLINE_RE.finditer(shadow):
        add_edit(m.start(), m.end(), "[LOCALITY]")
    for m in _VILLAGE_INLINE_RE.finditer(shadow):
        add_edit(m.start(), m.end(), "[VILLAGE]")
    for m in _LANDMARK_INLINE_RE.finditer(shadow):
        add_edit(m.start(), m.end(), "[LANDMARK]")

    # ---- 4. Contextual multilingual person-name cues ----
    if has_digit:
        for m in _WHATSAPP_HEADER_RE.finditer(shadow):
            val = _clean_name_candidate(m.group(1))
            if _is_valid_name_candidate(val):
                if add_edit(m.start(1), m.end(1), "[NAME]"):
                    extracted_names.append((val, "[NAME]"))

    for m in _REPORT_OF_RE.finditer(shadow):
        val = _clean_name_candidate(m.group(1))
        if _is_valid_name_candidate(val):
            if add_edit(m.start(1), m.end(1), "[NAME]"):
                extracted_names.append((val, "[NAME]"))

    hon_rxs = (_HINGLISH_HONORIFIC_RE,) if is_ascii else (_HINGLISH_HONORIFIC_RE, _DEVA_HONORIFIC_RE, _DEVA_TITLE_RE)
    for rx in hon_rxs:
        for m in rx.finditer(shadow):
            cand = _clean_name_candidate(m.group(1))
            if _is_valid_name_candidate(cand):
                if add_edit(m.start(), m.end(), "[NAME]"):
                    extracted_names.append((cand, "[NAME]"))

    cue_rxs = (
        (
            _HINGLISH_POSTPOS_RE, _NURSING_KCO_NAME_RE, _VISITOR_ATTENDANT_RE,
            _NOTE_WO_SO_RE, _FROM_ATTENDANT_RE, _CALLED_BY_RE,
            _DOC_FOR_NAME_RE, _REFERRAL_NAME_RE, _WITNESSED_BY_RE,
        )
        if is_ascii
        else (
            _HINGLISH_POSTPOS_RE, _DEVA_SENTENCE_SUBJ_RE, _NURSING_KCO_NAME_RE,
            _VISITOR_ATTENDANT_RE, _NOTE_WO_SO_RE, _FROM_ATTENDANT_RE, _CALLED_BY_RE,
            _DOC_FOR_NAME_RE, _REFERRAL_NAME_RE, _WITNESSED_BY_RE,
        )
    )
    for rx in cue_rxs:
        for m in rx.finditer(shadow):
            cand = _clean_name_candidate(m.group(1))
            if _is_valid_name_candidate(cand):
                if add_edit(m.start(1), m.end(1), "[NAME]"):
                    extracted_names.append((cand, "[NAME]"))

    # ---- 5. Document/record-local name propagation (catches canaries & unlabeled repeats) ----
    prop_targets: list[tuple[str, str]] = []
    seen_prop: set[str] = set()
    for n, tag in extracted_names + [(kn, "[NAME]") for kn in (known_names or [])]:
        n_clean = _clean_name_candidate(n)
        if not _is_valid_name_candidate(n_clean):
            continue
        key = n_clean.casefold()
        if key not in seen_prop:
            seen_prop.add(key)
            prop_targets.append((n_clean, tag))
        # Also propagate individual non-generic name parts (>=3 chars), e.g., first name
        parts = n_clean.split()
        if len(parts) > 1:
            for part in parts:
                p_clean = part.strip(".,'’")
                p_low = p_clean.casefold()
                if (
                    len(p_clean) >= 3
                    and p_low not in _NON_NAME_WORDS
                    and p_low not in _GENERIC_SINGLE_NAME_TOKENS
                    and p_low not in seen_prop
                ):
                    seen_prop.add(p_low)
                    prop_targets.append((p_clean, tag))

    if prop_targets:
        tag_by_low = {tok.casefold(): tag for tok, tag in prop_targets}
        sorted_toks = tuple(sorted((tok for tok, _ in prop_targets), key=lambda s: (-len(s), s)))
        pat = _compile_prop_regex(sorted_toks)
        for m in pat.finditer(shadow):
            matched_base = m.group(1).casefold()
            add_edit(m.start(), m.end(), tag_by_low.get(matched_base, "[NAME]"))

    if on_identifier is not None and ident_count:
        on_identifier(ident_count)

    if not edits:
        return text, generalized

    edits.sort(key=lambda item: item[0])
    pieces: list[str] = []
    pos = 0
    for s, e, repl in edits:
        pieces.append(text[pos:s])
        pieces.append(repl)
        pos = e
    pieces.append(text[pos:])
    return "".join(pieces), generalized
