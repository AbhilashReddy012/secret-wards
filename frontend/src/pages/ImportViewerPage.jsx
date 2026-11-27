import React, { useEffect, useMemo, useState } from 'react';
import { motion } from 'framer-motion';
import { useNavigate } from 'react-router-dom';
import {
  UploadCloud,
  FileJson,
  FileSpreadsheet,
  Download,
  Search,
  AlertCircle,
  CheckCircle2,
  RotateCcw,
  Trash2,
  Loader2,
  FolderOpen,
  Play,
  Pause,
  Square,
  ShieldCheck,
  ExternalLink
} from 'lucide-react';
import SourceBanner from '../components/SourceBanner';
import { useDashboard } from '../context/DashboardContext';
import {
  MAX_IMPORT_FILE_BYTES,
  inspectRawFilesClient
} from '../utils/reportParser';

const PAGE_SIZE = 20;
const RAW_ALLOWED_EXTS = ['.json', '.jsonl', '.py', '.txt', '.csv', '.tsv'];
const MAPPING_ROLE_OPTIONS = [
  'PATIENT_NAME',
  'RELATIVE_NAME',
  'MRN',
  'PHONE',
  'EMAIL',
  'AADHAAR',
  'ABHA',
  'PAN',
  'INSURANCE_ID',
  'ADDRESS',
  'DOB',
  'DATE',
  'AGE',
  'GENDER',
  'TEHSIL',
  'DISTRICT',
  'VILLAGE',
  'PIN',
  'MEDICAL_PRESERVE'
];

