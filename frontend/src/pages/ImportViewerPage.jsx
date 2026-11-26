import React, { useMemo, useState } from 'react';
import { motion } from 'framer-motion';
import {
  UploadCloud,
  FileJson,
  FileSpreadsheet,
  Download,
  Search,
  AlertCircle,
  CheckCircle2,
  RotateCcw,
  Trash2,
  Loader2
} from 'lucide-react';
import SourceBanner from '../components/SourceBanner';
import { useDashboard } from '../context/DashboardContext';

const PAGE_SIZE = 20;

export default function ImportViewerPage() {
  const {
    activeRun,
    runHistory,
    importLocalOutput,
    loadVerifiedBaseline,
    clearActiveRun,
    downloadSafeSummary
  } = useDashboard();

  const [reportFileName, setReportFileName] = useState('');
  const [reportText, setReportText] = useState('');
  const [recordsFileName, setRecordsFileName] = useState('');
  const [recordsText, setRecordsText] = useState('');
  const [runLabel, setRunLabel] = useState('');
  const [formError, setFormError] = useState('');
  const [isReading, setIsReading] = useState(false);

  const [activeTab, setActiveTab] = useState('files');
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [pageIdx, setPageIdx] = useState(0);

  const handleFileRead = async (file, target) => {
    if (!file) return;
    setFormError('');
    setIsReading(true);
    try {
      const content = await file.text();
      if (target === 'report') {
        setReportFileName(file.name);
        setReportText(content);
      } else {
        setRecordsFileName(file.name);
        setRecordsText(content);
      }
    } catch {
      setFormError(`Unable to read selected file "${file.name}".`);
    } finally {
      setIsReading(false);
    }
  };

  const handleImportSubmit = (e) => {
    e.preventDefault();
    setFormError('');
    if (!reportText.trim()) {
      setFormError('Please select or drop a local output/report.json file first.');
      return;
    }
    const res = importLocalOutput({
      reportText,
      recordsText,
      label: runLabel
    });
    if (!res.ok) {
      setFormError(res.error);
      return;
    }
    setPageIdx(0);
    setRunLabel('');
  };

  const filesList = activeRun?.files || [];
  const recordsList = activeRun?.records || [];

  const filteredFiles = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return filesList.filter((item) => {
      if (statusFilter !== 'all' && item.status !== statusFilter) return false;
      if (!q) return true;
      return (
        (item.output || '').toLowerCase().includes(q) ||
        (item.reason || '').toLowerCase().includes(q) ||
        (item.inputHashPrefix || '').toLowerCase().includes(q)
      );
    });
  }, [filesList, searchQuery, statusFilter]);

  const filteredRecords = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return recordsList.filter((rec) => {
      if (statusFilter === 'linked' && !rec.patient) return false;
      if (statusFilter === 'unlinked' && rec.patient) return false;
      if (!q) return true;
      return (
        (rec.file || '').toLowerCase().includes(q) ||
        (rec.loc || '').toLowerCase().includes(q) ||
        (rec.patient || 'null').toLowerCase().includes(q)
      );
    });
  }, [recordsList, searchQuery, statusFilter]);

  const currentItems = activeTab === 'files' ? filteredFiles : filteredRecords;
  const totalPages = Math.max(1, Math.ceil(currentItems.length / PAGE_SIZE));
  const safePageIdx = Math.min(pageIdx, totalPages - 1);
  const pageSlice = currentItems.slice(safePageIdx * PAGE_SIZE, (safePageIdx + 1) * PAGE_SIZE);

  return (
    <div className="space-y-6 pb-8">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-extrabold tracking-tight text-slate-900 dark:text-white">
            Local Output Importer & Results Explorer
          </h1>
          <p className="mt-1 text-xs sm:text-sm text-slate-600 dark:text-slate-400">
            Load <code className="code-chip">output/report.json</code> and{' '}
            <code className="code-chip">output/records.jsonl</code> strictly inside your browser memory (zero uploads, zero raw PII storage).
          </p>
        </div>

        <motion.button
          whileTap={{ scale: 0.97 }}
          type="button"
          onClick={downloadSafeSummary}
          disabled={!activeRun}
          className="inline-flex items-center gap-2 rounded-xl border border-cyan-500/40 bg-cyan-500/15 px-4 py-2 text-xs font-bold text-cyan-800 dark:text-cyan-300 hover:bg-cyan-500/25 disabled:opacity-40 transition"
        >
          <Download className="h-4 w-4" />
          Download Safe Summary JSON
        </motion.button>
      </div>

      <SourceBanner />

      {/* Importer Form */}
      <form
        onSubmit={handleImportSubmit}
        className="glass-panel rounded-3xl border border-cyan-500/30 p-6 shadow-sm dark:shadow-glass space-y-5"
      >
        <div className="grid gap-4 md:grid-cols-2">
          <label
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => {
              e.preventDefault();
              handleFileRead(e.dataTransfer.files?.[0], 'report');
            }}
            className="flex cursor-pointer flex-col items-center justify-center rounded-2xl border-2 border-dashed border-slate-300 dark:border-cyan-500/35 bg-slate-50 dark:bg-slate-900/50 p-6 text-center hover:border-cyan-500 transition"
          >
            <FileJson className="h-8 w-8 text-cyan-600 dark:text-cyan-400" />
            <span className="mt-2 text-xs font-bold text-slate-900 dark:text-white">
              Select or Drop <code className="code-chip">report.json</code> (Required)
            </span>
            <span className="mt-1 text-[11px] text-slate-600 dark:text-slate-400">
              {reportFileName ? `Selected: ${reportFileName}` : 'Expected schema: raksha-report/1'}
            </span>
            <input
              type="file"
              accept=".json,application/json"
              className="hidden"
              onChange={(e) => handleFileRead(e.target.files?.[0], 'report')}
            />
          </label>

          <label
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => {
              e.preventDefault();
              handleFileRead(e.dataTransfer.files?.[0], 'records');
            }}
            className="flex cursor-pointer flex-col items-center justify-center rounded-2xl border-2 border-dashed border-slate-300 dark:border-emerald-500/35 bg-slate-50 dark:bg-slate-900/50 p-6 text-center hover:border-emerald-500 transition"
          >
            <FileSpreadsheet className="h-8 w-8 text-emerald-600 dark:text-emerald-400" />
            <span className="mt-2 text-xs font-bold text-slate-900 dark:text-white">
              Select or Drop <code className="code-chip">records.jsonl</code> (Optional)
            </span>
            <span className="mt-1 text-[11px] text-slate-600 dark:text-slate-400">
              {recordsFileName ? `Selected: ${recordsFileName}` : 'Populates sanitized index & top PSN clusters'}
            </span>
            <input
              type="file"
              accept=".jsonl,.ndjson,.txt"
              className="hidden"
              onChange={(e) => handleFileRead(e.target.files?.[0], 'records')}
            />
          </label>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <input
            type="text"
            value={runLabel}
            onChange={(e) => setRunLabel(e.target.value)}
            aria-label="Optional run label"
            placeholder="Optional run label (e.g. Ubuntu Offline Run #1)"
            className="flex-1 min-w-[220px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3.5 py-2 text-xs text-slate-900 dark:text-white focus:border-cyan-500 focus:outline-none"
          />

          <motion.button
            whileTap={{ scale: 0.97 }}
            type="submit"
            disabled={isReading}
            className="inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-cyan-500 to-emerald-500 px-5 py-2.5 text-xs font-extrabold text-white dark:text-slate-950 shadow hover:brightness-110 disabled:opacity-50 transition"
          >
            {isReading ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <UploadCloud className="h-4 w-4" />
            )}
            {isReading ? 'Reading Local File...' : 'Parse & Load Locally'}
          </motion.button>

          <motion.button
            whileTap={{ scale: 0.97 }}
            type="button"
            onClick={loadVerifiedBaseline}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900/70 px-3.5 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:border-cyan-500 transition"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            Verified Baseline
          </motion.button>

          <motion.button
            whileTap={{ scale: 0.97 }}
            type="button"
            onClick={clearActiveRun}
            className="inline-flex items-center gap-1.5 rounded-xl border border-rose-300 dark:border-rose-500/35 px-3.5 py-2 text-xs font-semibold text-rose-700 dark:text-rose-400 hover:bg-rose-500/10 transition"
          >
            <Trash2 className="h-3.5 w-3.5" />
            Clear State
          </motion.button>
        </div>

        {formError && (
          <div
            role="alert"
            className="flex items-center gap-2 rounded-xl border border-rose-300 dark:border-rose-500/40 bg-rose-50 dark:bg-rose-500/10 px-4 py-2.5 text-xs font-medium text-rose-800 dark:text-rose-300"
          >
            <AlertCircle className="h-4 w-4 shrink-0" />
            <span>{formError}</span>
          </div>
        )}

        {runHistory.length > 0 && (
          <div className="flex flex-wrap items-center gap-2 text-xs text-slate-600 dark:text-slate-400">
            <CheckCircle2 className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
            <span>
              <strong>Session Imports Queued ({runHistory.length}):</strong>{' '}
              {runHistory.map((r) => r.name).join(' • ')} (visible on Analytics multi-run chart once &ge; 2 runs)
            </span>
          </div>
        )}
      </form>

      {/* Searchable Table Inspector */}
      <div className="glass-panel rounded-3xl p-6 shadow-sm dark:shadow-glass">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 dark:border-slate-800 pb-4">
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              aria-pressed={activeTab === 'files'}
              onClick={() => {
                setActiveTab('files');
                setStatusFilter('all');
                setPageIdx(0);
              }}
              className={`rounded-xl px-3.5 py-2 text-xs font-bold transition ${
                activeTab === 'files'
                  ? 'bg-cyan-600 dark:bg-cyan-500 text-white dark:text-slate-950'
                  : 'border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-300'
              }`}
            >
              File Index ({filesList.length})
            </button>
            <button
              type="button"
              aria-pressed={activeTab === 'records'}
              onClick={() => {
                setActiveTab('records');
                setStatusFilter('all');
                setPageIdx(0);
              }}
              className={`rounded-xl px-3.5 py-2 text-xs font-bold transition ${
                activeTab === 'records'
                  ? 'bg-cyan-600 dark:bg-cyan-500 text-white dark:text-slate-950'
                  : 'border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-300'
              }`}
            >
              Sanitized Records Index ({recordsList.length})
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-2.5 h-3.5 w-3.5 text-slate-400" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => {
                  setSearchQuery(e.target.value);
                  setPageIdx(0);
                }}
                aria-label="Filter imported rows"
                placeholder="Filter by path, reason, or PSN..."
                className="rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 pl-8 pr-3 py-1.5 text-xs text-slate-900 dark:text-white focus:border-cyan-500 focus:outline-none"
              />
            </div>

            <select
              value={statusFilter}
              onChange={(e) => {
                setStatusFilter(e.target.value);
                setPageIdx(0);
              }}
              aria-label="Filter entries by status"
              className="rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-1.5 text-xs text-slate-900 dark:text-white focus:border-cyan-500 focus:outline-none"
            >
              <option value="all">All Entries</option>
              {activeTab === 'files' ? (
                <>
                  <option value="sanitized">Sanitized Only</option>
                  <option value="quarantined">Quarantined Only</option>
                </>
              ) : (
                <>
                  <option value="linked">Linked (PSN-) Only</option>
                  <option value="unlinked">Unlinked (null) Only</option>
                </>
              )}
            </select>
          </div>
        </div>

        {currentItems.length === 0 ? (
          <div className="py-10 text-center text-xs text-slate-600 dark:text-slate-400">
            {activeRun?.sourceKind === 'verified-benchmark' ? (
              <p className="max-w-lg mx-auto leading-relaxed">
                Individual file paths and records.jsonl rows are intentionally omitted from the bundled Verified Benchmark snapshot so zero dataset filenames ship inside frontend code. Drop your own local{' '}
                <code className="code-chip">report.json</code> &amp;{' '}
                <code className="code-chip">records.jsonl</code> above to inspect all rows safely in browser memory.
              </p>
            ) : (
              <p>No matching entries found. Import local report.json / records.jsonl above or adjust your filter.</p>
            )}
          </div>
        ) : (
          <>
            <div className="mt-4 overflow-x-auto">
              <table className="w-full min-w-[640px] text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 text-[11px] uppercase text-slate-600 dark:text-slate-400">
                    {activeTab === 'files' ? (
                      <>
                        <th className="py-2 pr-3">#</th>
                        <th className="py-2 pr-3">Input SHA-256 (Prefix)</th>
                        <th className="py-2 pr-3">Sanitized Output Path</th>
                        <th className="py-2 pr-3">Status</th>
                        <th className="py-2">Quarantine / Notes</th>
                      </>
                    ) : (
                      <>
                        <th className="py-2 pr-3">#</th>
                        <th className="py-2 pr-3">Sanitized File</th>
                        <th className="py-2 pr-3">Location Key</th>
                        <th className="py-2">Assigned Pseudonym (PSN-)</th>
                      </>
                    )}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200/70 dark:divide-slate-800/70">
                  {pageSlice.map((row, i) =>
                    activeTab === 'files' ? (
                      <tr key={`${row.inputHashPrefix}-${row.index}`} className="hover:bg-cyan-500/5">
                        <td className="py-2 pr-3 font-mono text-slate-500">{row.index + 1}</td>
                        <td className="py-2 pr-3 font-mono font-semibold text-cyan-700 dark:text-cyan-300">
                          {row.inputHashPrefix}…
                        </td>
                        <td className="py-2 pr-3 font-mono break-all">
                          {row.output || <span className="text-slate-500 dark:text-slate-400">null (quarantined)</span>}
                        </td>
                        <td className="py-2 pr-3">
                          <span
                            className={`rounded-full px-2 py-0.5 text-[11px] font-bold ${
                              row.status === 'sanitized'
                                ? 'bg-emerald-500/15 text-emerald-800 dark:text-emerald-300'
                                : 'bg-amber-500/15 text-amber-800 dark:text-amber-300'
                            }`}
                          >
                            {row.status}
                          </span>
                        </td>
                        <td className="py-2 font-mono font-semibold text-amber-800 dark:text-amber-300">
                          {row.reason || '—'}
                        </td>
                      </tr>
                    ) : (
                      <tr key={`${row.id}-${i}`} className="hover:bg-cyan-500/5">
                        <td className="py-2 pr-3 font-mono text-slate-500">{row.id}</td>
                        <td className="py-2 pr-3 font-mono break-all">{row.file}</td>
                        <td className="py-2 pr-3 font-mono font-semibold text-cyan-700 dark:text-cyan-300">
                          {row.loc}
                        </td>
                        <td className="py-2">
                          {row.patient ? (
                            <span className="rounded-md bg-violet-500/15 px-2 py-0.5 font-mono font-bold text-violet-800 dark:text-violet-300">
                              {row.patient}
                            </span>
                          ) : (
                            <span className="font-mono text-slate-500 dark:text-slate-400">
                              null (unlinked singleton)
                            </span>
                          )}
                        </td>
                      </tr>
                    )
                  )}
                </tbody>
              </table>
            </div>

            {totalPages > 1 && (
              <div className="mt-4 flex items-center justify-between text-xs text-slate-600 dark:text-slate-400">
                <span>
                  Page {safePageIdx + 1} of {totalPages} ({currentItems.length} rows)
                </span>
                <div className="flex gap-2">
                  <button
                    type="button"
                    aria-label="Previous page"
                    disabled={safePageIdx === 0}
                    onClick={() => setPageIdx((p) => Math.max(0, p - 1))}
                    className="rounded-lg border border-slate-300 dark:border-slate-700 px-3 py-1 font-semibold disabled:opacity-40 hover:border-cyan-500 transition"
                  >
                    Prev
                  </button>
                  <button
                    type="button"
                    aria-label="Next page"
                    disabled={safePageIdx >= totalPages - 1}
                    onClick={() => setPageIdx((p) => Math.min(totalPages - 1, p + 1))}
                    className="rounded-lg border border-slate-300 dark:border-slate-700 px-3 py-1 font-semibold disabled:opacity-40 hover:border-cyan-500 transition"
                  >
                    Next
                  </button>
                </div>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}
