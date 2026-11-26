# Secret Wards Privacy Firewall — Team Bug Stupifiers

**Yugaantar DevForge · Track 3: Secret Wards**  
**Team Name:** `Bug Stupifiers`

An offline, CPU-only, deterministic clinical data de-identification, cross-hospital patient linkage, and formal `k`-anonymity privacy firewall written purely in Python's standard library.

---

## 1. Project Overview

Hospitals, diagnostic laboratories, billing desks, and nursing wards routinely export heterogeneous clinical records in CSV, TSV, JSON, FHIR R4 Bundles, and multilingual free text (English, Hindi Devanagari, and Hinglish). **Secret Wards (Team Bug Stupifiers)** transforms raw multi-hospital patient folders into research-safe, contract-compliant, cross-linked datasets while stripping personal identifiers, preserving clinical facts (`diagnoses`, `medications`, `dosages`, `vitals`, `laboratory values`), enforcing `k >= 5` anonymity, and protecting against registry-linkage and targeted timeline attacks.

---

## 2. Problem Statement

Naive regular-expression redaction fails in clinical settings for four reasons:

1. **False Negatives (Privacy Leaks):** Personal data hides in renamed columns, Devanagari scripts, Romanized Hinglish phrasing (`"Ramesh ji"`), Unicode escapes (`\u0930...`), homoglyphs, zero-width characters, Base64 attachments, FHIR narratives, JSON keys, CSV headers, and filenames.
2. **False Positives (Clinical Damage):** Naive name scrubbers erase doctor names (`"Dr. Ramesh"`), symptom phrases (`"C/O fever"`), medical history (`"K/C/O diabetes"`), eponyms (`"Parkinson's disease"`), and dosing schedules (`"1-0-1"`).
3. **Broken Longitudinal Linkage:** Unlinked files cannot track a single patient's clinical journey across hospitals; conversely, over-aggressive linking merges homonyms or family members sharing a phone number.
4. **Re-Identification Risks:** Unshifted dates, 5-year age outliers (`95-99`), exact birth years, and small district/tehsil groups still allow linkage against population registries even when names are removed.

---

## 3. System Architecture

```
  Input Directory (read-only: CSV, TSV, JSON, FHIR R4, TXT, unsupported binaries)
         │
         ▼
  ┌─────────────────────────────────────────────────────────────────────────┐
  │ PASS 1 — Ingestion, Security Guards & In-Memory Identity Extraction     │
  │  • Symlink/traversal guard; UTF-8 / UTF-8-BOM / UTF-16 / cp1252 decode  │
  │  • Unsupported / empty / corrupt / binary Base64 -> Safe Quarantine     │
  │  • Extract structured + multilingual free-text clues in RAM (linkage.py)│
  └─────────────────────────────────────────────────────────────────────────┘
         │
         ▼
  ┌─────────────────────────────────────────────────────────────────────────┐
  │ PRIVACY BRAIN — Linkage, Keyed HMAC & k-Anonymity (linkage + privacy)   │
  │  • Devanagari->Latin transliteration, phonetic folding & blocking       │
  │  • Non-transitive conflict-aware clustering (zero false homonym merges) │
  │  • HMAC-SHA256 pseudonyms (PSN-XXXXXX) + pre-resolved secret date shifts│
  │  • Optimal 1D DP + hierarchical k>=5 QI generalization & audit          │
  │  • Immediate memory purge of raw anchors before Pass 2 begins           │
  └─────────────────────────────────────────────────────────────────────────┘
         │
         ▼
  ┌─────────────────────────────────────────────────────────────────────────┐
  │ PASS 2 — Deterministic Sanitization & Validated Export (main, freetext, │
  │          hidden_pii)                                                    │
  │  • Structured PII scrubbing & clinical/context preservation             │
  │  • Context-aware multilingual free-text scrubbing + Unicode shadow      │
  │  • Unified cluster date shifting & consistent PSN insertion inside docs │
  │  • FHIR R4 Bundle validation + HMAC filename sanitization               │
  └─────────────────────────────────────────────────────────────────────────┘
         │
         ▼
   Output Directory:
     ├── sanitized/       (format-preserving, renamed where paths had PII)
     ├── report.json      (input SHA-256s, honest counts, privacy_audit, RSS/s)
     └── records.jsonl    (per-record locators + PSN-XXXXXX or null)
```

