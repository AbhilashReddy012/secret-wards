import React from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { CheckCircle2, AlertTriangle, Info, XCircle, X } from 'lucide-react';
import { useDashboard } from '../context/DashboardContext';

const STYLE_MAP = {
  success: {
    box: 'border-emerald-300 bg-emerald-50/95 text-emerald-950 dark:border-emerald-500/40 dark:bg-emerald-950/95 dark:text-emerald-100',
    iconColor: 'text-emerald-600 dark:text-emerald-400',
    icon: CheckCircle2
  },
  error: {
    box: 'border-rose-300 bg-rose-50/95 text-rose-950 dark:border-rose-500/40 dark:bg-rose-950/95 dark:text-rose-100',
    iconColor: 'text-rose-600 dark:text-rose-400',
    icon: XCircle
  },
  warning: {
    box: 'border-amber-300 bg-amber-50/95 text-amber-950 dark:border-amber-500/40 dark:bg-amber-950/95 dark:text-amber-100',
    iconColor: 'text-amber-600 dark:text-amber-400',
    icon: AlertTriangle
  },
  info: {
    box: 'border-cyan-300 bg-white/95 text-slate-900 dark:border-cyan-500/40 dark:bg-slate-900/95 dark:text-cyan-100',
    iconColor: 'text-cyan-600 dark:text-cyan-400',
    icon: Info
  }
};

export default function ToastContainer() {
  const { toasts, dismissToast } = useDashboard();

  return (
    <div
      aria-live="polite"
      className="fixed bottom-4 right-4 z-50 flex w-full max-w-sm flex-col gap-2 px-4 sm:px-0"
    >
      <AnimatePresence>
        {toasts.map((toast) => {
          const cfg = STYLE_MAP[toast.type] || STYLE_MAP.info;
          const Icon = cfg.icon;
          return (
            <motion.div
              key={toast.id}
              initial={{ opacity: 0, y: 16, scale: 0.96 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 8, scale: 0.96 }}
              className={`flex items-start gap-3 rounded-xl border p-3.5 shadow-xl backdrop-blur-md ${cfg.box}`}
            >
              <Icon className={`h-5 w-5 shrink-0 mt-0.5 ${cfg.iconColor}`} />
              <p className="flex-1 text-xs font-semibold leading-relaxed">{toast.message}</p>
              <button
                type="button"
                onClick={() => dismissToast(toast.id)}
                aria-label="Dismiss notification"
                className="rounded p-1 opacity-70 hover:opacity-100 hover:bg-black/5 dark:hover:bg-white/10 transition"
              >
                <X className="h-4 w-4" />
              </button>
            </motion.div>
          );
        })}
      </AnimatePresence>
    </div>
  );
}
