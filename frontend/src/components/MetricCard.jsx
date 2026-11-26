import React, { useState } from 'react';
import { motion } from 'framer-motion';
import { HelpCircle } from 'lucide-react';
import AnimatedCounter from './AnimatedCounter';

const ACCENT_MAP = {
  cyan: {
    bar: 'from-cyan-500/80 via-sky-500/40 to-transparent',
    icon: 'text-cyan-700 dark:text-cyan-300 border-cyan-500/35 bg-cyan-500/10',
    badge: 'text-cyan-800 dark:text-cyan-200 border-cyan-500/35 bg-cyan-500/12'
  },
  emerald: {
    bar: 'from-emerald-500/80 via-teal-500/40 to-transparent',
    icon: 'text-emerald-700 dark:text-emerald-300 border-emerald-500/35 bg-emerald-500/10',
    badge: 'text-emerald-800 dark:text-emerald-200 border-emerald-500/35 bg-emerald-500/12'
  },
  teal: {
    bar: 'from-teal-500/80 via-cyan-500/40 to-transparent',
    icon: 'text-teal-700 dark:text-teal-300 border-teal-500/35 bg-teal-500/10',
    badge: 'text-teal-800 dark:text-teal-200 border-teal-500/35 bg-teal-500/12'
  },
  amber: {
    bar: 'from-amber-500/80 via-orange-500/40 to-transparent',
    icon: 'text-amber-700 dark:text-amber-300 border-amber-500/35 bg-amber-500/10',
    badge: 'text-amber-800 dark:text-amber-200 border-amber-500/35 bg-amber-500/12'
  },
  rose: {
    bar: 'from-rose-500/80 via-red-500/40 to-transparent',
    icon: 'text-rose-700 dark:text-rose-300 border-rose-500/35 bg-rose-500/10',
    badge: 'text-rose-800 dark:text-rose-200 border-rose-500/35 bg-rose-500/12'
  },
  violet: {
    bar: 'from-violet-500/80 via-indigo-500/40 to-transparent',
    icon: 'text-violet-700 dark:text-violet-300 border-violet-500/35 bg-violet-500/10',
    badge: 'text-violet-800 dark:text-violet-200 border-violet-500/35 bg-violet-500/12'
  },
  slate: {
    bar: 'from-slate-400/60 via-slate-500/25 to-transparent',
    icon: 'text-slate-700 dark:text-slate-300 border-slate-400/40 dark:border-slate-600/50 bg-slate-200/70 dark:bg-slate-700/40',
    badge: 'text-slate-700 dark:text-slate-300 border-slate-300 dark:border-slate-700 bg-slate-100 dark:bg-slate-800/70'
  }
};

export default function MetricCard({
  title,
  value,
  displayText = null,
  decimals = 0,
  suffix = '',
  prefix = '',
  badge,
  badgeTone = 'cyan',
  description,
  tooltip,
  icon: Icon,
  accent = 'cyan',
  progressPct = null,
  delay = 0
}) {
  const [showTip, setShowTip] = useState(false);
  const accentStyle = ACCENT_MAP[accent] || ACCENT_MAP.cyan;
  const badgeStyle = ACCENT_MAP[badgeTone] || ACCENT_MAP.cyan;
  const isAvailable =
    displayText !== null || (typeof value === 'number' && Number.isFinite(value));

  return (
    <motion.div
      initial={{ opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.28, delay }}
      whileHover={{ y: -2 }}
      className="glass-panel relative flex flex-col justify-between rounded-2xl p-5 shadow-sm dark:shadow-glass hover:border-cyan-500/45 hover:shadow-md dark:hover:shadow-glow"
    >
      <div
        className={`pointer-events-none absolute inset-x-4 top-0 h-[2px] rounded-full bg-gradient-to-r ${accentStyle.bar}`}
      />

      <div>
        <div className="flex items-start justify-between gap-2">
          <div className="flex items-center gap-2.5">
            {Icon && (
              <div className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border ${accentStyle.icon}`}>
                <Icon className="h-4 w-4" />
              </div>
            )}
            <span className="text-[11px] font-bold uppercase tracking-wider text-slate-600 dark:text-slate-400">
              {title}
            </span>
          </div>

          {tooltip && (
            <div className="relative">
              <button
                type="button"
                onMouseEnter={() => setShowTip(true)}
                onMouseLeave={() => setShowTip(false)}
                onFocus={() => setShowTip(true)}
                onBlur={() => setShowTip(false)}
                onClick={() => setShowTip((s) => !s)}
                aria-label={`Explain ${title}`}
                aria-expanded={showTip}
                className="rounded-full p-1 text-slate-500 dark:text-slate-400 transition-colors hover:bg-slate-200/70 dark:hover:bg-slate-800 hover:text-cyan-600 dark:hover:text-cyan-300"
              >
                <HelpCircle className="h-4 w-4" />
              </button>
              {showTip && (
                <div
                  role="tooltip"
                  className="absolute right-0 top-8 z-30 w-64 rounded-xl border border-slate-200 dark:border-cyan-500/30 bg-white dark:bg-slate-900 p-3 text-xs leading-relaxed text-slate-700 dark:text-slate-200 shadow-xl"
                >
                  {tooltip}
                </div>
              )}
            </div>
          )}
        </div>

        <div className="mt-3 text-2xl sm:text-3xl font-extrabold tracking-tight text-slate-900 dark:text-white">
          {displayText !== null ? (
            <span className="tabular-nums">{displayText}</span>
          ) : (
            <AnimatedCounter
              value={value}
              decimals={decimals}
              suffix={suffix}
              prefix={prefix}
              fallback="Not available"
            />
          )}
        </div>

        {typeof progressPct === 'number' && Number.isFinite(progressPct) && (
          <div
            className="mt-3 h-1.5 w-full overflow-hidden rounded-full bg-slate-200 dark:bg-slate-800"
            aria-label={`${progressPct}%`}
          >
            <div
              className="h-full rounded-full bg-gradient-to-r from-cyan-500 to-emerald-500 transition-all duration-700"
              style={{ width: `${Math.max(0, Math.min(100, progressPct))}%` }}
            />
          </div>
        )}
      </div>

      <div className="mt-3.5 flex flex-wrap items-center justify-between gap-2 pt-1">
        {description && (
          <p className="text-xs text-slate-600 dark:text-slate-400 leading-snug">{description}</p>
        )}
        {badge && (
          <span
            className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-[11px] font-bold ${
              isAvailable ? badgeStyle.badge : ACCENT_MAP.slate.badge
            }`}
          >
            {badge}
          </span>
        )}
      </div>
    </motion.div>
  );
}
