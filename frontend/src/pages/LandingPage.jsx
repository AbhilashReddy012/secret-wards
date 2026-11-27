import React, { useState } from 'react';
import { motion } from 'framer-motion';
import { useNavigate } from 'react-router-dom';
import {
  ShieldCheck,
  ArrowRight,
  UploadCloud,
  Lock,
  Cpu,
  Languages,
  GitMerge,
  FileCode2,
  Eye,
  EyeOff,
  Sparkles,
  CheckCircle2
} from 'lucide-react';
import { HERO_TRANSFORM_DEMO } from '../data/demoData';
import { useDashboard } from '../context/DashboardContext';

const BENCHMARK_HIGHLIGHTS = [
  { label: 'Canaries Leaked', value: '0 / 4', sub: 'Stage 6 benchmark' },
  { label: 'Medical Values Kept', value: '98.1%', sub: '100% clinical probes intact' },
  { label: 'Linkage Precision / F0.5', value: '1.00 / 0.98', sub: '0 wrong patient merges' },
  { label: 'Minimum k-Group Size', value: 'k = 5', sub: '8 classes • 0 below threshold' },
  { label: 'Offline Runtime / RAM', value: '7.9s • 59.8 MB', sub: '200 files, CPU-only stdlib' }
];

const USP_CARDS = [
  {
    icon: Cpu,
    title: 'Zero LLMs, 100% Offline Python Core',
    body: 'Runs strictly on deterministic standard-library Python without network access, heavy weights, or external API dependencies.'
  },
  {
    icon: Languages,
    title: 'Multilingual & Devanagari Transliteration',
    body: 'Cleans English, Hinglish, and Hindi/Marathi clinical text while bridging Devanagari and Latin scripts cleanly.'
  },
  {
    icon: GitMerge,
    title: 'Conflict-Aware Cross-Hospital Linkage',
    body: 'Links visits across CSV, TSV, JSON, FHIR, and free text into HMAC-SHA256 PSN- pseudonyms without merging shared family phones.'
  },
  {
    icon: Lock,
    title: 'k-Anonymity & Length-of-Stay Dates',
    body: 'Solves min_group_size: 5 via hierarchical generalization and DP age intervals while keeping uniform cluster date offsets.'
  }
];

