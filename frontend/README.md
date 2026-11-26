# Secret Wards Frontend Dashboard (`frontend/`)

Interactive, offline-capable **React + Vite + Tailwind CSS + Recharts + Framer Motion** audit and visualization dashboard for **Secret Wards** (**Team Bug Stupifiers**, Yugaantar DevForge — Track 3).

## Strict Backend Decoupling & Privacy Design

- **Zero backend modification required:** The Python privacy pipeline (`main.py`, `freetext_pii.py`, `hidden_pii.py`, `linkage.py`, `privacy.py`) remains 100% standard-library only and runs offline on CPU via `python3 main.py --input {input} --output {output}`.
- **Client-side only & Theme Privacy:** `frontend/` never starts external APIs, never accesses `dev/truth/truth.json` or raw patient input folders, never stores imported records or settings in `localStorage`/`sessionStorage`, and never sends any data over a network. Initial theme defaults to your OS `prefers-color-scheme`; any Dark/Light switch applies smoothly for the current session and resets cleanly after a full reload.
- **Honest telemetry:** Only consumes `output/report.json` (`schema: "raksha-report/1"`) and `output/records.jsonl` in browser memory. Any ground-truth evaluator field omitted by `report.json` displays cleanly as **`Not available`**.

## Pages Included

1. **Landing Home (`/`)** — Overview, team branding, Raw -> Protected fictional transformation widget, verified Stage 6 summary.
2. **Main Dashboard (`/dashboard`)** — 13 metric telemetry cards (`files_total`, `files_sanitized`, `files_quarantined`, `records_processed`, `identifiers_detected`, leakage/canaries/medical preservation, linkage F0.5, equivalence classes, `min_group_size`, runtime, RSS memory) + quarantine/format breakdown.
3. **Privacy Analytics (`/analytics`)** — Recharts Pie/Donut splits, Directory Bar chart, Stage 0 -> Stage 6 verified comparison bar chart, and session Multi-Run trend Line chart.
4. **Pipeline Stages (`/pipeline`)** — Clickable 10-stage interactive walkthrough mapped to exact Python files and function symbols.
5. **Patient Linkage (`/linkage`)** — Cross-hospital transliteration, phonetic skeleton, and conflict-rejection explainer (`0` wrong merges).
6. **k-Anonymity & Privacy (`/k-anonymity`)** — Quasi-identifier trade-offs (`min_group_size: 5`, NCP, age intervals, unified +/-180d date shifting) + fictional cohort visualizer.
7. **FHIR Validation (`/fhir`)** — Synchronized FHIR R4 `Bundle -> Patient -> Encounter -> Observation -> DocumentReference` reference graph explorer.
8. **Import & Results (`/import`)** — Drag-and-drop local `report.json` + `records.jsonl` parser, validation, searchable tables, and safe aggregate JSON summary download.
9. **Tech Explainer (`/technologies`)** — Searchable reference covering all 18 backend and frontend technologies.

## Running on Ubuntu / Linux

```bash
cd frontend
npm install
npm run dev       # Development server on http://127.0.0.1:5173
```

### Production Build & Preview

```bash
cd frontend
npm run build     # Emits portable relative-path assets (`base: './'`) into frontend/dist/
npm run preview   # Previews built bundle on http://127.0.0.1:4173
```

### Running Frontend Unit Tests

```bash
cd frontend
npm test          # Runs Node built-in test runner on tests/reportParser.test.js
```
