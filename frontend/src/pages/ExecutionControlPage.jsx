import React, { useEffect, useState } from 'react';
import { motion } from 'framer-motion';
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  Cpu,
  Database,
  Download,
  ExternalLink,
  HardDrive,
  Pause,
  Play,
  RefreshCw,
  ShieldCheck,
  Square,
  Trash2,
  XCircle
} from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { useDashboard } from '../context/DashboardContext';

const ACTIVE_STATES = new Set([
  'STARTING',
  'SCANNING',
  'PASS_1_EVIDENCE',
  'CLUSTERING',
  'PASS_2_SANITIZE',
  'WRITING_OUTPUTS',
  'PAUSING',
  'PAUSED',
  'RESUMING',
  'CANCELLING',
  'VALIDATING'
]);

const PAUSABLE_STATES = new Set([
  'STARTING',
  'SCANNING',
  'PASS_1_EVIDENCE',
  'CLUSTERING',
  'PASS_2_SANITIZE',
  'RESUMING'
]);

const STAGE_ORDER = [
  { key: 'scanning', label: '1. Input Scanning' },
  { key: 'pass1_evidence', label: '2. Pass 1 Evidence' },
  { key: 'clustering', label: '3. Clustering & k-Anon' },
  { key: 'pass2_sanitize', label: '4. Pass 2 Sanitize' },
  { key: 'writing_outputs', label: '5. Contract Outputs' }
];

function stateBadgeClass(state) {
  switch (state) {
    case 'COMPLETED':
      return 'border-emerald-400/50 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300';
    case 'PAUSED':
    case 'PAUSING':
      return 'border-amber-400/50 bg-amber-500/15 text-amber-800 dark:text-amber-300';
    case 'CANCELLED':
    case 'CANCELLING':
    case 'FAILED':
      return 'border-rose-400/50 bg-rose-500/15 text-rose-700 dark:text-rose-300';
    case 'SCANNING':
    case 'PASS_1_EVIDENCE':
    case 'CLUSTERING':
    case 'PASS_2_SANITIZE':
    case 'WRITING_OUTPUTS':
    case 'STARTING':
    case 'RESUMING':
    case 'VALIDATING':
      return 'border-cyan-400/50 bg-cyan-500/15 text-cyan-800 dark:text-cyan-300';
    default:
      return 'border-slate-300 dark:border-slate-700 bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300';
  }
}

