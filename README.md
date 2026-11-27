# Secret Wards Privacy Firewall — Team Bug Stupifiers

**Yugaantar DevForge · Track 3: Secret Wards**  
**Team Name:** `Bug Stupifiers`

An offline, CPU-only, deterministic clinical data de-identification, cross-hospital patient linkage, and formal `k`-anonymity privacy firewall whose core CLI (`main.py`) runs purely in Python's standard library (with an optional authenticated AES-256-GCM localhost web controller in `tools/`).

---

## 1. Project Overview

Hospitals, diagnostic laboratories, billing desks, and nursing wards routinely export heterogeneous clinical records in CSV, TSV, JSON, JSONL, FHIR R4 Bundles, static Python datasets/source files (`.py`, inspected strictly without execution via `ast` and `tokenize`), and multilingual free text (English, Hindi Devanagari, and Hinglish). **Secret Wards (Team Bug Stupifiers)** transforms raw multi-hospital patient folders into research-safe, contract-compliant, cross-linked datasets while stripping personal identifiers, preserving clinical facts (`diagnoses`, `medications`, `dosages`, `vitals`, `laboratory values`), enforcing `k >= 5` anonymity, and protecting against registry-linkage and targeted timeline attacks.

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
  Input Directory (read-only: CSV, TSV, JSON, JSONL, FHIR R4, TXT, .py non-executing, binaries)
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
| `main.py` | CLI entrypoint, Pass 1/Pass 2 orchestrator, universal JSON/JSONL schema discovery, non-executing Mode A/B `.py` inspector, FHIR handling, path/symlink guards, report exporter |
| `freetext_pii.py` | Multilingual context-aware free-text cleaner (`C/O`, `K/C/O`, `H/O`, doctors, doses, Hindi/Hinglish/Latin cues, labeled fields, date/age/address rules) |
| `hidden_pii.py` | Index-mapped Unicode normalization shadow, Base64 attachment inspector/cleaner, HMAC-keyed relative path sanitizer |
| `linkage.py` | Pass 1 identity extraction, Devanagari-to-Latin transliteration (including halant conjuncts), phonetic folding (`-ay`/`-y`), typed-relative FHIR matching, namespace-aware MRN parsing, conflict rules, non-transitive clustering |
| `privacy.py` | Unified per-patient shift mapping, subject profile aggregation, hierarchical `k`-anonymity lattice + exact 1D Dynamic Programming solver, privacy audit |
| `tools/live_monitor.py` | Localhost-only unified single-port web server (`127.0.0.1:8765`) serving `frontend/dist/` + CSF/Host/Origin-guarded `/api/*` endpoints for Workflow A (raw batch inspection/execution) and Workflow B |
| `tools/crypto_store.py` | Authenticated **AES-256-GCM** raw upload staging vault with **HKDF-SHA256** key separation (never reuses `RAKSHA_SECRET`) and automatic ephemeral plaintext wipe on completion/cancel/error |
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
- **Offline CLI Execution:** `main.py` uses zero external APIs, network libraries, or LLMs and runs pure-stdlib without installing optional dependencies.
- **Authenticated Raw Upload Staging Vault (`tools/crypto_store.py`):** When processing uploaded raw datasets via the browser UI (Workflow A), `tools/live_monitor.py` never keeps persistent unencrypted raw directories at rest. Uploaded batches are sealed into `raw_vault.enc` (`0600`) using **AES-256-GCM** with a fresh 16-byte CSPRNG salt, 12-byte nonce, run-scoped AAD, and **HKDF-SHA256** key derivation from an isolated in-RAM secret (strict key separation from `RAKSHA_SECRET`). Plaintext is materialized strictly into a `0700` `.ephemeral_raw` directory during the active `main.py` subprocess (or `validate_run`) and zero-overwritten + unlinked immediately in `finally:` cleanup; corrupted/tampered ciphertexts fail closed (`InvalidTag` -> `VaultIntegrityError`).
- **Non-Executing `.py` Source Handling:** Python (`.py`) files are treated strictly as untrusted data—parsed via bounded `ast.parse()` / `ast.literal_eval()` (Mode A static literals) and `tokenize` (Mode B comments/docstrings/strings), never `exec`'d, `eval`'d, `importlib`-loaded, or executed.

---

## 11. Installation Instructions

Requires **Python 3.10+** (verified on Python `3.14.6`). The core CLI pipeline (`main.py`) runs purely on Python standard library; `requirements.txt` installs `cryptography>=42.0.0` for the optional live monitor AES-256-GCM staging vault (`tools/crypto_store.py`):

```bash
pip install -r requirements.txt
```

*(CLI inference uses zero external network calls or LLMs and runs offline and CPU-only.)*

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

### Practice Dataset Results (`dev/input`, `RAKSHA_SECRET=practice`, Post-Final-Edit)

