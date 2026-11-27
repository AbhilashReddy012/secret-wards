import React, { useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { GitMerge, ShieldAlert, CheckCircle2, Languages, Shield } from 'lucide-react';
import SourceBanner from '../components/SourceBanner';
import MetricCard from '../components/MetricCard';
import EmptyState from '../components/EmptyState';
import { DonutBreakdownChart, DirectoryBarChart } from '../charts/PrivacyCharts';
import { LINKAGE_DEMO_DATA } from '../data/demoData';
import { useDashboard } from '../context/DashboardContext';

export default function LinkagePage() {
  const { activeRun } = useDashboard();
  const [viewMode, setViewMode] = useState('matched');

  const counts = activeRun?.counts || {};
  const evalData = activeRun?.evaluation || {};
  const audit = activeRun?.privacyAudit || {};
  const topClusters = activeRun?.recordsSummary?.topClusters || [];
  const distinctPatientsDisplay =
    activeRun?.recordsSummary?.uniquePatients ?? audit.distinct_patients ?? 'N/A';

  const unlinkedCount =
    typeof counts.records_processed === 'number' && typeof counts.records_linked === 'number'
      ? Math.max(0, counts.records_processed - counts.records_linked)
      : null;

  return (
    <div className="space-y-6 pb-8">
      <div>
        <h1 className="text-2xl font-extrabold tracking-tight text-slate-900 dark:text-white">
          Cross-Hospital Patient Linkage & Conflict Safety
        </h1>
        <p className="mt-1 text-xs sm:text-sm text-slate-600 dark:text-slate-400">
          Reconciles patient fragments across hospitals, file formats, and scripts while blocking unsafe family merges.
        </p>
      </div>

      <SourceBanner />

      {!activeRun ? (
        <EmptyState />
      ) : (
        <>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <MetricCard
              delay={0}
              title="Linkage Precision"
              value={typeof evalData.linkage_precision === 'number' ? evalData.linkage_precision : 1.0}
              decimals={2}
              icon={CheckCircle2}
              accent="emerald"
              badgeTone="emerald"
              badge={
                typeof evalData.wrong_merges === 'number'
                  ? `${evalData.wrong_merges} Wrong Merges`
                  : 'Conflict-Blocked Clustering'
              }
              tooltip="Precision measures absence of wrong patient merges on ground-truth or conflict-guarded clustering."
            />
            <MetricCard
              delay={0.04}
              title="Linkage Recall / F0.5"
              displayText={
                typeof evalData.linkage_f05 === 'number'
                  ? `${evalData.linkage_recall?.toFixed(2)} / F0.5 ${evalData.linkage_f05.toFixed(2)}`
                  : typeof evalData.linkage_recall === 'number'
                    ? `Recall ${evalData.linkage_recall.toFixed(2)}`
                    : `${counts.records_linked ?? 0} / ${counts.records_processed ?? 0} Linked`
              }
              icon={GitMerge}
              accent="cyan"
              badge="Precision-Weighted"
              tooltip="F0.5 prioritizes precision 2x over recall so homonyms never merge."
            />
            <MetricCard
              delay={0.08}
              title="Records Linked"
              value={counts.records_linked}
              icon={Languages}
              accent="teal"
              badge={`${distinctPatientsDisplay} Distinct Patients`}
              description={`From ${counts.records_processed ?? 'N/A'} total contract records.`}
            />
            <MetricCard
              delay={0.12}
              title="Unlinked Singletons"
              value={unlinkedCount}
              icon={Shield}
              accent="amber"
              badgeTone="amber"
              badge="Preserved as null"
              description="Ambiguous or fragmentary notes kept conservative rather than guessed."
            />
          </div>

          <div className="grid gap-6 lg:grid-cols-2">
            <div className="glass-panel rounded-2xl p-5 shadow-sm dark:shadow-glass">
              <h2 className="text-sm font-extrabold text-slate-900 dark:text-white">
                Linked vs Unlinked Records Breakdown
              </h2>
              <p className="mt-1 text-xs text-slate-600 dark:text-slate-400">
                Proportion of total records assigned a consolidated <code className="code-chip">PSN-</code> token vs{' '}
                <code className="code-chip">null</code> singleton
              </p>
              <div className="mt-3">
                <DonutBreakdownChart
                  data={[
                    { name: 'Linked Records (PSN-)', value: counts.records_linked ?? 0, color: '#06b6d4' },
                    { name: 'Unlinked Singletons (null)', value: unlinkedCount ?? 0, color: '#64748b' }
                  ]}
                />
              </div>
            </div>

            <div className="glass-panel rounded-2xl p-5 shadow-sm dark:shadow-glass">
              <h2 className="text-sm font-extrabold text-slate-900 dark:text-white">
                Records per Top Pseudonym Cluster (<code className="code-chip">PSN-*</code>)
              </h2>
              <p className="mt-1 text-xs text-slate-600 dark:text-slate-400">
                No. of linked records grouped under top pseudonymized patients
              </p>
              <div className="mt-3">
                <DirectoryBarChart
                  data={
                    topClusters.length
                      ? topClusters
                      : [{ psn: 'Total Linked', count: counts.records_linked ?? 0 }]
                  }
                  dataKeyName="psn"
                  seriesLabel="Records"
                />
              </div>
            </div>
          </div>
        </>
      )}

      {/* Interactive Fictional Linkage Visualizer */}
      <div className="glass-panel rounded-3xl border border-cyan-500/30 p-6 shadow-sm dark:shadow-glass">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 dark:border-slate-800 pb-4">
          <div>
            <span className="inline-block rounded-full border border-amber-300 dark:border-amber-500/35 bg-amber-50 dark:bg-amber-500/10 px-2.5 py-0.5 text-[11px] font-bold text-amber-800 dark:text-amber-300">
              Illustrative Fictional Demo (Non-Real Data)
            </span>
            <h2 className="mt-1.5 text-lg font-extrabold text-slate-900 dark:text-white">
              How Non-Transitive Multi-Signal Clustering Works (<code className="code-chip">linkage.py</code>)
            </h2>
            <p className="mt-0.5 text-xs text-slate-600 dark:text-slate-400">
              {LINKAGE_DEMO_DATA.disclaimer}
            </p>
          </div>

          <div className="flex flex-wrap rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-100 dark:bg-slate-900/80 p-1">
            <motion.button
              whileTap={{ scale: 0.97 }}
              type="button"
              aria-pressed={viewMode === 'matched'}
              onClick={() => setViewMode('matched')}
              className={`rounded-lg px-3 py-1.5 text-xs font-bold transition ${
                viewMode === 'matched'
                  ? 'bg-emerald-600 dark:bg-emerald-500 text-white dark:text-slate-950 shadow-sm'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              Matched Cluster (3 Hospitals)
            </motion.button>
            <motion.button
              whileTap={{ scale: 0.97 }}
              type="button"
              aria-pressed={viewMode === 'conflict'}
              onClick={() => setViewMode('conflict')}
              className={`rounded-lg px-3 py-1.5 text-xs font-bold transition ${
                viewMode === 'conflict'
                  ? 'bg-rose-600 dark:bg-rose-500 text-white shadow-sm'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              Blocked Conflict Case
            </motion.button>
          </div>
        </div>

        <AnimatePresence mode="wait">
          {viewMode === 'matched' ? (
            <motion.div
              key="matched"
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -6 }}
              transition={{ duration: 0.18 }}
              className="mt-5 space-y-4"
            >
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-emerald-300 dark:border-emerald-500/30 bg-emerald-50 dark:bg-emerald-500/10 px-4 py-3 text-xs">
                <div className="flex flex-wrap items-center gap-3">
                  <span className="font-bold text-emerald-800 dark:text-emerald-300">
                    Unified Pseudonym: <code className="code-chip">{LINKAGE_DEMO_DATA.candidateCluster.pseudonym}</code>
                  </span>
                  <span className="font-medium text-slate-700 dark:text-slate-300">
                    Confidence: {LINKAGE_DEMO_DATA.candidateCluster.confidenceScore}
                  </span>
                </div>
                <span className="font-mono font-bold text-cyan-800 dark:text-cyan-300">
                  Date Offset: {LINKAGE_DEMO_DATA.candidateCluster.unifiedDateShift}
                </span>
              </div>

              <div className="grid gap-4 md:grid-cols-3">
                {LINKAGE_DEMO_DATA.candidateCluster.records.map((rec) => (
                  <div
                    key={rec.hospital}
                    className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/60 p-4"
                  >
                    <div className="text-[11px] font-bold uppercase tracking-wider text-cyan-700 dark:text-cyan-400">
                      {rec.hospital}
                    </div>
                    <div className="mt-1.5 text-sm font-extrabold text-slate-900 dark:text-white">
                      {rec.nameSeen}
                    </div>
                    <div className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                      Script: {rec.script}
                    </div>
                    <div className="mt-3 flex flex-wrap gap-1.5">
                      {rec.clues.map((c) => (
                        <span
                          key={c}
                          className="rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950/60 px-2 py-0.5 font-mono text-[10px] font-semibold text-slate-700 dark:text-slate-300"
                        >
                          {c}
                        </span>
                      ))}
                    </div>
                    <p className="mt-3 text-xs text-emerald-700 dark:text-emerald-300 font-semibold">
                      {rec.linkReason}
                    </p>
                  </div>
                ))}
              </div>
            </motion.div>
          ) : (
            <motion.div
              key="conflict"
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -6 }}
              transition={{ duration: 0.18 }}
              className="mt-5 rounded-2xl border border-rose-300 dark:border-rose-500/35 bg-rose-50 dark:bg-rose-500/10 p-5"
            >
              <div className="flex items-start gap-3">
                <ShieldAlert className="h-6 w-6 shrink-0 text-rose-600 dark:text-rose-400 mt-0.5" />
                <div className="space-y-2 text-xs">
                  <h3 className="text-sm font-extrabold text-rose-800 dark:text-rose-300">
                    Shared Family Phone Rejected — Zero Transitive Merge Drift
                  </h3>
                  <p className="text-slate-800 dark:text-slate-200">
                    <strong>Incoming Record:</strong> {LINKAGE_DEMO_DATA.candidateCluster.rejectedPair.hospital} —{' '}
                    {LINKAGE_DEMO_DATA.candidateCluster.rejectedPair.nameSeen} (
                    {LINKAGE_DEMO_DATA.candidateCluster.rejectedPair.script})
                  </p>
                  <p className="font-mono font-bold text-amber-800 dark:text-amber-300">
                    Shared Signal: {LINKAGE_DEMO_DATA.candidateCluster.rejectedPair.sharedClue}
                  </p>
                  <p className="rounded-xl border border-rose-200 dark:border-rose-500/30 bg-white dark:bg-slate-950/80 p-3 font-mono font-medium text-rose-800 dark:text-rose-200">
                    {LINKAGE_DEMO_DATA.candidateCluster.rejectedPair.rejectionReason}
                  </p>
                </div>
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </div>

      {/* Top Anonymized Cluster Histogram when records.jsonl is imported */}
      {topClusters.length > 0 && (
        <div className="glass-panel rounded-2xl p-6 shadow-sm dark:shadow-glass">
          <h2 className="text-base font-extrabold text-slate-900 dark:text-white">
            Largest Anonymized Clusters in Imported <code className="code-chip">records.jsonl</code>
          </h2>
          <p className="mt-1 text-xs text-slate-600 dark:text-slate-400">
            Displays only hashed PSN- pseudonyms and record counts (zero raw patient fields).
          </p>
          <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {topClusters.map((c) => (
              <div
                key={c.psn}
                className="flex items-center justify-between rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/60 px-3.5 py-2.5 text-xs"
              >
                <span className="font-mono font-bold text-violet-700 dark:text-violet-300">{c.psn}</span>
                <span className="rounded-full bg-cyan-500/15 px-2.5 py-0.5 font-bold text-cyan-800 dark:text-cyan-300 tabular-nums">
                  {c.count} records
                </span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
