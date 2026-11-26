# Secret Wards — Full-Stack System Architecture

## Decoupled Two-Tier Architecture

Secret Wards separates **execution & privacy enforcement** (pure standard-library Python CLI) from **audit visualization** (static offline-ready React dashboard) so submission checks run cleanly with zero Node/browser overhead.

```mermaid
flowchart LR
    A["Raw Clinical Inputs (CSV / TSV / JSON / FHIR / TXT)"] --> B["Pass 1: Discovery, Security Guard & Evidence Extraction (hidden_pii.py + linkage.py)"]
    B --> C["Conflict-Aware Identity Clustering (linkage.py)"]
    C --> D["k-Anonymity Generalization Solver k=5 (privacy.py)"]
    D --> E["Pass 2: Unified Date Shifts, Multilingual Scrubbing & FHIR Remapping (main.py + freetext_pii.py)"]
    E --> F["Contract Outputs: out/sanitized/, out/report.json, out/records.jsonl"]
    F -. "Manual Local Browser Import (In-Memory Only)" .-> G["React + Vite + Tailwind Privacy Dashboard (frontend/)"]
```

## Module Responsibilities

| Component | Technology | Responsibility |
| --- | --- | --- |
| `main.py` | Python Stdlib | CLI orchestrator, structured CSV/TSV/JSON cleaning, HMAC-SHA256 + Crockford Base32 `PSN-` pseudonyms, FHIR reference remapping, contract serialization |
| `freetext_pii.py` | Python `re` + `unicodedata` | Shield-and-restore medical protector, English/Hinglish/Devanagari PII redaction, inline date shifting, address scrubber |
| `hidden_pii.py` | Python `base64` + `pathlib` | Symlink escape guard, filename/directory scrubbers, safe Base64 attachment decode/scrub/re-encode |
| `linkage.py` | Python Stdlib | Devanagari-to-Latin transliteration, phonetic folding, consonant skeletons, non-transitive whole-cluster conflict rejection |
| `privacy.py` | Python Stdlib | Hierarchical geography generalization, 1D DP age interval merging, certainty penalty (`NCP`) audit, unified shift map |
| `frontend/` | React 18, Vite 6, Tailwind CSS 3, Recharts, Framer Motion, Lucide | 9-page interactive dashboard parsing `report.json` & `records.jsonl` client-side in memory with zero external network calls |