| Check / Metric | Measured Result |
|---|---|
| Output Contract (`validate_output.py`) | **`CONTRACT OK`** (200 files: 195 sanitized, 5 quarantined, 824 records) |
| Personal Data Leaked (`check_dev.py`) | **0.1% (2 / 3,230)** — 0% across all entity types except 2 whole-file substring collisions where row 21 shifted `Reg Date` (`23/02/2026` -> `30/10/2025`) matched another patient's suppressed date (details in §14) |
| Canaries Leaked | **0 / 4** |
| Medical Values Kept (`check_dev.py`) | **98.1% (4,763 / 4,855)** — **100.0%** of clinical probes intact; 92 delta equals generalized CSV/TSV `District` fields for `k >= 5` |
| Patient Linkage (`check_dev.py`) | **Precision `1.00`, Recall `1.00`, F0.5 `1.00`** (`0` false patient merges; `48` distinct linked patients across all 48 truth patients) |
| Distinct Patient Equivalence Classes | **8 classes** (down from 48), **min group size `5`** (`max 9`), **0 groups below `k = 5`** |
| Practice Attacker Arena (`A3–A7` estimate on `dev/`) | Mean record re-ID risk reduced `0.1207 -> 0.0070` (`unique_k1: 74 -> 0`); `A5` rare-condition targeted hits `0 / 9`; `A6` naive hash inversions `0 / 48`; `A7` cross-secret PSN overlap `0` |
| FHIR R4 Bundle Integrity | **19 / 19 Bundles valid**, `0` unresolved references, `0` invalid ISO dates, `0` missing `PSN-` IDs |
| Runtime & Memory (`out/report.json`) | **`0.49` seconds**, **`77.1 MB` peak RSS** |
| Pre-Submit Verification (`check_submission.py --repo . --run`) | **`READY TO SUBMIT`** (`0.6s`, `CONTRACT OK`, byte-identical repeat determinism, disjoint alternate-secret output) |

### Extended Benchmark & Adversarial Test Suites (Post-Final-Edit)

- **500-File Heterogeneous Dataset (`eval_500.py`, 1,296 records):** `489` sanitized, `11` quarantined, **`1.65s`**, **`86.2 MB` peak RSS**, `0 / 1,477` synthetic PII leaked, `1,061 / 1,061` (`100.0%`) synthetic clinical preservation, `0` wrong merges, `47 / 47` FHIR bundles valid, `173` patients in `27` classes (`min = 5`, `ncp = 0.194`).
- **700-File Heterogeneous Dataset (`eval_700.py --bench`, 700 records):** `700 / 700` sanitized, **`0.74s` median** (`0.827s` wall, `846.8 files/sec`), **`43.2 MB` peak RSS**, **`CONTRACT OK`**, `0 / 4,900` synthetic PII leaked, `2,030 / 2,030` (`100.0%`) clinical kept, `0` wrong merges, `70 / 70` FHIR bundles valid, `100` patients in `16` classes (`min = 5`, `ncp = 0.152`).
- **Large Single-JSON Benchmarks (`CONTRACT OK`):**
  - `700`-record JSON (`secret_wards_700_records.json`): **`0.383s` wall**, **`43.2 MB` peak RSS**, `700` patients (`45` classes, `min = 5`, `ncp = 0.013`).
  - `950`-record JSON (`secret_wards_950_records.json`): **`0.486s` wall**, **`48.9 MB` peak RSS**, `946` distinct patients (`58` classes consolidated from `82`, `min = 5`, `max = 41`, `ncp = 0.021`).
- **Hidden-Dataset Resilience & Security Suite (`tools/test_hidden_dataset_resilience.py`, 4 / 4 PASS):** Cross-script Devanagari (`आदित्य चौधरी` / `९८११२२३३४४`) + FHIR typed `Patient.contact[]`/`mothers-name` + unfamiliar JSON linking; `Vijay`/`Vijaya` non-collision guard; single-patient multi-panel EHR `loc="doc"` handling; non-executing poison `.py` trap; determinism + alternate-secret unlinkability; AES-256-GCM CSPRNG uniqueness, AAD binding, tamper fail-closed, and `RAKSHA_SECRET` key-separation tests.
- **Controller & Vault Lifecycle Suite (`tools/test_controller_and_checkpoints.py`, 8 / 8 PASS):** Single-port static + API serving, CSRF/Origin/Host checks, cooperative pause/resume/cancel checkpoints, Workflow A raw `.json`/`.jsonl`/`.py` inspection + completed report rejection, AES-256-GCM vault creation + plaintext wipe + bit-flip tamper `HTTP 500` fail-closed verification.
- **Frontend Unit & Build Suite (`frontend/tests/reportParser.test.js`, 14 / 14 PASS):** Live schema guards separating Workflow A vs B, `normalizePrivacyAudit` propagation (`k_target`, `before_equivalence_classes`, `max_group_size`, `k_anonymity_satisfied`), and production Vite build.

---

## 14. Privacy–Utility Trade-offs

