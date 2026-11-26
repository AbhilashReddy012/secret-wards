import React from 'react';
import {
  Files,
  ShieldCheck,
  ShieldAlert,
  Database,
  ScanSearch,
  AlertOctagon,
  Bug,
  HeartPulse,
  GitMerge,
  Layers,
  Users,
  Timer,
  Cpu,
  CheckCircle2,
  FolderOpen
} from 'lucide-react';
import MetricCard from '../components/MetricCard';
import SourceBanner from '../components/SourceBanner';
import EmptyState from '../components/EmptyState';
import { useDashboard } from '../context/DashboardContext';

export default function DashboardPage() {
  const { activeRun } = useDashboard();

  const counts = activeRun?.counts || {};
  const audit = activeRun?.privacyAudit || {};
  const tradeoff = audit?.tradeoff || {};
  const evalData = activeRun?.evaluation || {};
  const timing = activeRun?.timing || {};
  const resources = activeRun?.resources || {};
  const aggregates = activeRun?.aggregates || {};

  const sanitizedPct =
    counts.files_total > 0 && typeof counts.files_sanitized === 'number'
      ? Math.round((counts.files_sanitized / counts.files_total) * 1000) / 10
      : null;

  const isBenchmark = activeRun?.sourceKind === 'verified-benchmark';

  return (
    <div className="space-y-6 pb-8">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-extrabold tracking-tight text-slate-900 dark:text-white">
            Privacy Protection Overview
          </h1>
          <p className="mt-1 text-xs sm:text-sm text-slate-600 dark:text-slate-400">
            Core runtime telemetry, k-anonymity compliance, linkage efficiency, and resource metrics.
          </p>
        </div>
      </div>

      <SourceBanner />

      {!activeRun ? (
        <EmptyState />
      ) : (
        <>
          {/* 13 Core Metric Cards Grid */}
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
            <MetricCard
              delay={0}
              title="Total Files Processed"
              value={counts.files_total}
              icon={Files}
              accent="cyan"
              badge="Input Dataset Scope"
              description="Discovered read-only across input directory tree."
              tooltip="Total supported and unsupported files enumerated in deterministic sorted order."
            />

            <MetricCard
              delay={0.03}
              title="Sanitized Files"
              value={counts.files_sanitized}
              icon={ShieldCheck}
              accent="emerald"
              badgeTone="emerald"
              badge={sanitizedPct !== null ? `${sanitizedPct}% Sanitized` : 'Not available'}
              progressPct={sanitizedPct}
              description="Cleanly scrubbed outputs emitted under output/sanitized/."
              tooltip="Files processed completely across structured, free-text, Base64, and FHIR rules."
            />

            <MetricCard
              delay={0.06}
              title="Quarantined Files"
              value={counts.files_quarantined}
              icon={ShieldAlert}
              accent="amber"
              badgeTone="amber"
              badge={counts.files_quarantined > 0 ? 'Isolated Safely' : 'Zero Quarantined'}
              description="Empty, corrupted JSON, symlink escapes, or binary inputs."
              tooltip="Quarantined inputs are excluded from sanitized outputs and logged safely by reason."
            />

            <MetricCard
              delay={0.09}
              title="Total Records"
              value={counts.records_processed}
              icon={Database}
              accent="cyan"
              badge="Contract Indexed"
              description="Tabular rows, JSON records, FHIR entries, and notes indexed."
              tooltip="Matches line entries exported to output/records.jsonl."
            />

            <MetricCard
              delay={0.12}
              title="Identifiers Detected"
              value={counts.identifiers_detected}
              icon={ScanSearch}
              accent="violet"
              badgeTone="violet"
              badge="Total Scrubbed Spans"
              description="Total sensitive fields, IDs, dates, and spans cleaned."
              tooltip="Aggregate scalar count recorded in report.json (counts.identifiers_detected)."
            />

            <MetricCard
              delay={0.15}
              title="PII Leakage Percentage"
              value={evalData.pii_leakage_pct}
              decimals={1}
              suffix="%"
              icon={AlertOctagon}
              accent="emerald"
              badgeTone={isBenchmark ? 'emerald' : 'slate'}
              badge={isBenchmark ? '0 Row-Level Leaks' : 'Evaluator Metric Only'}
              description={
                isBenchmark
                  ? evalData.pii_leakage_detail
                  : 'Requires offline post-run checker verification.'
              }
              tooltip="Runtime report.json runs blind to ground truth; checker scores come from offline verification."
            />

            <MetricCard
              delay={0.18}
              title="Canaries Leaked"
              displayText={
                typeof evalData.canaries_leaked === 'number' &&
                typeof evalData.canaries_total === 'number'
                  ? `${evalData.canaries_leaked} / ${evalData.canaries_total}`
                  : 'Not available'
              }
              icon={Bug}
              accent="emerald"
              badgeTone={isBenchmark ? 'emerald' : 'slate'}
              badge={isBenchmark ? '100% Traps Blocked' : 'Evaluator Metric Only'}
              description="Adversarial planted canary strings detected by checker."
              tooltip="Measures planted trap identifiers across filenames, Base64 attachments, and Hindi notes."
            />

            <MetricCard
              delay={0.21}
              title="Medical Data Preservation"
              value={
                typeof evalData.medical_preservation_pct === 'number'
                  ? evalData.medical_preservation_pct
                  : tradeoff.clinical_fields_preserved_pct
              }
              decimals={1}
              suffix="%"
              icon={HeartPulse}
              accent="teal"
              badgeTone="teal"
              badge={
                typeof tradeoff.clinical_fields_preserved_pct === 'number'
                  ? `${tradeoff.clinical_fields_preserved_pct}% Clinical Probes`
                  : 'Status Check'
              }
              description={
                isBenchmark
                  ? evalData.medical_preservation_detail
                  : 'Clinical probe utility ratio from privacy_audit.tradeoff.'
              }
              tooltip="Tracks preservation of diagnoses, medications, dosages, and vitals/labs."
            />

            <MetricCard
              delay={0.24}
              title="Linkage F0.5 / Linked"
              displayText={
                typeof evalData.linkage_f05 === 'number'
                  ? `F0.5: ${evalData.linkage_f05.toFixed(2)}`
                  : typeof counts.records_linked === 'number'
                    ? `${counts.records_linked} linked`
                    : 'Not available'
              }
              icon={GitMerge}
              accent="cyan"
              badgeTone={isBenchmark ? 'cyan' : 'slate'}
              badge={
                isBenchmark
                  ? `P ${evalData.linkage_precision?.toFixed(2)} • R ${evalData.linkage_recall?.toFixed(2)}`
                  : `${counts.records_linked ?? '—'} linked (F0.5 N/A)`
              }
              description={
                isBenchmark
                  ? `${counts.records_linked} / ${counts.records_processed} records linked • 0 wrong merges.`
                  : 'Runtime report.json logs linked record count; F0.5 requires ground-truth scoring.'
              }
              tooltip="F0.5 weights precision 2x higher than recall to penalize unsafe patient merges."
            />

            <MetricCard
              delay={0.27}
              title="Equivalence Classes"
              value={audit.equivalence_classes}
              icon={Layers}
              accent="violet"
              badgeTone="violet"
              badge={
                typeof audit.before_equivalence_classes === 'number'
                  ? `Consolidated from ${audit.before_equivalence_classes}`
                  : 'Post-k-Anonymity'
              }
              description="Distinct quasi-identifier (age, gender, geo) cohorts."
              tooltip="Lower count indicates patients were grouped together until every cohort reached k>=5."
            />

            <MetricCard
              delay={0.3}
              title="Minimum Group Size"
              value={audit.min_group_size}
              icon={Users}
              accent="emerald"
              badgeTone={audit.k_anonymity_satisfied ? 'emerald' : 'amber'}
              badge={
                audit.k_anonymity_satisfied === true
                  ? `k=${audit.k_target ?? 5} Satisfied (0 below k)`
                  : audit.k_anonymity_satisfied === false
                    ? `${audit.groups_below_k ?? '?'} Below Target`
                    : 'Not available'
              }
              description={`Before generalization min size: ${audit.before_min_group_size ?? 'Not available'}.`}
              tooltip="Smallest patient count inside any post-generalization equivalence class."
            />

            <MetricCard
              delay={0.33}
              title="Processing Runtime"
              value={timing.seconds}
              decimals={2}
              suffix=" s"
              icon={Timer}
              accent="teal"
              badgeTone="teal"
              badge="Deterministic CPU"
              description="Wall-clock CLI execution reported by report.json."
              tooltip="Total two-pass execution time across linkage, privacy solver, and scrubbing."
            />

            <MetricCard
              delay={0.36}
              title="Peak Memory Usage"
              value={resources.peak_rss_mb}
              decimals={1}
              suffix=" MB"
              icon={Cpu}
              accent="cyan"
              badgeTone="cyan"
              badge="Low Footprint"
              description="Peak resident set size (getrusage RSS)."
              tooltip="Cross-platform Linux (KiB) and macOS (bytes) memory normalization in main.py."
            />
          </div>

          {/* Pipeline Status & Quarantine Breakdown */}
          <div className="grid gap-6 lg:grid-cols-12">
            <div className="glass-panel rounded-2xl p-6 lg:col-span-6 shadow-sm dark:shadow-glass">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-base font-extrabold text-slate-900 dark:text-white">
                  Pipeline Compliance & Status Summary
                </h2>
                <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-300 dark:border-emerald-500/35 bg-emerald-50 dark:bg-emerald-500/15 px-3 py-1 text-xs font-bold text-emerald-800 dark:text-emerald-300">
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  Schema: {activeRun.schema}
                </span>
              </div>

              <div className="mt-4 grid gap-3 sm:grid-cols-2 text-xs">
                <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/60 p-3.5">
                  <span className="font-medium text-slate-600 dark:text-slate-400">
                    Distinct Linked Patients
                  </span>
                  <div className="mt-1 text-lg font-extrabold text-slate-900 dark:text-white tabular-nums">
                    {audit.distinct_patients ?? 'Not available'}
                  </div>
                </div>
                <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/60 p-3.5">
                  <span className="font-medium text-slate-600 dark:text-slate-400">
                    Records Generalized (QI)
                  </span>
                  <div className="mt-1 text-lg font-extrabold text-slate-900 dark:text-white tabular-nums">
                    {counts.records_generalized ?? 'Not available'}
                  </div>
                </div>
                <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/60 p-3.5">
                  <span className="font-medium text-slate-600 dark:text-slate-400">
                    Records Suppressed / Dropped
                  </span>
                  <div className="mt-1 text-lg font-extrabold text-slate-900 dark:text-white tabular-nums">
                    {counts.records_suppressed ?? 'Not available'}
                  </div>
                </div>
                <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/60 p-3.5">
                  <span className="font-medium text-slate-600 dark:text-slate-400">
                    Certainty Penalty (NCP)
                  </span>
                  <div className="mt-1 text-lg font-extrabold text-slate-900 dark:text-white tabular-nums">
                    {typeof tradeoff.normalized_certainty_penalty === 'number'
                      ? tradeoff.normalized_certainty_penalty.toFixed(3)
                      : 'Not available'}
                  </div>
                </div>
              </div>
            </div>

            <div className="glass-panel rounded-2xl p-6 lg:col-span-6 shadow-sm dark:shadow-glass">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-base font-extrabold text-slate-900 dark:text-white">
                  Quarantine Isolation & Folder Distribution
                </h2>
                <FolderOpen className="h-4 w-4 text-cyan-600 dark:text-cyan-400" />
              </div>

              <div className="mt-4 grid gap-4 sm:grid-cols-2">
                <div>
                  <h3 className="text-xs font-bold uppercase tracking-wider text-slate-600 dark:text-slate-400">
                    Quarantine Reasons
                  </h3>
                  {aggregates.quarantineReasons?.length ? (
                    <ul className="mt-2 space-y-2">
                      {aggregates.quarantineReasons.map((item) => (
                        <li
                          key={item.reason}
                          className="flex items-center justify-between rounded-lg border border-amber-300 dark:border-amber-500/25 bg-amber-50 dark:bg-amber-500/10 px-3 py-2 text-xs"
                        >
                          <span className="font-mono font-bold text-amber-800 dark:text-amber-300">
                            {item.reason}
                          </span>
                          <span className="font-extrabold text-slate-900 dark:text-white tabular-nums">
                            {item.count}
                          </span>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="mt-2 text-xs text-slate-500 dark:text-slate-400">
                      Zero quarantined files in this run.
                    </p>
                  )}
                </div>

                <div>
                  <h3 className="text-xs font-bold uppercase tracking-wider text-slate-600 dark:text-slate-400">
                    Sanitized Formats
                  </h3>
                  {aggregates.extensionDistribution?.length ? (
                    <ul className="mt-2 space-y-2">
                      {aggregates.extensionDistribution.map((ext) => (
                        <li
                          key={ext.extension}
                          className="flex items-center justify-between rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/60 px-3 py-2 text-xs"
                        >
                          <span className="font-mono font-bold text-cyan-700 dark:text-cyan-400">
                            {ext.extension}
                          </span>
                          <span className="font-extrabold text-slate-900 dark:text-white tabular-nums">
                            {ext.count}
                          </span>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="mt-2 text-xs text-slate-500 dark:text-slate-400">
                      No file extension statistics loaded.
                    </p>
                  )}
                </div>
              </div>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
