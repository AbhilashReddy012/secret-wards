import React from 'react';
import { motion } from 'framer-motion';
import { UploadCloud, DatabaseZap, Info } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { useDashboard } from '../context/DashboardContext';

export default function EmptyState({
  title = 'No telemetry data loaded',
  message = 'Import your local output/report.json and records.jsonl files or restore the Verified Stage 6 aggregate baseline.',
  showActions = true,
  icon: Icon = Info
}) {
  const navigate = useNavigate();
  const { loadVerifiedBaseline } = useDashboard();

  return (
    <motion.div
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      className="glass-panel flex flex-col items-center justify-center rounded-2xl border border-dashed border-slate-300 dark:border-cyan-500/30 p-8 text-center shadow-sm"
    >
      <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-2xl bg-cyan-500/10 border border-cyan-500/30 text-cyan-600 dark:text-cyan-400">
        <Icon className="h-6 w-6" />
      </div>
      <h3 className="text-base font-extrabold text-slate-900 dark:text-white">{title}</h3>
      <p className="mt-1.5 max-w-lg text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
        {message}
      </p>
      {showActions && (
        <div className="mt-5 flex flex-wrap items-center justify-center gap-3">
          <motion.button
            whileTap={{ scale: 0.97 }}
            type="button"
            onClick={() => navigate('/import')}
            className="inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-cyan-500 to-emerald-500 px-4 py-2 text-xs font-extrabold text-white dark:text-slate-950 shadow hover:brightness-110 transition"
          >
            <UploadCloud className="h-4 w-4" />
            Import Local report.json
          </motion.button>
          <motion.button
            whileTap={{ scale: 0.97 }}
            type="button"
            onClick={loadVerifiedBaseline}
            className="inline-flex items-center gap-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800/80 px-4 py-2 text-xs font-semibold text-slate-800 dark:text-slate-200 hover:border-cyan-500 transition"
          >
            <DatabaseZap className="h-4 w-4 text-cyan-600 dark:text-cyan-400" />
            Load Verified Baseline
          </motion.button>
        </div>
      )}
    </motion.div>
  );
}
