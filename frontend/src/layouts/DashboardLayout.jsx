import React, { useEffect, useState } from 'react';
import { NavLink } from 'react-router-dom';
import { AnimatePresence, motion } from 'framer-motion';
import {
  Shield,
  Home,
  LayoutDashboard,
  PieChart,
  Workflow,
  GitMerge,
  Lock,
  FileCode2,
  UploadCloud,
  Cpu,
  Sun,
  Moon,
  Menu,
  X,
  HardDrive,
  ChevronRight,
  Activity,
  PlayCircle
} from 'lucide-react';
import { useDashboard } from '../context/DashboardContext';
import ToastContainer from '../components/ToastContainer';

export const NAV_ITEMS = [
  { to: '/', label: 'Landing Home', icon: Home },
  { to: '/control', label: 'Execution Control', icon: PlayCircle },
  { to: '/benchmark', label: 'Benchmark Monitor', icon: Activity },
  { to: '/dashboard', label: 'Main Dashboard', icon: LayoutDashboard },
  { to: '/analytics', label: 'Privacy Analytics', icon: PieChart },
  { to: '/pipeline', label: 'Pipeline Stages', icon: Workflow },
  { to: '/linkage', label: 'Patient Linkage', icon: GitMerge },
  { to: '/k-anonymity', label: 'k-Anonymity & Privacy', icon: Lock },
  { to: '/fhir', label: 'FHIR Validation', icon: FileCode2 },
  { to: '/import', label: 'Import & Results', icon: UploadCloud },
  { to: '/technologies', label: 'Tech Explainer', icon: Cpu }
];

