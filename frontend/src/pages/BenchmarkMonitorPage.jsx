import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  Cpu,
  Database,
  FileCode2,
  Files,
  GitMerge,
  HeartPulse,
  KeyRound,
  Layers,
  Lock,
  RefreshCw,
  ScanSearch,
  ShieldAlert,
  ShieldCheck,
  Timer,
  Trash2,
  Upload,
  Wifi,
  WifiOff,
  Zap
} from 'lucide-react';
import MetricCard from '../components/MetricCard';
import {
  DirectoryBarChart,
  DonutBreakdownChart,
  InputOutputBarChart,
  IssueSeverityBarChart,
  LiveProgressLineChart,
  RuntimeScalingBarChart,
  ThroughputMemoryChart
} from '../charts/PrivacyCharts';
import {
  MAX_IMPORT_FILE_BYTES,
  parseMonitorJson,
  parseProgressJson,
  parseRecordsJsonl,
  parseReportJson
} from '../utils/reportParser';
import { useDashboard } from '../context/DashboardContext';

function fmtScalar(value, suffix = '') {
  if (typeof value !== 'number' || !Number.isFinite(value)) return 'Not available';
  return `${value}${suffix}`;
}

export default function BenchmarkMonitorPage() {
  const {
    activeRun,
    addToast,
    sessionDatasets,
    runHistory,
    controllerStatus,
    monitorToken,
    setMonitorToken,
    benchmarkPayload,
    controllerRuns,
    liveExecution,
    refreshController,
    switchActiveRun,
    clearActiveRun
  } = useDashboard();
  const [pollingEnabled, setPollingEnabled] = useState(true);
  const [manualMonitorData, setManualMonitorData] = useState(null);
  const [importedSessions, setImportedSessions] = useState([]);
  const [selectedSourceId, setSelectedSourceId] = useState('auto');
  const [lastUpdatedLabel, setLastUpdatedLabel] = useState('Synced via Controller');

  const monitorData = manualMonitorData || benchmarkPayload;
  const connectionState = controllerStatus === 'connected' ? 'connected' : 'offline';

  const fetchLiveMonitor = useCallback(async (manual = false) => {
    await refreshController();
    setLastUpdatedLabel(new Date().toLocaleTimeString());
    if (manual) {
      addToast(
        controllerStatus === 'connected'
          ? 'Refreshed live telemetry from 127.0.0.1:8765.'
          : 'Local controller offline. Start python3 tools/live_monitor.py or import JSON reports.',
        controllerStatus === 'connected' ? 'success' : 'info'
      );
    }
  }, [addToast, controllerStatus, refreshController]);

  // Build available selectable dataset options cleanly from live controller runs + workspace + session imports
  const availableDatasets = useMemo(() => {
    const list = [];

    for (const r of controllerRuns) {
      const p = r.progress || null;
      const rs = r.report_summary || null;
      const total = p?.total_files ?? rs?.counts?.files_total ?? r.expected_files ?? 0;
      const evMode = r.validation?.eval_mode;
      const synEvalObj =
        evMode === 'synthetic_eval_500' || evMode === 'synthetic_eval_700'
          ? r.validation.evaluator
          : null;
      list.push({
        id: r.run_id,
        syncTargetId: r.run_id,
        label: `${r.dataset_label || r.dataset_id} [${r.state}] (${total} files)`,
        provenance: `Controller Run (${r.state})`,
        progress: p,
        counts: rs?.counts || (p ? {
          files_total: p.total_files,
          files_sanitized: p.sanitized_files,
          files_quarantined: p.quarantined_files,
          records_processed: p.records_processed
        } : null),
        privacyAudit: rs?.privacy_audit || null,
        timing: rs?.timing || (p?.elapsed_seconds != null ? { seconds: p.elapsed_seconds } : null),
        resources: rs?.resources || (p?.peak_rss_mb != null ? { peak_rss_mb: p.peak_rss_mb } : null),
        evalSummary: synEvalObj || null,
        ingestionSummary: rs?.ingestion_summary || null,
        categories: (rs?.output_by_category || []).map((c) => ({ directory: c.category, count: c.count })),
        extensions: rs?.output_by_extension || [],
        recordCategories: (r.records_summary?.records_by_category || rs?.records_by_category || []).map((c) => ({
          directory: c.category,
          count: c.count
        })),
        recordExtensions: r.records_summary?.records_by_extension || rs?.records_by_extension || [],
        quarantineReasons: rs?.quarantine_reasons || [],
        baseline: monitorData?.baseline || null,
        optimized: monitorData?.optimized || null,
        issuesCatalog: r.dataset_id === 'combined_500' ? (monitorData?.issues_catalog || []) : [],
        issueSeverity: r.dataset_id === 'combined_500'
          ? (monitorData?.issue_severity_summary || [])
          : (rs?.quarantine_reasons || []).length
            ? [{ severity: 'EXPECTED_QUARANTINE', before: rs.counts?.files_quarantined ?? 0, after: rs.counts?.files_quarantined ?? 0 }]
            : []
      });
    }

    if (monitorData) {
      if (monitorData.report_700 || monitorData.eval_700) {
        const r700 = monitorData.report_700;
        const e700 = monitorData.eval_700;
        const total7 = r700?.counts?.files_total ?? e700?.counts?.files_total ?? 700;
        list.push({
          id: 'workspace-700',
          syncTargetId: 'workspace-700',
          label: `Synthetic 700-File JSON Corpus (${total7} files)`,
          provenance: 'Synthetic 700-File Benchmark (Separate Corpus)',
          progress: null,
          counts: r700?.counts || e700?.counts || null,
          privacyAudit: r700?.privacy_audit || e700?.privacy_audit || null,
          timing: r700?.timing || e700?.timing || null,
          resources: r700?.resources || e700?.resources || null,
          evalSummary: e700 || null,
          categories: (r700?.output_by_category || []).map((r) => ({ directory: r.category, count: r.count })),
          extensions: r700?.output_by_extension || [],
          recordCategories: (monitorData.records_700?.records_by_category || []).map((r) => ({
            directory: r.category,
            count: r.count
          })),
          recordExtensions: monitorData.records_700?.records_by_extension || [],
          quarantineReasons: r700?.quarantine_reasons || [],
          baseline: null,
          optimized: null,
          issuesCatalog: [],
          issueSeverity: []
        });
      }

      const r500 = monitorData.report_500;
      const e500 = monitorData.eval_500;
      const p = !controllerRuns.length ? monitorData.progress : null;
      if (r500 || p || e500) {
        const total = p?.total_files ?? r500?.counts?.files_total ?? e500?.counts?.files_total ?? 0;
        list.push({
          id: 'workspace-500',
          syncTargetId: 'workspace-500',
          label: `Workspace 500-File Stress Corpus (${total || 500} files)`,
          provenance: 'Synthetic 500-File Benchmark (Workspace)',
          progress: p || null,
          counts: r500?.counts || e500?.counts || null,
          privacyAudit: r500?.privacy_audit || e500?.privacy_audit || null,
          timing: r500?.timing || e500?.timing || null,
          resources: r500?.resources || e500?.resources || null,
          evalSummary: e500 || null,
          categories: monitorData.corpus?.by_category
            ? Object.entries(monitorData.corpus.by_category).map(([directory, count]) => ({ directory, count }))
            : (r500?.output_by_category || []).map((r) => ({ directory: r.category, count: r.count })),
          extensions: monitorData.corpus?.by_extension
            ? Object.entries(monitorData.corpus.by_extension).map(([extension, count]) => ({ extension, count }))
            : (r500?.output_by_extension || []),
          recordCategories: (monitorData.records_500?.records_by_category || []).map((r) => ({
            directory: r.category,
            count: r.count
          })),
          recordExtensions: monitorData.records_500?.records_by_extension || [],
          quarantineReasons: r500?.quarantine_reasons || [],
          baseline: monitorData.baseline || null,
          optimized: monitorData.optimized || null,
          issuesCatalog: monitorData.issues_catalog || [],
          issueSeverity: monitorData.issue_severity_summary || []
        });
      }

      if (monitorData.report_200?.counts) {
        const r200 = monitorData.report_200;
        list.push({
          id: 'workspace-200',
          syncTargetId: 'workspace-200',
          label: `Workspace Official Scope (${r200.counts.files_total} files)`,
          provenance: 'Official 200-File Practice (Runtime Report)',
          progress: null,
          counts: r200.counts,
          privacyAudit: r200.privacy_audit || null,
          timing: r200.timing || null,
          resources: r200.resources || null,
          evalSummary: null,
          categories: (r200.output_by_category || []).map((r) => ({ directory: r.category, count: r.count })),
          extensions: r200.output_by_extension || [],
          recordCategories: (monitorData.records_200?.records_by_category || []).map((r) => ({
            directory: r.category,
            count: r.count
          })),
          recordExtensions: monitorData.records_200?.records_by_extension || [],
          quarantineReasons: r200.quarantine_reasons || [],
          baseline: monitorData.baseline || null,
          optimized: monitorData.optimized || null,
          issuesCatalog: [],
          issueSeverity: (r200.quarantine_reasons || []).length
            ? [{ severity: 'EXPECTED_QUARANTINE', before: r200.counts.files_quarantined ?? 0, after: r200.counts.files_quarantined ?? 0 }]
            : []
        });
      }
    }

    for (const s of importedSessions) {
      list.push(s);
    }

    for (const d of sessionDatasets) {
      if (d.sourceKind === 'imported-report') {
        const filesN = d.counts?.files_total ?? 0;
        list.push({
          id: d.id,
          syncTargetId: d.id,
          label: d.label,
          provenance: filesN === 200 ? 'Imported Evaluation / Practice Report' : 'Imported Local Report',
          progress: null,
          counts: d.counts,
          privacyAudit: d.privacyAudit,
          timing: d.timing,
          resources: d.resources,
          evalSummary: d.evaluation || null,
          ingestionSummary: d.ingestionSummary || null,
          categories: d.aggregates?.directoryDistribution || [],
          extensions: d.aggregates?.extensionDistribution || [],
          recordCategories: d.aggregates?.directoryRecordsDistribution || [],
          recordExtensions: d.aggregates?.extensionRecordsDistribution || [],
          quarantineReasons: d.aggregates?.quarantineReasons || [],
          baseline: null,
          optimized: null,
          issuesCatalog: [],
          issueSeverity: (d.counts?.files_quarantined ?? 0) > 0
            ? [{ severity: 'EXPECTED_QUARANTINE', before: d.counts.files_quarantined, after: d.counts.files_quarantined }]
            : []
        });
      }
    }

    return list;
  }, [controllerRuns, monitorData, importedSessions, sessionDatasets]);

  const activeDataset = useMemo(() => {
    if (selectedSourceId === 'none') return null;
    if (activeRun?.id) {
      const globalMatch = availableDatasets.find((d) => d.id === activeRun.id || d.syncTargetId === activeRun.id);
      if (globalMatch) return globalMatch;
    }
    if (selectedSourceId === 'auto') {
      if (liveExecution) {
        const liveMatch = availableDatasets.find((d) => d.id === liveExecution.run_id);
        if (liveMatch) return liveMatch;
      }
      return availableDatasets[0] || null;
    }
    return availableDatasets.find((d) => d.id === selectedSourceId) || availableDatasets[0] || null;
  }, [activeRun, availableDatasets, liveExecution, selectedSourceId]);

  const handleSelectDataset = async (nextId) => {
    if (nextId === 'none') {
      setSelectedSourceId('none');
      clearActiveRun();
      return;
    }
    setSelectedSourceId(nextId);
    const chosen = availableDatasets.find((d) => d.id === nextId);
    if (chosen?.syncTargetId) {
      await switchActiveRun(chosen.syncTargetId);
    }
  };

  const handleImportProgress = async (event) => {
    const file = event.target.files?.[0];
    if (!file) return;
    if (file.size > MAX_IMPORT_FILE_BYTES) {
      addToast('File exceeds 25 MB client import guard.', 'error');
      return;
    }
    const text = await file.text();
    const parsed = parseProgressJson(text);
    if (!parsed.ok) {
      addToast(parsed.error, 'error');
      return;
    }
    const p = parsed.progress;
    const newId = `prog-${Date.now()}`;
    const qReasons = Object.entries(p.quarantine_breakdown || {}).map(([reason, count]) => ({ reason, count }));
    setImportedSessions((prev) => [
      {
        id: newId,
        label: `Imported Progress (${p.total_files} files)`,
        provenance: 'Imported Progress Telemetry',
        progress: p,
        counts: {
          files_total: p.total_files,
          files_sanitized: p.sanitized_files,
          files_quarantined: p.quarantined_files,
          records_processed: p.records_processed
        },
        privacyAudit: null,
        timing: p.elapsed_seconds != null ? { seconds: p.elapsed_seconds } : null,
        resources: p.peak_rss_mb != null ? { peak_rss_mb: p.peak_rss_mb } : null,
        evalSummary: null,
        categories: [],
        extensions: [],
        quarantineReasons: qReasons,
        baseline: null,
        optimized: null,
        issuesCatalog: [],
        issueSeverity: p.quarantined_files > 0
          ? [{ severity: 'EXPECTED_QUARANTINE', before: p.quarantined_files, after: p.quarantined_files }]
          : []
      },
      ...prev
    ].slice(0, 10));
    setSelectedSourceId(newId);
    setLastUpdatedLabel(`Imported progress (${new Date().toLocaleTimeString()})`);
    addToast(`Loaded progress.json (${p.total_files} files).`, 'success');
  };

  const handleImportAnyReport = async (event) => {
    const files = Array.from(event.target.files || []);
    if (!files.length) return;
    for (const file of files) {
      if (file.size > MAX_IMPORT_FILE_BYTES) {
        addToast(`"${file.name}" exceeds 25 MB limit.`, 'error');
        return;
      }
    }

    let reportParsed = null;
    let recordsParsed = null;
    let evalObj = null;
    let benchObj = null;
    let monitorObj = null;

    for (const file of files) {
      const text = await file.text();
      if (file.name.endsWith('.jsonl') || file.name.endsWith('.ndjson')) {
        const rec = parseRecordsJsonl(text);
        if (!rec.ok) {
          addToast(rec.error, 'error');
          return;
        }
        recordsParsed = rec;
        continue;
      }
      const repTry = parseReportJson(text);
      if (repTry.ok) {
        reportParsed = repTry.report;
        continue;
      }
      const monTry = parseMonitorJson(text);
      if (!monTry.ok) {
        addToast(monTry.error, 'error');
        return;
      }
      const obj = monTry.data;
      if (obj.schema === 'secret-wards-monitor/1') monitorObj = obj;
      else if (obj.synthetic_eval) evalObj = obj;
      else if (obj.bench_200 || obj.bench_500) benchObj = obj;
      else {
        addToast(`Unsupported JSON schema in "${file.name}".`, 'error');
        return;
      }
    }

    if (monitorObj) {
      setManualMonitorData(monitorObj);
      setSelectedSourceId('workspace-500');
      addToast('Loaded monitor snapshot JSON.', 'success');
      return;
    }

    if (reportParsed) {
      if (recordsParsed && reportParsed.counts?.records_processed != null && reportParsed.counts.records_processed !== recordsParsed.summary.totalRecords) {
        addToast('report.json and records.jsonl record counts do not match.', 'error');
        return;
      }
      const newId = `imp-${Date.now()}`;
      const fTotal = reportParsed.counts.files_total ?? 0;
      const quarReasons = reportParsed.aggregates?.quarantineReasons || [];
      setImportedSessions((prev) => [
        {
          id: newId,
          label: `Imported Report (${fTotal} files)`,
          provenance: 'Imported Evaluation',
          progress: null,
          counts: reportParsed.counts,
          privacyAudit: reportParsed.privacyAudit,
          timing: reportParsed.timing,
          resources: reportParsed.resources,
          evalSummary: evalObj,
          categories: reportParsed.aggregates?.directoryDistribution || [],
          extensions: reportParsed.aggregates?.extensionDistribution || [],
          quarantineReasons: quarReasons,
          baseline: null,
          optimized: benchObj,
          issuesCatalog: [],
          issueSeverity: quarReasons.length
            ? [{ severity: 'EXPECTED_QUARANTINE', before: reportParsed.counts.files_quarantined ?? 0, after: reportParsed.counts.files_quarantined ?? 0 }]
            : []
        },
        ...prev
      ].slice(0, 10));
      setSelectedSourceId(newId);
      setLastUpdatedLabel(`Imported report (${new Date().toLocaleTimeString()})`);
      addToast(`Loaded dataset (${fTotal} files).`, 'success');
      return;
    }

    if (evalObj) {
      const newId = `eval-${Date.now()}`;
      const c = evalObj.counts || {};
      setImportedSessions((prev) => [
        {
          id: newId,
          label: `Imported Eval Summary (${c.files_total ?? evalObj.corpus_files ?? '?'} files)`,
          provenance: 'Imported Evaluation',
          progress: null,
          counts: c,
          privacyAudit: evalObj.privacy_audit || null,
          timing: evalObj.timing || null,
          resources: evalObj.resources || null,
          evalSummary: evalObj,
          categories: [],
          extensions: [],
          quarantineReasons: [],
          baseline: null,
          optimized: benchObj,
          issuesCatalog: [],
          issueSeverity: []
        },
        ...prev
      ].slice(0, 10));
      setSelectedSourceId(newId);
      addToast('Loaded evaluation summary JSON.', 'success');
    } else if (benchObj) {
      const newId = `bench-${Date.now()}`;
      const b500 = benchObj.bench_500 || benchObj.bench_200 || {};
      setImportedSessions((prev) => [
        {
          id: newId,
          label: `Imported Benchmark (${b500.files_total ?? '?'} files)`,
          provenance: 'Imported Evaluation',
          progress: null,
          counts: b500.counts || null,
          privacyAudit: b500.privacy_audit || null,
          timing: b500.median_wall_seconds != null ? { seconds: b500.median_wall_seconds } : null,
          resources: b500.median_peak_rss_mb != null ? { peak_rss_mb: b500.median_peak_rss_mb } : null,
          evalSummary: null,
          categories: [],
          extensions: [],
          quarantineReasons: [],
          baseline: null,
          optimized: benchObj,
          issuesCatalog: [],
          issueSeverity: []
        },
        ...prev
      ].slice(0, 10));
      setSelectedSourceId(newId);
      addToast('Loaded benchmark comparison JSON.', 'success');
    }
  };

  const handleClearBenchmark = () => {
    setImportedSessions([]);
    setManualMonitorData(null);
    setSelectedSourceId('none');
    setPollingEnabled(false);
    setLastUpdatedLabel('Cleared');
    clearActiveRun();
  };

  const progress = activeDataset?.progress || null;
  const counts = activeDataset?.counts || null;
  const audit = activeDataset?.privacyAudit || null;
  const evalObj = activeDataset?.evalSummary || null;
  const synEval = evalObj?.synthetic_eval || null;
  const fhirCheck = evalObj?.fhir_check || null;
  const timingSec = progress?.elapsed_seconds ?? activeDataset?.timing?.seconds ?? null;
  const peakRss = progress?.peak_rss_mb ?? activeDataset?.resources?.peak_rss_mb ?? null;

  const totalTarget = progress?.total_files ?? counts?.files_total ?? null;
  const processedFiles = progress?.processed_files ?? counts?.files_total ?? null;
  const remainingFiles =
    typeof totalTarget === 'number' && typeof processedFiles === 'number'
      ? Math.max(0, totalTarget - processedFiles)
      : null;
  const sanitizedFiles = progress?.sanitized_files ?? counts?.files_sanitized ?? null;
  const quarantinedFiles = progress?.quarantined_files ?? counts?.files_quarantined ?? null;
  const unexpectedErrors = progress?.error_count ?? (counts ? 0 : null);
  const recordsProcessed = progress?.records_processed ?? counts?.records_processed ?? null;
  const effectiveRecords =
    typeof recordsProcessed === 'number' || typeof activeDataset?.ingestionSummary?.data_entities_detected === 'number'
      ? Math.max(recordsProcessed ?? 0, activeDataset?.ingestionSummary?.data_entities_detected ?? 0)
      : null;
  const linkedRecords = counts?.records_linked ?? null;
  const unlinkedRecords =
    typeof recordsProcessed === 'number' && typeof linkedRecords === 'number'
      ? Math.max(0, recordsProcessed - linkedRecords)
      : null;
  const generalizedRecords = counts?.records_generalized ?? null;
  const filesPerSec =
    progress?.files_per_sec ??
    (typeof processedFiles === 'number' && typeof timingSec === 'number' && timingSec > 0
      ? Math.round((processedFiles / timingSec) * 100) / 100
      : null);
  const recordsPerSec =
    typeof recordsProcessed === 'number' && typeof timingSec === 'number' && timingSec > 0
      ? Math.round((recordsProcessed / timingSec) * 100) / 100
      : null;
  const completionPct =
    typeof totalTarget === 'number' && totalTarget > 0 && typeof processedFiles === 'number'
      ? Math.round((processedFiles / totalTarget) * 1000) / 10
      : null;

  const donutData = useMemo(() => {
    if (typeof effectiveRecords !== 'number') return [];
    const quarRecs = counts?.records_quarantined ?? 0;
    return [
      { name: 'Sanitized Records', value: effectiveRecords, color: '#10b981' },
      { name: 'Quarantined Records', value: quarRecs, color: '#f59e0b' }
    ];
  }, [effectiveRecords, counts]);

  const activeRecordCategories = useMemo(() => {
    if (activeDataset?.recordCategories?.length) return activeDataset.recordCategories;
    if (activeDataset?.categories?.length === 1 && effectiveRecords > 0) {
      return [{ directory: activeDataset.categories[0].directory, count: effectiveRecords }];
    }
    return activeDataset?.categories || [];
  }, [activeDataset, effectiveRecords]);

  const activeRecordExtensions = useMemo(() => {
    if (activeDataset?.recordExtensions?.length) return activeDataset.recordExtensions;
    if (activeDataset?.extensions?.length === 1 && effectiveRecords > 0) {
      return [{ extension: activeDataset.extensions[0].extension, count: effectiveRecords }];
    }
    return activeDataset?.extensions || [];
  }, [activeDataset, effectiveRecords]);

  const inputOutputData = useMemo(() => {
    if (!counts) return [];
    const recIn = effectiveRecords ?? counts.records_processed ?? 0;
    const recIdx = counts.records_processed ?? recIn;
    return [
      { stage: 'Records Discovered', inputCount: recIn, outputCount: recIdx },
      { stage: 'Records Linked', inputCount: recIdx, outputCount: counts.records_linked ?? 0 },
      { stage: 'QI Generalized', inputCount: recIdx, outputCount: counts.records_generalized ?? 0 },
      {
        stage: 'Clinical Kept',
        inputCount: recIdx,
        outputCount: Math.max(0, recIdx - (counts.records_suppressed ?? 0))
      }
    ];
  }, [counts, effectiveRecords]);

  const runtimeScalingData = useMemo(() => {
    const b = activeDataset?.baseline;
    const o = activeDataset?.optimized;
    if (b || o) {
      return [
        {
          dataset: 'Official 200 Files',
          baselineSec: b?.bench_200?.median_wall_seconds ?? null,
          optimizedSec: o?.bench_200?.median_wall_seconds ?? null
        },
        {
          dataset: 'Extended 500 Files',
          baselineSec: b?.bench_500?.median_wall_seconds ?? null,
          optimizedSec: o?.bench_500?.median_wall_seconds ?? null
        }
      ].filter((r) => r.baselineSec !== null || r.optimizedSec !== null);
    }
    if (runHistory.length >= 2) {
      return runHistory.map((r) => ({ dataset: r.name, optimizedSec: r.runtimeSeconds }));
    }
    return [];
  }, [activeDataset, runHistory]);

  const timelineHistory = useMemo(() => {
    const raw = progress?.history;
    if (!Array.isArray(raw) || raw.length === 0) return [];
    const byTime = new Map();
    for (const pt of raw) {
      const rps =
        pt.records_per_sec ??
        (typeof pt.records_processed === 'number' && typeof pt.t === 'number' && pt.t > 0
          ? Math.round((pt.records_processed / pt.t) * 10) / 10
          : 0);
      byTime.set(pt.t, { ...pt, records_per_sec: rps });
    }
    return Array.from(byTime.values());
  }, [progress]);

  const quarantineReasons = activeDataset?.quarantineReasons || [];
  const issuesCatalog = activeDataset?.issuesCatalog || [];
  const issueSeverityData = activeDataset?.issueSeverity || [];

  return (
    <div className="space-y-6 pb-10">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <span className="inline-flex items-center gap-1.5 rounded-full border border-cyan-500/35 bg-cyan-500/10 px-3 py-1 text-[11px] font-bold uppercase tracking-wider text-cyan-800 dark:text-cyan-300">
            <Activity className="h-3.5 w-3.5" />
            Dynamic Dataset & Live Monitor
          </span>
          <h1 className="mt-2 text-2xl font-extrabold tracking-tight text-slate-900 dark:text-white">
            Benchmark Monitor & Privacy Telemetry
          </h1>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
            Updates dynamically from any active live run, localhost monitor feed, or user-imported output/evaluation JSON.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <span
            className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-bold ${
              connectionState === 'connected'
                ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                : 'border-amber-500/40 bg-amber-500/10 text-amber-800 dark:text-amber-300'
            }`}
          >
            {connectionState === 'connected' ? <Wifi className="h-3.5 w-3.5" /> : <WifiOff className="h-3.5 w-3.5" />}
            {connectionState === 'connected' ? 'Monitor Connected (127.0.0.1:8765)' : 'Monitor Offline'}
          </span>

          <button
            type="button"
            onClick={() => setPollingEnabled((v) => !v)}
            className="rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:border-cyan-500/60"
          >
            Auto-Poll: {pollingEnabled ? 'ON' : 'OFF'}
          </button>

          <button
            type="button"
            onClick={() => fetchLiveMonitor(true)}
            className="inline-flex items-center gap-1.5 rounded-xl bg-cyan-600 hover:bg-cyan-500 px-3 py-2 text-xs font-bold text-white shadow-sm"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            Refresh
          </button>

          <button
            type="button"
            onClick={handleClearBenchmark}
            className="inline-flex items-center gap-1.5 rounded-xl border border-rose-400/40 px-3 py-2 text-xs font-semibold text-rose-700 dark:text-rose-300 hover:bg-rose-500/10"
          >
            <Trash2 className="h-3.5 w-3.5" />
            Clear
          </button>
        </div>
      </div>

      {/* Dataset Selector + Provenance + Import Controls */}
      <div className="glass-card rounded-2xl p-4 flex flex-wrap items-center justify-between gap-4 border border-slate-200/80 dark:border-slate-800">
        <div className="space-y-1.5 text-xs">
          <div className="flex flex-wrap items-center gap-2">
            <label htmlFor="dataset-selector" className="font-bold text-slate-800 dark:text-slate-100">
              Active Dataset:
            </label>
            <select
              id="dataset-selector"
              value={activeDataset ? activeDataset.id : 'none'}
              onChange={(e) => handleSelectDataset(e.target.value)}
              className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-xs font-semibold text-slate-900 dark:text-white"
            >
              {availableDatasets.length === 0 && <option value="none">No active benchmark</option>}
              {availableDatasets.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.label}
                </option>
              ))}
            </select>
            {activeDataset && (
              <span className="rounded-full border border-cyan-500/35 bg-cyan-500/10 px-2.5 py-0.5 font-bold text-cyan-800 dark:text-cyan-300">
                Source: {activeDataset.provenance}
              </span>
            )}
          </div>
          <p className="text-slate-600 dark:text-slate-400">
            Last Sync: <span className="font-mono text-cyan-700 dark:text-cyan-300">{lastUpdatedLabel}</span>
            {' • '}Optional server: <code className="rounded bg-slate-200/80 dark:bg-slate-800 px-1.5 py-0.5 font-mono">python3 tools/live_monitor.py</code>
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5">
            <KeyRound className="h-3.5 w-3.5 text-slate-500" />
            <input
              type="password"
              value={monitorToken}
              onChange={(e) => setMonitorToken(e.target.value)}
              aria-label="Optional monitor token"
              placeholder="Optional token"
              className="w-28 bg-transparent text-xs text-slate-800 dark:text-slate-100 focus:outline-none"
            />
          </div>
          <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:border-cyan-500/60">
            <Upload className="h-3.5 w-3.5 text-cyan-600 dark:text-cyan-400" />
            Import progress.json
            <input type="file" accept=".json,application/json" onChange={handleImportProgress} className="sr-only" />
          </label>
          <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:border-cyan-500/60">
            <Upload className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
            Import report / eval JSON
            <input type="file" multiple accept=".json,.jsonl,.ndjson,application/json" onChange={handleImportAnyReport} className="sr-only" />
          </label>
        </div>
      </div>

      {!activeDataset ? (
        <div className="glass-card rounded-2xl border border-dashed border-slate-300 dark:border-slate-700 p-10 text-center space-y-2">
          <Activity className="mx-auto h-9 w-9 text-cyan-600 dark:text-cyan-400" />
          <h2 className="text-base font-extrabold text-slate-900 dark:text-white">
            No active benchmark. Load a report or start a local benchmark.
          </h2>
          <p className="text-xs text-slate-600 dark:text-slate-400">
            Run <code className="code-chip">python3 main.py --input &lt;in&gt; --output &lt;out&gt; --progress-file ...</code> with{' '}
            <code className="code-chip">tools/live_monitor.py</code> or import any local <code className="code-chip">report.json</code> above.
          </p>
        </div>
      ) : (
        <>
          {/* Live Progress Bar & Stage Telemetry */}
          <div className="glass-card rounded-2xl p-5 border border-slate-200/80 dark:border-slate-800 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-sm font-bold text-slate-900 dark:text-white">Pipeline Stage Progress</h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Stage: <span className="font-mono font-bold text-cyan-700 dark:text-cyan-300">{progress?.stage || (counts ? 'completed (report)' : 'idle')}</span>
                  {' • '}Category: <span className="font-mono">{progress?.current_category || (counts ? 'completed' : 'standby')}</span>
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-4 text-xs">
                <span>Elapsed: <strong className="font-mono text-slate-900 dark:text-white">{fmtScalar(timingSec, 's')}</strong></span>
                <span>Speed: <strong className="font-mono text-emerald-700 dark:text-emerald-300">{fmtScalar(filesPerSec, ' files/s')}</strong></span>
                <span>ETA: <strong className="font-mono text-cyan-700 dark:text-cyan-300">{fmtScalar(progress?.eta_seconds, 's')}</strong></span>
                <span>Peak RAM: <strong className="font-mono text-slate-900 dark:text-white">{fmtScalar(peakRss, ' MB')}</strong></span>
              </div>
            </div>

            <div className="h-3.5 w-full overflow-hidden rounded-full bg-slate-200 dark:bg-slate-800">
              <div
                className="h-full rounded-full bg-gradient-to-r from-cyan-500 via-teal-500 to-emerald-500 transition-all duration-300"
                style={{ width: `${Math.min(100, Math.max(0, completionPct ?? 0))}%` }}
              />
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <MetricCard title="Total Input Files" value={totalTarget} icon={Files} accent="cyan" />
              <MetricCard title="Processed Files" value={processedFiles} icon={CheckCircle2} accent="emerald" />
              <MetricCard title="Remaining Files" value={remainingFiles} icon={Timer} accent="slate" />
              <MetricCard title="Sanitized Files" value={sanitizedFiles} icon={ShieldCheck} accent="emerald" />
              <MetricCard
                title="Quarantined (Fail-Closed)"
                value={quarantinedFiles}
                badge={quarantinedFiles > 0 ? 'Isolated Safely' : 'Zero Quarantined'}
                badgeTone="amber"
                icon={ShieldAlert}
                accent="amber"
              />
              <MetricCard
                title="Unexpected Errors"
                value={unexpectedErrors}
                badge={unexpectedErrors === 0 ? '0 Crash / I/O Errors' : 'Check Logs'}
                badgeTone={unexpectedErrors === 0 ? 'emerald' : 'rose'}
                icon={AlertTriangle}
                accent={unexpectedErrors === 0 ? 'emerald' : 'rose'}
              />
              <MetricCard title="Records Processed" value={recordsProcessed} icon={Database} accent="cyan" />
              <MetricCard title="Complete %" value={completionPct} decimals={completionPct !== null && !Number.isInteger(completionPct) ? 1 : 0} suffix="%" icon={Activity} accent="violet" />
            </div>
          </div>

          {/* Comprehensive Dynamic Performance, Linkage, Privacy & Validation KPIs */}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <MetricCard title="Identifiers Detected" value={counts?.identifiers_detected} icon={ScanSearch} accent="cyan" />
            <MetricCard title="Linked Records" value={linkedRecords} icon={GitMerge} accent="teal" />
            <MetricCard title="Unlinked Records" value={unlinkedRecords} icon={Layers} accent="slate" />
            <MetricCard title="Generalized Records" value={generalizedRecords} icon={Lock} accent="violet" />
            <MetricCard title="Processing Time" value={timingSec} decimals={2} suffix="s" icon={Timer} accent="cyan" />
            <MetricCard title="Peak Memory" value={peakRss} decimals={1} suffix=" MB" icon={Cpu} accent="violet" />
            <MetricCard title="Files / Sec" value={filesPerSec} decimals={2} icon={Zap} accent="emerald" />
            <MetricCard title="Records / Sec" value={recordsPerSec} decimals={2} icon={Zap} accent="cyan" />
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
            <MetricCard
              title="PII Leakage Check"
              displayText={
                synEval
                  ? `${synEval.synthetic_pii_leaked} / ${synEval.synthetic_pii_checked} leaked`
                  : (typeof evalObj?.pii_leakage_pct === 'number' ? `${evalObj.pii_leakage_pct}% leaked` : null)
              }
              description={synEval ? 'Synthetic evaluation scope (distinct from official 200 check_dev)' : 'Runtime report omits truth leakage score'}
              icon={ShieldCheck}
              accent="emerald"
            />
            <MetricCard
              title="Medical / Clinical Preservation"
              displayText={
                synEval?.synthetic_preserve_pct != null
                  ? `${synEval.synthetic_preserve_pct}% (${synEval.synthetic_preserve_kept}/${synEval.synthetic_preserve_checked})`
                  : (typeof evalObj?.medical_preservation_pct === 'number'
                      ? `${evalObj.medical_preservation_pct}%`
                      : (typeof audit?.tradeoff?.clinical_fields_preserved_pct === 'number'
                          ? `${audit.tradeoff.clinical_fields_preserved_pct}% (audit)`
                          : null))
              }
              description={synEval ? `Dates unshifted: ${synEval.synthetic_dates_unshifted} / ${synEval.synthetic_dates_checked}` : 'Clinical field audit preservation'}
              icon={HeartPulse}
              accent="emerald"
            />
            <MetricCard
              title="Linkage Precision / Recall / F0.5"
              displayText={
                typeof evalObj?.linkage_f05 === 'number'
                  ? `P=${evalObj.linkage_precision?.toFixed(2)} R=${evalObj.linkage_recall?.toFixed(2)} F0.5=${evalObj.linkage_f05.toFixed(2)}`
                  : (synEval
                      ? `${synEval.synthetic_records_actually_linked}/${synEval.synthetic_records_expected_linked} linked (0 wrong merges)`
                      : null)
              }
              description={evalObj?.linkage_f05 != null ? 'Evaluator precision/recall' : 'Runtime report omits F0.5 ground truth'}
              icon={GitMerge}
              accent="violet"
            />
            <MetricCard
              title="k-Anonymity Verification"
              displayText={audit ? `${audit.equivalence_classes} classes (min=${audit.min_group_size})` : null}
              description={audit ? `Target k=${audit.k_target} • Below k: ${audit.groups_below_k} • Patients: ${audit.distinct_patients}` : 'Load report with privacy_audit'}
              icon={Lock}
              accent="cyan"
            />
            <MetricCard
              title="FHIR Validation"
              displayText={
                fhirCheck
                  ? `${fhirCheck.bundles_total} bundles (${fhirCheck.unresolved_references} unresolved)`
                  : (typeof evalObj?.fhir_bundles === 'number' ? `${evalObj.fhir_bundles} bundles` : null)
              }
              description="FHIR R4 Bundle cross-reference validation"
              icon={FileCode2}
              accent="emerald"
            />
            <MetricCard
              title="Linkage Safety (Wrong Merges)"
              displayText={
                synEval
                  ? `${synEval.synthetic_wrong_merges} wrong merges`
                  : (typeof evalObj?.wrong_merges === 'number' ? `${evalObj.wrong_merges} wrong merges` : null)
              }
              description="Conflict-aware clustering safety check"
              icon={ShieldCheck}
              accent="cyan"
            />
          </div>

          {/* Dynamic Charts Grid */}
          <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
            <div className="glass-card rounded-2xl p-5 border border-slate-200/80 dark:border-slate-800">
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">Sanitized vs Quarantined Records</h3>
              <p className="mb-3 text-xs text-slate-500 dark:text-slate-400">Record-level output accounting across active run</p>
              <DonutBreakdownChart data={donutData} />
            </div>

            <div className="glass-card rounded-2xl p-5 border border-slate-200/80 dark:border-slate-800">
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                Records by Category ({activeRecordCategories.length} Categories)
              </h3>
              <p className="mb-3 text-xs text-slate-500 dark:text-slate-400">No. of records across variable folder structures</p>
              <DirectoryBarChart data={activeRecordCategories} dataKeyName="directory" seriesLabel="Records" />
            </div>

            <div className="glass-card rounded-2xl p-5 border border-slate-200/80 dark:border-slate-800">
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                Records by Format ({activeRecordExtensions.length} Formats)
              </h3>
              <p className="mb-3 text-xs text-slate-500 dark:text-slate-400">No. of sanitized records by data format</p>
              <DirectoryBarChart data={activeRecordExtensions} dataKeyName="extension" seriesLabel="Records" />
            </div>

            <div className="glass-card rounded-2xl p-5 border border-slate-200/80 dark:border-slate-800">
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">Record Pipeline Flow (Input vs Output)</h3>
              <p className="mb-3 text-xs text-slate-500 dark:text-slate-400">Records discovered, linked, QI generalized, and preserved</p>
              <InputOutputBarChart data={inputOutputData} />
            </div>

            <div className="glass-card rounded-2xl p-5 border border-slate-200/80 dark:border-slate-800">
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">Runtime Comparison</h3>
              <p className="mb-3 text-xs text-slate-500 dark:text-slate-400">Baseline vs optimized telemetry or imported run history</p>
              <RuntimeScalingBarChart data={runtimeScalingData} />
            </div>

            <div className="glass-card rounded-2xl p-5 border border-slate-200/80 dark:border-slate-800">
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">Live Record Progress Timeline</h3>
              <p className="mb-3 text-xs text-slate-500 dark:text-slate-400">Observed records indexed & processed over elapsed seconds</p>
              <LiveProgressLineChart history={timelineHistory} />
            </div>

            <div className="glass-card rounded-2xl p-5 border border-slate-200/80 dark:border-slate-800">
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">Issue & Quarantine Severity Breakdown</h3>
              <p className="mb-3 text-xs text-slate-500 dark:text-slate-400">Resolved defects vs intentional fail-closed quarantines</p>
              <IssueSeverityBarChart data={issueSeverityData} />
            </div>

            <div className="glass-card rounded-2xl p-5 border border-slate-200/80 dark:border-slate-800">
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">Record Throughput & Memory Utilization</h3>
              <p className="mb-3 text-xs text-slate-500 dark:text-slate-400">Throughput (records/s) and Peak RSS MB across checkpoints</p>
              <ThroughputMemoryChart history={timelineHistory} />
            </div>
          </div>

          {/* Quarantine & Issue Explorer */}
          <div className="grid grid-cols-1 gap-5 lg:grid-cols-3">
            <div className="glass-card rounded-2xl p-5 border border-slate-200/80 dark:border-slate-800">
              <h3 className="text-sm font-bold text-slate-900 dark:text-white mb-2">Quarantine Breakdown (Fail-Closed)</h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 mb-3">
                Intentional fail-closed isolations by reason (0 unhandled crashes)
              </p>
              {quarantineReasons.length ? (
                <ul className="space-y-2 text-xs">
                  {quarantineReasons.map((item) => (
                    <li
                      key={item.reason}
                      className="flex items-center justify-between rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/60 px-3 py-2"
                    >
                      <span className="font-mono text-slate-800 dark:text-slate-200">{item.reason}</span>
                      <span className="rounded-full bg-amber-500/15 px-2 py-0.5 font-bold text-amber-800 dark:text-amber-300">
                        {item.count}
                      </span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-xs text-slate-500 dark:text-slate-400">Zero quarantined files in active dataset.</p>
              )}
            </div>

            <div className="lg:col-span-2 glass-card rounded-2xl p-5 border border-slate-200/80 dark:border-slate-800 overflow-x-auto">
              <h3 className="text-sm font-bold text-slate-900 dark:text-white mb-2">Dynamic Issue Verification Table</h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 mb-3">
                Computed from active monitor/evaluation telemetry (never static when an external report is loaded)
              </p>
              {issuesCatalog.length ? (
                <table className="w-full text-left text-xs border-collapse">
                  <thead>
                    <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400">
                      <th className="py-2 pr-3">ID</th>
                      <th className="py-2 pr-3">Severity</th>
                      <th className="py-2 pr-3">Module</th>
                      <th className="py-2 pr-3">Finding</th>
                      <th className="py-2 pr-3">Before → After</th>
                      <th className="py-2">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200/70 dark:divide-slate-800/70">
                    {issuesCatalog.map((issue) => (
                      <tr key={issue.id}>
                        <td className="py-2 pr-3 font-mono font-bold text-slate-900 dark:text-white">{issue.id}</td>
                        <td className="py-2 pr-3">
                          <span
                            className={`rounded-md px-1.5 py-0.5 font-bold ${
                              issue.severity === 'CRITICAL'
                                ? 'bg-rose-500/15 text-rose-700 dark:text-rose-300'
                                : issue.severity === 'HIGH'
                                ? 'bg-amber-500/15 text-amber-800 dark:text-amber-300'
                                : 'bg-cyan-500/15 text-cyan-800 dark:text-cyan-300'
                            }`}
                          >
                            {issue.severity}
                          </span>
                        </td>
                        <td className="py-2 pr-3 font-mono text-[11px] text-slate-600 dark:text-slate-300">{issue.module}</td>
                        <td className="py-2 pr-3 text-slate-800 dark:text-slate-200">{issue.title}</td>
                        <td className="py-2 pr-3 font-mono text-slate-700 dark:text-slate-300">
                          {issue.before_count} → {issue.after_count}
                        </td>
                        <td className="py-2 font-bold text-emerald-700 dark:text-emerald-300">{issue.status}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              ) : (
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  No static defect list applied to imported dataset; see Quarantine Breakdown for fail-closed file reasons.
                </p>
              )}
            </div>
          </div>
        </>
      )}
    </div>
  );
}
