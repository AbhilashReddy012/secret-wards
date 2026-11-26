# Linux & Ubuntu Compatibility Setup Guide

All Secret Wards backend and frontend tooling works natively on **Ubuntu / Debian / standard Linux** without external cloud services, proprietary OS APIs, or internet connectivity at runtime.

## 1. Prerequisites (Linux)

- **Python:** 3.10+ (stdlib-only — no heavy third-party ML libraries required; `pip install -r requirements.txt` is clean).
- **Node.js & npm (Frontend only):** Node 18+ or Node 20 LTS (`node -v`, `npm -v`).

On Ubuntu / Debian:

```bash
sudo apt-get update
sudo apt-get install -y python3 python3-venv python3-pip
# For frontend builds (optional, separate from evaluation CLI):
# Install Node.js 20 LTS via distro/nodesource/nvm as preferred
```

## 2. Backend Verification (Submission Sandbox Command)

```bash
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt

export RAKSHA_SECRET="practice"
python3 main.py --input ../Secret-Wards-ToolKit/dev/input --output ./out
```

Verify output contract and pre-submission checks:

```bash
python3 ../Secret-Wards-ToolKit/validate_output.py --input ../Secret-Wards-ToolKit/dev/input --output ./out
python3 ../Secret-Wards-ToolKit/check_dev.py --output ./out
python3 ../Secret-Wards-ToolKit/check_submission.py --repo . --run
```

## 3. Frontend Dashboard (Local Static Build & Offline Preview)

```bash
cd frontend
npm install
npm run test     # Verifies JSON/JSONL parser and zero OS-specific paths
npm run build    # Produces portable relative-path dist/ (`base: './'`)
npm run preview  # Serves production build at http://127.0.0.1:4173
```

## 4. Linux Portability Guarantees Applied

- All filesystem operations use `pathlib` / POSIX `/` separators with symlink escape containment.
- `main.py` normalizes `resource.getrusage(resource.RUSAGE_SELF).ru_maxrss` cleanly across Linux (KiB -> MB) and macOS (bytes -> MB).
- `frontend/vite.config.js` configures `base: './'` and `HashRouter` so the static `dist/` folder works behind Nginx, Apache, or `vite preview` without rewrite rules.
- Zero Google Fonts, CDN scripts, or external network requests inside `index.html` or React components.
- Case-exact ES module imports matching Linux case-sensitive filesystems (`ext4` / `xfs`).
