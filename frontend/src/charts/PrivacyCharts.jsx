import React, { useMemo } from 'react';
import { useReducedMotion } from 'framer-motion';
import {
  ResponsiveContainer,
  PieChart,
  Pie,
  Cell,
  Tooltip,
  Legend,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  LineChart,
  Line
} from 'recharts';
import { useDashboard } from '../context/DashboardContext';

function useChartTheme() {
  const { theme } = useDashboard();
  const isDark = theme === 'dark';

  return useMemo(
    () => ({
      isDark,
      tickFill: isDark ? '#94a3b8' : '#475569',
      gridStroke: isDark ? 'rgba(148, 163, 184, 0.16)' : 'rgba(15, 23, 42, 0.09)',
      legendClass: isDark ? 'text-xs text-slate-300' : 'text-xs text-slate-700 font-medium',
      tooltipStyle: {
        backgroundColor: isDark ? '#0f172a' : '#ffffff',
        border: isDark ? '1px solid rgba(34, 211, 238, 0.35)' : '1px solid #cbd5e1',
        borderRadius: '12px',
        color: isDark ? '#f8fafc' : '#0f172a',
        fontSize: '12px',
        boxShadow: isDark ? '0 12px 28px rgba(2, 6, 23, 0.65)' : '0 10px 24px rgba(15, 23, 42, 0.12)'
      }
    }),
    [theme]
  );
}

export function DonutBreakdownChart({ data, height = 255 }) {
  const { tooltipStyle, legendClass } = useChartTheme();
  const reduceMotion = useReducedMotion();
  const total = data.reduce((sum, d) => sum + (d.value || 0), 0);

  if (!data.length || total === 0) {
    return (
      <div className="flex h-52 items-center justify-center rounded-xl border border-dashed border-slate-300 dark:border-slate-700 text-xs text-slate-500 dark:text-slate-400">
        No chart counts available in the active run.
      </div>
    );
  }

  return (
    <div style={{ width: '100%', height }}>
      <ResponsiveContainer>
        <PieChart>
          <Pie
            data={data}
            dataKey="value"
            nameKey="name"
            cx="50%"
            cy="46%"
            innerRadius={52}
            outerRadius={80}
            paddingAngle={3}
            stroke="none"
            isAnimationActive={!reduceMotion}
          >
            {data.map((entry) => (
              <Cell key={entry.name} fill={entry.color} />
            ))}
          </Pie>
          <Tooltip contentStyle={tooltipStyle} />
          <Legend
            verticalAlign="bottom"
            iconType="circle"
            formatter={(value) => <span className={legendClass}>{value}</span>}
          />
        </PieChart>
      </ResponsiveContainer>
    </div>
  );
}