### Module Inventory

| File | Role |
|---|---|
| `main.py` | CLI entrypoint, Pass 1/Pass 2 orchestrator, structured field classifiers, policy engine, FHIR handling, path/symlink guards, report exporter |
| `freetext_pii.py` | Multilingual context-aware free-text cleaner (`C/O`, `K/C/O`, `H/O`, doctors, doses, Hindi/Hinglish/Latin cues, labeled fields, date/age/address rules) |
| `hidden_pii.py` | Index-mapped Unicode normalization shadow, Base64 attachment inspector/cleaner, HMAC-keyed relative path sanitizer |
| `linkage.py` | Pass 1 identity extraction, Devanagari-to-Latin transliteration, phonetic folding, namespace-aware MRN parsing, conflict rules, non-transitive clustering |
| `privacy.py` | Unified per-patient shift mapping, subject profile aggregation, hierarchical `k`-anonymity lattice + exact 1D Dynamic Programming solver, privacy audit |
| `config/policy.yaml` | Configurable policy parameters (`age_band_years: 5`, `date_shift_max_days: 180`, `min_group_size: 5`) |

---

## 4. Processing Pipeline

1. **Pass 1 (Read-Only Inventory & Clue Extraction):** Walks all files under `--input` in deterministic lexicographical order, verifies paths resolve safely inside `--input`, decodes supported encodings (`UTF-8`, `UTF-8-BOM`, `UTF-16`, `cp1252`), and records SHA-256 digests. Broken, empty, deeply nested (`> RecursionError`), undecodable, symlink-escaping, or unsupported formats (`.pdf`, `.jpg`, `.xml`) are marked `quarantined`. Structured and free-text clues are collected strictly in memory.
2. **Resolution & Privacy Solving:** `build_patient_clusters()` groups compatible records without transitive chaining. `pseudonym()` generates HMAC-SHA256 `PSN-XXXXXX` IDs. `build_shift_key_map()` resolves every patient cluster (and each isolated `patient=null` record) to an opaque day offset (`off:<days>`). `solve_k_anonymity()` computes per-patient `QIPolicy` transforms meeting `min_group_size: 5`. Raw linkage objects are deleted before Pass 2 starts.
3. **Pass 2 (Sanitized Export):** Each valid file is cleaned in memory (`process_csv`, `process_json`, `process_text`), embedded Base64 text/JSON payloads are decoded and sanitized, `PSN-...` pseudonyms are stamped cleanly into record slots (including FHIR `Patient.identifier` and `Patient.text.div`), PII-bearing paths are renamed via `HMAC-SHA256`, and verified outputs are written atomically inside `--output/sanitized/`.

---

## 5. Multilingual PII Detection

- **Structured Schema Intelligence:** `normalize_field_name()` and `classify_field()` normalize CamelCase, snake_case, Hindi transliterated headers (`Naam`, `Ling`, `Umar`, `Janm Tithi`, `Pita/Pati ka Naam`, `Pata`, `Gaon`, `Jila`), and parent JSON context so provider containers (`Organization`, `Practitioner`, `facility`, `doctor`) stay protected while patient attributes are scrubbed.
- **Contextual Free-Text Guardrails:** `freetext_pii.py` protects clinical spans first (`_PROTECTED_PATTERNS`)—shielding `Dr.` / `डॉ.`, `K/C/O` (known case of), `H/O` (history of), `C/O fever/pain/...` complaints vs `C/O <Person>` care-of names, dosing frequencies (`1-0-1`, `BD x 5 days`), lab vitals, disease eponyms (`Parkinson's disease`), ASHA worker mentions, and `urn:uuid:...` identifiers—before running labeled, inline relational (`S/o`, `D/o`, `W/o`, `C/O`), Hinglish postposition/honorific, Devanagari honorific/subject, and local name-propagation passes.

---

## 6. Hidden PII Detection

