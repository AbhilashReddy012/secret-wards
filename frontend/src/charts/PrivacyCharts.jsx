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
  Line,
  AreaChart,
  Area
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

export function DirectoryBarChart({ data, dataKeyName = 'directory', seriesLabel = 'Sanitized Files', height = 285 }) {
  const { tickFill, gridStroke, tooltipStyle, legendClass, isDark } = useChartTheme();
  const reduceMotion = useReducedMotion();

  if (!data?.length) {
    return (
      <div className="flex h-52 items-center justify-center rounded-xl border border-dashed border-slate-300 dark:border-slate-700 text-xs text-slate-500 dark:text-slate-400">
        Breakdown unavailable for the active dataset.
      </div>
    );
  }

  return (
    <div style={{ width: '100%', height }}>
      <ResponsiveContainer>
        <BarChart data={data} margin={{ top: 10, right: 16, left: -12, bottom: 24 }}>
          <CartesianGrid strokeDasharray="3 3" stroke={gridStroke} />
          <XAxis
            dataKey={dataKeyName}
            tick={{ fill: tickFill, fontSize: 11 }}
            interval={0}
            angle={data.length > 4 ? -22 : 0}
            textAnchor={data.length > 4 ? 'end' : 'middle'}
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
            name={seriesLabel}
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
                dataKey="recordsProcessed"
                name="Records / Entities Processed"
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

export function InputOutputBarChart({ data, height = 270 }) {
  const { tickFill, gridStroke, tooltipStyle, legendClass, isDark } = useChartTheme();
  const reduceMotion = useReducedMotion();
  if (!data?.length) return null;

  return (
    <div style={{ width: '100%', height }}>
      <ResponsiveContainer>
        <BarChart data={data} margin={{ top: 10, right: 16, left: -6, bottom: 20 }}>
          <CartesianGrid strokeDasharray="3 3" stroke={gridStroke} />
          <XAxis dataKey="stage" tick={{ fill: tickFill, fontSize: 11 }} />
          <YAxis tick={{ fill: tickFill, fontSize: 11 }} />
          <Tooltip contentStyle={tooltipStyle} />
          <Legend formatter={(value) => <span className={legendClass}>{value}</span>} />
          <Bar
            dataKey="inputCount"
            name="Input Corpus"
            fill={isDark ? '#38bdf8' : '#0284c7'}
            radius={[6, 6, 0, 0]}
            isAnimationActive={!reduceMotion}
          />
          <Bar
            dataKey="outputCount"
            name="Processed / Output"
            fill={isDark ? '#34d399' : '#059669'}
            radius={[6, 6, 0, 0]}
            isAnimationActive={!reduceMotion}
          />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

export function RuntimeScalingBarChart({ data, height = 270 }) {
  const { tickFill, gridStroke, tooltipStyle, legendClass, isDark } = useChartTheme();
  const reduceMotion = useReducedMotion();
  if (!data?.length) {
    return (
      <div className="flex h-52 items-center justify-center rounded-xl border border-dashed border-slate-300 dark:border-slate-700 text-xs text-slate-500 dark:text-slate-400">
        Runtime comparison appears when baseline/optimized telemetry or 2+ imported runs exist.
      </div>
    );
  }

  const hasBaseline = data.some((d) => typeof d.baselineSec === 'number');

  return (
    <div style={{ width: '100%', height }}>
      <ResponsiveContainer>
        <BarChart data={data} margin={{ top: 10, right: 16, left: -6, bottom: 16 }}>
          <CartesianGrid strokeDasharray="3 3" stroke={gridStroke} />
          <XAxis dataKey="dataset" tick={{ fill: tickFill, fontSize: 11 }} />
          <YAxis tick={{ fill: tickFill, fontSize: 11 }} unit="s" />
          <Tooltip contentStyle={tooltipStyle} />
          <Legend formatter={(value) => <span className={legendClass}>{value}</span>} />
          {hasBaseline && (
            <Bar
              dataKey="baselineSec"
              name="Baseline Wall (s)"
              fill={isDark ? '#fb7185' : '#e11d48'}
              radius={[6, 6, 0, 0]}
              isAnimationActive={!reduceMotion}
            />
          )}
          <Bar
            dataKey="optimizedSec"
            name={hasBaseline ? 'Optimized Wall (s)' : 'Run Wall (s)'}
            fill={isDark ? '#34d399' : '#059669'}
            radius={[6, 6, 0, 0]}
            isAnimationActive={!reduceMotion}
          />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

export function LiveProgressLineChart({ history, height = 270 }) {
  const { tickFill, gridStroke, tooltipStyle, legendClass, isDark } = useChartTheme();
  const reduceMotion = useReducedMotion();
  if (!history?.length) {
    return (
      <div className="flex h-56 items-center justify-center rounded-xl border border-dashed border-slate-300 dark:border-slate-700 text-xs text-slate-500 dark:text-slate-400">
        No live progress history loaded yet. Poll local monitor or import progress.json.
      </div>
    );
  }

  return (
    <div style={{ width: '100%', height }}>
      <ResponsiveContainer>
        <LineChart data={history} margin={{ top: 10, right: 16, left: -6, bottom: 8 }}>
          <CartesianGrid strokeDasharray="3 3" stroke={gridStroke} />
          <XAxis dataKey="t" tick={{ fill: tickFill, fontSize: 11 }} unit="s" />
          <YAxis tick={{ fill: tickFill, fontSize: 11 }} />
          <Tooltip contentStyle={tooltipStyle} />
          <Legend formatter={(value) => <span className={legendClass}>{value}</span>} />
          <Line
            type="monotone"
            dataKey="records_processed"
            name="Records / Entities Indexed"
            stroke={isDark ? '#34d399' : '#059669'}
            strokeWidth={2.5}
            dot={{ r: 3 }}
            isAnimationActive={!reduceMotion}
          />
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}

export function IssueSeverityBarChart({ data, height = 270 }) {
  const { tickFill, gridStroke, tooltipStyle, legendClass, isDark } = useChartTheme();
  const reduceMotion = useReducedMotion();
  if (!data?.length) {
    return (
      <div className="flex h-52 items-center justify-center rounded-xl border border-dashed border-slate-300 dark:border-slate-700 text-xs text-slate-500 dark:text-slate-400">
        No issue or quarantine severity data in active dataset.
      </div>
    );
  }

  return (
    <div style={{ width: '100%', height }}>
      <ResponsiveContainer>
        <BarChart data={data} margin={{ top: 10, right: 16, left: -6, bottom: 20 }}>
          <CartesianGrid strokeDasharray="3 3" stroke={gridStroke} />
          <XAxis dataKey="severity" tick={{ fill: tickFill, fontSize: 11 }} />
          <YAxis tick={{ fill: tickFill, fontSize: 11 }} />
          <Tooltip contentStyle={tooltipStyle} />
          <Legend formatter={(value) => <span className={legendClass}>{value}</span>} />
          <Bar
            dataKey="before"
            name="Before Fix"
            fill={isDark ? '#f59e0b' : '#d97706'}
            radius={[6, 6, 0, 0]}
            isAnimationActive={!reduceMotion}
          />
          <Bar
            dataKey="after"
            name="After Fix"
            fill={isDark ? '#10b981' : '#059669'}
            radius={[6, 6, 0, 0]}
            isAnimationActive={!reduceMotion}
          />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

export function ThroughputMemoryChart({ history, height = 270 }) {
  const { tickFill, gridStroke, tooltipStyle, legendClass, isDark } = useChartTheme();
  const reduceMotion = useReducedMotion();
  if (!history?.length) {
    return (
      <div className="flex h-56 items-center justify-center rounded-xl border border-dashed border-slate-300 dark:border-slate-700 text-xs text-slate-500 dark:text-slate-400">
        Throughput and RSS timeline appears once progress snapshots are captured.
      </div>
    );
  }

  return (
    <div style={{ width: '100%', height }}>
      <ResponsiveContainer>
        <AreaChart data={history} margin={{ top: 10, right: 16, left: -6, bottom: 8 }}>
          <CartesianGrid strokeDasharray="3 3" stroke={gridStroke} />
          <XAxis dataKey="t" tick={{ fill: tickFill, fontSize: 11 }} unit="s" />
          <YAxis tick={{ fill: tickFill, fontSize: 11 }} />
          <Tooltip contentStyle={tooltipStyle} />
          <Legend formatter={(value) => <span className={legendClass}>{value}</span>} />
          <Area
            type="monotone"
            dataKey="records_per_sec"
            name="Throughput (records/s)"
            stroke={isDark ? '#22d3ee' : '#0284c7'}
            fill={isDark ? 'rgba(34,211,238,0.18)' : 'rgba(2,132,199,0.15)'}
            strokeWidth={2}
            connectNulls={false}
            isAnimationActive={!reduceMotion}
          />
          <Area
            type="monotone"
            dataKey="peak_rss_mb"
            name="Peak RSS (MB)"
            stroke={isDark ? '#a78bfa' : '#7c3aed'}
            fill={isDark ? 'rgba(167,139,250,0.18)' : 'rgba(124,58,237,0.15)'}
            strokeWidth={2}
            isAnimationActive={!reduceMotion}
          />
        </AreaChart>
      </ResponsiveContainer>
    </div>
  );
}