export function BaselineComparisonBarChart({ data, height = 305 }) {
  const { tickFill, gridStroke, tooltipStyle, legendClass, isDark } = useChartTheme();
  const reduceMotion = useReducedMotion();

  if (!data?.length) return null;
  return (
    <div style={{ width: '100%', height }}>
      <ResponsiveContainer>
        <BarChart data={data} margin={{ top: 10, right: 16, left: -6, bottom: 32 }}>
          <CartesianGrid strokeDasharray="3 3" stroke={gridStroke} />
          <XAxis
            dataKey="metric"
            tick={{ fill: tickFill, fontSize: 11 }}
            interval={0}
            angle={-15}
            textAnchor="end"
            height={58}
          />
          <YAxis domain={[0, 100]} tick={{ fill: tickFill, fontSize: 11 }} unit="%" />
          <Tooltip contentStyle={tooltipStyle} />
          <Legend
            verticalAlign="top"
            height={30}
            formatter={(value) => <span className={legendClass}>{value}</span>}
          />
          <Bar
            dataKey="baseline"
            name="Stage 0 Baseline (%)"
            fill={isDark ? '#fb7185' : '#e11d48'}
            radius={[6, 6, 0, 0]}
            isAnimationActive={!reduceMotion}
          />
          <Bar
            dataKey="secured"
            name="Stage 6 Secured (%)"
            fill={isDark ? '#34d399' : '#059669'}
            radius={[6, 6, 0, 0]}
            isAnimationActive={!reduceMotion}
          />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

export function DirectoryBarChart({ data, height = 285 }) {
  const { tickFill, gridStroke, tooltipStyle, legendClass, isDark } = useChartTheme();
  const reduceMotion = useReducedMotion();

  if (!data?.length) {
    return (
      <div className="flex h-52 items-center justify-center rounded-xl border border-dashed border-slate-300 dark:border-slate-700 text-xs text-slate-500 dark:text-slate-400">
        Directory breakdown requires files[] output paths inside report.json.
      </div>
    );
  }

  return (
    <div style={{ width: '100%', height }}>
      <ResponsiveContainer>
        <BarChart data={data} margin={{ top: 10, right: 16, left: -12, bottom: 24 }}>
          <CartesianGrid strokeDasharray="3 3" stroke={gridStroke} />
          <XAxis
            dataKey="directory"
            tick={{ fill: tickFill, fontSize: 11 }}
            interval={0}
            angle={-22}
            textAnchor="end"
            height={54}
          />
          <YAxis tick={{ fill: tickFill, fontSize: 11 }} />
          <Tooltip contentStyle={tooltipStyle} />
          <Legend
            verticalAlign="top"
            height={30}
            formatter={(value) => <span className={legendClass}>{value}</span>}
          />
          <Bar
            dataKey="count"
            name="Sanitized Files"
            fill={isDark ? '#22d3ee' : '#0284c7'}
            radius={[6, 6, 0, 0]}
            isAnimationActive={!reduceMotion}
          />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

export function RunHistoryLineChart({ runs, mode = 'volume', height = 280 }) {
  const { tickFill, gridStroke, tooltipStyle, legendClass, isDark } = useChartTheme();
  const reduceMotion = useReducedMotion();

  if (!runs || runs.length < 2) return null;

  return (
    <div style={{ width: '100%', height }}>
      <ResponsiveContainer>
        <LineChart data={runs} margin={{ top: 10, right: 16, left: -6, bottom: 8 }}>
          <CartesianGrid strokeDasharray="3 3" stroke={gridStroke} />
          <XAxis dataKey="name" tick={{ fill: tickFill, fontSize: 11 }} />
          <YAxis tick={{ fill: tickFill, fontSize: 11 }} />
          <Tooltip contentStyle={tooltipStyle} />
          <Legend formatter={(value) => <span className={legendClass}>{value}</span>} />
          {mode === 'volume' ? (
            <>
              <Line
                type="monotone"
                dataKey="filesSanitized"
                name="Files Sanitized"
                stroke={isDark ? '#34d399' : '#059669'}
                strokeWidth={2.5}
                dot={{ r: 4 }}
                isAnimationActive={!reduceMotion}
              />
              <Line
                type="monotone"
                dataKey="recordsLinked"
                name="Records Linked"
                stroke={isDark ? '#22d3ee' : '#0284c7'}
                strokeWidth={2.5}
                dot={{ r: 4 }}
                isAnimationActive={!reduceMotion}
              />
              <Line
                type="monotone"
                dataKey="identifiersDetected"
                name="Identifiers Detected"
                stroke={isDark ? '#a78bfa' : '#7c3aed'}
                strokeWidth={2.5}
                dot={{ r: 4 }}
                isAnimationActive={!reduceMotion}
              />
            </>
          ) : (
            <>
              <Line
                type="monotone"
                dataKey="runtimeSeconds"
                name="Runtime (seconds)"
                stroke={isDark ? '#22d3ee' : '#0284c7'}
                strokeWidth={2.5}
                dot={{ r: 4 }}
                isAnimationActive={!reduceMotion}
              />
              <Line
                type="monotone"
                dataKey="peakRssMb"
                name="Peak RAM (MB)"
                stroke={isDark ? '#f59e0b' : '#d97706'}
                strokeWidth={2.5}
                dot={{ r: 4 }}
                isAnimationActive={!reduceMotion}
              />
            </>
          )}
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}
