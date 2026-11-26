import React, { useMemo, useState } from 'react';
import { motion } from 'framer-motion';
import { Search, Cpu, ShieldCheck, FolderGit2, RotateCcw } from 'lucide-react';
import { TECH_STACK_ITEMS } from '../data/techStackData';

const CATEGORIES = [
  'All',
  'Backend Core',
  'Multilingual & Identity Linkage',
  'Cryptography & Privacy',
  'Clinical Interoperability',
  'Frontend Visualization'
];

export default function TechExplainerPage() {
  const [category, setCategory] = useState('All');
  const [query, setQuery] = useState('');

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return TECH_STACK_ITEMS.filter((item) => {
      if (category !== 'All' && item.category !== category) return false;
      if (!q) return true;
      return (
        item.name.toLowerCase().includes(q) ||
        item.what.toLowerCase().includes(q) ||
        item.task.toLowerCase().includes(q) ||
        item.file.toLowerCase().includes(q)
      );
    });
  }, [category, query]);

  return (
    <div className="space-y-6 pb-8">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <h1 className="text-2xl font-extrabold tracking-tight text-slate-900 dark:text-white">
            Security & Technology Architecture ({TECH_STACK_ITEMS.length} Core Technologies)
          </h1>
          <p className="mt-1 text-xs sm:text-sm text-slate-600 dark:text-slate-400">
            Plain-language and engineering breakdown of every deterministic rule, cryptographic primitive, linkage algorithm, and UI framework powering Secret Wards.
          </p>
        </div>
        <span className="text-xs font-bold text-cyan-700 dark:text-cyan-300 tabular-nums">
          Showing {filtered.length} of {TECH_STACK_ITEMS.length}
        </span>
      </div>

      {/* Filters */}
      <div className="glass-panel flex flex-wrap items-center justify-between gap-3 rounded-2xl p-4 shadow-sm dark:shadow-glass">
        <div className="flex flex-wrap gap-1.5">
          {CATEGORIES.map((cat) => (
            <button
              key={cat}
              type="button"
              aria-pressed={category === cat}
              onClick={() => setCategory(cat)}
              className={`rounded-xl px-3 py-1.5 text-xs font-bold transition ${
                category === cat
                  ? 'bg-gradient-to-r from-cyan-500 to-emerald-500 text-white dark:text-slate-950 shadow-sm'
                  : 'border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:border-cyan-500'
              }`}
            >
              {cat}
            </button>
          ))}
        </div>

        <div className="relative min-w-[210px] flex-1 sm:flex-initial">
          <Search className="pointer-events-none absolute left-3 top-2.5 h-3.5 w-3.5 text-slate-400" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            aria-label="Search technologies or files"
            placeholder="Search technologies or files..."
            className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 pl-8 pr-3 py-1.5 text-xs text-slate-900 dark:text-white focus:border-cyan-500 focus:outline-none"
          />
        </div>
      </div>

      {filtered.length === 0 ? (
        <div className="glass-panel rounded-2xl border border-dashed border-slate-300 dark:border-slate-700 p-8 text-center text-xs text-slate-600 dark:text-slate-400">
          <p>No technologies matched your current category/search filter.</p>
          <button
            type="button"
            onClick={() => {
              setCategory('All');
              setQuery('');
            }}
            className="mt-3 inline-flex items-center gap-1.5 rounded-lg border border-cyan-500/40 bg-cyan-500/10 px-3 py-1.5 font-bold text-cyan-700 dark:text-cyan-300"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            Reset Filters
          </button>
        </div>
      ) : (
        <div className="grid gap-5 md:grid-cols-2">
          {filtered.map((tech, idx) => (
            <motion.div
              key={tech.id}
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.22, delay: Math.min(idx * 0.02, 0.2) }}
              className="glass-panel flex flex-col justify-between rounded-2xl p-5 shadow-sm dark:shadow-glass hover:border-cyan-500/45 transition"
            >
              <div>
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-cyan-500/35 bg-cyan-500/10 text-cyan-700 dark:text-cyan-400">
                      <Cpu className="h-4 w-4" />
                    </div>
                    <h2 className="text-sm font-extrabold text-slate-900 dark:text-white">
                      {tech.name}
                    </h2>
                  </div>
                  <span className="shrink-0 rounded-full border border-slate-300 dark:border-slate-700 px-2.5 py-0.5 text-[10px] font-bold text-slate-600 dark:text-slate-400">
                    {tech.category}
                  </span>
                </div>

                <div className="mt-3 space-y-2.5 text-xs leading-relaxed text-slate-600 dark:text-slate-300">
                  <p>
                    <strong className="text-slate-900 dark:text-white">What it is:</strong> {tech.what}
                  </p>
                  <p>
                    <strong className="text-slate-900 dark:text-white">Why chosen:</strong> {tech.why}
                  </p>
                  <p>
                    <strong className="text-slate-900 dark:text-white">Task in Secret Wards:</strong> {tech.task}
                  </p>
                </div>
              </div>

              <div className="mt-4 space-y-2 border-t border-slate-200 dark:border-slate-800 pt-3 text-[11px]">
                <div className="flex items-center gap-1.5 font-mono font-semibold text-cyan-700 dark:text-cyan-300">
                  <FolderGit2 className="h-3.5 w-3.5 shrink-0" />
                  <span>{tech.file}</span>
                </div>
                <div className="flex items-start gap-1.5 text-emerald-700 dark:text-emerald-300 font-semibold">
                  <ShieldCheck className="h-3.5 w-3.5 mt-0.5 shrink-0" />
                  <span>{tech.impact}</span>
                </div>
              </div>
            </motion.div>
          ))}
        </div>
      )}
    </div>
  );
}
