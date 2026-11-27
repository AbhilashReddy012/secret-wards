import React from 'react';
import { motion } from 'framer-motion';
import { ShieldCheck, FileJson, UploadCloud, RotateCcw, PlayCircle, Activity } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { useDashboard } from '../context/DashboardContext';

export default function SourceBanner() {
  const { activeRun, liveExecution, loadVerifiedBaseline, clearActiveRun } = useDashboard();
  const navigate = useNavigate();

  const isRunning = liveExecution && ['STARTING', 'SCANNING', 'PASS_1_EVIDENCE', 'CLUSTERING', 'PASS_2_SANITIZE', 'WRITING_OUTPUTS', 'PAUSING', 'PAUSED', 'RESUMING', 'CANCELLING', 'VALIDATING'].includes(liveExecution.state);

  if (isRunning) {
    const p = liveExecution.progress || {};
    const total = p.total_files || liveExecution.expected_files || 0;
    const processed = liveExecution.state === 'PASS_1_EVIDENCE' ? (p.pass1_processed || 0) : (p.processed_files || 0);
    return (
      <div className="mb-5 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-cyan-400/50 bg-cyan-50/90 dark:bg-cyan-500/15 px-4 py-3 text-xs text-cyan-950 dark:text-cyan-100">
        <div className="flex items-center gap-2.5">
          <Activity className="h-4 w-4 text-cyan-600 dark:text-cyan-300 animate-pulse shrink-0" />
          <span>
            <strong>Live Backend Execution ({liveExecution.state}):</strong>{' '}
            {liveExecution.dataset_label || liveExecution.dataset_id} • Stage:{' '}
            <code className="code-chip">{p.stage || liveExecution.stage}</code> • Progress:{' '}
            <strong>{processed} / {total}</strong> files
            {liveExecution.stalled ? ` • Stall Warning (${liveExecution.stall_seconds}s without heartbeat)` : ''}
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <motion.button
            whileTap={{ scale: 0.97 }}
            type="button"
            onClick={() => navigate('/control')}
            className="rounded-lg bg-cyan-600 dark:bg-cyan-500 px-3 py-1.5 font-bold text-white dark:text-slate-950 hover:brightness-110 transition"
          >
            Manage in Execution Control
          </motion.button>
        </div>
      </div>
    );
  }

  if (!activeRun) {
    return (
      <div className="mb-5 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-amber-300 dark:border-amber-500/35 bg-amber-50 dark:bg-amber-500/10 px-4 py-3 text-xs text-amber-900 dark:text-amber-200">
        <div className="flex items-center gap-2.5">
          <FileJson className="h-4 w-4 text-amber-600 dark:text-amber-400 shrink-0" />
          <span>
            <strong>No Active Dataset Loaded:</strong> Metrics honestly display{' '}
            <code className="code-chip">Not available</code> until you start a pipeline run, choose a completed run, import local outputs, or explicitly load the historical Stage 6 reference.
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <motion.button
            whileTap={{ scale: 0.97 }}
            type="button"
            onClick={() => navigate('/control')}
            className="inline-flex items-center gap-1 rounded-lg bg-cyan-600 dark:bg-cyan-500 px-3 py-1.5 font-bold text-white dark:text-slate-950 hover:brightness-110 transition"
          >
            <PlayCircle className="h-3.5 w-3.5" />
            Execution Control
          </motion.button>
          <motion.button
            whileTap={{ scale: 0.97 }}
            type="button"
            onClick={() => navigate('/import')}
            className="rounded-lg border border-amber-400/50 bg-white/80 dark:bg-slate-900/60 px-3 py-1.5 font-bold hover:border-cyan-500 transition"
          >
            Import Output
          </motion.button>
          <motion.button
            whileTap={{ scale: 0.97 }}
            type="button"
            onClick={loadVerifiedBaseline}
            className="rounded-lg border border-amber-400/50 bg-amber-500/20 px-3 py-1.5 font-bold hover:bg-amber-500/30 transition"
          >
            Historical Stage 6 Reference
          </motion.button>
        </div>
      </div>
    );
  }

  const isBenchmark = activeRun.sourceKind === 'verified-benchmark';

  return (
    <div
      className={`mb-5 flex flex-wrap items-center justify-between gap-3 rounded-2xl border px-4 py-3 text-xs ${
        isBenchmark
          ? 'border-amber-300 dark:border-amber-500/35 bg-amber-50/80 dark:bg-amber-500/10 text-slate-800 dark:text-amber-100'
          : 'border-emerald-300 dark:border-emerald-500/35 bg-emerald-50/90 dark:bg-emerald-500/10 text-slate-800 dark:text-emerald-100'
      }`}
    >
      <div className="flex items-center gap-2.5">
        <ShieldCheck
          className={`h-4 w-4 shrink-0 ${
            isBenchmark ? 'text-amber-600 dark:text-amber-400' : 'text-emerald-600 dark:text-emerald-400'
          }`}
        />
        <span>
          <strong>Active Data Source:</strong> {activeRun.label} (
          <span className="font-semibold">{activeRun.provenanceBadge || activeRun.importedAt || activeRun.sourceKind}</span>).{' '}
          {isBenchmark
            ? 'Historical Stage 6 static reference snapshot from earlier 200-file testing (not a live run).'
            : 'All numbers below dynamically reflect this exact dataset; unvalidated evaluator scores remain marked "Not available".'}
        </span>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <motion.button
          whileTap={{ scale: 0.97 }}
          type="button"
          onClick={() => navigate('/control')}
          className="inline-flex items-center gap-1.5 rounded-lg border border-cyan-500/40 bg-cyan-500/10 px-2.5 py-1.5 font-bold text-cyan-800 dark:text-cyan-300 hover:bg-cyan-500/20 transition"
        >
          <PlayCircle className="h-3.5 w-3.5" />
          Control Centre
        </motion.button>
        <motion.button
          whileTap={{ scale: 0.97 }}
          type="button"
          onClick={() => navigate('/import')}
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900/80 px-2.5 py-1.5 font-semibold text-slate-800 dark:text-slate-200 hover:border-cyan-500 transition"
        >
          <UploadCloud className="h-3.5 w-3.5 text-cyan-600 dark:text-cyan-400" />
          Import Local File
        </motion.button>
        {!isBenchmark && (
          <motion.button
            whileTap={{ scale: 0.97 }}
            type="button"
            onClick={loadVerifiedBaseline}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900/80 px-2.5 py-1.5 font-semibold text-slate-800 dark:text-slate-200 hover:border-cyan-500 transition"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            Historical Reference
          </motion.button>
        )}
        <motion.button
          whileTap={{ scale: 0.97 }}
          type="button"
          onClick={clearActiveRun}
          className="rounded-lg border border-transparent px-2.5 py-1.5 font-semibold text-slate-600 dark:text-slate-400 hover:border-rose-400/40 hover:text-rose-600 dark:hover:text-rose-400 transition"
        >
          Clear
        </motion.button>
      </div>
    </div>
  );
}
