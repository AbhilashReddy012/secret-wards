import React, { useState } from 'react';
import { motion } from 'framer-motion';
import { Lock, ArrowRight, CalendarClock, Layers, HeartPulse, ShieldCheck } from 'lucide-react';
import SourceBanner from '../components/SourceBanner';
import MetricCard from '../components/MetricCard';
import EmptyState from '../components/EmptyState';
import { DonutBreakdownChart, DirectoryBarChart } from '../charts/PrivacyCharts';
import { K_ANONYMITY_DEMO_ROWS } from '../data/demoData';
import { useDashboard } from '../context/DashboardContext';

export default function KAnonymityPage() {
  const { activeRun } = useDashboard();
  const [showAfter, setShowAfter] = useState(true);

  const counts = activeRun?.counts || {};
  const audit = activeRun?.privacyAudit || {};
  const tradeoff = audit?.tradeoff || {};
  const effectiveRecords = Math.max(
    counts.records_processed ?? 0,
    activeRun?.ingestionSummary?.data_entities_detected ?? 0
  );
  const generalizedRecords = counts.records_generalized ?? audit.records_generalized ?? 0;
  const unmodifiedClinicalRecords = Math.max(0, effectiveRecords - generalizedRecords);

  return (
    <div className="space-y-6 pb-8">
      <div>
        <h1 className="text-2xl font-extrabold tracking-tight text-slate-900 dark:text-white">
          k-Anonymity & Quasi-Identifier Protection (<code className="code-chip">k = {audit.k_target ?? 5}</code>)
        </h1>
        <p className="mt-1 text-xs sm:text-sm text-slate-600 dark:text-slate-400">
          Defeats demographic linkage attacks using hierarchical geography broadening, 1D DP age intervals, and cluster-unified calendar date shifts.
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
              title="Before Generalization"
              displayText={
                typeof audit.before_equivalence_classes === 'number'
                  ? `${audit.before_equivalence_classes} classes (min=${audit.before_min_group_size})`
                  : 'Not available'
              }
              icon={Layers}
              accent="rose"
              badgeTone="rose"
              badge={
                typeof audit.before_groups_below_k === 'number'
                  ? `${audit.before_groups_below_k} Below k=${audit.k_target ?? 5}`
                  : 'Not available'
              }
              description="Raw equivalence classes before geographic and age interval merging."
            />
            <MetricCard
              delay={0.04}
              title="After k-Anonymity"
              displayText={
                typeof audit.equivalence_classes === 'number'
                  ? `${audit.equivalence_classes} classes (min=${audit.min_group_size})`
                  : 'Not available'
              }
              icon={Lock}
              accent="emerald"
              badgeTone={audit.k_anonymity_satisfied ? 'emerald' : 'amber'}
              badge={
                audit.k_anonymity_satisfied === true
                  ? '0 Groups Below k'
                  : audit.groups_below_k !== null && audit.groups_below_k !== undefined
                    ? `${audit.groups_below_k} Below k`
                    : 'Not available'
              }
              description={`Max class size: ${audit.max_group_size ?? 'N/A'} distinct patients.`}
            />
            <MetricCard
              delay={0.08}
              title="Certainty Penalty (NCP)"
              value={tradeoff.normalized_certainty_penalty}
              decimals={3}
              icon={ShieldCheck}
              accent="cyan"
              badge={`${tradeoff.avg_age_interval_years ?? 'N/A'} yr avg age span`}
              description={`Gender retained: ${tradeoff.patients_retaining_gender_pct ?? 'N/A'}% of patients.`}
            />
            <MetricCard
              delay={0.12}
              title="Clinical Utility Preserved"
              value={tradeoff.clinical_fields_preserved_pct}
              decimals={1}
              suffix="%"
              icon={HeartPulse}
              accent="teal"
              badgeTone="teal"
              badge={`QI Spans Suppressed: ${audit.suppressed_qi_count ?? 'N/A'}`}
              description="Diagnoses, medications, dosages, and vitals never suppressed for k."
            />
          </div>

          <div className="grid gap-6 lg:grid-cols-2">
            <div className="glass-panel rounded-2xl p-5 shadow-sm dark:shadow-glass">
              <h2 className="text-sm font-extrabold text-slate-900 dark:text-white">
                Record-Level Generalization Breakdown
              </h2>
              <p className="mt-1 text-xs text-slate-600 dark:text-slate-400">
                Share of total records with widened quasi-identifiers vs unmodified clinical records
              </p>
              <div className="mt-3">
                <DonutBreakdownChart
                  data={[
                    { name: 'QI Generalized Records', value: generalizedRecords, color: '#8b5cf6' },
                    { name: 'Direct Clinical Retained', value: unmodifiedClinicalRecords, color: '#14b8a6' },
                    { name: 'Records Suppressed', value: counts.records_suppressed ?? 0, color: '#f43f5e' }
                  ]}
                />
              </div>
            </div>

            <div className="glass-panel rounded-2xl p-5 shadow-sm dark:shadow-glass">
              <h2 className="text-sm font-extrabold text-slate-900 dark:text-white">
                Records Protected vs Equivalence Merging
              </h2>
              <p className="mt-1 text-xs text-slate-600 dark:text-slate-400">
                Record-level counts across linkage, QI widening, and suppression
              </p>
              <div className="mt-3">
                <DirectoryBarChart
                  data={[
                    { stage: 'Total Records', count: effectiveRecords },
                    { stage: 'QI Widened', count: audit.qi_widened_records ?? generalizedRecords },
                    { stage: 'Clinical Intact', count: Math.max(0, effectiveRecords - (counts.records_suppressed ?? 0)) },
                    { stage: 'Suppressed', count: counts.records_suppressed ?? 0 }
                  ]}
                  dataKeyName="stage"
                  seriesLabel="Records"
                />
              </div>
            </div>
          </div>
        </>
      )}

      {/* Mechanisms Grid */}
      <div className="grid gap-5 md:grid-cols-3">
        <div className="glass-panel rounded-2xl p-5 shadow-sm dark:shadow-glass">
          <h2 className="text-sm font-extrabold text-slate-900 dark:text-white">
            1. What Are Quasi-Identifiers (QIs)?
          </h2>
          <p className="mt-2 text-xs leading-relaxed text-slate-600 dark:text-slate-300">
            Unlike names or MRNs, fields like <strong>Age, Gender, Tehsil, District, and Date of Birth</strong> do not name someone directly—yet together they uniquely isolate individuals against voter rolls and public registries.
          </p>
        </div>
        <div className="glass-panel rounded-2xl p-5 shadow-sm dark:shadow-glass">
          <h2 className="text-sm font-extrabold text-slate-900 dark:text-white">
            2. Hierarchical Generalization & DP Merging
          </h2>
          <p className="mt-2 text-xs leading-relaxed text-slate-600 dark:text-slate-300">
            <code className="code-chip">privacy.py</code> freezes dense <code className="code-chip">k &gt;= 5</code> cells first, widens Geography (Tehsil -&gt; District -&gt; State -&gt; [DISTRICT]), merges adjacent age intervals via <code className="code-chip">_optimal_1d_age_dp()</code>, and safely handles sub-k cohorts.
          </p>
        </div>
        <div className="glass-panel rounded-2xl p-5 shadow-sm dark:shadow-glass">
          <div className="flex items-center gap-2">
            <CalendarClock className="h-4 w-4 text-cyan-600 dark:text-cyan-400" />
            <h2 className="text-sm font-extrabold text-slate-900 dark:text-white">
              3. Unified +/-180d Date Shifting & Nulls
            </h2>
          </div>
          <p className="mt-2 text-xs leading-relaxed text-slate-600 dark:text-slate-300">
            Every linked patient cluster receives one secret-keyed offset across CSV, TSV, JSON, FHIR, and free text—preserving <strong>0-day stay/interval error</strong>—while unlinked <code className="code-chip">null</code> records receive isolated offsets.
          </p>
        </div>
      </div>

      {/* Interactive Before/After Cohort Demonstration */}
      <div className="glass-panel rounded-3xl border border-cyan-500/30 p-6 shadow-sm dark:shadow-glass">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 dark:border-slate-800 pb-4">
          <div>
            <span className="inline-block rounded-full border border-amber-300 dark:border-amber-500/35 bg-amber-50 dark:bg-amber-500/10 px-2.5 py-0.5 text-[11px] font-bold text-amber-800 dark:text-amber-300">
              Illustrative Fictional Cohort (Non-Real Data)
            </span>
            <h2 className="mt-1.5 text-base font-extrabold text-slate-900 dark:text-white">
              Equivalence Class Generalization Explorer (<code className="code-chip">min_group_size = 5</code>)
            </h2>
            <p className="mt-0.5 text-xs text-slate-600 dark:text-slate-400">
              {K_ANONYMITY_DEMO_ROWS.disclaimer}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-1 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-100 dark:bg-slate-900/80 p-1">
            <motion.button
              whileTap={{ scale: 0.97 }}
              type="button"
              aria-pressed={!showAfter}
              onClick={() => setShowAfter(false)}
              className={`rounded-lg px-3 py-1.5 text-xs font-bold transition ${
                !showAfter
                  ? 'bg-rose-600 dark:bg-rose-500 text-white shadow-sm'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              Raw QIs (Unique k=1)
            </motion.button>
            <motion.button
              whileTap={{ scale: 0.97 }}
              type="button"
              aria-pressed={showAfter}
              onClick={() => setShowAfter(true)}
              className={`inline-flex items-center gap-1 rounded-lg px-3 py-1.5 text-xs font-bold transition ${
                showAfter
                  ? 'bg-emerald-600 dark:bg-emerald-500 text-white dark:text-slate-950 shadow-sm'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              Generalized (k=5 Cohort)
              <ArrowRight className="h-3.5 w-3.5" />
            </motion.button>
          </div>
        </div>

        <div className="mt-4 overflow-x-auto">
          <table className="w-full min-w-[680px] text-left text-xs">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400 uppercase text-[11px]">
                <th className="py-2.5 pr-4">Pseudonym</th>
                <th className="py-2.5 pr-4">Age</th>
                <th className="py-2.5 pr-4">Gender</th>
                <th className="py-2.5 pr-4">Location QI</th>
                <th className="py-2.5 pr-4">Cohort Size (k)</th>
                <th className="py-2.5">Clinical Diagnosis / Rx (Untouched)</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200/70 dark:divide-slate-800/70">
              {K_ANONYMITY_DEMO_ROWS.rows.map((row) => (
                <tr key={row.id} className="hover:bg-cyan-500/5">
                  <td className="py-2.5 pr-4 font-mono font-bold text-violet-700 dark:text-violet-300">
                    {row.id}
                  </td>
                  <td className="py-2.5 pr-4 font-mono">
                    {showAfter ? (
                      <span className="rounded bg-cyan-500/15 px-2 py-0.5 text-cyan-800 dark:text-cyan-300 font-bold">
                        {row.afterAge}
                      </span>
                    ) : (
                      <span className="rounded bg-rose-500/15 px-2 py-0.5 text-rose-700 dark:text-rose-300 font-bold">
                        {row.beforeAge}
                      </span>
                    )}
                  </td>
                  <td className="py-2.5 pr-4 font-mono font-semibold">{showAfter ? row.afterGender : row.beforeGender}</td>
                  <td className="py-2.5 pr-4">
                    {showAfter ? (
                      <span className="text-emerald-700 dark:text-emerald-300 font-semibold">{row.afterGeo}</span>
                    ) : (
                      <span className="text-rose-700 dark:text-rose-300 font-medium">{row.beforeDistrict}</span>
                    )}
                  </td>
                  <td className="py-2.5 pr-4 tabular-nums font-extrabold">
                    {showAfter ? (
                      <span className="text-emerald-700 dark:text-emerald-400">k = {row.groupSize}</span>
                    ) : (
                      <span className="text-rose-600 dark:text-rose-400">k = 1 (Risk)</span>
                    )}
                  </td>
                  <td className="py-2.5 font-medium text-slate-800 dark:text-slate-100">{row.clinical}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