- **Unicode Detection Shadow (`build_detection_shadow`):** Maps `\uXXXX` escapes, numeric HTML entities (`&#...;` / `&#x...;`), zero-width characters (`U+200B..U+2060`, `U+FEFF`, `U+00AD`), Cyrillic/Greek homoglyphs, NFKC variants, and Indic/Devanagari digits onto a parallel normalized shadow string with exact start/end character indices back to the original string. This catches obfuscated PII without mangling authentic medical Unicode text.
- **Base64 Attachments:** Decodes safe UTF-8 text/JSON payloads inside JSON and FHIR `DocumentReference` attachments, sanitizes them recursively, preserves MIME metadata, re-encodes them in Base64, and safely quarantines binary or corrupted payloads rather than leaking raw PII.
- **Headers, JSON Keys & Paths:** Detects PII inside map keys (`by_uhid`, `by_name`), CSV column headers (renaming headers only when they embed real identifiers/names), and directory/file names via `sanitize_rel_path()` while keeping file extensions intact.

---

## 7. Patient Record Linkage

- **Cross-Script Matching:** `devanagari_to_latin()` (including pre-anusvara schwa handling for names like `नंदिनी` → `nandini`), `phonetic_fold()`, and `consonant_skeleton()` align Hindi and English variants, while `_compare_two_token_lists()` handles middle initials without allowing incompatible initials to merge.
- **Namespaced Hospital Identifiers:** `parse_namespaced_mrn()` scopes local UHIDs/IPDs to their hospital namespace so identical numeric IDs at two hospitals cannot link across facilities, while global IDs (Aadhaar, ABHA, PAN, email, insurance ID) link with high confidence. Masked Aadhaar strings (`XXXX XXXX 1234`) are never used as unique linkage keys.
- **Conflict-Aware Non-Transitive Clustering:** Blocking reduces candidate comparisons. `has_conflict()` vetoes merges on differing DOBs, differing genders, conflicting strong IDs, conflicting names, incompatible birth-year gaps, or contradicting relatives/villages/districts. `_cluster_pair_has_conflict()` enforces all-pairs cluster checks so A–B–C chaining cannot merge conflicting patients. Records with insufficient evidence remain `patient: null` rather than risking false merges.

---

## 8. HMAC Pseudonymization

`pseudonym()` derives fixed-length Crockford Base32 identifiers (`PSN-XXXXXX`) from `HMAC-SHA256(RAKSHA_SECRET, canonical_cluster_key)`:

- Deterministic within a release (`same input + same RAKSHA_SECRET -> identical PSN-XXXXXX` across all hospitals and formats).
- Unlinkable across releases with different secrets (disjoint pseudonyms when `RAKSHA_SECRET` changes).
- Non-reversible without `RAKSHA_SECRET` (resistant to dictionary and hash-inversion attacks over plain SHA/MD5 transforms).

---

## 9. K-Anonymity and Date Shifting

- **Unified Per-Patient Date Shifting:** Linked records use their unified Stage 4 cluster key (pre-resolved to opaque day offsets in `[-180, +180] \ {0}`) across CSV, TSV, JSON, FHIR R4 Bundles, and free text. Length of hospital stay and cross-hospital encounter intervals remain exact (`0`-day error). Unlinked `patient=null` records use isolated record-specific keys (`null|<rel>|<loc>`) so unrelated anonymous records never share shifts.
- **`min_group_size: 5` Generalization (`privacy.py`):** Distinct patients (never counting repeat visits or collapsing unrelated `null` records) are grouped by `(age band, gender, generalized geography)`. Groups with `< 5` patients generalize step-by-step (`Tehsil -> District -> State/Region -> [DISTRICT]`, and `5-yr -> 10-yr -> 20-yr -> optimal 1D DP intervals -> [AGE]`), automatically suppressing `DOB` (or omitting optional `Patient.birthDate` in FHIR R4) whenever age widens past 5 years. Clinical records are never deleted, and diagnoses, medications, and labs remain untouched.

---

## 10. Security Model

- **Key Custody:** `RAKSHA_SECRET` is read solely from the environment (`os.environ`), kept in process memory as `bytes`, and never printed to stdout/stderr, logs, filenames, `report.json`, or `records.jsonl`.
- **Input & Output Boundary Isolation:** Input directories are opened strictly read-only. Before reading in Pass 1, symlinks or paths resolving outside `--input` are quarantined (`unsafe_symlink`). Before writing in Pass 2, sanitized paths are canonicalized to reject `.` / `..` / control characters and verified to stay inside `--output/sanitized/`.
- **Zero Side Channels:** No temporary files are written to `TMPDIR` or `HOME`. Only summary integer counts go to `stdout`. Exception handling converts parser failures into identifier-safe reason codes without reflecting raw record content. Raw linkage anchors are purged from RAM (`del`) before Pass 2 writes outputs.
- **Offline Execution:** Uses zero external APIs, network libraries, or LLMs (`requirements.txt` contains standard-library comments only).

