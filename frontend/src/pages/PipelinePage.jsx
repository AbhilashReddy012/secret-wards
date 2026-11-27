import React, { useState } from 'react';
import { motion } from 'framer-motion';
import { ArrowRight, Code2, ShieldCheck, CheckCircle2, Sparkles } from 'lucide-react';
import { PIPELINE_STAGES } from '../data/pipelineData';
import Modal from '../components/Modal';
import { useDashboard } from '../context/DashboardContext';

const STAGE_MAPPING = {
  1: 'scanning',
  2: 'scanning',
  3: 'pass1_evidence',
  4: 'pass1_evidence',
  5: 'clustering',
  6: 'clustering',
  7: 'pass2_sanitize',
  8: 'pass2_sanitize',
  9: 'pass2_sanitize',
  10: 'writing_outputs'
};

export default function PipelinePage() {
  const { activeRun, liveExecution } = useDashboard();
  const [selectedId, setSelectedId] = useState(PIPELINE_STAGES[0].id);
  const [modalOpen, setModalOpen] = useState(false);

  const selected = PIPELINE_STAGES.find((s) => s.id === selectedId) || PIPELINE_STAGES[0];
  const liveProg = liveExecution?.progress || null;
  const runStages = liveProg?.stages || null;
  const runState = liveExecution?.state || (activeRun ? 'COMPLETED' : 'IDLE');

  return (
    <div className="space-y-6 pb-8">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-extrabold tracking-tight text-slate-900 dark:text-white">
            10-Stage Deterministic Pipeline Architecture
          </h1>
          <p className="mt-1 text-xs sm:text-sm text-slate-600 dark:text-slate-400">
            Click any stage below to inspect Python modules, function symbols, and real runtime stage progress.
          </p>
        </div>

        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white/80 dark:bg-slate-900/70 px-4 py-2.5 text-xs">
          <div className="font-bold text-slate-900 dark:text-white">
            Runtime Overlay: <span className="font-mono text-cyan-700 dark:text-cyan-300">{runState}</span>
          </div>
          <div className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
            {activeRun
              ? `${activeRun.label} • ${activeRun.counts?.files_sanitized ?? 0}/${activeRun.counts?.files_total ?? 0} sanitized • ${activeRun.timing?.seconds ?? '—'}s`
              : 'No active execution selected'}
          </div>
        </div>
      </div>

      {/* Interactive 10-Node Flow Diagram */}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
        {PIPELINE_STAGES.map((stage) => {
          const isSelected = stage.id === selected.id;
          const mappedKey = STAGE_MAPPING[stage.order];
          const liveInfo = runStages ? runStages[mappedKey] : null;
          const liveStatus =
            runState === 'COMPLETED' && activeRun
              ? 'completed'
              : liveInfo?.status || (activeRun ? 'completed' : 'idle');
          return (
            <motion.button
              key={stage.id}
              type="button"
              whileHover={{ y: -3 }}
              whileTap={{ scale: 0.98 }}
              aria-pressed={isSelected}
              onClick={() => setSelectedId(stage.id)}
              className={`relative text-left rounded-2xl border p-4 transition-all ${
                isSelected
                  ? 'border-cyan-500 bg-gradient-to-br from-cyan-50 via-white to-emerald-50 dark:from-cyan-500/20 dark:via-slate-900/90 dark:to-emerald-500/15 shadow-md dark:shadow-glow ring-1 ring-cyan-500/45'
                  : 'glass-panel hover:border-cyan-500/45'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="rounded-md bg-cyan-500/15 px-2 py-0.5 font-mono text-[11px] font-bold text-cyan-700 dark:text-cyan-300">
                  Stage {String(stage.order).padStart(2, '0')}
                </span>
                <span
                  className={`rounded-full px-2 py-0.5 font-mono text-[10px] font-bold uppercase ${
                    liveStatus === 'running'
                      ? 'bg-cyan-500/20 text-cyan-700 dark:text-cyan-300'
                      : liveStatus === 'paused'
                        ? 'bg-amber-500/20 text-amber-700 dark:text-amber-300'
                        : liveStatus === 'completed'
                          ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                          : 'bg-slate-200/70 dark:bg-slate-800 text-slate-500'
                  }`}
                >
                  {liveStatus}
                </span>
              </div>

              <h2 className="mt-2.5 text-sm font-extrabold text-slate-900 dark:text-white leading-snug">
                {stage.shortName}
              </h2>
              <p className="mt-1 font-mono text-[11px] font-semibold text-teal-700 dark:text-teal-400 truncate">
                {stage.module}
              </p>
            </motion.button>
          );
        })}
      </div>

      {/* Active Stage Deep-Dive Panel */}
      <motion.div
        key={selected.id}
        initial={{ opacity: 0, y: 8 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.2 }}
        className="glass-panel rounded-3xl border border-cyan-500/30 p-6 sm:p-7 shadow-sm dark:shadow-glass"
      >
        <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-200 dark:border-slate-800 pb-4">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="rounded-full bg-cyan-500/15 px-3 py-1 font-mono text-xs font-bold text-cyan-800 dark:text-cyan-300">
                Pipeline Step {selected.order} / 10
              </span>
              <span className="rounded-full border border-slate-300 dark:border-slate-700 px-3 py-1 font-mono text-xs font-semibold text-slate-700 dark:text-slate-300">
                {selected.module}
              </span>
            </div>
            <h2 className="mt-2 text-xl font-extrabold text-slate-900 dark:text-white">
              {selected.title}
            </h2>
          </div>

          <motion.button
            whileTap={{ scale: 0.97 }}
            type="button"
            onClick={() => setModalOpen(true)}
            className="inline-flex items-center gap-1.5 rounded-xl border border-cyan-500/40 bg-cyan-500/10 px-3.5 py-2 text-xs font-bold text-cyan-800 dark:text-cyan-300 hover:bg-cyan-500/20 transition"
          >
            <Sparkles className="h-3.5 w-3.5" />
            Open Spec Dialog
          </motion.button>
        </div>

        <div className="mt-5 grid gap-5 md:grid-cols-2">
          <div className="space-y-4">
            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/60 p-4">
              <h3 className="text-xs font-bold uppercase tracking-wider text-cyan-700 dark:text-cyan-400">
                What This Stage Does
              </h3>
              <p className="mt-1.5 text-sm leading-relaxed text-slate-700 dark:text-slate-200">
                {selected.purpose}
              </p>
            </div>

            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/60 p-4">
              <h3 className="text-xs font-bold uppercase tracking-wider text-amber-700 dark:text-amber-400">
                Why It Is Essential
              </h3>
              <p className="mt-1.5 text-sm leading-relaxed text-slate-700 dark:text-slate-200">
                {selected.whyMatters}
              </p>
            </div>

            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/60 p-4">
              <h3 className="text-xs font-bold uppercase tracking-wider text-slate-600 dark:text-slate-400">
                Python Symbols Invoked
              </h3>
              <div className="mt-2 flex flex-wrap gap-2">
                {selected.functions.map((fn) => (
                  <span
                    key={fn}
                    className="inline-flex items-center gap-1 rounded-lg border border-cyan-500/35 bg-cyan-500/10 px-2.5 py-1 font-mono text-xs font-bold text-cyan-800 dark:text-cyan-300"
                  >
                    <Code2 className="h-3 w-3" />
                    {fn}
                  </span>
                ))}
              </div>
            </div>
          </div>

          <div className="space-y-4">
            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/60 p-4">
              <h3 className="text-xs font-bold uppercase tracking-wider text-slate-600 dark:text-slate-400">
                Input & Output Flow
              </h3>
              <div className="mt-2 space-y-2 text-xs text-slate-700 dark:text-slate-200">
                <p>
                  <strong className="text-slate-900 dark:text-white">Input:</strong> {selected.inputShape}
                </p>
                <p>
                  <strong className="text-slate-900 dark:text-white">Processing:</strong> {selected.processingLogic}
                </p>
                <p className="flex items-start gap-1.5">
                  <ArrowRight className="h-3.5 w-3.5 mt-0.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
                  <span>
                    <strong className="text-slate-900 dark:text-white">Output:</strong> {selected.outputShape}
                  </span>
                </p>
              </div>
            </div>

            <div className="rounded-2xl border border-emerald-300 dark:border-emerald-500/30 bg-emerald-50 dark:bg-emerald-500/10 p-4">
              <div className="flex items-center gap-2 text-emerald-700 dark:text-emerald-300">
                <ShieldCheck className="h-4 w-4" />
                <h3 className="text-xs font-bold uppercase tracking-wider">Security Guarantee</h3>
              </div>
              <p className="mt-1.5 text-xs leading-relaxed text-slate-700 dark:text-slate-200">
                {selected.securityGuarantees}
              </p>
              <p className="mt-2 flex items-center gap-1.5 text-[11px] font-bold text-emerald-800 dark:text-emerald-300">
                <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                Verified: {selected.verifiedTests}
              </p>
            </div>
          </div>
        </div>
      </motion.div>

      <Modal
        isOpen={modalOpen}
        onClose={() => setModalOpen(false)}
        title={`Stage ${selected.order}: ${selected.title}`}
        subtitle={`Implemented in ${selected.module} (${selected.stageTag})`}
      >
        <div className="space-y-4 text-xs leading-relaxed text-slate-700 dark:text-slate-200">
          <div>
            <h4 className="font-bold uppercase text-slate-500 dark:text-slate-400">
              Algorithms & Techniques
            </h4>
            <ul className="mt-1.5 list-disc pl-5 space-y-1">
              {selected.algorithms.map((alg) => (
                <li key={alg}>{alg}</li>
              ))}
            </ul>
          </div>
          <div>
            <h4 className="font-bold uppercase text-slate-500 dark:text-slate-400">
              Core Processing Logic
            </h4>
            <p className="mt-1">{selected.processingLogic}</p>
          </div>
          <div>
            <h4 className="font-bold uppercase text-slate-500 dark:text-slate-400">
              Verification Evidence
            </h4>
            <p className="mt-1">{selected.verifiedTests}</p>
          </div>
        </div>
      </Modal>
    </div>
  );
}