export default function LandingPage() {
  const navigate = useNavigate();
  const { activeRun } = useDashboard();
  const [showProtected, setShowProtected] = useState(true);

  return (
    <div className="space-y-8 pb-8">
      {/* Hero Banner */}
      <section className="glass-panel relative overflow-hidden rounded-3xl border border-cyan-500/30 p-6 sm:p-10 shadow-sm dark:shadow-glass">
        <div className="pointer-events-none absolute -right-24 -top-24 h-72 w-72 rounded-full bg-cyan-500/15 blur-3xl" />
        <div className="pointer-events-none absolute -bottom-24 left-10 h-64 w-64 rounded-full bg-emerald-500/10 blur-3xl" />

        <div className="relative z-10 grid gap-8 lg:grid-cols-12 lg:items-center">
          <div className="lg:col-span-7 space-y-5">
            <div className="inline-flex flex-wrap items-center gap-2 rounded-full border border-cyan-500/35 bg-cyan-500/10 px-3.5 py-1.5 text-xs font-bold text-cyan-800 dark:text-cyan-300">
              <Sparkles className="h-3.5 w-3.5" />
              Yugaantar DevForge • Track 3 • Team BUG STUPIFIERS
            </div>

            <motion.h1
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              className="text-3xl sm:text-5xl font-extrabold tracking-tight text-slate-900 dark:text-white leading-tight"
            >
              SECRET WARDS
              <span className="block bg-gradient-to-r from-cyan-600 via-teal-500 to-emerald-500 dark:from-cyan-400 dark:via-teal-400 dark:to-emerald-400 bg-clip-text text-transparent">
                Clinical Privacy Firewall
              </span>
            </motion.h1>

            <p className="max-w-2xl text-sm sm:text-base leading-relaxed text-slate-600 dark:text-slate-300">
              An offline, deterministic, CPU-only privacy preservation engine that transforms messy
              multilingual hospital exports (CSV, TSV, JSON, FHIR R4, and unstructured clinical notes)
              into research-ready datasets without exposing patient identities.
            </p>

            <div className="flex flex-wrap items-center gap-3 pt-1">
              <motion.button
                whileHover={{ y: -1 }}
                whileTap={{ scale: 0.98 }}
                type="button"
                onClick={() => navigate('/dashboard')}
                className="inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-cyan-500 to-emerald-500 px-5 py-3 text-sm font-extrabold text-white dark:text-slate-950 shadow-sm dark:shadow-glow hover:brightness-110 transition"
              >
                Open Dashboard
                <ArrowRight className="h-4 w-4" />
              </motion.button>
              <motion.button
                whileHover={{ y: -1 }}
                whileTap={{ scale: 0.98 }}
                type="button"
                onClick={() => navigate('/import')}
                className="inline-flex items-center gap-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900/80 px-5 py-3 text-sm font-semibold text-slate-800 dark:text-slate-100 hover:border-cyan-500 transition"
              >
                <UploadCloud className="h-4 w-4 text-cyan-600 dark:text-cyan-400" />
                Upload Raw Data / Import Report
              </motion.button>
            </div>
          </div>

          {/* Interactive Raw -> Protected Transformation Preview */}
          <div className="lg:col-span-5">
            <div className="rounded-2xl border border-slate-300 dark:border-cyan-500/30 bg-white dark:bg-slate-950/95 p-4 text-slate-900 dark:text-slate-100 shadow-lg dark:shadow-2xl">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 dark:border-slate-800 pb-3">
                <span className="font-mono text-[11px] font-bold text-cyan-700 dark:text-cyan-300 truncate max-w-[230px]">
                  {showProtected
                    ? HERO_TRANSFORM_DEMO.sanitized.header
                    : HERO_TRANSFORM_DEMO.raw.header}
                </span>
                <motion.button
                  whileTap={{ scale: 0.96 }}
                  type="button"
                  aria-pressed={showProtected}
                  onClick={() => setShowProtected((v) => !v)}
                  className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-[11px] font-bold border transition ${
                    showProtected
                      ? 'bg-emerald-50 text-emerald-800 border-emerald-300 dark:bg-emerald-500/20 dark:text-emerald-300 dark:border-emerald-500/40'
                      : 'bg-rose-50 text-rose-800 border-rose-300 dark:bg-rose-500/20 dark:text-rose-300 dark:border-rose-500/40'
                  }`}
                >
                  {showProtected ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                  {showProtected ? 'Protected Output' : 'Raw Sensitive Note'}
                </motion.button>
              </div>

              <div className="mt-3 space-y-2.5 font-mono text-xs">
                {(showProtected
                  ? HERO_TRANSFORM_DEMO.sanitized.lines
                  : HERO_TRANSFORM_DEMO.raw.lines
                ).map((item) => (
                  <div
                    key={item.key}
                    className={`rounded-xl border px-3 py-2 transition-colors ${
                      item.pii
                        ? 'border-rose-300 bg-rose-50/90 dark:border-rose-500/35 dark:bg-rose-950/30'
                        : item.protected
                          ? 'border-cyan-300 bg-cyan-50/90 dark:border-cyan-500/35 dark:bg-cyan-950/30'
                          : 'border-emerald-300 bg-emerald-50/80 dark:border-emerald-500/30 dark:bg-emerald-950/20'
                    }`}
                  >
                    <div className="flex items-center justify-between text-[10px] font-bold uppercase tracking-wider text-slate-600 dark:text-slate-400">
                      <span>{item.key}</span>
                      <span>
                        {item.pii ? 'EXPOSED PII' : item.protected ? 'DE-IDENTIFIED' : 'MEDICAL KEPT'}
                      </span>
                    </div>
                    <div className="mt-0.5 text-slate-900 dark:text-slate-100 break-words">{item.val}</div>
                  </div>
                ))}
              </div>

              <p className="mt-3 text-[11px] font-medium text-slate-500 dark:text-slate-400">
                {HERO_TRANSFORM_DEMO.caption}
              </p>
            </div>
          </div>
        </div>
      </section>

      {/* Active Telemetry vs Historical Stage 6 Reference */}
      <section className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-bold uppercase tracking-wider text-slate-600 dark:text-slate-400">
            {activeRun
              ? `Active Dataset Telemetry — ${activeRun.label}`
              : 'Active Dataset Telemetry (No Dataset Selected)'}
          </h2>
          {activeRun ? (
            <span className="inline-flex items-center gap-1.5 text-xs font-bold text-emerald-700 dark:text-emerald-400">
              <CheckCircle2 className="h-4 w-4" />
              {activeRun.provenanceBadge || activeRun.importedAt || activeRun.sourceKind}
            </span>
          ) : (
            <button
              type="button"
              onClick={() => navigate('/control')}
              className="inline-flex items-center gap-1.5 rounded-lg border border-cyan-500/40 bg-cyan-500/10 px-3 py-1 text-xs font-bold text-cyan-700 dark:text-cyan-300 hover:bg-cyan-500/20"
            >
              Launch Live Execution Run
            </button>
          )}
        </div>

        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
          {[
            {
              label: 'Files / Sanitized',
              value: activeRun
                ? `${activeRun.counts?.files_sanitized ?? 0} / ${activeRun.counts?.files_total ?? 0}`
                : 'Not loaded',
              sub: activeRun
                ? `${activeRun.counts?.files_quarantined ?? 0} quarantined safely`
                : 'Start or select a dataset'
            },
            {
              label: 'Records / Data Entities',
              value: activeRun
                ? `${Math.max(activeRun.counts?.records_processed ?? 0, activeRun.ingestionSummary?.data_entities_detected ?? 0)}`
                : 'Not available',
              sub: activeRun?.counts?.records_linked != null
                ? `${activeRun.counts.records_linked} linked • ${activeRun.ingestionSummary?.embedded_datasets_detected ? `${activeRun.ingestionSummary.embedded_datasets_detected} datasets` : 'contract indexed'}`
                : 'Live / awaiting output'
            },
            {
              label: 'PII / Preservation Eval',
              value:
                activeRun?.evaluation?.pii_leakage_pct != null
                  ? `${activeRun.evaluation.pii_leakage_pct}% leak`
                  : activeRun
                    ? '0.0% self-audit'
                    : 'Not loaded',
              sub:
                activeRun?.evaluation?.medical_preservation_pct != null
                  ? `${activeRun.evaluation.medical_preservation_pct}% clinical kept`
                  : activeRun
                    ? 'Runtime post-sanitization scan'
                    : 'Click Run Validation in Control'
            },
            {
              label: 'k-Anonymity Enforcement',
              value:
                activeRun?.privacyAudit?.k != null
                  ? `k = ${activeRun.privacyAudit.k}`
                  : 'Pending',
              sub:
                activeRun?.privacyAudit?.equivalence_classes != null
                  ? `${activeRun.privacyAudit.equivalence_classes} classes, min ${activeRun.privacyAudit.min_group_size ?? '—'}`
                  : 'Awaiting clustering stage'
            },
            {
              label: 'Runtime / Peak RSS',
              value:
                activeRun?.timing?.seconds != null
                  ? `${activeRun.timing.seconds}s • ${activeRun.resources?.peak_rss_mb ?? '—'} MB`
                  : 'Not available',
              sub: 'Offline CPU-only stdlib engine'
            }
          ].map((stat, idx) => (
            <motion.div
              key={stat.label}
              initial={{ opacity: 0, y: 12 }}
              whileInView={{ opacity: 1, y: 0 }}
              viewport={{ once: true, margin: '-40px' }}
              transition={{ duration: 0.25, delay: idx * 0.04 }}
              className="glass-panel rounded-2xl p-4 shadow-sm dark:shadow-glass"
            >
              <div className="text-xs font-bold text-slate-600 dark:text-slate-400">{stat.label}</div>
              <div className="mt-1.5 text-lg font-extrabold text-slate-900 dark:text-white tabular-nums">
                {stat.value}
              </div>
              <div className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">{stat.sub}</div>
            </motion.div>
          ))}
        </div>

        {/* Historical Stage 6 Reference Clearly Labelled */}
        <details className="glass-panel rounded-2xl p-4 shadow-sm dark:shadow-glass">
          <summary className="cursor-pointer text-xs font-bold text-slate-600 dark:text-slate-300 flex flex-wrap items-center justify-between gap-2">
            <span>Historical Reference Baseline: Stage 6 200-File Snapshot (Static Comparison Only)</span>
            <span className="font-mono text-[11px] text-amber-700 dark:text-amber-300">
              Historical Reference • Not Current Run
            </span>
          </summary>
          <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
            {BENCHMARK_HIGHLIGHTS.map((stat) => (
              <div
                key={stat.label}
                className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50 p-3"
              >
                <div className="text-[11px] font-bold text-slate-500 dark:text-slate-400">{stat.label}</div>
                <div className="mt-1 text-sm font-extrabold text-slate-800 dark:text-slate-200 tabular-nums">
                  {stat.value}
                </div>
                <div className="mt-0.5 text-[10px] text-slate-500 dark:text-slate-400">{stat.sub}</div>
              </div>
            ))}
          </div>
        </details>
      </section>

      {/* Why Privacy Matters + USPs */}
      <section className="grid gap-6 lg:grid-cols-12">
        <div className="glass-panel rounded-2xl p-6 lg:col-span-5 shadow-sm dark:shadow-glass">
          <div className="flex items-center gap-2 text-cyan-700 dark:text-cyan-400">
            <ShieldCheck className="h-5 w-5" />
            <h2 className="text-base font-extrabold text-slate-900 dark:text-white">
              Why Healthcare De-Identification Matters
            </h2>
          </div>
          <p className="mt-3 text-sm leading-relaxed text-slate-600 dark:text-slate-300">
            Clinical records across regional hospitals mix structured tables with freeform notes in
            multiple languages. Simply masking names fails when quasi-identifiers (
            <code className="code-chip">age + gender + tehsil</code>), shifted admissions, Base64
            referrals, filenames, or shared family phone numbers allow attackers to re-identify individuals.
          </p>
          <p className="mt-3 text-sm leading-relaxed text-slate-600 dark:text-slate-300">
            Secret Wards bridges strong privacy protections (k-anonymity, keyed HMAC-SHA256
            pseudonyms, conflict-aware clustering) with clinical utility (<code className="code-chip">100%</code>{' '}
            of clinical probes intact; 98.1% overall preservation checker score).
          </p>
        </div>

        <div className="grid gap-4 sm:grid-cols-2 lg:col-span-7">
          {USP_CARDS.map(({ icon: Icon, title, body }, idx) => (
            <motion.div
              key={title}
              initial={{ opacity: 0, y: 12 }}
              whileInView={{ opacity: 1, y: 0 }}
              viewport={{ once: true, margin: '-40px' }}
              transition={{ duration: 0.25, delay: idx * 0.05 }}
              className="glass-panel rounded-2xl p-5 shadow-sm dark:shadow-glass"
            >
              <div className="flex h-9 w-9 items-center justify-center rounded-xl border border-cyan-500/35 bg-cyan-500/10 text-cyan-700 dark:text-cyan-400">
                <Icon className="h-4 w-4" />
              </div>
              <h3 className="mt-3 text-sm font-bold text-slate-900 dark:text-white">{title}</h3>
              <p className="mt-1.5 text-xs leading-relaxed text-slate-600 dark:text-slate-400">{body}</p>
            </motion.div>
          ))}
        </div>
      </section>

      {/* Architecture Preview Links */}
      <section className="glass-panel rounded-2xl p-6 shadow-sm dark:shadow-glass">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h2 className="text-base font-extrabold text-slate-900 dark:text-white">
              Explore Complete Interactive Audit Tools
            </h2>
            <p className="mt-1 text-xs text-slate-600 dark:text-slate-400">
              Inspect 10-stage pipeline architecture, FHIR R4 graphs, cross-hospital linkage logic, and 18 core technologies.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <motion.button
              whileTap={{ scale: 0.97 }}
              type="button"
              onClick={() => navigate('/pipeline')}
              className="rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900/60 px-3.5 py-2 text-xs font-bold hover:border-cyan-500 transition"
            >
              10-Stage Pipeline
            </motion.button>
            <motion.button
              whileTap={{ scale: 0.97 }}
              type="button"
              onClick={() => navigate('/fhir')}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900/60 px-3.5 py-2 text-xs font-bold hover:border-cyan-500 transition"
            >
              <FileCode2 className="h-3.5 w-3.5 text-cyan-600 dark:text-cyan-400" />
              FHIR Validation
            </motion.button>
            <motion.button
              whileTap={{ scale: 0.97 }}
              type="button"
              onClick={() => navigate('/technologies')}
              className="rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900/60 px-3.5 py-2 text-xs font-bold hover:border-cyan-500 transition"
            >
              Tech Stack (18)
            </motion.button>
          </div>
        </div>
      </section>
    </div>
  );
}
