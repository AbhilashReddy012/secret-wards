import React, { useState } from 'react';
import { motion } from 'framer-motion';
import { FileCode2, Link2, CheckCircle2, ArrowRight, FileCheck } from 'lucide-react';
import SourceBanner from '../components/SourceBanner';
import MetricCard from '../components/MetricCard';
import EmptyState from '../components/EmptyState';
import { FHIR_BUNDLE_DEMO } from '../data/demoData';
import { useDashboard } from '../context/DashboardContext';

export default function FhirPage() {
  const { activeRun } = useDashboard();
  const [selectedNode, setSelectedNode] = useState(FHIR_BUNDLE_DEMO.nodes[1].resourceType);

  const evalData = activeRun?.evaluation || {};
  const isBenchmark = activeRun?.sourceKind === 'verified-benchmark';
  const activeNodeObj =
    FHIR_BUNDLE_DEMO.nodes.find((n) => n.resourceType === selectedNode) || FHIR_BUNDLE_DEMO.nodes[0];

  return (
    <div className="space-y-6 pb-8">
      <div>
        <h1 className="text-2xl font-extrabold tracking-tight text-slate-900 dark:text-white">
          FHIR R4 Bundle Integrity & Reference Remapping
        </h1>
        <p className="mt-1 text-xs sm:text-sm text-slate-600 dark:text-slate-400">
          Synchronizes resource IDs, cross-resource references, ISO timestamps, narratives, and Base64 referrals inside FHIR Bundles.
        </p>
      </div>

      <SourceBanner />

      {!activeRun ? (
        <EmptyState />
      ) : (
        <div className="grid gap-4 sm:grid-cols-3">
          <MetricCard
            delay={0}
            title="FHIR Bundles Processed"
            value={evalData.fhir_bundles}
            icon={FileCode2}
            accent="cyan"
            badge="sanitized/fhir/"
            description="Count derived from sanitized FHIR outputs (or verified Stage 6 baseline)."
          />
          <MetricCard
            delay={0.04}
            title="Unresolved References"
            value={evalData.fhir_unresolved_references}
            icon={Link2}
            accent="emerald"
            badgeTone={isBenchmark ? 'emerald' : 'slate'}
            badge={isBenchmark ? '0 Dangling Pointers' : 'Post-Run Validator Only'}
            description={
              isBenchmark
                ? 'All subject/encounter/patient references match Patient/PSN- entries cleanly.'
                : 'report.json does not parse full FHIR graph validation; run offline bundle validator to verify 0 unresolved refs.'
            }
          />
          <MetricCard
            delay={0.08}
            title="FHIR Record Entries"
            value={activeRun?.recordsSummary?.fhirRecordCount ?? evalData.fhir_bundles}
            icon={FileCheck}
            accent="teal"
            badge="Linked to PSN-"
            description="Entries mapped cleanly in records.jsonl."
          />
        </div>
      )}

      {/* Interactive FHIR Reference Diagram */}
      <div className="glass-panel rounded-3xl border border-cyan-500/30 p-6 shadow-sm dark:shadow-glass">
        <div className="border-b border-slate-200 dark:border-slate-800 pb-4">
          <span className="inline-block rounded-full border border-amber-300 dark:border-amber-500/35 bg-amber-50 dark:bg-amber-500/10 px-2.5 py-0.5 text-[11px] font-bold text-amber-800 dark:text-amber-300">
            Illustrative Fictional FHIR R4 Bundle
          </span>
          <h2 className="mt-1.5 text-lg font-extrabold text-slate-900 dark:text-white">
            Synchronized Reference Graph (<code className="code-chip">{FHIR_BUNDLE_DEMO.patientPsn}</code>)
          </h2>
          <p className="mt-0.5 text-xs text-slate-600 dark:text-slate-400">
            {FHIR_BUNDLE_DEMO.disclaimer}
          </p>
        </div>

        <div className="mt-5 grid gap-5 lg:grid-cols-12">
          <div className="space-y-2.5 lg:col-span-5">
            {FHIR_BUNDLE_DEMO.nodes.map((node) => {
              const active = node.resourceType === activeNodeObj.resourceType;
              return (
                <motion.button
                  whileTap={{ scale: 0.98 }}
                  key={node.resourceType}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setSelectedNode(node.resourceType)}
                  className={`flex w-full items-center justify-between rounded-xl border px-4 py-3 text-left transition ${
                    active
                      ? 'border-cyan-500 bg-cyan-50 dark:bg-cyan-500/15 shadow-sm'
                      : 'border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/60 hover:border-cyan-400/50'
                  }`}
                >
                  <div className="min-w-0">
                    <div className="font-mono text-xs font-extrabold text-cyan-700 dark:text-cyan-300">
                      {node.resourceType}
                    </div>
                    <div className="mt-0.5 font-mono text-[11px] text-slate-600 dark:text-slate-400 truncate max-w-[230px]">
                      {node.cleanRef}
                    </div>
                  </div>
                  <ArrowRight
                    className={`h-4 w-4 shrink-0 ${
                      active ? 'text-cyan-600 dark:text-cyan-400' : 'text-slate-400'
                    }`}
                  />
                </motion.button>
              );
            })}
          </div>

          <motion.div
            key={activeNodeObj.resourceType}
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.18 }}
            className="lg:col-span-7 rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/90 p-5 text-slate-900 dark:text-slate-100"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-mono text-sm font-extrabold text-cyan-700 dark:text-cyan-300">
                Resource: {activeNodeObj.resourceType}
              </span>
              <span className="inline-flex items-center gap-1 rounded-full border border-emerald-300 dark:border-emerald-500/40 bg-emerald-50 dark:bg-emerald-500/15 px-2.5 py-0.5 text-[11px] font-bold text-emerald-800 dark:text-emerald-300">
                <CheckCircle2 className="h-3.5 w-3.5" />
                Reference Preserved
              </span>
            </div>

            <div className="mt-4 space-y-3 text-xs">
              <div className="rounded-xl border border-rose-300 dark:border-rose-500/30 bg-rose-50 dark:bg-rose-950/30 p-3">
                <div className="text-[10px] font-bold uppercase tracking-wider text-rose-700 dark:text-rose-300">
                  Original Raw Reference (Never Emitted)
                </div>
                <div className="mt-1 font-mono text-rose-900 dark:text-rose-100 break-all">
                  {activeNodeObj.rawRef}
                </div>
              </div>

              <div className="rounded-xl border border-emerald-300 dark:border-emerald-500/30 bg-emerald-50 dark:bg-emerald-950/30 p-3">
                <div className="text-[10px] font-bold uppercase tracking-wider text-emerald-700 dark:text-emerald-300">
                  Remapped Sanitized Reference
                </div>
                <div className="mt-1 font-mono text-emerald-900 dark:text-emerald-100 break-all">
                  {activeNodeObj.cleanRef}
                </div>
              </div>

              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3">
                <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  Transformation Rules Applied (<code className="code-chip">main.py</code> +{' '}
                  <code className="code-chip">hidden_pii.py</code>)
                </div>
                <p className="mt-1.5 leading-relaxed text-slate-700 dark:text-slate-200">
                  {activeNodeObj.role}
                </p>
              </div>
            </div>
          </motion.div>
        </div>
      </div>
    </div>
  );
}