---

## 11. Installation Instructions

Requires **Python 3.10+** (verified on Python `3.14.6`). No third-party runtime packages are needed:

```bash
pip install -r requirements.txt
```

*(Creates no external downloads during inference; runs purely offline and CPU-only.)*

---

## 12. Execution Commands

Run the pipeline against any input folder:

```bash
RAKSHA_SECRET=your-release-secret python main.py --input /path/to/input --output /path/to/output
```

Run the organizer validators on the practice dataset (from repository root):

```bash
RAKSHA_SECRET=practice python main.py --input ../Secret-Wards-ToolKit/dev/input --output out
python3 ../Secret-Wards-ToolKit/validate_output.py --input ../Secret-Wards-ToolKit/dev/input --output out
python3 ../Secret-Wards-ToolKit/check_dev.py --output out
python3 ../Secret-Wards-ToolKit/check_submission.py --repo . --run
```

---

## 13. Testing and Results

### Practice Dataset Results (`dev/input`, `RAKSHA_SECRET=practice`)

| Check / Metric | Measured Result |
|---|---|
| Output Contract (`validate_output.py`) | **`CONTRACT OK`** (200 files: 195 sanitized, 5 quarantined, 824 records) |
| Personal Data Leaked (`check_dev.py`) | **0.1% (2 / 3,230)** — 0% across all entity types except 2 whole-file substring collisions where row 19 shifted `Reg Date` landed on `30/10/2025` (details in §14) |
| Canaries Leaked | **0 / 4** |
| Medical Values Kept (`check_dev.py`) | **98.1% (4,763 / 4,855)** — **100.0%** of clinical probes intact; 92 delta equals generalized CSV/TSV `District` fields for `k >= 5` |
| Patient Linkage (`check_dev.py`) | **Precision `1.00`, Recall `0.92`, F0.5 `0.98`** (`0` false patient merges; `775 / 824` linked) |
| Distinct Patient Equivalence Classes | **8 classes** (down from 52), **min group size `5`**, **0 groups below `k = 5`** |
| FHIR R4 Bundle Integrity | **19 / 19 Bundles valid**, `0` unresolved references, `0` invalid ISO dates, `0` missing `PSN-` IDs |
| Runtime & Memory (`report.json`) | **`7.88` seconds**, **`57.3 MB` peak RSS** |
| Pre-Submit Verification (`check_submission.py`) | Byte-identical determinism across repeat runs; disjoint `PSN-` and shifted dates on alternate secret |

### Independent Synthetic & Unfamiliar-Format Suites (Post-Final-Edit)

- **Stage 4 Linkage Suite (`test_stage4.py`, 11 / 11 PASS):** Slight name variations, homonym separation, Hindi-English transliteration, shared family phone rejection, DOB conflict rejection, masked Aadhaar collision rejection, cross-format linkage, FHIR Bundle references, ambiguous `null` handling, determinism/secret variation (`P=1.0000`, `R=1.0000`, `F0.5=1.0000`, `B³F1=1.0000`).
- **Stage 5 Privacy Suite (`test_stage5.py`, 5 / 5 PASS):** Verified identical day offset across 5 formats (`0`-day stay/interval error), distinct `null` fallback shifts, selective generalization keeping dense `k >= 5` cells detailed, `< 5` cohort QI suppression without record loss, and exact length-of-stay preservation across practice `billing/*.csv`.
- **Stage 6 Security & Unfamiliar Schema Suite (`test_stage6.py`, 2 / 2 PASS):** Verified read-only `--input` preservation, zero files in isolated `TMPDIR`/`HOME`, quarantine of escaping symlinks (`unsafe_symlink`), offline socket block enforcement, unseen clinic headers, unseen Marathi/Devanagari cross-script linkage (`नंदिनी कुलकर्णी` <-> `Nandini Kulkarni`), and Base64 text attachment scrubbing.