1. **District Broadening vs Small-Cohort Re-identification:** On the 48-patient practice dataset, zero `(age_band, gender, district)` cells naturally hold 5 patients (`before_min_group_size = 1`). Broadening `District` to the learned state/region (`Uttar Pradesh` / `[DISTRICT]`) guarantees `min_group_size = 5` (`groups_below_k = 0`) and defeats population-registry linkage while keeping `100.0%` of clinical fields (`avg_age_interval_years = 23.5`, `patients_retaining_gender_pct = 100.0%`, `normalized_certainty_penalty = 0.315`). On larger datasets with dense districts (`>= 5` patients/cell), our solver freezes those cells early (`10.0%` district retention on 700-master JSON, `ncp = 0.013`). Note that `check_dev.py` includes 92 registration CSV/TSV `District` strings inside its `"preserve"` reference list, accounting for `4,763 / 4,855 (98.1%)`.
2. **Shifted `Reg Date` Collision in Whole-File Substring Check:** In row 21 of `sanjeevani_registration.csv` (`PSN-904BBQ`, empty `DOB`), shifting `Reg Date` uniformly with `RAKSHA_SECRET=practice` landed on `30/10/2025`, matching another patient's suppressed baby DOB string when `check_dev.py` scans the entire file flatly. Every real `DOB` cell is masked, and row-level leaks remain `0`.
3. **Facility Geographic Headers & Sparse Clinical Conditions:** Official medical-preservation rules require keeping hospital names (e.g., `Sanjeevani Multispeciality Hospital, Lucknow`) intact. On extreme rare conditions in small cohorts (`<= 3` patients), suppressing demographic QIs protects demographic distinguishability, while unique clinical diagnoses remain preserved by policy.

---

## 15. Technical Limitations

- **Unseen Non-Indic Scripts & Rare Abbreviations:** Detection and transliteration cover English, Hinglish, and Devanagari; clinical notes in other regional Indian scripts (e.g., Tamil, Bengali, Telugu) fall back to structured/digit rules unless labeled in Latin/Devanagari.
- **Zero-Shot Unlabeled Narrative Names:** Completely unlabeled person names appearing inside unstructured prose with no title, honorific, relation cue, or structured name metadata can still evade rule-based NER without large statistical models.
- **Executable Python Logic:** Uploaded `.py` scripts are statically inspected via `ast` and `tokenize` and are **never executed**; scripts that compute patient records dynamically in loops/functions require exporting static JSON/JSONL first.
- **Aggregate / Non-Text Binary Inputs:** Unsupported formats (`.pdf`, `.jpg`, `.xml`, binary attachments) are safely quarantined rather than OCR-processed.
- **Clinical Narrative Quasi-Identifiers:** Rare procedures or clinical syndromes kept verbatim (`100%` utility preservation) alongside generalized age/gender bands remain a theoretical background-knowledge risk in very small populations, as `privacy.py` enforces `k = 5` specifically over demographic quasi-identifiers (`age`, `gender`, `geography`, `DOB`).

---

## 16. Interactive Unified Dashboard & Local Monitor (`tools/live_monitor.py` + `frontend/`)

A unified single-origin **Python HTTP Controller + React 18 / Vite / Tailwind CSS / Recharts** web application runs locally at `http://127.0.0.1:8765/` while keeping the official offline CLI (`main.py`) 100% standalone with zero browser/Node dependency.

- **Single-Port Origin & Two Clean Workflows:**
  - **Workflow A (Upload & De-Identify Raw Data):** Accepts `.json`, `.jsonl`, `.py`, `.txt`, `.csv`, `.tsv` files or custom field mappings, inspects schema/record counts without executing `.py`, seals staged uploads with **AES-256-GCM + HKDF-SHA256**, runs `main.py`, wipes ephemeral plaintext on completion, and dynamically hydrates all dashboard views.
  - **Workflow B (Completed Results Import):** Validates and loads completed `raksha-report/1` (`report.json`, `records.jsonl`, `progress.json`) bundles; rejects raw datasets with direct navigation to Workflow A.
- **11 Interactive Views & Linux Ready:** Landing Home, Live Execution Control, 13-KPI Main Dashboard, Privacy Analytics, 10-Stage Interactive Pipeline, Cross-Hospital Linkage Visualizer, `k`-Anonymity Explorer, FHIR R4 Bundle Graph, Raw/Completed Import Center (`#/import`), Live Benchmark Monitor, and 18-Technology Explainer. Using `HashRouter` and local CSS font stacks (zero external CDNs).
- **Guides:** See [frontend/README.md](frontend/README.md), [docs/FRONTEND_GUIDE.md](docs/FRONTEND_GUIDE.md), [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md), and [docs/LINUX_SETUP.md](docs/LINUX_SETUP.md).

```bash
# 1) Start unified localhost web app + API controller (http://127.0.0.1:8765/)
python3 tools/live_monitor.py --port 8765

# 2) Run automated frontend + controller + hidden-resilience tests
cd frontend && npm ci && npm test && npm run build && cd ..
python3 tools/test_controller_and_checkpoints.py
python3 tools/test_hidden_dataset_resilience.py
```
