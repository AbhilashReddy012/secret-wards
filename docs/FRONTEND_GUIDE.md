# Secret Wards — Frontend Dashboard User Guide

## Workflow Overview

1. **Run the Python De-Identification CLI (100% Standalone):**
   ```bash
   export RAKSHA_SECRET="your-secret-key"
   python3 main.py --input /path/to/raw_input --output ./out
   ```
   This emits:
   - `out/sanitized/` (anonymized CSV, TSV, JSON, FHIR R4, TXT files)
   - `out/report.json` (`schema: "raksha-report/1"` telemetry & `privacy_audit`)
   - `out/records.jsonl` (pseudonymous record index)

2. **Start the Dashboard Locally (`frontend/`):**
   ```bash
   cd frontend
   npm install
   npm run dev
   ```
   Open `http://127.0.0.1:5173` in Firefox or Chromium.

3. **Inspect Verified Stage 6 Baseline OR Load Local Output:**
   - Upon opening, the app displays the **Verified Stage 6 Practice Telemetry Snapshot** (non-identifying aggregate counts only) alongside illustrative fictional demos on Pipeline, Linkage, k-Anonymity, and FHIR views.
   - Navigate to **Import & Results (`#/import`)** to drag and drop your local `out/report.json` (and optionally `out/records.jsonl`).
   - Validation runs immediately in browser memory:
     - Missing evaluator fields (`pii_leakage_pct`, `canaries_leaked`, `linkage_f05`, `fhir_unresolved_references`) remain `Not available` rather than being invented.
     - Import two or more local `report.json` runs in one session to populate the **Multi-Run History Line Chart** on **Privacy Analytics (`#/analytics`)**.
     - Click **Download Safe Summary JSON** to export aggregate audit metrics without any raw PII or secret keys.

4. **Dark / Light Theme & Privacy Note:**
   - The Sun/Moon switcher in the header and sidebar toggles smoothly between Deep Navy Dark Mode and High-Contrast Slate Light Mode (charts, tooltips, modals, and toasts adapt dynamically).
   - Initial theme follows your OS `prefers-color-scheme`; manual switches are intentionally session-only (resetting on full reload) because persistent browser storage (`localStorage`/`sessionStorage`) is disabled by design.
