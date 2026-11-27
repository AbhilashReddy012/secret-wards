import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState
} from 'react';
import {
  adaptServerReportToSnapshot,
  buildSafeExportSummary,
  detectDatasetMismatch,
  normalizePrivacyAudit,
  parseRecordsJsonl,
  parseReportJson
} from '../utils/reportParser';
import { VERIFIED_BENCHMARK_SNAPSHOT } from '../data/verifiedBenchmark';

const DashboardContext = createContext(null);

const ACTIVE_CTRL_STATES = new Set([
  'STARTING',
  'SCANNING',
  'PASS_1_EVIDENCE',
  'CLUSTERING',
  'PASS_2_SANITIZE',
  'WRITING_OUTPUTS',
  'PAUSING',
  'PAUSED',
  'RESUMING',
  'CANCELLING',
  'VALIDATING'
]);

function detectOsTheme() {
  if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
    return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  }
  return 'dark';
}

function isAllowedLoopbackBase(url) {
  try {
    const parsed = new URL(url);
    return (
      parsed.protocol === 'http:' &&
      (parsed.hostname === '127.0.0.1' || parsed.hostname === 'localhost')
    );
  } catch {
    return false;
  }
}

function detectDefaultMonitorBase() {
  if (typeof window !== 'undefined' && isAllowedLoopbackBase(window.location.origin)) {
    const port = window.location.port;
    if (port && port !== '4173' && port !== '5173' && port !== '4174' && port !== '5174') {
      return window.location.origin;
    }
  }
  return 'http://127.0.0.1:8765';
}

function buildLiveProgressSnapshot(runObj) {
  if (!runObj) return null;
  const p = runObj.progress || {};
  return {
    id: runObj.run_id,
    label: runObj.dataset_label || runObj.dataset_id || 'Live Pipeline Execution',
    sourceKind: 'live-run',
    datasetId: runObj.dataset_id || null,
    importedAt: `Live (${runObj.state})`,
    provenanceBadge: `Live Execution (${runObj.state})`,
    schema: 'raksha-report/1',
    counts: {
      files_total: p.total_files ?? runObj.expected_files ?? 0,
      files_sanitized: p.sanitized_files ?? 0,
      files_quarantined: p.quarantined_files ?? 0,
      records_processed: p.records_processed ?? 0,
      identifiers_detected: null,
      records_linked: null,
      records_generalized: null,
      records_suppressed: null,
      records_quarantined: 0
    },
    privacyAudit: normalizePrivacyAudit({}),
    timing: { seconds: p.elapsed_seconds ?? null },
    resources: { peak_rss_mb: p.peak_rss_mb ?? null },
    evaluation: {
      pii_leakage_pct: null,
      canaries_leaked: null,
      canaries_total: null,
      medical_preservation_pct: null,
      linkage_precision: null,
      linkage_recall: null,
      linkage_f05: null,
      wrong_merges: null,
      fhir_bundles: null,
      fhir_unresolved_references: null,
      scope_label: null,
      contract_ok: null
    },
    aggregates: {
      quarantineReasons: Object.entries(p.quarantine_breakdown || {}).map(([reason, count]) => ({
        reason,
        count
      })),
      directoryDistribution: [],
      extensionDistribution: [],
      directoryRecordsDistribution: [],
      extensionRecordsDistribution: [],
      fhirFileCount: 0
    },
    files: [],
    records: [],
    recordsSummary: null,
    controllerRun: runObj,
    validation: runObj.validation || null
  };
}

function buildSnapshotFromCompletedRun(runObj) {
  if (!runObj || !runObj.report_summary) return null;
  const mode = runObj.validation?.eval_mode;
  const synEval =
    mode === 'synthetic_eval_500' || mode === 'synthetic_eval_700'
      ? runObj.validation.evaluator
      : null;
  const evalScopeLabel =
    mode === 'synthetic_eval_700'
      ? 'Synthetic 700-file JSON evaluation'
      : mode === 'synthetic_eval_500'
        ? 'Synthetic 500-file evaluation'
        : null;
  return adaptServerReportToSnapshot(runObj.report_summary, {
    id: runObj.run_id,
    label: runObj.dataset_label || runObj.run_id,
    sourceKind: 'live-completed',
    datasetId: runObj.dataset_id,
    importedAt: 'Live Run Completed',
    provenanceBadge: `Live Completed (${runObj.dataset_id})`,
    recordsSummary: runObj.records_summary || null,
    validation: runObj.validation || null,
    syntheticEval: synEval,
    evalScopeLabel,
    controllerRun: runObj
  });
}