---

## 14. Privacy–Utility Trade-offs

1. **District Broadening vs Small-Cohort Re-identification:** On the 53-patient practice dataset, zero `(age_band, gender, district)` cells naturally hold 5 patients (`before_min_group_size = 1`). Broadening `District` to the learned state/region (`Uttar Pradesh` / `[DISTRICT]`) guarantees `min_group_size = 5` (`groups_below_k = 0`) and defeats population-registry linkage while keeping `100.0%` of clinical fields (`avg_age_interval_years = 33.4`, `patients_retaining_gender_pct = 100.0%`, `normalized_certainty_penalty = 0.339`). On larger datasets with dense districts (`>= 5` patients/cell), our solver freezes those cells early so `District`, `5-yr` age, and shifted `DOB` stay preserved. Note that `check_dev.py` includes the 92 registration CSV/TSV `District` strings inside its `"preserve"` reference list, accounting for `4,763 / 4,855 (98.1%)`.
2. **Shifted `Reg Date` Collision in Whole-File Substring Check:** In row 19 of `sanjeevani_registration.csv` (`PSN-904BBQ`, empty `DOB`), shifting `Reg Date` uniformly with `RAKSHA_SECRET=practice` landed on `30/10/2025`, matching another patient's suppressed baby DOB string when `check_dev.py` scans the entire file flatly. Every real `DOB` cell is masked, and row-level leaks remain `0`.
3. **Conservative Linkage Recall:** Requiring corroboration prevents homonym/family merges (`0` wrong merges, `Precision = 1.00`) while leaving ~`8%` of fragmentary/ambiguous records unlinked (`Recall = 0.92`, `F0.5 = 0.98`).

---

## 15. Technical Limitations

- **Unseen Non-Indic Scripts & Rare Abbreviations:** Detection and transliteration cover English, Hinglish, and Devanagari; clinical notes in other regional Indian scripts (e.g., Tamil, Bengali, Telugu) fall back to structured/digit rules unless labeled in Latin/Devanagari.
- **Zero-Shot Unlabeled Narrative Names:** Completely unlabeled person names appearing inside unstructured prose with no title, honorific, relation cue, or structured name metadata can still evade rule-based NER without large statistical models.
- **Aggregate / Non-Text Binary Inputs:** Unsupported formats (`.pdf`, `.jpg`, `.xml`, binary attachments) are safely quarantined rather than OCR-processed.
- **Clinical Narrative Quasi-Identifiers:** Rare procedures or clinical syndromes kept verbatim (`100%` utility preservation) alongside generalized age/gender bands remain a theoretical background-knowledge risk in very small populations, as `privacy.py` enforces `k = 5` specifically over demographic quasi-identifiers (`age`, `gender`, `geography`, `DOB`).

---

## 16. Interactive Frontend Dashboard (`frontend/`)

An optional, standalone **React 18 + Vite + Tailwind CSS + Recharts + Framer Motion** audit dashboard lives under `frontend/` for visualizing de-identification reports interactively without coupling any browser/Node dependency to the Python submission CLI.

- **Linux-Compatible & Offline Ready:** Uses `base: './'`, `HashRouter`, local CSS font stacks (zero external Google Fonts/CDNs), and browser-side parsing.
- **9 Interactive Views:** Landing Home, 13-KPI Main Dashboard, Privacy Analytics (Pie/Bar/Multi-Run Line charts), 10-Stage Interactive Pipeline, Cross-Hospital Linkage Visualizer, k-Anonymity Explorer, FHIR R4 Bundle Graph, Local `report.json` & `records.jsonl` File Importer (`#/import`), and 18-Technology Explainer.
- **Guides:** See [frontend/README.md](frontend/README.md), [docs/FRONTEND_GUIDE.md](docs/FRONTEND_GUIDE.md), [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md), and [docs/LINUX_SETUP.md](docs/LINUX_SETUP.md).

```bash
# Quick start on Ubuntu / Linux (completely separate from CLI evaluation)
cd frontend
npm install
npm test
npm run dev      # Dev server: http://127.0.0.1:5173
npm run build    # Static bundle -> frontend/dist/
npm run preview  # Preview static bundle: http://127.0.0.1:4173
```
