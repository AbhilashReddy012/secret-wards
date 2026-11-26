import React, { useState } from 'react';
import { motion } from 'framer-motion';
import { Info, LineChart as LineIcon } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import SourceBanner from '../components/SourceBanner';
import EmptyState from '../components/EmptyState';
import {
  DonutBreakdownChart,
  BaselineComparisonBarChart,
  DirectoryBarChart,
  RunHistoryLineChart
} from '../charts/PrivacyCharts';
import { VERIFIED_BASELINE_COMPARISON } from '../data/verifiedBenchmark';
import { useDashboard } from '../context/DashboardContext';

export default function AnalyticsPage() {
  const { activeRun, runHistory } = useDashboard();
  const navigate = useNavigate();
  const [lineMode, setLineMode] = useState('volume');

  const counts = activeRun?.counts || {};
  const audit = activeRun?.privacyAudit || {};
  const aggregates = activeRun?.aggregates || {};

  const fileSplitData = activeRun
    ? [
        { name: 'Sanitized Files', value: counts.files_sanitized ?? 0, color: '#10b981' },
        { name: 'Quarantined Files', value: counts.files_quarantined ?? 0, color: '#f59e0b' }
      ]
    : [];

  const linkedCount = counts.records_linked ?? 0;
  const unlinkedCount =
    typeof counts.records_processed === 'number' && typeof counts.records_linked === 'number'
      ? Math.max(0, counts.records_processed - counts.records_linked)
      : 0;

  const linkageSplitData = activeRun
    ? [
        { name: 'Linked Records (PSN-)', value: linkedCount, color: '#06b6d4' },
        { name: 'Unlinked Singletons (null)', value: unlinkedCount, color: '#64748b' }
      ]
    : [];

  const qiBreakdownData = activeRun
    ? [
        { name: 'QI Generalized', value: counts.records_generalized ?? 0, color: '#8b5cf6' },
        {
          name: 'Unmodified Clinical Records',
          value: Math.max(0, (counts.records_processed ?? 0) - (counts.records_generalized ?? 0)),
          color: '#14b8a6'
        }
      ]
    : [];

  return (
    <div className="space-y-6 pb-8">
      <div>
        <h1 className="text-2xl font-extrabold tracking-tight text-slate-900 dark:text-white">
          Privacy & Pipeline Analytics
        </h1>
        <p className="mt-1 text-xs sm:text-sm text-slate-600 dark:text-slate-400">
          Interactive Recharts breakdowns reflecting strictly verified report counts and session-imported runs.
        </p>
      </div>

      <SourceBanner />

      {!activeRun ? (
        <EmptyState />
      ) : (
        <>
          {/* Pie / Donut Row */}
          <div className="grid gap-6 lg:grid-cols-3">
            <div className="glass-panel rounded-2xl p-5 shadow-sm dark:shadow-glass">
              <h2 className="text-sm font-extrabold text-slate-900 dark:text-white">
                Sanitized vs Quarantined Files
              </h2>
              <p className="mt-1 text-xs text-slate-600 dark:text-slate-400">
                <code className="code-chip">files_sanitized</code> vs{' '}
                <code className="code-chip">files_quarantined</code>
              </p>
              <div className="mt-3">
                <DonutBreakdownChart data={fileSplitData} />
              </div>
            </div>

            <div className="glass-panel rounded-2xl p-5 shadow-sm dark:shadow-glass">
              <h2 className="text-sm font-extrabold text-slate-900 dark:text-white">
                Linked vs Unlinked Records
              </h2>
              <p className="mt-1 text-xs text-slate-600 dark:text-slate-400">
                Assigned <code className="code-chip">PSN-</code> cluster tokens vs{' '}
                <code className="code-chip">null</code> singletons
              </p>
              <div className="mt-3">
                <DonutBreakdownChart data={linkageSplitData} />
              </div>
            </div>

            <div className="glass-panel rounded-2xl p-5 shadow-sm dark:shadow-glass">
              <h2 className="text-sm font-extrabold text-slate-900 dark:text-white">
                Quasi-Identifier Generalization Scope
              </h2>
              <p className="mt-1 text-xs text-slate-600 dark:text-slate-400">
                Generalized: <strong className="tabular-nums">{counts.records_generalized ?? 0}</strong> • QI spans suppressed:{' '}
                <strong className="tabular-nums">{audit.suppressed_qi_count ?? 0}</strong>
              </p>
              <div className="mt-3">
                <DonutBreakdownChart data={qiBreakdownData} />
              </div>
            </div>
          </div>

          {/* Bar Charts Row */}
          <div className="grid gap-6 lg:grid-cols-2">
            <div className="glass-panel rounded-2xl p-5 shadow-sm dark:shadow-glass">
              <div>
                <h2 className="text-sm font-extrabold text-slate-900 dark:text-white">
                  Sanitized Files by Subdirectory (<code className="code-chip">sanitized/*/</code>)
                </h2>
                <p className="mt-1 text-xs text-slate-600 dark:text-slate-400">
                  Derived cleanly from sanitized output folders (zero personal filenames)
                </p>
              </div>
              <div className="mt-4">
                <DirectoryBarChart data={aggregates.directoryDistribution} />
              </div>
            </div>

            <div className="glass-panel rounded-2xl p-5 shadow-sm dark:shadow-glass">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <h2 className="text-sm font-extrabold text-slate-900 dark:text-white">
                    Stage 0 Baseline vs Stage 6 Secured (%)
                  </h2>
                  <p className="mt-1 text-xs text-slate-600 dark:text-slate-400">
                    Verified Stage 0 (84.1% leaked) vs Stage 6 (0.1% checker match, 0 row leaks)
                  </p>
                </div>
                <span className="rounded-full border border-cyan-300 dark:border-cyan-500/35 bg-cyan-50 dark:bg-cyan-500/10 px-2.5 py-0.5 text-[10px] font-bold text-cyan-800 dark:text-cyan-300">
                  Verified Benchmark
                </span>
              </div>
              <div className="mt-4">
                <BaselineComparisonBarChart data={VERIFIED_BASELINE_COMPARISON} />
              </div>
            </div>
          </div>

          {/* Honest Transparency Notices + Session Multi-Run Line Chart */}
          <div className="grid gap-6 lg:grid-cols-12">
            <div className="glass-panel rounded-2xl p-5 lg:col-span-5 shadow-sm dark:shadow-glass">
              <div className="flex items-center gap-2 text-amber-600 dark:text-amber-400">
                <Info className="h-4 w-4 shrink-0" />
                <h2 className="text-sm font-extrabold text-slate-900 dark:text-white">
                  Honest Data Availability Note: Entity Categories
                </h2>
              </div>
              <p className="mt-2.5 text-xs leading-relaxed text-slate-600 dark:text-slate-300">
                By design, <code className="code-chip">report.json</code> (<code className="code-chip">raksha-report/1</code>)
                records one privacy-minimized aggregate count (
                <code className="code-chip">
                  identifiers_detected = {counts.identifiers_detected ?? 'N/A'}
                </code>
                ) instead of emitting per-entity breakdown slices such as PATIENT_NAME, PHONE, AADHAAR, or ADDRESS.
              </p>
              <p className="mt-2 text-xs leading-relaxed text-slate-500 dark:text-slate-400">
                To uphold strict metric integrity, this dashboard never synthesizes fake entity-category charts when
                the backend does not emit category counts.
              </p>
            </div>

            <div className="glass-panel rounded-2xl p-5 lg:col-span-7 shadow-sm dark:shadow-glass">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-sm font-extrabold text-slate-900 dark:text-white">
                    Multi-Run Telemetry History (Session Imported Runs)
                  </h2>
                  <p className="mt-0.5 text-xs text-slate-600 dark:text-slate-400">
                    Tracks genuinely imported local report.json snapshots in memory ({runHistory.length} imported).
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {runHistory.length >= 2 && (
                    <div className="flex rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-100 dark:bg-slate-900 p-0.5 text-[11px]">
                      <button
                        type="button"
                        onClick={() => setLineMode('volume')}
                        className={`rounded-md px-2 py-1 font-bold transition ${
                          lineMode === 'volume'
                            ? 'bg-cyan-500 text-slate-950'
                            : 'text-slate-600 dark:text-slate-400'
                        }`}
                      >
                        Volume
                      </button>
                      <button
                        type="button"
                        onClick={() => setLineMode('perf')}
                        className={`rounded-md px-2 py-1 font-bold transition ${
                          lineMode === 'perf'
                            ? 'bg-cyan-500 text-slate-950'
                            : 'text-slate-600 dark:text-slate-400'
                        }`}
                      >
                        Runtime & RAM
                      </button>
                    </div>
                  )}

                  <motion.button
                    whileTap={{ scale: 0.97 }}
                    type="button"
                    onClick={() => navigate('/import')}
                    className="rounded-lg border border-cyan-500/40 bg-cyan-500/10 px-3 py-1.5 text-xs font-bold text-cyan-800 dark:text-cyan-300 hover:bg-cyan-500/20 transition"
                  >
                    + Import Run
                  </motion.button>
                </div>
              </div>

              <div className="mt-4">
                {runHistory.length >= 2 ? (
                  <RunHistoryLineChart runs={runHistory} mode={lineMode} />
                ) : (
                  <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-slate-300 dark:border-slate-700 px-6 py-10 text-center">
                    <LineIcon className="h-8 w-8 text-slate-400 dark:text-slate-500" />
                    <p className="mt-2 text-xs font-bold text-slate-700 dark:text-slate-200">
                      {runHistory.length === 0
                        ? 'No local runs imported yet in this session.'
                        : '1 local run imported — import 1 more report.json to compare trend points.'}
                    </p>
                    <p className="mt-1 max-w-md text-[11px] text-slate-500 dark:text-slate-400">
                      No artificial trend lines are generated. Upload two or more local report.json files on Import & Results to chart real progression.
                    </p>
                  </div>
                )}
              </div>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