function formatBytesHuman(bytes) {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export default function ImportViewerPage() {
  const navigate = useNavigate();
  const {
    activeRun,
    runHistory,
    importLocalOutput,
    loadVerifiedBaseline,
    clearActiveRun,
    downloadSafeSummary,
    fetchRunRecords,
    controllerStatus,
    inspectRawUploadBatch,
    startRawUploadRun,
    pauseRun,
    resumeRun,
    cancelRun,
    validateRun,
    liveExecution,
    controllerActionBusy
  } = useDashboard();

  const [rawBatchFiles, setRawBatchFiles] = useState([]);
  const [rawPreview, setRawPreview] = useState(null);
  const [serverInspect, setServerInspect] = useState(null);
  const [fieldMapping, setFieldMapping] = useState({});
  const [rawDragOver, setRawDragOver] = useState(false);
  const [rawError, setRawError] = useState('');

  const handleRawFilesSelect = async (fileList) => {
    setRawError('');
    setServerInspect(null);
    setFieldMapping({});
    const chosenAll = Array.from(fileList || []);
    if (!chosenAll.length) return;
    const chosen = chosenAll.slice(0, 2000);
    if (chosenAll.length > 2000) {
      setRawError('Selection capped at 2,000 files per browser upload batch. Use CLI for >2,000 files.');
    }
    const parsed = [];
    let totalBytes = 0;
    for (const f of chosen) {
      const low = f.name.toLowerCase();
      if (f.name.startsWith('.')) continue;
      if (!RAW_ALLOWED_EXTS.some((ext) => low.endsWith(ext))) {
        setRawError(`"${f.name}" has an unsupported format. Workflow A accepts ${RAW_ALLOWED_EXTS.join(', ')} only.`);
        return;
      }
      if (f.size > 10 * 1024 * 1024) {
        setRawError(`"${f.name}" exceeds the 10 MB per-file safety bound.`);
        return;
      }
      totalBytes += f.size;
      if (totalBytes > 25 * 1024 * 1024) {
        setRawError('Combined upload batch exceeds the 25 MB safety limit.');
        return;
      }
      const rel = (f.webkitRelativePath || f.name).replaceAll('\\', '/').replace(/^\/+/, '');
      parsed.push({ relPath: rel, size: f.size, content: await f.text() });
    }
    if (!parsed.length) return;
    setRawBatchFiles(parsed);
    const localPrev = inspectRawFilesClient(parsed);
    setRawPreview(localPrev);

    if (controllerStatus === 'connected' && totalBytes <= 24 * 1024 * 1024) {
      const res = await inspectRawUploadBatch(parsed.map(({ relPath, content }) => ({ relPath, content })));
      if (res.ok && res.inspection) {
        setServerInspect(res.inspection);
      }
    }
  };

  const handleProcessRawBatch = async () => {
    setRawError('');
    if (!rawBatchFiles.length) {
      setRawError('Select raw .json, .jsonl, .py, .txt, .csv, or .tsv input files first.');
      return;
    }
    if (rawPreview?.completedReports > 0 || serverInspect?.completed_reports_detected > 0) {
      setRawError('Selected file is a completed raksha-report/1 report. Import it in Workflow B (Completed Results Import) below.');
      return;
    }
    if (controllerStatus !== 'connected') {
      setRawError('Local Python execution controller is offline. Start tools/live_monitor.py so the real Python backend can sanitize your files.');
      return;
    }
    const res = await startRawUploadRun(
      rawBatchFiles.map(({ relPath, content }) => ({ relPath, content })),
      fieldMapping
    );
    if (res.ok) {
      setRawBatchFiles([]);
      setRawPreview(null);
      setServerInspect(null);
      setFieldMapping({});
    } else {
      setRawError(res.error || 'Failed to launch raw processing run.');
    }
  };

  const handleClearRawBatch = () => {
    setRawBatchFiles([]);
    setRawPreview(null);
    setServerInspect(null);
    setFieldMapping({});
    setRawError('');
  };

  const [serverRecords, setServerRecords] = useState([]);
  useEffect(() => {
    let cancelled = false;
    const rid = activeRun?.controllerRun?.run_id;
    if (rid && activeRun?.sourceKind === 'live-completed' && (!activeRun.records || activeRun.records.length === 0)) {
      fetchRunRecords(rid, { offset: 0, limit: 250 }).then((res) => {
        if (!cancelled && res?.records) setServerRecords(res.records);
      });
    } else {
      setServerRecords([]);
    }
    return () => {
      cancelled = true;
    };
  }, [activeRun, fetchRunRecords]);

  const [reportFileName, setReportFileName] = useState('');
  const [reportText, setReportText] = useState('');
  const [recordsFileName, setRecordsFileName] = useState('');
  const [recordsText, setRecordsText] = useState('');
  const [runLabel, setRunLabel] = useState('');
  const [formError, setFormError] = useState('');
  const [isReading, setIsReading] = useState(false);

  const [activeTab, setActiveTab] = useState('files');
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [pageIdx, setPageIdx] = useState(0);

  const handleFileRead = async (file, target) => {
    if (!file) return;
    setFormError('');
    if (file.size > MAX_IMPORT_FILE_BYTES) {
      setFormError(`Selected file "${file.name}" exceeds the 25 MB browser safety limit.`);
      return;
    }
    setIsReading(true);
    try {
      const content = await file.text();
      if (target === 'report') {
        setReportFileName(file.name);
        setReportText(content);
      } else {
        setRecordsFileName(file.name);
        setRecordsText(content);
      }
    } catch {
      setFormError(`Unable to read selected file "${file.name}".`);
    } finally {
      setIsReading(false);
    }
  };

  const handleImportSubmit = (e) => {
    e.preventDefault();
    setFormError('');
    if (!reportText.trim()) {
      setFormError('Please select or drop a local output/report.json file first.');
      return;
    }
    const res = importLocalOutput({
      reportText,
      recordsText,
      label: runLabel
    });
    if (!res.ok) {
      setFormError(res.error);
      return;
    }
    setPageIdx(0);
    setRunLabel('');
  };

  const filesList = activeRun?.files || [];
  const recordsList = (activeRun?.records && activeRun.records.length > 0) ? activeRun.records : serverRecords;

  const filteredFiles = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return filesList.filter((item) => {
      if (statusFilter !== 'all' && item.status !== statusFilter) return false;
      if (!q) return true;
      return (
        (item.output || '').toLowerCase().includes(q) ||
        (item.reason || '').toLowerCase().includes(q) ||
        (item.inputHashPrefix || '').toLowerCase().includes(q)
      );
    });
  }, [filesList, searchQuery, statusFilter]);

  const filteredRecords = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return recordsList.filter((rec) => {
      if (statusFilter === 'linked' && !rec.patient) return false;
      if (statusFilter === 'unlinked' && rec.patient) return false;
      if (!q) return true;
      return (
        (rec.file || '').toLowerCase().includes(q) ||
        (rec.loc || '').toLowerCase().includes(q) ||
        (rec.patient || 'null').toLowerCase().includes(q)
      );
    });
  }, [recordsList, searchQuery, statusFilter]);

  const currentItems = activeTab === 'files' ? filteredFiles : filteredRecords;
  const totalPages = Math.max(1, Math.ceil(currentItems.length / PAGE_SIZE));
  const safePageIdx = Math.min(pageIdx, totalPages - 1);
  const pageSlice = currentItems.slice(safePageIdx * PAGE_SIZE, (safePageIdx + 1) * PAGE_SIZE);

  return (
    <div className="space-y-6 pb-8">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-extrabold tracking-tight text-slate-900 dark:text-white">
            Local Output Importer & Results Explorer
          </h1>
          <p className="mt-1 text-xs sm:text-sm text-slate-600 dark:text-slate-400">
            Load <code className="code-chip">output/report.json</code> and{' '}
            <code className="code-chip">output/records.jsonl</code> strictly inside your browser memory (zero uploads, zero raw PII storage).
          </p>
        </div>

        <motion.button
          whileTap={{ scale: 0.97 }}
          type="button"
          onClick={downloadSafeSummary}
          disabled={!activeRun}
          className="inline-flex items-center gap-2 rounded-xl border border-cyan-500/40 bg-cyan-500/15 px-4 py-2 text-xs font-bold text-cyan-800 dark:text-cyan-300 hover:bg-cyan-500/25 disabled:opacity-40 transition"
        >
          <Download className="h-4 w-4" />
          Download Safe Summary JSON
        </motion.button>
      </div>

      <SourceBanner />

      {/* WORKFLOW A: RAW DATASET IMPORT AND PROCESSING */}
      <div className="glass-panel rounded-3xl border border-amber-400/40 p-6 shadow-sm dark:shadow-glass space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <span className="inline-block rounded-full border border-amber-400/45 bg-amber-500/10 px-2.5 py-0.5 text-[11px] font-bold text-amber-800 dark:text-amber-300">
              Workflow A — Raw Healthcare Dataset Import &amp; Processing
            </span>
            <h2 className="mt-1.5 text-base font-extrabold text-slate-900 dark:text-white">
              Upload and Process Raw Healthcare Dataset (<code className="code-chip">.json</code>, <code className="code-chip">.jsonl</code>, <code className="code-chip">.py</code>, <code className="code-chip">.txt</code>, <code className="code-chip">.csv</code>, <code className="code-chip">.tsv</code>)
            </h2>
            <p className="mt-0.5 text-xs text-slate-600 dark:text-slate-400">
              Accepts raw arrays, nested envelopes, FHIR bundles, CSV/TSV tables, JSONL streams, and Python files (parsed safely with AST/tokenize and <strong>never executed</strong>). Generates real sanitized outputs and a fresh <code className="code-chip">raksha-report/1</code> report via the Python backend.
            </p>
          </div>
          <span
            className={`rounded-full border px-2.5 py-1 text-[11px] font-bold ${
              controllerStatus === 'connected'
                ? 'border-emerald-400/50 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                : 'border-rose-400/50 bg-rose-500/10 text-rose-700 dark:text-rose-300'
            }`}
          >
            {controllerStatus === 'connected' ? 'Python Controller Online' : 'Controller Offline'}
          </span>
        </div>

        {/* Drag-and-drop + Multiple Files + Folder Selection */}
        <div
          onDragOver={(e) => {
            e.preventDefault();
            setRawDragOver(true);
          }}
          onDragLeave={() => setRawDragOver(false)}
          onDrop={(e) => {
            e.preventDefault();
            setRawDragOver(false);
            handleRawFilesSelect(e.dataTransfer.files);
          }}
          className={`rounded-2xl border-2 border-dashed p-5 transition ${
            rawDragOver
              ? 'border-amber-400 bg-amber-500/15'
              : 'border-amber-400/45 bg-amber-500/5 dark:bg-slate-900/50'
          }`}
        >
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="space-y-1">
              <div className="text-xs font-extrabold text-slate-900 dark:text-white flex items-center gap-2">
                <UploadCloud className="h-4 w-4 text-amber-600 dark:text-amber-400" />
                Drag &amp; drop raw healthcare dataset files here
              </div>
              <div className="text-[11px] text-slate-600 dark:text-slate-400">
                Supports single or batch files up to 2,000 files / 10 MB per file / 25 MB total. Do not rename files to report.json.
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <label className="cursor-pointer rounded-xl border border-amber-500/50 bg-white dark:bg-slate-900 px-3.5 py-2 text-xs font-bold text-slate-800 dark:text-slate-100 hover:border-amber-400 transition">
                Select Raw Files
                <input
                  type="file"
                  multiple
                  accept=".json,.jsonl,.py,.txt,.csv,.tsv"
                  className="hidden"
                  onChange={(e) => handleRawFilesSelect(e.target.files)}
                />
              </label>
              <label className="cursor-pointer inline-flex items-center gap-1.5 rounded-xl border border-amber-500/50 bg-white dark:bg-slate-900 px-3.5 py-2 text-xs font-bold text-slate-800 dark:text-slate-100 hover:border-amber-400 transition">
                <FolderOpen className="h-3.5 w-3.5 text-amber-600 dark:text-amber-400" />
                Select Folder
                <input
                  type="file"
                  webkitdirectory=""
                  directory=""
                  multiple
                  className="hidden"
                  onChange={(e) => handleRawFilesSelect(e.target.files)}
                />
              </label>
            </div>
          </div>
        </div>

        {/* One-Click Downloadable .py Stress Test Datasets */}
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50 px-3.5 py-2.5 text-[11px]">
          <span className="font-bold text-slate-700 dark:text-slate-200">
            Download Sample <code className="code-chip">.py</code> Stress Datasets:
          </span>
          <div className="flex flex-wrap items-center gap-2">
            <a
              href="/api/sample-datasets/multi-file-1000plus-records.zip"
              download="secret_wards_4x1000_records_py.zip"
              className="rounded-lg border border-cyan-500/40 bg-cyan-500/10 px-2.5 py-1 font-bold text-cyan-800 dark:text-cyan-300 hover:bg-cyan-500/20 transition"
            >
              4×1,000 Records (.zip)
            </a>
            <a
              href="/api/sample-datasets/batch-1000-py-files.zip"
              download="secret_wards_1000_py_files.zip"
              className="rounded-lg border border-cyan-500/40 bg-cyan-500/10 px-2.5 py-1 font-bold text-cyan-800 dark:text-cyan-300 hover:bg-cyan-500/20 transition"
            >
              1,000 Separate .py Files (.zip)
            </a>
            <a
              href="/api/sample-datasets/files/opd_english_1000.py"
              download="opd_english_1000.py"
              className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 py-1 font-mono text-slate-700 dark:text-slate-300 hover:border-cyan-400 transition"
            >
              opd_english_1000.py
            </a>
            <a
              href="/api/sample-datasets/files/lab_hindi_hinglish_1000.py"
              download="lab_hindi_hinglish_1000.py"
              className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 py-1 font-mono text-slate-700 dark:text-slate-300 hover:border-cyan-400 transition"
            >
              lab_hindi_hinglish_1000.py
            </a>
            <a
              href="/api/sample-datasets/files/registration_kyc_1000.py"
              download="registration_kyc_1000.py"
              className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 py-1 font-mono text-slate-700 dark:text-slate-300 hover:border-cyan-400 transition"
            >
              registration_kyc_1000.py
            </a>
            <a
              href="/api/sample-datasets/files/discharge_summaries_1000.py"
              download="discharge_summaries_1000.py"
              className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 py-1 font-mono text-slate-700 dark:text-slate-300 hover:border-cyan-400 transition"
            >
              discharge_summaries_1000.py
            </a>
          </div>
        </div>

        {/* Pre-execution Schema & Validation Preview */}
        {rawPreview && (
          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-900/60 p-4 space-y-3 text-xs">
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <div>
                <div className="text-[10px] font-bold uppercase text-slate-500">Input Files</div>
                <div className="text-sm font-black text-slate-900 dark:text-white tabular-nums">
                  {serverInspect?.file_count ?? rawPreview.fileCount} file{(serverInspect?.file_count ?? rawPreview.fileCount) === 1 ? '' : 's'}
                </div>
              </div>
              <div>
                <div className="text-[10px] font-bold uppercase text-slate-500">Discovered Records</div>
                <div className="text-sm font-black text-cyan-700 dark:text-cyan-300 tabular-nums">
                  {serverInspect?.total_discovered_records ?? rawPreview.estimatedRecords} records
                </div>
              </div>
              <div>
                <div className="text-[10px] font-bold uppercase text-slate-500">Total Size</div>
                <div className="text-sm font-black text-slate-900 dark:text-white tabular-nums">
                  {formatBytesHuman(serverInspect?.total_bytes ?? rawPreview.totalBytes)}
                </div>
              </div>
              <div>
                <div className="text-[10px] font-bold uppercase text-slate-500">Formats / Categories</div>
                <div className="text-[11px] font-semibold text-slate-700 dark:text-slate-200">
                  {Object.entries(serverInspect?.extensions ?? rawPreview.extensions).map(([k, v]) => `${k}:${v}`).join(', ')}
                  {' • '}
                  {Object.entries(serverInspect?.categories ?? rawPreview.categories).map(([k, v]) => `${k}:${v}`).join(', ')}
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 text-[11px]">
              <span className="font-bold text-slate-600 dark:text-slate-400">Schema Detection:</span>
              {Object.entries(serverInspect?.schemas ?? rawPreview.schemas).map(([k, v]) => (
                <span key={k} className="rounded-md border border-cyan-500/35 bg-cyan-500/10 px-2 py-0.5 font-mono text-cyan-800 dark:text-cyan-300">
                  {k} ({v})
                </span>
              ))}
            </div>

            {((serverInspect?.warnings || rawPreview.warnings) || []).length > 0 && (
              <div className="space-y-1">
                {(serverInspect?.warnings || rawPreview.warnings).map((w, idx) => (
                  <div key={idx} className="rounded-lg border border-amber-400/40 bg-amber-500/10 px-3 py-1.5 text-[11px] font-semibold text-amber-800 dark:text-amber-200">
                    {w}
                  </div>
                ))}
              </div>
            )}

            {serverInspect?.unfamiliar_keys?.length > 0 && (
              <div className="space-y-2 border-t border-slate-200 dark:border-slate-800 pt-2.5">
                <div className="text-[11px] font-bold text-slate-700 dark:text-slate-300">
                  Optional Field-Mapping Overrides for Unfamiliar Keys (unknown text stays free-text scanned by default):
                </div>
                <div className="flex flex-wrap gap-2">
                  {serverInspect.unfamiliar_keys.slice(0, 12).map((ukey) => (
                    <label key={ukey} className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2 py-1 text-[11px]">
                      <code className="font-mono font-bold text-slate-800 dark:text-slate-200">{ukey}</code>
                      <select
                        value={fieldMapping[ukey] || ''}
                        onChange={(e) =>
                          setFieldMapping((prev) => {
                            const next = { ...prev };
                            if (!e.target.value) delete next[ukey];
                            else next[ukey] = e.target.value;
                            return next;
                          })
                        }
                        className="rounded border border-slate-300 dark:border-slate-700 bg-transparent px-1 py-0.5 text-[10px]"
                      >
                        <option value="">Auto (Free-Text / Heuristic)</option>
                        {MAPPING_ROLE_OPTIONS.map((roleOpt) => (
                          <option key={roleOpt} value={roleOpt}>{roleOpt}</option>
                        ))}
                      </select>
                    </label>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            disabled={!rawBatchFiles.length || controllerStatus !== 'connected' || controllerActionBusy}
            onClick={handleProcessRawBatch}
            className="inline-flex items-center gap-1.5 rounded-xl bg-amber-600 hover:bg-amber-500 px-4 py-2.5 text-xs font-extrabold text-white disabled:opacity-40 transition"
          >
            <Play className="h-3.5 w-3.5" />
            Start Backend Processing ({rawBatchFiles.length} file{rawBatchFiles.length === 1 ? '' : 's'})
          </button>

          {liveExecution && ['STARTING', 'SCANNING', 'PASS_1_EVIDENCE', 'CLUSTERING', 'RESUMING'].includes(liveExecution.state) && (
            <button
              type="button"
              onClick={() => pauseRun(liveExecution.run_id)}
              disabled={controllerActionBusy}
              className="inline-flex items-center gap-1.5 rounded-xl border border-amber-400/50 bg-amber-500/15 px-3 py-2 text-xs font-bold text-amber-800 dark:text-amber-300"
            >
              <Pause className="h-3.5 w-3.5" />
              Pause
            </button>
          )}
          {liveExecution && ['PAUSED', 'PAUSING'].includes(liveExecution.state) && (
            <button
              type="button"
              onClick={() => resumeRun(liveExecution.run_id)}
              disabled={controllerActionBusy}
              className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-3 py-2 text-xs font-bold text-white"
            >
              <Play className="h-3.5 w-3.5" />
              Resume
            </button>
          )}
          {liveExecution && ['STARTING', 'SCANNING', 'PASS_1_EVIDENCE', 'CLUSTERING', 'PASS_2_SANITIZE', 'WRITING_OUTPUTS', 'PAUSING', 'PAUSED', 'RESUMING'].includes(liveExecution.state) && (
            <button
              type="button"
              onClick={() => cancelRun(liveExecution.run_id)}
              className="inline-flex items-center gap-1.5 rounded-xl border border-rose-400/50 bg-rose-500/15 px-3 py-2 text-xs font-bold text-rose-700 dark:text-rose-300"
            >
              <Square className="h-3.5 w-3.5" />
              Cancel
            </button>
          )}
          {liveExecution?.state === 'COMPLETED' && (
            <>
              <button
                type="button"
                disabled={controllerActionBusy}
                onClick={() => validateRun(liveExecution.run_id)}
                className="inline-flex items-center gap-1.5 rounded-xl border border-cyan-500/45 bg-cyan-500/15 px-3 py-2 text-xs font-bold text-cyan-800 dark:text-cyan-300"
              >
                <ShieldCheck className="h-3.5 w-3.5" />
                Validate Contract
              </button>
              <button
                type="button"
                onClick={() => navigate('/dashboard')}
                className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-3.5 py-2 text-xs font-bold text-white"
              >
                <ExternalLink className="h-3.5 w-3.5" />
                View Results in Dashboard
              </button>
            </>
          )}
          {(rawBatchFiles.length > 0 || activeRun) && (
            <button
              type="button"
              onClick={() => {
                handleClearRawBatch();
                clearActiveRun();
              }}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 dark:border-slate-700 px-3 py-2 text-xs font-semibold text-slate-700 dark:text-slate-300"
            >
              <Trash2 className="h-3.5 w-3.5" />
              Clear Session
            </button>
          )}
        </div>

        {liveExecution && (
          <div className="rounded-xl border border-cyan-500/30 bg-cyan-500/5 px-4 py-2.5 text-xs text-slate-700 dark:text-slate-200 flex flex-wrap items-center justify-between gap-2">
            <span>
              <strong>Latest Backend Run:</strong> <code className="code-chip">{liveExecution.run_id}</code> • State:{' '}
              <strong>{liveExecution.state}</strong> • Stage: <code className="code-chip">{liveExecution.progress?.stage || liveExecution.stage}</code>
            </span>
            <span className="tabular-nums font-mono text-[11px]">
              Files: {liveExecution.progress?.processed_files ?? liveExecution.report_summary?.counts?.files_total ?? 0}/{liveExecution.progress?.total_files ?? liveExecution.expected_files ?? 0} • Entities: {Math.max(liveExecution.progress?.records_processed ?? 0, liveExecution.report_summary?.counts?.records_processed ?? 0, liveExecution.report_summary?.ingestion_summary?.data_entities_detected ?? 0)}
            </span>
          </div>
        )}

        {rawError && (
          <div role="alert" className="rounded-xl border border-rose-400/45 bg-rose-500/10 px-4 py-2 text-xs font-semibold text-rose-700 dark:text-rose-300">
            {rawError}
          </div>
        )}
      </div>

      {/* WORKFLOW B: COMPLETED RESULTS IMPORT */}
      <form
        onSubmit={handleImportSubmit}
        className="glass-panel rounded-3xl border border-cyan-500/30 p-6 shadow-sm dark:shadow-glass space-y-5"
      >
        <div>
          <span className="inline-block rounded-full border border-cyan-500/40 bg-cyan-500/10 px-2.5 py-0.5 text-[11px] font-bold text-cyan-800 dark:text-cyan-300">
            Workflow B — Import Completed Processing Results (Browser RAM Only)
          </span>
          <h2 className="mt-1.5 text-base font-extrabold text-slate-900 dark:text-white">
            Import Completed Processing Results (<code className="code-chip">report.json</code> &amp; <code className="code-chip">records.jsonl</code>)
          </h2>
          <p className="mt-0.5 text-xs text-slate-600 dark:text-slate-400">
            Strictly for finished output artifacts emitted by Secret Wards (<code className="code-chip">schema: raksha-report/1</code>). Raw healthcare datasets belong in Workflow A above.
          </p>
        </div>
        <div className="grid gap-4 md:grid-cols-2">
          <label
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => {
              e.preventDefault();
              handleFileRead(e.dataTransfer.files?.[0], 'report');
            }}
            className="flex cursor-pointer flex-col items-center justify-center rounded-2xl border-2 border-dashed border-slate-300 dark:border-cyan-500/35 bg-slate-50 dark:bg-slate-900/50 p-6 text-center hover:border-cyan-500 transition"
          >
            <FileJson className="h-8 w-8 text-cyan-600 dark:text-cyan-400" />
            <span className="mt-2 text-xs font-bold text-slate-900 dark:text-white">
              Select or Drop <code className="code-chip">report.json</code> (Required)
            </span>
            <span className="mt-1 text-[11px] text-slate-600 dark:text-slate-400">
              {reportFileName ? `Selected: ${reportFileName}` : 'Expected schema: raksha-report/1'}
            </span>
            <input
              type="file"
              accept=".json,application/json"
              className="hidden"
              onChange={(e) => handleFileRead(e.target.files?.[0], 'report')}
            />
          </label>

          <label
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => {
              e.preventDefault();
              handleFileRead(e.dataTransfer.files?.[0], 'records');
            }}
            className="flex cursor-pointer flex-col items-center justify-center rounded-2xl border-2 border-dashed border-slate-300 dark:border-emerald-500/35 bg-slate-50 dark:bg-slate-900/50 p-6 text-center hover:border-emerald-500 transition"
          >
            <FileSpreadsheet className="h-8 w-8 text-emerald-600 dark:text-emerald-400" />
            <span className="mt-2 text-xs font-bold text-slate-900 dark:text-white">
              Select or Drop <code className="code-chip">records.jsonl</code> (Optional)
            </span>
            <span className="mt-1 text-[11px] text-slate-600 dark:text-slate-400">
              {recordsFileName ? `Selected: ${recordsFileName}` : 'Populates sanitized index & top PSN clusters'}
            </span>
            <input
              type="file"
              accept=".jsonl,.ndjson,.txt"
              className="hidden"
              onChange={(e) => handleFileRead(e.target.files?.[0], 'records')}
            />
          </label>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <input
            type="text"
            value={runLabel}
            onChange={(e) => setRunLabel(e.target.value)}
            aria-label="Optional run label"
            placeholder="Optional run label (e.g. Ubuntu Offline Run #1)"
            className="flex-1 min-w-[220px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3.5 py-2 text-xs text-slate-900 dark:text-white focus:border-cyan-500 focus:outline-none"
          />

          <motion.button
            whileTap={{ scale: 0.97 }}
            type="submit"
            disabled={isReading}
            className="inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-cyan-500 to-emerald-500 px-5 py-2.5 text-xs font-extrabold text-white dark:text-slate-950 shadow hover:brightness-110 disabled:opacity-50 transition"
          >
            {isReading ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <UploadCloud className="h-4 w-4" />
            )}
            {isReading ? 'Reading Local File...' : 'Parse & Load Locally'}
          </motion.button>

          <motion.button
            whileTap={{ scale: 0.97 }}
            type="button"
            onClick={loadVerifiedBaseline}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900/70 px-3.5 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:border-cyan-500 transition"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            Verified Baseline
          </motion.button>

          <motion.button
            whileTap={{ scale: 0.97 }}
            type="button"
            onClick={clearActiveRun}
            className="inline-flex items-center gap-1.5 rounded-xl border border-rose-300 dark:border-rose-500/35 px-3.5 py-2 text-xs font-semibold text-rose-700 dark:text-rose-400 hover:bg-rose-500/10 transition"
          >
            <Trash2 className="h-3.5 w-3.5" />
            Clear State
          </motion.button>
        </div>

        {formError && (
          <div
            role="alert"
            className="flex items-center gap-2 rounded-xl border border-rose-300 dark:border-rose-500/40 bg-rose-50 dark:bg-rose-500/10 px-4 py-2.5 text-xs font-medium text-rose-800 dark:text-rose-300"
          >
            <AlertCircle className="h-4 w-4 shrink-0" />
            <span>{formError}</span>
          </div>
        )}

        {runHistory.length > 0 && (
          <div className="flex flex-wrap items-center gap-2 text-xs text-slate-600 dark:text-slate-400">
            <CheckCircle2 className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
            <span>
              <strong>Session Imports Queued ({runHistory.length}):</strong>{' '}
              {runHistory.map((r) => r.name).join(' • ')} (visible on Analytics multi-run chart once &ge; 2 runs)
            </span>
          </div>
        )}
      </form>

      {/* Searchable Table Inspector */}
      <div className="glass-panel rounded-3xl p-6 shadow-sm dark:shadow-glass">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 dark:border-slate-800 pb-4">
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              aria-pressed={activeTab === 'files'}
              onClick={() => {
                setActiveTab('files');
                setStatusFilter('all');
                setPageIdx(0);
              }}
              className={`rounded-xl px-3.5 py-2 text-xs font-bold transition ${
                activeTab === 'files'
                  ? 'bg-cyan-600 dark:bg-cyan-500 text-white dark:text-slate-950'
                  : 'border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-300'
              }`}
            >
              File Index ({filesList.length})
            </button>
            <button
              type="button"
              aria-pressed={activeTab === 'records'}
              onClick={() => {
                setActiveTab('records');
                setStatusFilter('all');
                setPageIdx(0);
              }}
              className={`rounded-xl px-3.5 py-2 text-xs font-bold transition ${
                activeTab === 'records'
                  ? 'bg-cyan-600 dark:bg-cyan-500 text-white dark:text-slate-950'
                  : 'border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-300'
              }`}
            >
              Sanitized Records Index ({recordsList.length})
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-2.5 h-3.5 w-3.5 text-slate-400" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => {
                  setSearchQuery(e.target.value);
                  setPageIdx(0);
                }}
                aria-label="Filter imported rows"
                placeholder="Filter by path, reason, or PSN..."
                className="rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 pl-8 pr-3 py-1.5 text-xs text-slate-900 dark:text-white focus:border-cyan-500 focus:outline-none"
              />
            </div>

            <select
              value={statusFilter}
              onChange={(e) => {
                setStatusFilter(e.target.value);
                setPageIdx(0);
              }}
              aria-label="Filter entries by status"
              className="rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-1.5 text-xs text-slate-900 dark:text-white focus:border-cyan-500 focus:outline-none"
            >
              <option value="all">All Entries</option>
              {activeTab === 'files' ? (
                <>
                  <option value="sanitized">Sanitized Only</option>
                  <option value="quarantined">Quarantined Only</option>
                </>
              ) : (
                <>
                  <option value="linked">Linked (PSN-) Only</option>
                  <option value="unlinked">Unlinked (null) Only</option>
                </>
              )}
            </select>
          </div>
        </div>

        {currentItems.length === 0 ? (
          <div className="py-10 text-center text-xs text-slate-600 dark:text-slate-400">
            {activeRun?.sourceKind === 'verified-benchmark' ? (
              <p className="max-w-lg mx-auto leading-relaxed">
                Individual file paths and records.jsonl rows are intentionally omitted from the bundled Verified Benchmark snapshot so zero dataset filenames ship inside frontend code. Drop your own local{' '}
                <code className="code-chip">report.json</code> &amp;{' '}
                <code className="code-chip">records.jsonl</code> above to inspect all rows safely in browser memory.
              </p>
            ) : (
              <p>No matching entries found. Import local report.json / records.jsonl above or adjust your filter.</p>
            )}
          </div>
        ) : (
          <>
            <div className="mt-4 overflow-x-auto">
              <table className="w-full min-w-[640px] text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 text-[11px] uppercase text-slate-600 dark:text-slate-400">
                    {activeTab === 'files' ? (
                      <>
                        <th className="py-2 pr-3">#</th>
                        <th className="py-2 pr-3">Input SHA-256 (Prefix)</th>
                        <th className="py-2 pr-3">Sanitized Output Path</th>
                        <th className="py-2 pr-3">Status</th>
                        <th className="py-2">Quarantine / Notes</th>
                      </>
                    ) : (
                      <>
                        <th className="py-2 pr-3">#</th>
                        <th className="py-2 pr-3">Sanitized File</th>
                        <th className="py-2 pr-3">Location Key</th>
                        <th className="py-2">Assigned Pseudonym (PSN-)</th>
                      </>
                    )}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200/70 dark:divide-slate-800/70">
                  {pageSlice.map((row, i) =>
                    activeTab === 'files' ? (
                      <tr key={`${row.inputHashPrefix}-${row.index}`} className="hover:bg-cyan-500/5">
                        <td className="py-2 pr-3 font-mono text-slate-500">{row.index + 1}</td>
                        <td className="py-2 pr-3 font-mono font-semibold text-cyan-700 dark:text-cyan-300">
                          {row.inputHashPrefix}…
                        </td>
                        <td className="py-2 pr-3 font-mono break-all">
                          {row.output || <span className="text-slate-500 dark:text-slate-400">null (quarantined)</span>}
                        </td>
                        <td className="py-2 pr-3">
                          <span
                            className={`rounded-full px-2 py-0.5 text-[11px] font-bold ${
                              row.status === 'sanitized'
                                ? 'bg-emerald-500/15 text-emerald-800 dark:text-emerald-300'
                                : 'bg-amber-500/15 text-amber-800 dark:text-amber-300'
                            }`}
                          >
                            {row.status}
                          </span>
                        </td>
                        <td className="py-2 font-mono font-semibold text-amber-800 dark:text-amber-300">
                          {row.reason || '—'}
                        </td>
                      </tr>
                    ) : (
                      <tr key={`${row.id}-${i}`} className="hover:bg-cyan-500/5">
                        <td className="py-2 pr-3 font-mono text-slate-500">{row.id}</td>
                        <td className="py-2 pr-3 font-mono break-all">{row.file}</td>
                        <td className="py-2 pr-3 font-mono font-semibold text-cyan-700 dark:text-cyan-300">
                          {row.loc}
                        </td>
                        <td className="py-2">
                          {row.patient ? (
                            <span className="rounded-md bg-violet-500/15 px-2 py-0.5 font-mono font-bold text-violet-800 dark:text-violet-300">
                              {row.patient}
                            </span>
                          ) : (
                            <span className="font-mono text-slate-500 dark:text-slate-400">
                              null (unlinked singleton)
                            </span>
                          )}
                        </td>
                      </tr>
                    )
                  )}
                </tbody>
              </table>
            </div>

            {totalPages > 1 && (
              <div className="mt-4 flex items-center justify-between text-xs text-slate-600 dark:text-slate-400">
                <span>
                  Page {safePageIdx + 1} of {totalPages} ({currentItems.length} rows)
                </span>
                <div className="flex gap-2">
                  <button
                    type="button"
                    aria-label="Previous page"
                    disabled={safePageIdx === 0}
                    onClick={() => setPageIdx((p) => Math.max(0, p - 1))}
                    className="rounded-lg border border-slate-300 dark:border-slate-700 px-3 py-1 font-semibold disabled:opacity-40 hover:border-cyan-500 transition"
                  >
                    Prev
                  </button>
                  <button
                    type="button"
                    aria-label="Next page"
                    disabled={safePageIdx >= totalPages - 1}
                    onClick={() => setPageIdx((p) => Math.min(totalPages - 1, p + 1))}
                    className="rounded-lg border border-slate-300 dark:border-slate-700 px-3 py-1 font-semibold disabled:opacity-40 hover:border-cyan-500 transition"
                  >
                    Next
                  </button>
                </div>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}
