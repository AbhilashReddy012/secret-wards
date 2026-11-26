import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import {
  buildSafeExportSummary,
  parseRecordsJsonl,
  parseReportJson
} from '../utils/reportParser';
import { VERIFIED_BENCHMARK_SNAPSHOT } from '../data/verifiedBenchmark';

const DashboardContext = createContext(null);

function detectOsTheme() {
  if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
    return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  }
  return 'dark';
}

export function DashboardProvider({ children }) {
  // Respect OS color scheme cleanly on load without persistent browser storage.
  const [theme, setTheme] = useState(detectOsTheme);
  const [themeManual, setThemeManual] = useState(false);
  const [activeRun, setActiveRun] = useState(VERIFIED_BENCHMARK_SNAPSHOT);
  // Tracks genuinely imported runs during this browser session (never fabricated trends).
  const [runHistory, setRunHistory] = useState([]);
  const [toasts, setToasts] = useState([]);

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
    setToasts((prev) => [...prev, { id, message, type }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 4500);
  }, []);

  const dismissToast = useCallback((id) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const toggleTheme = useCallback(() => {
    setThemeManual(true);
    setTheme((prev) => {
      const next = prev === 'dark' ? 'light' : 'dark';
      return next;
    });
  }, []);

  const loadVerifiedBaseline = useCallback(() => {
    setActiveRun(VERIFIED_BENCHMARK_SNAPSHOT);
    addToast('Switched to Verified Stage 6 aggregate baseline telemetry.', 'success');
  }, [addToast]);

  const clearActiveRun = useCallback(() => {
    setActiveRun(null);
    addToast('Cleared active report state to inspect empty-state handling.', 'info');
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

      const snapshot = {
        id: `imported-${now.getTime()}`,
        label: runLabel,
        sourceKind: 'imported-report',
        importedAt: stamp,
        schema: parsedReport.report.schema,
        counts: parsedReport.report.counts,
        privacyAudit: parsedReport.report.privacyAudit,
        timing: parsedReport.report.timing,
        resources: parsedReport.report.resources,
        evaluation: parsedReport.report.evaluation,
        aggregates: parsedReport.report.aggregates,
        files: parsedReport.report.files,
        records,
        recordsSummary
      };

      setActiveRun(snapshot);
      setRunHistory((prev) => [
        ...prev,
        {
          id: snapshot.id,
          name: `Run #${runNumber}`,
          label: runLabel,
          importedAt: stamp,
          filesTotal: snapshot.counts.files_total ?? 0,
          filesSanitized: snapshot.counts.files_sanitized ?? 0,
          filesQuarantined: snapshot.counts.files_quarantined ?? 0,
          recordsProcessed: snapshot.counts.records_processed ?? 0,
          recordsLinked: snapshot.counts.records_linked ?? 0,
          identifiersDetected: snapshot.counts.identifiers_detected ?? 0,
          minGroupSize: snapshot.privacyAudit.min_group_size ?? 0,
          runtimeSeconds: snapshot.timing.seconds ?? 0,
          peakRssMb: snapshot.resources.peak_rss_mb ?? 0
        }
      ]);

      addToast(
        warning
          ? `Imported ${runLabel}. ${warning}`
          : `Successfully parsed local report (${snapshot.counts.files_total ?? 0} files).`,
        warning ? 'warning' : 'success'
      );

      return { ok: true, snapshot, warning };
    },
    [addToast, runHistory.length]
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
    anchor.download = `secret-wards-safe-summary-${activeRun.sourceKind}.json`;
    anchor.click();
    URL.revokeObjectURL(url);
    addToast('Downloaded non-identifying aggregate summary JSON.', 'success');
  }, [activeRun, addToast]);

  const value = useMemo(
    () => ({
      theme,
      themeManual,
      toggleTheme,
      activeRun,
      runHistory,
      toasts,
      addToast,
      dismissToast,
      loadVerifiedBaseline,
      clearActiveRun,
      importLocalOutput,
      downloadSafeSummary
    }),
    [
      theme,
      themeManual,
      toggleTheme,
      activeRun,
      runHistory,
      toasts,
      addToast,
      dismissToast,
      loadVerifiedBaseline,
      clearActiveRun,
      importLocalOutput,
      downloadSafeSummary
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
