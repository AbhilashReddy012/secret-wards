import React, { useEffect, useState } from 'react';
import { useReducedMotion } from 'framer-motion';

export default function AnimatedCounter({
  value,
  decimals = 0,
  suffix = '',
  prefix = '',
  durationMs = 750,
  fallback = 'Not available'
}) {
  const shouldReduceMotion = useReducedMotion();
  const isFiniteVal = typeof value === 'number' && Number.isFinite(value);
  const [display, setDisplay] = useState(isFiniteVal ? (shouldReduceMotion ? value : 0) : null);

  useEffect(() => {
    if (!isFiniteVal) {
      setDisplay(null);
      return undefined;
    }
    if (shouldReduceMotion) {
      setDisplay(value);
      return undefined;
    }

    let frameId;
    const startTime = performance.now();
    const startVal = 0;

    const tick = (now) => {
      const elapsed = now - startTime;
      const progress = Math.min(elapsed / durationMs, 1);
      // Cubic ease-out
      const eased = 1 - Math.pow(1 - progress, 3);
      const current = startVal + (value - startVal) * eased;
      setDisplay(current);
      if (progress < 1) {
        frameId = requestAnimationFrame(tick);
      } else {
        setDisplay(value);
      }
    };

    frameId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frameId);
  }, [value, isFiniteVal, shouldReduceMotion, durationMs]);

  if (!isFiniteVal || display === null) {
    return <span className="text-slate-400 dark:text-slate-500 text-lg font-medium">{fallback}</span>;
  }

  const formatted =
    decimals > 0
      ? Number(display).toFixed(decimals)
      : Math.round(display).toLocaleString();

  return (
    <span className="tabular-nums">
      {prefix}
      {formatted}
      {suffix}
    </span>
  );
}