export function DashboardProvider({ children }) {
  // Respect OS color scheme cleanly on load without persistent browser storage.
  const [theme, setTheme] = useState(detectOsTheme);
  const [themeManual, setThemeManual] = useState(false);

  // Strict Precedence: Start cleanly with NO active run (never silently pre-fill 200-file Stage 6 snapshot).
  const [activeRun, setActiveRun] = useState(null);
  const [selectedSourceKey, setSelectedSourceKey] = useState('auto');
  const [runHistory, setRunHistory] = useState([]);
  const [sessionDatasets, setSessionDatasets] = useState([]);
  const [toasts, setToasts] = useState([]);

  // Local Execution Controller & Telemetry State
  const [monitorBase, setMonitorBase] = useState(detectDefaultMonitorBase);
  const [monitorToken, setMonitorToken] = useState('');
  const [controllerStatus, setControllerStatus] = useState('checking'); // 'checking' | 'connected' | 'lost'
  const [csrfToken, setCsrfToken] = useState('');
  const [datasetsCatalog, setDatasetsCatalog] = useState([]);
  const [controllerRuns, setControllerRuns] = useState([]);
  const [activeControllerRunId, setActiveControllerRunId] = useState(null);
  const [selectedControllerRunId, setSelectedControllerRunId] = useState(null);
  const [benchmarkPayload, setBenchmarkPayload] = useState(null);
  const [controllerActionBusy, setControllerActionBusy] = useState(false);

  const notifiedCompletedRef = useRef(new Set());
  const uiBuildIdRef = useRef(null);
  const selectedKeyRef = useRef('auto');
  selectedKeyRef.current = selectedSourceKey;

  useEffect(() => {
    const root = document.documentElement;
    if (theme === 'dark') {
      root.classList.add('dark');
      root.style.colorScheme = 'dark';
    } else {
      root.classList.remove('dark');
      root.style.colorScheme = 'light';
    }
  }, [theme]);

  useEffect(() => {
    if (themeManual || typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
      return undefined;
    }
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const handleOsChange = (event) => {
      setTheme(event.matches ? 'dark' : 'light');
    };
    mq.addEventListener('change', handleOsChange);
    return () => mq.removeEventListener('change', handleOsChange);
  }, [themeManual]);

  const addToast = useCallback((message, type = 'info') => {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    setToasts((prev) => [...prev.slice(-4), { id, message, type }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 4500);
  }, []);

  const dismissToast = useCallback((id) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const toggleTheme = useCallback(() => {
    setThemeManual(true);
    setTheme((prev) => (prev === 'dark' ? 'light' : 'dark'));
  }, []);

  const appendRunHistoryOnce = useCallback((snapshot) => {
    if (!snapshot || !snapshot.id) return;
    setRunHistory((prev) => {
      const idx = prev.findIndex((r) => r.id === snapshot.id);
      const entry = {
        id: snapshot.id,
        name: snapshot.datasetId || snapshot.label.slice(0, 18),
        label: snapshot.label,
        importedAt: snapshot.importedAt || 'Completed',
        filesTotal: snapshot.counts?.files_total ?? 0,
        filesSanitized: snapshot.counts?.files_sanitized ?? 0,
        filesQuarantined: snapshot.counts?.files_quarantined ?? 0,
        recordsProcessed: Math.max(
          snapshot.counts?.records_processed ?? 0,
          snapshot.ingestionSummary?.data_entities_detected ?? 0
        ),
        recordsLinked: snapshot.counts?.records_linked ?? 0,
        identifiersDetected: snapshot.counts?.identifiers_detected ?? 0,
        minGroupSize: snapshot.privacyAudit?.min_group_size ?? 0,
        runtimeSeconds: snapshot.timing?.seconds ?? 0,
        peakRssMb: snapshot.resources?.peak_rss_mb ?? 0
      };
      if (idx >= 0) {
        const copy = [...prev];
        copy[idx] = entry;
        return copy;
      }
      return [...prev, entry].slice(-12);
    });
  }, []);

  const buildHeaders = useCallback(
    (extra = {}) => {
      const hdrs = { ...extra };
      if (monitorToken.trim()) {
        hdrs['X-Monitor-Token'] = monitorToken.trim();
      }
      return hdrs;
    },
    [monitorToken]
  );

  const refreshController = useCallback(async () => {
    if (!isAllowedLoopbackBase(monitorBase)) {
      setControllerStatus('lost');
      return;
    }
    const base = monitorBase.replace(/\/+$/, '');
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), 3500);
    try {
      const [runsRes, benchRes] = await Promise.all([
        fetch(`${base}/api/runs`, { headers: buildHeaders(), signal: ac.signal }),
        fetch(`${base}/api/benchmark`, { headers: buildHeaders(), signal: ac.signal })
      ]);
      clearTimeout(timer);
      if (!runsRes.ok) {
        setControllerStatus('lost');
        return;
      }
      const runsData = await runsRes.json();
      const benchData = benchRes.ok ? await benchRes.json() : null;

      setControllerStatus('connected');
      if (runsData.ui_build_id) {
        if (uiBuildIdRef.current && uiBuildIdRef.current !== runsData.ui_build_id && typeof window !== 'undefined') {
          window.location.reload();
          return;
        }
        uiBuildIdRef.current = runsData.ui_build_id;
      }
      if (runsData.csrf_token) setCsrfToken(runsData.csrf_token);
      setDatasetsCatalog(Array.isArray(runsData.datasets) ? runsData.datasets : []);
      const runsList = Array.isArray(runsData.runs) ? runsData.runs : [];
      setControllerRuns(runsList);
      setActiveControllerRunId(runsData.active_run_id || null);
      if (benchData) setBenchmarkPayload(benchData);

      // Register workspace outputs & completed controller runs into sessionDatasets (explicitly switchable)
      const derivedDatasets = [];
      if (benchData?.report_700) {
        const snap700 = adaptServerReportToSnapshot(benchData.report_700, {
          id: 'workspace-700',
          label: 'Synthetic 700-File JSON Corpus',
          sourceKind: 'workspace-benchmark',
          datasetId: 'synthetic_700',
          importedAt: 'Workspace Output (700 Files)',
          provenanceBadge: 'Synthetic 700-File Benchmark',
          recordsSummary: benchData.records_700 || null,
          syntheticEval: benchData.eval_700 || null,
          evalScopeLabel: 'Synthetic 700-file evaluation'
        });
        if (snap700) derivedDatasets.push(snap700);
      }
      if (benchData?.report_500) {
        const snap500 = adaptServerReportToSnapshot(benchData.report_500, {
          id: 'workspace-500',
          label: 'Workspace 500-File Stress Corpus',
          sourceKind: 'workspace-benchmark',
          datasetId: 'combined_500',
          importedAt: 'Workspace Output (500 Files)',
          provenanceBadge: 'Workspace Benchmark (500 files)',
          recordsSummary: benchData.records_500 || null,
          syntheticEval: benchData.eval_500 || null,
          evalScopeLabel: 'Synthetic 500-file evaluation'
        });
        if (snap500) derivedDatasets.push(snap500);
      }
      if (benchData?.report_200) {
        const snap200 = adaptServerReportToSnapshot(benchData.report_200, {
          id: 'workspace-200',
          label: 'Workspace Official 200-File Output',
          sourceKind: 'workspace-benchmark',
          datasetId: 'official_200',
          importedAt: 'Workspace Output (200 Files)',
          provenanceBadge: 'Workspace Benchmark (200 files)',
          recordsSummary: benchData.records_200 || null
        });
        if (snap200) derivedDatasets.push(snap200);
      }
      for (const r of runsList) {
        if (r.state === 'COMPLETED' && r.report_summary) {
          const snapR = buildSnapshotFromCompletedRun(r);
          if (snapR) derivedDatasets.push(snapR);
        }
      }

      if (derivedDatasets.length > 0) {
        setSessionDatasets((prev) => {
          const importedOnly = prev.filter((item) => item.sourceKind === 'imported-report');
          const byId = new Map();
          for (const d of [...derivedDatasets, ...importedOnly]) {
            byId.set(d.id, d);
          }
          return Array.from(byId.values()).slice(0, 16);
        });
      }

      // Auto-sync live run or workspace pinned snapshot based on Precedence Tier
      const curPin = selectedKeyRef.current;
      const liveRun = runsList.find((r) => r.run_id === runsData.active_run_id) ||
        runsList.find((r) => ACTIVE_CTRL_STATES.has(r.state));

      if (liveRun && (curPin === 'auto' || curPin === liveRun.run_id)) {
        const partial = buildLiveProgressSnapshot(liveRun);
        if (partial) setActiveRun(partial);
        setSelectedControllerRunId(liveRun.run_id);
        return;
      }

      const pinnedRun = runsList.find((r) => r.run_id === curPin);
      if (pinnedRun) {
        setSelectedControllerRunId(pinnedRun.run_id);
        if (pinnedRun.state === 'COMPLETED' && pinnedRun.report_summary) {
          const compSnap = buildSnapshotFromCompletedRun(pinnedRun);
          if (compSnap) {
            setActiveRun(compSnap);
            appendRunHistoryOnce(compSnap);
            if (!notifiedCompletedRef.current.has(pinnedRun.run_id)) {
              notifiedCompletedRef.current.add(pinnedRun.run_id);
              addToast(`Run ${pinnedRun.run_id} completed and published across all dashboards.`, 'success');
            }
          }
        } else if (pinnedRun.state === 'CANCELLED') {
          if (!notifiedCompletedRef.current.has(`${pinnedRun.run_id}:cancelled`)) {
            notifiedCompletedRef.current.add(`${pinnedRun.run_id}:cancelled`);
            addToast(`Run ${pinnedRun.run_id} was cleanly cancelled; partial outputs discarded.`, 'warning');
          }
        } else if (pinnedRun.state === 'FAILED') {
          if (!notifiedCompletedRef.current.has(`${pinnedRun.run_id}:failed`)) {
            notifiedCompletedRef.current.add(`${pinnedRun.run_id}:failed`);
            addToast(`Run ${pinnedRun.run_id} failed (${pinnedRun.safe_error || 'error'}).`, 'error');
          }
        }
        return;
      }

      if (curPin === 'workspace-700' || curPin === 'workspace-500' || curPin === 'workspace-200') {
        const wsSnap = derivedDatasets.find((d) => d.id === curPin);
        if (wsSnap) {
          setActiveRun(wsSnap);
          appendRunHistoryOnce(wsSnap);
        }
      }
    } catch {
      clearTimeout(timer);
      setControllerStatus('lost');
    }
  }, [addToast, appendRunHistoryOnce, buildHeaders, monitorBase]);

  // Adaptive polling cadence: fast when active/paused, relaxed when idle
  useEffect(() => {
    refreshController();
    const isBusy =
      Boolean(activeControllerRunId) ||
      controllerRuns.some((r) => ACTIVE_CTRL_STATES.has(r.state));
    const intervalMs = isBusy ? 550 : 3200;
    const id = setInterval(refreshController, intervalMs);
    return () => clearInterval(id);
  }, [refreshController, activeControllerRunId, controllerRuns]);

  const postController = useCallback(
    async (path, body = {}, timeoutMs = 12000) => {
      if (!isAllowedLoopbackBase(monitorBase)) {
        addToast('Invalid loopback monitor URL.', 'error');
        return { ok: false, error: 'invalid_base' };
      }
      const base = monitorBase.replace(/\/+$/, '');
      let token = csrfToken;
      if (!token) {
        try {
          const hRes = await fetch(`${base}/api/health`, { headers: buildHeaders() });
          if (hRes.ok) {
            const hJson = await hRes.json();
            token = hJson.csrf_token || '';
            if (token) setCsrfToken(token);
          }
        } catch {
          addToast('Controller server is unreachable.', 'error');
          return { ok: false, error: 'unreachable' };
        }
      }
      setControllerActionBusy(true);
      const ac = new AbortController();
      const timer = setTimeout(() => ac.abort(), timeoutMs);
      try {
        const res = await fetch(`${base}${path}`, {
          method: 'POST',
          headers: buildHeaders({
            'Content-Type': 'application/json',
            'X-Monitor-CSRF': token
          }),
          body: JSON.stringify(body),
          signal: ac.signal
        });
        clearTimeout(timer);
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          const msg = data.message || data.error || `HTTP ${res.status}`;
          addToast(`Controller action failed: ${msg}`, 'error');
          return { ok: false, error: msg, status: res.status };
        }
        await refreshController();
        return { ok: true, data };
      } catch (err) {
        clearTimeout(timer);
        addToast(`Controller request failed: ${err?.message || 'network error'}`, 'error');
        return { ok: false, error: err?.message || 'network error' };
      } finally {
        setControllerActionBusy(false);
      }
    },
    [addToast, buildHeaders, csrfToken, monitorBase, refreshController]
  );

  const startRun = useCallback(
    async (datasetId) => {
      const res = await postController('/api/runs/start', { dataset_id: datasetId });
      if (res.ok && res.data?.run?.run_id) {
        const run = res.data.run;
        setSelectedSourceKey(run.run_id);
        setSelectedControllerRunId(run.run_id);
        const partial = buildLiveProgressSnapshot(run);
        if (partial) setActiveRun(partial);
        addToast(`Started execution run ${run.run_id} on ${datasetId}.`, 'info');
      }
      return res;
    },
    [addToast, postController]
  );

  const inspectRawUploadBatch = useCallback(
    async (rawFiles) => {
      if (!isAllowedLoopbackBase(monitorBase)) return { ok: false, error: 'invalid_base' };
      const base = monitorBase.replace(/\/+$/, '');
      let token = csrfToken;
      if (!token) {
        try {
          const hRes = await fetch(`${base}/api/health`, { headers: buildHeaders() });
          if (hRes.ok) {
            const hJson = await hRes.json();
            token = hJson.csrf_token || '';
            if (token) setCsrfToken(token);
          }
        } catch {
          return { ok: false, error: 'offline' };
        }
      }
      try {
        const res = await fetch(`${base}/api/runs/inspect-raw`, {
          method: 'POST',
          headers: buildHeaders({
            'Content-Type': 'application/json',
            'X-Monitor-CSRF': token
          }),
          body: JSON.stringify({ files: rawFiles })
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) return { ok: false, error: data.message || data.error || `HTTP ${res.status}` };
        return { ok: true, inspection: data };
      } catch (err) {
        return { ok: false, error: err?.message || 'network_error' };
      }
    },
    [buildHeaders, csrfToken, monitorBase]
  );

  const startRawUploadRun = useCallback(
    async (rawFiles, fieldMapping = null) => {
      const payload = { files: rawFiles };
      if (fieldMapping && Object.keys(fieldMapping).length > 0) {
        payload.field_mapping = fieldMapping;
      }
      const res = await postController('/api/runs/start-raw', payload, 35000);
      if (res.ok && res.data?.run?.run_id) {
        const run = res.data.run;
        setSelectedSourceKey(run.run_id);
        setSelectedControllerRunId(run.run_id);
        const partial = buildLiveProgressSnapshot(run);
        if (partial) setActiveRun(partial);
        addToast(`Queued ${rawFiles.length} raw file(s) for offline Python sanitization (${run.run_id}).`, 'info');
      }
      return res;
    },
    [addToast, postController]
  );

  const pauseRun = useCallback(
    async (runId) => {
      const targetId = runId || activeControllerRunId || selectedControllerRunId;
      if (!targetId) return { ok: false, error: 'no_run_selected' };
      const res = await postController(`/api/runs/${encodeURIComponent(targetId)}/pause`, {});
      if (res.ok) addToast(`Pause signal sent to ${targetId}. Waiting for safe checkpoint...`, 'warning');
      return res;
    },
    [activeControllerRunId, addToast, postController, selectedControllerRunId]
  );

  const resumeRun = useCallback(
    async (runId) => {
      const targetId = runId || activeControllerRunId || selectedControllerRunId;
      if (!targetId) return { ok: false, error: 'no_run_selected' };
      const res = await postController(`/api/runs/${encodeURIComponent(targetId)}/resume`, {});
      if (res.ok) addToast(`Resuming execution for ${targetId}.`, 'success');
      return res;
    },
    [activeControllerRunId, addToast, postController, selectedControllerRunId]
  );

  const cancelRun = useCallback(
    async (runId) => {
      const targetId = runId || activeControllerRunId || selectedControllerRunId;
      if (!targetId) return { ok: false, error: 'no_run_selected' };
      const res = await postController(`/api/runs/${encodeURIComponent(targetId)}/cancel`, {});
      if (res.ok) addToast(`Cancel signal sent to ${targetId}. Cleaning partial artifacts...`, 'warning');
      return res;
    },
    [activeControllerRunId, addToast, postController, selectedControllerRunId]
  );

  const validateRun = useCallback(
    async (runId) => {
      const targetId = runId || selectedControllerRunId || activeRun?.controllerRun?.run_id;
      if (!targetId) return { ok: false, error: 'no_completed_run' };
      addToast(`Running contract + evaluator validation on ${targetId}...`, 'info');
      const res = await postController(`/api/runs/${encodeURIComponent(targetId)}/validate`, {}, 65000);
      if (res.ok && res.data?.run) {
        const snap = buildSnapshotFromCompletedRun(res.data.run);
        if (snap && selectedKeyRef.current === targetId) {
          setActiveRun(snap);
        }
        const okContract = res.data.run.validation?.contract?.contract_ok;
        addToast(
          okContract
            ? `Validation passed: validate_output.py CONTRACT OK (${res.data.run.validation.eval_mode}).`
            : `Validation finished with warnings/errors.`,
          okContract ? 'success' : 'warning'
        );
      }
      return res;
    },
    [activeRun, addToast, postController, selectedControllerRunId]
  );

  const fetchRunRecords = useCallback(
    async (runId, { offset = 0, limit = 150, patient = '' } = {}) => {
      if (!isAllowedLoopbackBase(monitorBase) || !runId) return null;
      const base = monitorBase.replace(/\/+$/, '');
      const qs = new URLSearchParams({ offset: String(offset), limit: String(limit) });
      if (patient) qs.set('patient', patient);
      try {
        const res = await fetch(`${base}/api/runs/${encodeURIComponent(runId)}/records?${qs.toString()}`, {
          headers: buildHeaders()
        });
        if (!res.ok) return null;
        return await res.json();
      } catch {
        return null;
      }
    },
    [buildHeaders, monitorBase]
  );

  const loadVerifiedBaseline = useCallback(() => {
    setSelectedSourceKey(VERIFIED_BENCHMARK_SNAPSHOT.id);
    setActiveRun({
      ...VERIFIED_BENCHMARK_SNAPSHOT,
      provenanceBadge: 'Historical Stage 6 Reference (Static)'
    });
    addToast('Loaded Historical Stage 6 Reference Snapshot (not a live run).', 'info');
  }, [addToast]);

  const clearActiveRun = useCallback(() => {
    setSelectedSourceKey('cleared');
    setActiveRun(null);
    addToast('Cleared active dataset selection. Panels reset to empty state.', 'info');
  }, [addToast]);

  const importLocalOutput = useCallback(
    ({ reportText, recordsText = null, label = '' }) => {
      const parsedReport = parseReportJson(reportText);
      if (!parsedReport.ok) {
        addToast(parsedReport.error, 'error');
        return { ok: false, error: parsedReport.error };
      }

      let records = [];
      let recordsSummary = null;
      let warning = null;

      if (recordsText && recordsText.trim()) {
        const parsedRecords = parseRecordsJsonl(recordsText);
        if (!parsedRecords.ok) {
          addToast(parsedRecords.error, 'error');
          return { ok: false, error: parsedRecords.error };
        }
        const mismatch = detectDatasetMismatch(parsedReport.report, parsedRecords);
        if (mismatch) {
          addToast(mismatch, 'error');
          return { ok: false, error: mismatch };
        }
        records = parsedRecords.records;
        recordsSummary = parsedRecords.summary;
        if (parsedRecords.summary.malformedLines > 0) {
          warning = `Skipped ${parsedRecords.summary.malformedLines} malformed line(s) in records.jsonl.`;
        }
      }

      const now = new Date();
      const stamp = now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
      const runNumber = runHistory.length + 1;
      const runLabel = label.trim() || `Imported Run #${runNumber} (${stamp})`;

      const mergedAggregates = {
        ...parsedReport.report.aggregates,
        directoryRecordsDistribution:
          recordsSummary?.directoryRecordsDistribution?.length
            ? recordsSummary.directoryRecordsDistribution
            : parsedReport.report.aggregates.directoryDistribution?.length === 1 &&
                (parsedReport.report.counts?.records_processed ?? 0) > 0
              ? [
                  {
                    directory: parsedReport.report.aggregates.directoryDistribution[0].directory,
                    count: Math.max(
                      parsedReport.report.counts.records_processed ?? 0,
                      parsedReport.report.ingestionSummary?.data_entities_detected ?? 0
                    )
                  }
                ]
              : [],
        extensionRecordsDistribution:
          recordsSummary?.extensionRecordsDistribution?.length
            ? recordsSummary.extensionRecordsDistribution
            : parsedReport.report.aggregates.extensionDistribution?.length === 1 &&
                (parsedReport.report.counts?.records_processed ?? 0) > 0
              ? [
                  {
                    extension: parsedReport.report.aggregates.extensionDistribution[0].extension,
                    count: Math.max(
                      parsedReport.report.counts.records_processed ?? 0,
                      parsedReport.report.ingestionSummary?.data_entities_detected ?? 0
                    )
                  }
                ]
              : []
      };

      const snapshot = {
        id: `imported-${now.getTime()}`,
        label: runLabel,
        sourceKind: 'imported-report',
        datasetId: null,
        importedAt: stamp,
        provenanceBadge: `Imported Report (${parsedReport.report.counts.records_processed ?? 0} records)`,
        schema: parsedReport.report.schema,
        counts: parsedReport.report.counts,
        ingestionSummary: parsedReport.report.ingestionSummary,
        privacyAudit: parsedReport.report.privacyAudit,
        timing: parsedReport.report.timing,
        resources: parsedReport.report.resources,
        evaluation: parsedReport.report.evaluation,
        aggregates: mergedAggregates,
        files: parsedReport.report.files,
        records,
        recordsSummary
      };

      setSelectedSourceKey(snapshot.id);
      setActiveRun(snapshot);
      setSessionDatasets((prev) => [snapshot, ...prev.filter((d) => d.id !== snapshot.id)].slice(0, 16));
      appendRunHistoryOnce(snapshot);

      addToast(
        warning
          ? `Imported ${runLabel}. ${warning}`
          : `Successfully parsed local report (${snapshot.counts.files_total ?? 0} files).`,
        warning ? 'warning' : 'success'
      );

      return { ok: true, snapshot, warning };
    },
    [addToast, appendRunHistoryOnce, runHistory.length]
  );

  const downloadSafeSummary = useCallback(() => {
    const payload = buildSafeExportSummary(activeRun);
    if (!payload) {
      addToast('No active run available to export.', 'warning');
      return;
    }
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = `secret-wards-safe-summary-${activeRun.datasetId || activeRun.sourceKind}.json`;
    anchor.click();
    URL.revokeObjectURL(url);
    addToast('Downloaded non-identifying aggregate summary JSON.', 'success');
  }, [activeRun, addToast]);

  const switchActiveRun = useCallback(
    async (runId) => {
      if (runId === VERIFIED_BENCHMARK_SNAPSHOT.id) {
        loadVerifiedBaseline();
        return;
      }
      setSelectedSourceKey(runId);

      // Check controller runs first (may need /api/runs/<id> full fetch for recordsSummary)
      const ctrlMatch = controllerRuns.find((r) => r.run_id === runId);
      if (ctrlMatch) {
        setSelectedControllerRunId(runId);
        if (ACTIVE_CTRL_STATES.has(ctrlMatch.state)) {
          const partial = buildLiveProgressSnapshot(ctrlMatch);
          if (partial) setActiveRun(partial);
          addToast(`Viewing live run ${runId}.`, 'info');
          return;
        }
        if (ctrlMatch.state === 'COMPLETED') {
          let detailRun = ctrlMatch;
          if (!detailRun.records_summary && isAllowedLoopbackBase(monitorBase)) {
            try {
              const res = await fetch(`${monitorBase.replace(/\/+$/, '')}/api/runs/${encodeURIComponent(runId)}`, {
                headers: buildHeaders()
              });
              if (res.ok) {
                const json = await res.json();
                if (json.run) detailRun = json.run;
              }
            } catch {
              // Fall back to list entry cleanly
            }
          }
          const snap = buildSnapshotFromCompletedRun(detailRun);
          if (snap) {
            setActiveRun(snap);
            appendRunHistoryOnce(snap);
            addToast(`Switched active dataset to ${snap.label} (${snap.counts.files_total} files).`, 'success');
            return;
          }
        }
      }

      const found = sessionDatasets.find((d) => d.id === runId);
      if (found) {
        setActiveRun(found);
        appendRunHistoryOnce(found);
        addToast(`Switched active dataset to ${found.label}.`, 'success');
      }
    },
    [
      appendRunHistoryOnce,
      buildHeaders,
      controllerRuns,
      loadVerifiedBaseline,
      monitorBase,
      sessionDatasets,
      addToast
    ]
  );

  const liveExecution = useMemo(() => {
    if (activeControllerRunId) {
      const match = controllerRuns.find((r) => r.run_id === activeControllerRunId);
      if (match) return match;
    }
    if (selectedControllerRunId) {
      const match = controllerRuns.find((r) => r.run_id === selectedControllerRunId);
      if (match) return match;
    }
    return controllerRuns[0] || null;
  }, [activeControllerRunId, controllerRuns, selectedControllerRunId]);

  const value = useMemo(
    () => ({
      theme,
      themeManual,
      toggleTheme,
      activeRun,
      selectedSourceKey,
      runHistory,
      sessionDatasets,
      toasts,
      addToast,
      dismissToast,
      loadVerifiedBaseline,
      clearActiveRun,
      switchActiveRun,
      importLocalOutput,
      downloadSafeSummary,
      // Execution Controller & Live Monitor
      monitorBase,
      setMonitorBase,
      monitorToken,
      setMonitorToken,
      controllerStatus,
      csrfToken,
      datasetsCatalog,
      controllerRuns,
      activeControllerRunId,
      selectedControllerRunId,
      setSelectedControllerRunId,
      liveExecution,
      benchmarkPayload,
      controllerActionBusy,
      refreshController,
      startRun,
      inspectRawUploadBatch,
      startRawUploadRun,
      pauseRun,
      resumeRun,
      cancelRun,
      validateRun,
      fetchRunRecords
    }),
    [
      theme,
      themeManual,
      toggleTheme,
      activeRun,
      selectedSourceKey,
      runHistory,
      sessionDatasets,
      toasts,
      addToast,
      dismissToast,
      loadVerifiedBaseline,
      clearActiveRun,
      switchActiveRun,
      importLocalOutput,
      downloadSafeSummary,
      monitorBase,
      monitorToken,
      controllerStatus,
      csrfToken,
      datasetsCatalog,
      controllerRuns,
      activeControllerRunId,
      selectedControllerRunId,
      liveExecution,
      benchmarkPayload,
      controllerActionBusy,
      refreshController,
      startRun,
      inspectRawUploadBatch,
      startRawUploadRun,
      pauseRun,
      resumeRun,
      cancelRun,
      validateRun,
      fetchRunRecords
    ]
  );

  return <DashboardContext.Provider value={value}>{children}</DashboardContext.Provider>;
}

export function useDashboard() {
  const ctx = useContext(DashboardContext);
  if (!ctx) {
    throw new Error('useDashboard must be used within a DashboardProvider');
  }
  return ctx;
}