export default function ExecutionControlPage() {
  const navigate = useNavigate();
  const {
    activeRun,
    controllerStatus,
    datasetsCatalog,
    controllerRuns,
    activeControllerRunId,
    selectedControllerRunId,
    setSelectedControllerRunId,
    liveExecution,
    controllerActionBusy,
    refreshController,
    startRun,
    pauseRun,
    resumeRun,
    cancelRun,
    validateRun,
    switchActiveRun,
    clearActiveRun,
    downloadSafeSummary
  } = useDashboard();

  const [selectedDatasetId, setSelectedDatasetId] = useState('official_200');

  useEffect(() => {
    if (datasetsCatalog.length > 0 && !datasetsCatalog.some((d) => d.dataset_id === selectedDatasetId && d.exists)) {
      const firstValid = datasetsCatalog.find((d) => d.exists) || datasetsCatalog[0];
      if (firstValid) setSelectedDatasetId(firstValid.dataset_id);
    }
  }, [datasetsCatalog, selectedDatasetId]);

  const inspectedRun = liveExecution || null;
  const inspectedState = inspectedRun?.state || 'IDLE';
  const progress = inspectedRun?.progress || {};
  const isGlobalRunning =
    Boolean(activeControllerRunId) || controllerRuns.some((r) => ACTIVE_STATES.has(r.state));
  const canStart = controllerStatus === 'connected' && !isGlobalRunning && !controllerActionBusy;
  const canPause = Boolean(inspectedRun) && PAUSABLE_STATES.has(inspectedState) && !controllerActionBusy;
  const canResume =
    Boolean(inspectedRun) && (inspectedState === 'PAUSED' || inspectedState === 'PAUSING') && !controllerActionBusy;
  const canCancel = Boolean(inspectedRun) && ACTIVE_STATES.has(inspectedState) && inspectedState !== 'CANCELLING';
  const canValidate = Boolean(inspectedRun) && inspectedState === 'COMPLETED' && !controllerActionBusy;
  const canViewResults = Boolean(inspectedRun) && inspectedState === 'COMPLETED';

  const selectedDataset = datasetsCatalog.find((d) => d.dataset_id === selectedDatasetId) || null;
  const totalFiles = progress.total_files ?? inspectedRun?.expected_files ?? 0;
  const p1Done = progress.pass1_processed ?? 0;
  const p2Done = progress.processed_files ?? 0;
  const p1Pct = totalFiles > 0 ? Math.min(100, Math.round((p1Done / totalFiles) * 100)) : 0;
  const p2Pct = totalFiles > 0 ? Math.min(100, Math.round((p2Done / totalFiles) * 100)) : 0;

  const val = inspectedRun?.validation || null;
  const officialEval = val?.eval_mode === 'official_check_dev' ? val.evaluator : null;
  const isSynEval = val?.eval_mode === 'synthetic_eval_500' || val?.eval_mode === 'synthetic_eval_700';
  const synEval = isSynEval ? val.evaluator?.synthetic_eval : null;
  const synFhir = isSynEval ? val.evaluator?.fhir_check : null;

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="glass-panel rounded-3xl p-6 shadow-sm dark:shadow-glass">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <div className="inline-flex items-center gap-2 rounded-full border border-cyan-500/35 bg-cyan-500/10 px-3 py-1 text-xs font-bold text-cyan-800 dark:text-cyan-300">
              <Activity className="h-3.5 w-3.5" />
              Local Subprocess Controller & Safe Checkpoints
            </div>
            <h1 className="mt-2.5 text-2xl font-black tracking-tight text-slate-900 dark:text-white">
              Backend Execution Control Centre
            </h1>
            <p className="mt-1 max-w-3xl text-xs leading-relaxed text-slate-600 dark:text-slate-300">
              Launch real offline de-identification runs on allowlisted local datasets, pause or cancel safely at
              file checkpoints, validate outputs against the hackathon contract, and publish results across every dashboard page.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <span
              className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-bold ${
                controllerStatus === 'connected'
                  ? 'border-emerald-400/50 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                  : 'border-rose-400/50 bg-rose-500/15 text-rose-700 dark:text-rose-300'
              }`}
            >
              <span
                className={`h-2 w-2 rounded-full ${
                  controllerStatus === 'connected' ? 'bg-emerald-500 animate-pulse' : 'bg-rose-500'
                }`}
              />
              {controllerStatus === 'connected'
                ? 'Controller Connected (127.0.0.1:8765)'
                : controllerStatus === 'checking'
                  ? 'Checking Controller...'
                  : 'Controller Offline'}
            </span>
            <motion.button
              whileTap={{ scale: 0.97 }}
              type="button"
              onClick={refreshController}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900/70 px-3 py-1.5 text-xs font-bold text-slate-700 dark:text-slate-200 hover:border-cyan-500 transition"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              Refresh
            </motion.button>
          </div>
        </div>
      </div>

      {/* Step 1 & Step 2: Dataset Selection + Clear Launch Plan + Controls */}
      <div className="grid gap-6 lg:grid-cols-12">
        <div className="glass-panel rounded-3xl p-6 lg:col-span-5 shadow-sm dark:shadow-glass">
          <h2 className="text-sm font-extrabold uppercase tracking-wider text-slate-700 dark:text-slate-300">
            1. Select Allowlisted Dataset
          </h2>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            Only pre-verified local directories can be launched (arbitrary path traversal blocked).
          </p>

          <div className="mt-4 space-y-3">
            {datasetsCatalog.length === 0 ? (
              <div className="rounded-2xl border border-dashed border-slate-300 dark:border-slate-700 p-4 text-xs text-slate-500">
                Waiting for local controller on <code className="code-chip">http://127.0.0.1:8765</code>...
              </div>
            ) : (
              datasetsCatalog.map((ds) => {
                const isSelected = ds.dataset_id === selectedDatasetId;
                return (
                  <button
                    key={ds.dataset_id}
                    type="button"
                    disabled={!ds.exists || isGlobalRunning}
                    onClick={() => setSelectedDatasetId(ds.dataset_id)}
                    className={`w-full rounded-2xl border p-4 text-left transition ${
                      isSelected
                        ? 'border-cyan-500 bg-cyan-500/10 ring-1 ring-cyan-500/40'
                        : 'border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50 hover:border-cyan-400/50'
                    } disabled:opacity-55`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-bold text-xs text-slate-900 dark:text-white flex items-center gap-2">
                        <Database className="h-3.5 w-3.5 text-cyan-600 dark:text-cyan-400" />
                        {ds.label}
                      </span>
                      <span className="rounded-full bg-slate-900/10 dark:bg-white/10 px-2.5 py-0.5 font-mono text-[11px] font-bold text-slate-800 dark:text-slate-200">
                        {ds.exists ? `${ds.file_count} files` : 'Missing'}
                      </span>
                    </div>
                    <p className="mt-1.5 text-[11px] leading-relaxed text-slate-600 dark:text-slate-400">
                      {ds.description}
                    </p>
                    <div className="mt-2 flex items-center justify-between text-[10px] font-semibold text-cyan-700 dark:text-cyan-400">
                      <span>ID: {ds.dataset_id}</span>
                      <span>Validator: {ds.validator_mode}</span>
                    </div>
                  </button>
                );
              })
            )}
          </div>
        </div>

        <div className="glass-panel rounded-3xl p-6 lg:col-span-7 shadow-sm dark:shadow-glass flex flex-col justify-between gap-5">
          <div>
            <h2 className="text-sm font-extrabold uppercase tracking-wider text-slate-700 dark:text-slate-300">
              2. Execution Plan & Live Process Controls
            </h2>

            {selectedDataset ? (
              <div className="mt-3 rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-900/60 p-4 text-xs">
                <div className="font-bold text-slate-900 dark:text-white">
                  What Will Run: <span className="text-cyan-700 dark:text-cyan-400">{selectedDataset.label}</span>
                </div>
                <div className="mt-1.5 grid gap-2 sm:grid-cols-3 text-[11px] text-slate-600 dark:text-slate-300">
                  <div>
                    <strong>Input Count:</strong> {selectedDataset.file_count} files (read-only)
                  </div>
                  <div>
                    <strong>Output Isolation:</strong> Isolated <code className="code-chip">runs/&lt;run_id&gt;/output</code>
                  </div>
                  <div>
                    <strong>Validation:</strong> {selectedDataset.validator_mode}
                  </div>
                </div>
              </div>
            ) : null}

            {/* Control Buttons */}
            <div className="mt-4 flex flex-wrap gap-2.5">
              <motion.button
                whileTap={{ scale: 0.97 }}
                type="button"
                disabled={!canStart || !selectedDataset?.exists}
                onClick={() => startRun(selectedDatasetId)}
                className="inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-cyan-500 to-emerald-500 px-4 py-2.5 text-xs font-extrabold text-white dark:text-slate-950 shadow hover:brightness-110 disabled:opacity-45 disabled:cursor-not-allowed transition"
              >
                <Play className="h-4 w-4" />
                Start Processing
              </motion.button>

              <motion.button
                whileTap={{ scale: 0.97 }}
                type="button"
                disabled={!canPause}
                onClick={() => pauseRun(inspectedRun?.run_id)}
                className="inline-flex items-center gap-1.5 rounded-xl border border-amber-400/60 bg-amber-500/15 px-3.5 py-2 text-xs font-bold text-amber-800 dark:text-amber-300 hover:bg-amber-500/25 disabled:opacity-40 disabled:cursor-not-allowed transition"
              >
                <Pause className="h-3.5 w-3.5" />
                Pause
              </motion.button>

              <motion.button
                whileTap={{ scale: 0.97 }}
                type="button"
                disabled={!canResume}
                onClick={() => resumeRun(inspectedRun?.run_id)}
                className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-400/60 bg-emerald-500/15 px-3.5 py-2 text-xs font-bold text-emerald-800 dark:text-emerald-300 hover:bg-emerald-500/25 disabled:opacity-40 disabled:cursor-not-allowed transition"
              >
                <Play className="h-3.5 w-3.5" />
                Resume
              </motion.button>

              <motion.button
                whileTap={{ scale: 0.97 }}
                type="button"
                disabled={!canCancel}
                onClick={() => cancelRun(inspectedRun?.run_id)}
                className="inline-flex items-center gap-1.5 rounded-xl border border-rose-400/60 bg-rose-500/15 px-3.5 py-2 text-xs font-bold text-rose-700 dark:text-rose-300 hover:bg-rose-500/25 disabled:opacity-40 disabled:cursor-not-allowed transition"
              >
                <Square className="h-3.5 w-3.5" />
                Cancel Run
              </motion.button>

              <motion.button
                whileTap={{ scale: 0.97 }}
                type="button"
                disabled={!canValidate}
                onClick={() => validateRun(inspectedRun?.run_id)}
                className="inline-flex items-center gap-1.5 rounded-xl border border-cyan-500/50 bg-cyan-500/15 px-3.5 py-2 text-xs font-bold text-cyan-800 dark:text-cyan-300 hover:bg-cyan-500/25 disabled:opacity-40 disabled:cursor-not-allowed transition"
              >
                <ShieldCheck className="h-3.5 w-3.5" />
                Run Validation
              </motion.button>
            </div>
          </div>

          {/* Secondary Utility Actions */}
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 dark:border-slate-800 pt-4">
            <div className="flex flex-wrap gap-2">
              <motion.button
                whileTap={{ scale: 0.97 }}
                type="button"
                disabled={!canViewResults}
                onClick={async () => {
                  await switchActiveRun(inspectedRun.run_id);
                  navigate('/dashboard');
                }}
                className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900/70 px-3 py-1.5 text-xs font-bold text-slate-800 dark:text-slate-200 hover:border-cyan-500 disabled:opacity-40 transition"
              >
                <ExternalLink className="h-3.5 w-3.5 text-cyan-600 dark:text-cyan-400" />
                View Results in Dashboard
              </motion.button>

              <motion.button
                whileTap={{ scale: 0.97 }}
                type="button"
                disabled={!activeRun}
                onClick={downloadSafeSummary}
                className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900/70 px-3 py-1.5 text-xs font-bold text-slate-800 dark:text-slate-200 hover:border-cyan-500 disabled:opacity-40 transition"
              >
                <Download className="h-3.5 w-3.5" />
                Download Safe Summary
              </motion.button>
            </div>

            <motion.button
              whileTap={{ scale: 0.97 }}
              type="button"
              onClick={clearActiveRun}
              className="inline-flex items-center gap-1.5 rounded-xl border border-rose-300 dark:border-rose-500/40 px-3 py-1.5 text-xs font-bold text-rose-700 dark:text-rose-400 hover:bg-rose-500/10 transition"
            >
              <Trash2 className="h-3.5 w-3.5" />
              Clear Current Session
            </motion.button>
          </div>
        </div>
      </div>

      {/* Step 3: Live Execution Progress & Stage Stepper */}
      <div className="glass-panel rounded-3xl p-6 shadow-sm dark:shadow-glass">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 dark:border-slate-800 pb-4">
          <div>
            <h2 className="text-base font-extrabold text-slate-900 dark:text-white">
              Live Pipeline Status:{' '}
              <span className="font-mono text-sm text-cyan-700 dark:text-cyan-300">
                {inspectedRun ? inspectedRun.run_id : 'No run executed in current session yet'}
              </span>
            </h2>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              {inspectedRun
                ? `${inspectedRun.dataset_label} • Active Category: ${progress.current_category || 'idle'}`
                : 'Select a dataset above and press Start Processing to watch real subprocess progress.'}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {inspectedRun?.stalled && (
              <span className="inline-flex items-center gap-1.5 rounded-full border border-rose-400/60 bg-rose-500/15 px-3 py-1 text-xs font-bold text-rose-700 dark:text-rose-300">
                <AlertTriangle className="h-3.5 w-3.5" />
                Stall Warning ({inspectedRun.stall_seconds}s without heartbeat)
              </span>
            )}
            <span className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 font-mono text-xs font-extrabold ${stateBadgeClass(inspectedState)}`}>
              {inspectedState}
            </span>
          </div>
        </div>

        {/* 5-Stage Checkpoints */}
        <div className="mt-5 grid gap-3 sm:grid-cols-5">
          {STAGE_ORDER.map((st) => {
            const info = (progress.stages && progress.stages[st.key]) || { status: 'pending', elapsed_seconds: 0 };
            const status = inspectedState === 'COMPLETED' ? 'completed' : inspectedState === 'CANCELLED' && info.status === 'running' ? 'cancelled' : info.status;
            const style =
              status === 'completed'
                ? 'border-emerald-400/45 bg-emerald-500/10 text-emerald-800 dark:text-emerald-300'
                : status === 'running'
                  ? 'border-cyan-400 bg-cyan-500/15 text-cyan-800 dark:text-cyan-200 ring-1 ring-cyan-500/40'
                  : status === 'paused'
                    ? 'border-amber-400 bg-amber-500/15 text-amber-800 dark:text-amber-300'
                    : status === 'cancelled' || status === 'failed'
                      ? 'border-rose-400/50 bg-rose-500/10 text-rose-700 dark:text-rose-300'
                      : 'border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/50 text-slate-500 dark:text-slate-400';
            return (
              <div key={st.key} className={`rounded-2xl border p-3.5 text-xs ${style}`}>
                <div className="flex items-center justify-between gap-1 font-bold">
                  <span>{st.label}</span>
                  {status === 'completed' && <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />}
                  {status === 'paused' && <Pause className="h-3.5 w-3.5 shrink-0" />}
                  {status === 'cancelled' && <XCircle className="h-3.5 w-3.5 shrink-0" />}
                </div>
                <div className="mt-1.5 flex items-center justify-between text-[11px] font-mono opacity-90">
                  <span className="uppercase">{status}</span>
                  <span>{typeof info.elapsed_seconds === 'number' ? `${info.elapsed_seconds.toFixed(2)}s` : '0.00s'}</span>
                </div>
              </div>
            );
          })}
        </div>

        {/* Dual Pass Progress Bars */}
        <div className="mt-5 grid gap-4 md:grid-cols-2">
          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50 p-4">
            <div className="flex items-center justify-between text-xs font-bold">
              <span>Pass 1: Identity & Clinical Evidence Scan</span>
              <span className="font-mono tabular-nums">
                {p1Done} / {totalFiles} ({p1Pct}%)
              </span>
            </div>
            <div className="mt-2 h-2.5 w-full overflow-hidden rounded-full bg-slate-200 dark:bg-slate-800">
              <div
                className="h-full rounded-full bg-gradient-to-r from-sky-500 to-cyan-400 transition-all duration-200"
                style={{ width: `${p1Pct}%` }}
              />
            </div>
          </div>

          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50 p-4">
            <div className="flex items-center justify-between text-xs font-bold">
              <span>Pass 2: De-Identification & Contract Output</span>
              <span className="font-mono tabular-nums">
                {p2Done} / {totalFiles} ({p2Pct}%)
              </span>
            </div>
            <div className="mt-2 h-2.5 w-full overflow-hidden rounded-full bg-slate-200 dark:bg-slate-800">
              <div
                className="h-full rounded-full bg-gradient-to-r from-cyan-500 to-emerald-500 transition-all duration-200"
                style={{ width: `${p2Pct}%` }}
              />
            </div>
          </div>
        </div>

        {/* Resource & Execution Telemetry Cards */}
        <div className="mt-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-4 text-xs">
          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/60 p-3.5">
            <div className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">Throughput / ETA</div>
            <div className="mt-1 font-mono text-sm font-extrabold text-slate-900 dark:text-white">
              {progress.files_per_sec ? `${progress.files_per_sec} files/s` : 'Not available'}
              <span className="ml-2 text-xs font-normal text-slate-500">
                (ETA: {typeof progress.eta_seconds === 'number' ? `${progress.eta_seconds}s` : '—'})
              </span>
            </div>
          </div>

          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/60 p-3.5">
            <div className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">Active Time / Paused Time</div>
            <div className="mt-1 font-mono text-sm font-extrabold text-slate-900 dark:text-white">
              {typeof progress.elapsed_seconds === 'number' ? `${progress.elapsed_seconds}s` : 'Not available'}
              <span className="ml-2 text-xs font-normal text-amber-600 dark:text-amber-400">
                (Paused: {typeof progress.paused_seconds === 'number' ? `${progress.paused_seconds}s` : '0s'})
              </span>
            </div>
          </div>

          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/60 p-3.5">
            <div className="flex items-center gap-1 text-[11px] font-semibold text-slate-500 dark:text-slate-400">
              <Cpu className="h-3.5 w-3.5" /> CPU / Peak Memory (RSS)
            </div>
            <div className="mt-1 font-mono text-sm font-extrabold text-slate-900 dark:text-white">
              {typeof progress.cpu_percent === 'number' ? `${progress.cpu_percent}% CPU` : 'CPU —'} •{' '}
              {typeof progress.peak_rss_mb === 'number' ? `${progress.peak_rss_mb} MB` : 'RSS —'}
            </div>
          </div>

          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/60 p-3.5">
            <div className="flex items-center gap-1 text-[11px] font-semibold text-slate-500 dark:text-slate-400">
              <HardDrive className="h-3.5 w-3.5" /> Sanitized / Quarantined / Output Size
            </div>
            <div className="mt-1 font-mono text-sm font-extrabold text-slate-900 dark:text-white">
              {progress.sanitized_files ?? 0} ok • {progress.quarantined_files ?? 0} quar •{' '}
              {progress.error_count ?? 0} err •{' '}
              {progress.output_bytes ? `${Math.round(progress.output_bytes / 1024)} KB` : '0 KB'}
            </div>
          </div>
        </div>
      </div>

      {/* Step 4: Post-Run Validation Card */}
      <div className="glass-panel rounded-3xl p-6 shadow-sm dark:shadow-glass">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-extrabold text-slate-900 dark:text-white">
              Post-Run Contract & Dataset Validation
            </h2>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              Runs <code className="code-chip">validate_output.py</code> cleanly against the selected dataset and aggregates safe validation scores (zero PII snippets).
            </p>
          </div>
          {val && (
            <span
              className={`rounded-full border px-3 py-1 text-xs font-extrabold ${
                val.contract?.contract_ok
                  ? 'border-emerald-400/50 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                  : 'border-rose-400/50 bg-rose-500/15 text-rose-700 dark:text-rose-300'
              }`}
            >
              {val.contract?.contract_ok ? 'CONTRACT OK' : 'CONTRACT FAILED'}
            </span>
          )}
        </div>

        {!val ? (
          <p className="mt-3 text-xs text-slate-600 dark:text-slate-400">
            Not validated yet for the selected run. Complete a run and press <strong>Run Validation</strong> to inspect verified scores.
          </p>
        ) : (
          <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4 text-xs">
            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/60 p-3.5">
              <div className="text-[11px] text-slate-500 dark:text-slate-400">Contract Checker</div>
              <div className="mt-1 font-bold text-slate-900 dark:text-white">
                {val.contract?.contract_ok ? 'PASS (CONTRACT OK)' : 'FAILED'} • Errors: {val.contract?.errors_count ?? 0} • Warnings: {val.contract?.warnings_count ?? 0}
              </div>
            </div>

            {officialEval && (
              <>
                <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/60 p-3.5">
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">Official Truth PII Leakage</div>
                  <div className="mt-1 font-bold text-slate-900 dark:text-white">
                    {officialEval.pii_leak_pct}% ({officialEval.pii_leaked}/{officialEval.pii_total}) • Canaries {officialEval.canaries_leaked}/{officialEval.canaries_total}
                  </div>
                </div>
                <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/60 p-3.5">
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">Clinical Value Preservation</div>
                  <div className="mt-1 font-bold text-slate-900 dark:text-white">
                    {officialEval.medical_pct}% ({officialEval.medical_kept}/{officialEval.medical_total})
                  </div>
                </div>
                <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/60 p-3.5">
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">Linkage P / R / F0.5</div>
                  <div className="mt-1 font-bold text-slate-900 dark:text-white">
                    {officialEval.linkage_precision} / {officialEval.linkage_recall} / {officialEval.linkage_f05} • Wrong merges: {officialEval.wrong_merges}
                  </div>
                </div>
              </>
            )}

            {synEval && (
              <>
                <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/60 p-3.5">
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">Synthetic PII Leakage</div>
                  <div className="mt-1 font-bold text-emerald-700 dark:text-emerald-300">
                    {synEval.synthetic_pii_leaked} / {synEval.synthetic_pii_checked} leaked
                  </div>
                </div>
                <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/60 p-3.5">
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">Clinical Preservation & Dates</div>
                  <div className="mt-1 font-bold text-slate-900 dark:text-white">
                    {synEval.synthetic_preserve_pct}% kept • Unshifted dates: {synEval.synthetic_dates_unshifted}/{synEval.synthetic_dates_checked}
                  </div>
                </div>
                <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/60 p-3.5">
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">FHIR Integrity & Quarantines</div>
                  <div className="mt-1 font-bold text-slate-900 dark:text-white">
                    {synFhir?.bundles_total ?? 0} bundles ({synFhir?.unresolved_references ?? 0} unresolved) • Quarantine Match: {val.evaluator?.quarantine_match ? 'YES' : 'NO'}
                  </div>
                </div>
              </>
            )}
          </div>
        )}
      </div>

      {/* Step 5: Session Runs History */}
      <div className="glass-panel rounded-3xl p-6 shadow-sm dark:shadow-glass">
        <h2 className="text-base font-extrabold text-slate-900 dark:text-white">
          Controller Run History ({controllerRuns.length})
        </h2>
        <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
          Select any completed run to inspect its live validation state or publish its metrics globally across every dashboard tab.
        </p>

        {controllerRuns.length === 0 ? (
          <p className="mt-4 text-xs text-slate-500 dark:text-slate-400">
            No controller runs started yet. Choose a dataset above and start processing.
          </p>
        ) : (
          <div className="mt-4 overflow-x-auto">
            <table className="w-full min-w-[700px] text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-[11px] uppercase text-slate-500 dark:text-slate-400">
                  <th className="py-2 pr-3">Run ID</th>
                  <th className="py-2 pr-3">Dataset</th>
                  <th className="py-2 pr-3">State</th>
                  <th className="py-2 pr-3">Files (Sanitized / Total)</th>
                  <th className="py-2 pr-3">Elapsed</th>
                  <th className="py-2 pr-3">Validation</th>
                  <th className="py-2 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200/70 dark:divide-slate-800/70">
                {controllerRuns.map((run) => {
                  const isFocused = run.run_id === inspectedRun?.run_id;
                  const rp = run.progress || {};
                  const counts = run.report_summary?.counts || {};
                  return (
                    <tr
                      key={run.run_id}
                      className={isFocused ? 'bg-cyan-500/5' : 'hover:bg-slate-500/5'}
                    >
                      <td className="py-2.5 pr-3 font-mono font-semibold text-slate-800 dark:text-slate-200">
                        {run.run_id}
                      </td>
                      <td className="py-2.5 pr-3 text-slate-600 dark:text-slate-300">{run.dataset_id}</td>
                      <td className="py-2.5 pr-3">
                        <span className={`rounded-full border px-2 py-0.5 font-mono text-[10px] font-bold ${stateBadgeClass(run.state)}`}>
                          {run.state}
                        </span>
                      </td>
                      <td className="py-2.5 pr-3 font-mono tabular-nums">
                        {counts.files_sanitized ?? rp.sanitized_files ?? 0} / {counts.files_total ?? rp.total_files ?? run.expected_files ?? 0}
                      </td>
                      <td className="py-2.5 pr-3 font-mono">
                        {typeof rp.elapsed_seconds === 'number' ? `${rp.elapsed_seconds}s` : '—'}
                      </td>
                      <td className="py-2.5 pr-3">
                        {run.validation ? (
                          <span className="font-bold text-emerald-700 dark:text-emerald-300">
                            {run.validation.contract?.contract_ok ? 'CONTRACT OK' : 'Checked'}
                          </span>
                        ) : (
                          <span className="text-slate-400">Not run</span>
                        )}
                      </td>
                      <td className="py-2.5 text-right space-x-2">
                        <button
                          type="button"
                          onClick={() => setSelectedControllerRunId(run.run_id)}
                          className="rounded-lg border border-slate-300 dark:border-slate-700 px-2.5 py-1 text-[11px] font-bold hover:border-cyan-500"
                        >
                          Inspect
                        </button>
                        {run.state === 'COMPLETED' && (
                          <button
                            type="button"
                            onClick={() => switchActiveRun(run.run_id)}
                            className="rounded-lg bg-cyan-600 dark:bg-cyan-500 px-2.5 py-1 text-[11px] font-bold text-white dark:text-slate-950 hover:brightness-110"
                          >
                            Load Globally
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