export default function DashboardLayout({ children }) {
  const {
    theme,
    themeManual,
    toggleTheme,
    activeRun,
    liveExecution,
    sessionDatasets,
    switchActiveRun,
    loadVerifiedBaseline,
    clearActiveRun
  } = useDashboard();
  const [mobileOpen, setMobileOpen] = useState(false);

  useEffect(() => {
    if (!mobileOpen) return undefined;
    const onKeyDown = (event) => {
      if (event.key === 'Escape') setMobileOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [mobileOpen]);

  const sidebarContent = (
    <div className="flex h-full flex-col justify-between p-4 overflow-y-auto">
      <div>
        <div className="flex items-center gap-3 px-2 py-2">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-cyan-500/40 bg-gradient-to-br from-cyan-500/20 to-emerald-500/20 shadow-sm dark:shadow-glow">
            <Shield className="h-5 w-5 text-cyan-600 dark:text-cyan-400" />
          </div>
          <div>
            <span className="block text-sm font-extrabold tracking-tight text-slate-900 dark:text-white">
              SECRET WARDS
            </span>
            <p className="text-[11px] font-bold text-teal-700 dark:text-teal-400">
              Bug Stupifiers • Track 3
            </p>
          </div>
        </div>

        <nav className="mt-5 space-y-1" aria-label="Primary Navigation">
          {NAV_ITEMS.map(({ to, label, icon: Icon }) => (
            <NavLink
              key={to}
              to={to}
              end={to === '/'}
              onClick={() => setMobileOpen(false)}
              className={({ isActive }) =>
                `relative group flex items-center justify-between rounded-xl px-3 py-2.5 text-xs font-semibold transition-all ${
                  isActive
                    ? 'bg-gradient-to-r from-cyan-500/15 to-emerald-500/10 text-cyan-800 dark:text-cyan-200 border border-cyan-500/35 shadow-sm'
                    : 'text-slate-600 dark:text-slate-400 hover:bg-slate-200/70 dark:hover:bg-slate-800/70 hover:text-slate-900 dark:hover:text-white border border-transparent'
                }`
              }
            >
              {({ isActive }) => (
                <>
                  {isActive && (
                    <span className="absolute left-0 top-2 bottom-2 w-1 rounded-r-full bg-cyan-500" />
                  )}
                  <span className="flex items-center gap-2.5 pl-1">
                    <Icon
                      className={`h-4 w-4 shrink-0 ${
                        isActive ? 'text-cyan-600 dark:text-cyan-300' : 'text-slate-500 dark:text-slate-400'
                      }`}
                    />
                    <span>{label}</span>
                  </span>
                  {isActive && <ChevronRight className="h-3.5 w-3.5 text-cyan-600 dark:text-cyan-300" />}
                </>
              )}
            </NavLink>
          ))}
        </nav>
      </div>

      <div className="mt-4 space-y-3 border-t border-slate-200 dark:border-slate-800 pt-4">
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-100/90 dark:bg-slate-900/75 p-3 text-[11px]">
          <div className="flex items-center gap-2 font-bold text-slate-800 dark:text-slate-200">
            <HardDrive className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
            100% Offline & Zero Storage
          </div>
          <p className="mt-1 text-slate-600 dark:text-slate-400 leading-relaxed">
            Python CLI runs offline on CPU. No localStorage is used; theme preference resets on full page reload.
          </p>
        </div>

        <motion.button
          whileTap={{ scale: 0.98 }}
          type="button"
          onClick={toggleTheme}
          aria-label={`Switch to ${theme === 'dark' ? 'light' : 'dark'} theme`}
          className="flex w-full items-center justify-between rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800/80 px-3 py-2 text-xs font-semibold text-slate-800 dark:text-slate-200 hover:border-cyan-500 transition"
        >
          <span className="flex items-center gap-2">
            {theme === 'dark' ? (
              <Sun className="h-4 w-4 text-amber-400" />
            ) : (
              <Moon className="h-4 w-4 text-indigo-600" />
            )}
            <span>{theme === 'dark' ? 'Light Theme' : 'Dark Theme'}</span>
          </span>
          <span className="text-[10px] font-medium text-slate-500 dark:text-slate-400">
            {themeManual ? 'Session' : 'OS Sync'}
          </span>
        </motion.button>
      </div>
    </div>
  );

  return (
    <div className="cyber-grid-bg min-h-screen text-slate-900 dark:text-slate-100">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:rounded-xl focus:bg-cyan-500 focus:px-4 focus:py-2 focus:text-xs focus:font-bold focus:text-slate-950"
      >
        Skip to main content
      </a>

      {/* Desktop Sidebar */}
      <aside className="fixed inset-y-0 left-0 z-30 hidden w-64 border-r border-slate-200 dark:border-cyan-500/15 bg-white/90 dark:bg-navy/95 backdrop-blur-xl lg:block">
        {sidebarContent}
      </aside>

      {/* Mobile Drawer */}
      <AnimatePresence>
        {mobileOpen && (
          <div className="fixed inset-0 z-40 lg:hidden">
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              className="fixed inset-0 bg-slate-950/65 backdrop-blur-sm"
              onClick={() => setMobileOpen(false)}
            />
            <motion.aside
              initial={{ x: -288 }}
              animate={{ x: 0 }}
              exit={{ x: -288 }}
              transition={{ type: 'spring', stiffness: 320, damping: 32 }}
              className="fixed inset-y-0 left-0 z-50 flex w-72 flex-col border-r border-slate-200 dark:border-cyan-500/20 bg-white dark:bg-navy shadow-2xl"
              aria-label="Mobile Navigation Drawer"
            >
              <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 px-4 py-3">
                <span className="text-xs font-extrabold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  Navigation
                </span>
                <button
                  type="button"
                  onClick={() => setMobileOpen(false)}
                  aria-label="Close navigation menu"
                  className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>
              <div className="flex-1 overflow-y-auto">{sidebarContent}</div>
            </motion.aside>
          </div>
        )}
      </AnimatePresence>

      {/* Main Content Area */}
      <div className="lg:pl-64">
        <header className="sticky top-0 z-20 border-b border-slate-200 dark:border-cyan-500/15 bg-white/85 dark:bg-obsidian/85 backdrop-blur-xl">
          <div className="mx-auto flex max-w-7xl items-center justify-between gap-3 px-4 py-3 sm:px-6">
            <div className="flex min-w-0 items-center gap-3">
              <button
                type="button"
                onClick={() => setMobileOpen(true)}
                aria-label="Open navigation menu"
                aria-expanded={mobileOpen}
                className="shrink-0 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 p-2 text-slate-700 dark:text-slate-200 hover:border-cyan-500 lg:hidden"
              >
                <Menu className="h-4 w-4" />
              </button>
              <div className="min-w-0">
                <p className="truncate text-xs sm:text-sm font-extrabold text-slate-900 dark:text-white">
                  Multilingual Healthcare Data De-Identification & Privacy Audit
                </p>
                <p className="hidden sm:block truncate text-[11px] text-slate-600 dark:text-slate-400">
                  Yugaantar DevForge • Deterministic Stdlib Python + Cryptographic Linkage + k-Anonymity
                </p>
              </div>
            </div>

            <div className="flex shrink-0 items-center gap-2">
              <select
                aria-label="Global Active Dataset"
                value={activeRun?.id || 'none'}
                onChange={(e) => {
                  const val = e.target.value;
                  if (val === 'none') clearActiveRun();
                  else if (val === 'verified-stage-6') loadVerifiedBaseline();
                  else switchActiveRun(val);
                }}
                className="hidden lg:block max-w-[230px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900/90 px-2.5 py-1.5 text-[11px] font-bold text-slate-800 dark:text-slate-100 focus:border-cyan-500 focus:outline-none"
              >
                <option value="none">No Active Dataset</option>
                {sessionDatasets.map((ds) => (
                  <option key={ds.id} value={ds.id}>
                    {ds.label} ({ds.counts?.files_total ?? 0} files)
                  </option>
                ))}
                <option value="verified-stage-6">Historical Reference: Stage 6 (200 files)</option>
              </select>

              <span
                className={`hidden md:inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-bold ${
                  activeRun
                    ? activeRun.sourceKind === 'verified-benchmark'
                      ? 'border-amber-300 dark:border-amber-500/35 bg-amber-50 dark:bg-amber-500/10 text-amber-800 dark:text-amber-300'
                      : 'border-emerald-300 dark:border-emerald-500/35 bg-emerald-50 dark:bg-emerald-500/10 text-emerald-800 dark:text-emerald-300'
                    : 'border-slate-300 dark:border-slate-700 bg-slate-100 dark:bg-slate-800/80 text-slate-700 dark:text-slate-300'
                }`}
              >
                <span
                  className={`h-2 w-2 rounded-full ${
                    activeRun
                      ? activeRun.sourceKind === 'live-run'
                        ? 'bg-cyan-500 animate-pulse'
                        : activeRun.sourceKind === 'verified-benchmark'
                          ? 'bg-amber-500'
                          : 'bg-emerald-500'
                      : 'bg-slate-400'
                  }`}
                />
                {activeRun
                  ? activeRun.sourceKind === 'live-run'
                    ? `Live: ${liveExecution?.state || 'RUNNING'}`
                    : `${activeRun.provenanceBadge || activeRun.label} (${activeRun.counts?.files_total ?? 0})`
                  : 'No Active Dataset'}
              </span>

              {/* Visible Theme Toggle Across Desktop, Tablet, Mobile */}
              <motion.button
                whileTap={{ scale: 0.94 }}
                type="button"
                onClick={toggleTheme}
                aria-label={`Switch to ${theme === 'dark' ? 'light' : 'dark'} theme`}
                title={`Active: ${theme === 'dark' ? 'Dark' : 'Light'} theme (${
                  themeManual ? 'session-only override' : 'matches OS preference'
                })`}
                className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800/90 px-2.5 py-1.5 text-xs font-bold text-slate-800 dark:text-slate-100 shadow-sm hover:border-cyan-500 transition"
              >
                {theme === 'dark' ? (
                  <>
                    <Sun className="h-4 w-4 text-amber-400" />
                    <span className="hidden sm:inline">Light</span>
                  </>
                ) : (
                  <>
                    <Moon className="h-4 w-4 text-indigo-600" />
                    <span className="hidden sm:inline">Dark</span>
                  </>
                )}
              </motion.button>
            </div>
          </div>
        </header>

        <main id="main-content" className="mx-auto max-w-7xl px-4 py-6 sm:px-6">
          {children}
        </main>
      </div>

      <ToastContainer />
    </div>
  );
}
