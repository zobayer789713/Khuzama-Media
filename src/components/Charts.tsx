import React, { useState } from 'react';
import { formatCurrency, formatNumber } from '../lib/format';

export interface BarDatum {
  label: string;
  primary: number;
  secondary?: number;
}

export const SpendingBarChart: React.FC<{
  data: BarDatum[];
  primaryLabel?: string;
  secondaryLabel?: string;
  height?: number;
}> = ({ data, primaryLabel = 'Spent', secondaryLabel = 'Limit', height = 220 }) => {
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  if (data.length === 0) {
    return (
      <div className="flex h-48 items-center justify-center rounded-xl border border-dashed border-slate-200 dark:border-slate-700 bg-slate-50/60 dark:bg-slate-800/40 text-sm text-slate-500 dark:text-slate-400">
        No spending data available yet
      </div>
    );
  }

  const maxVal = Math.max(
    10,
    ...data.map((d) => Math.max(d.primary || 0, d.secondary || 0))
  );
  const w = 640;
  const padL = 52;
  const padR = 16;
  const padT = 18;
  const padB = 34;
  const plotW = w - padL - padR;
  const plotH = height - padT - padB;
  const groupW = plotW / data.length;
  const barW = Math.min(28, Math.max(10, groupW * (data[0].secondary !== undefined ? 0.28 : 0.48)));

  return (
    <div className="relative w-full">
      <svg
        viewBox={`0 0 ${w} ${height}`}
        className="w-full h-auto overflow-visible"
        role="img"
        aria-label="Spending comparison bar chart"
      >
        <defs>
          <linearGradient id="barBlueGrad" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#3B82F6" />
            <stop offset="100%" stopColor="#1877F2" />
          </linearGradient>
        </defs>

        {[0, 0.25, 0.5, 0.75, 1].map((ratio, idx) => {
          const y = padT + plotH * (1 - ratio);
          const val = maxVal * ratio;
          return (
            <g key={idx}>
              <line
                x1={padL}
                x2={w - padR}
                y1={y}
                y2={y}
                className="stroke-slate-200 dark:stroke-slate-800"
                strokeDasharray="3 3"
              />
              <text
                x={padL - 8}
                y={y + 4}
                textAnchor="end"
                className="fill-slate-400 dark:fill-slate-500 text-[10px] font-mono tabular-nums"
              >
                ${val >= 1000 ? `${(val / 1000).toFixed(1)}k` : Math.round(val)}
              </text>
            </g>
          );
        })}

        {data.map((d, i) => {
          const cx = padL + groupW * i + groupW / 2;
          const h1 = (d.primary / maxVal) * plotH;
          const hasSec = d.secondary !== undefined;
          const h2 = hasSec ? ((d.secondary || 0) / maxVal) * plotH : 0;
          const isHovered = hoverIdx === i;

          return (
            <g
              key={d.label + i}
              onMouseEnter={() => setHoverIdx(i)}
              onMouseLeave={() => setHoverIdx(null)}
              className="cursor-pointer"
            >
              {isHovered && (
                <rect
                  x={padL + groupW * i + 2}
                  y={padT}
                  width={Math.max(12, groupW - 4)}
                  height={plotH}
                  rx={6}
                  className="fill-blue-50 dark:fill-slate-800/70"
                />
              )}
              {hasSec ? (
                <>
                  <rect
                    x={cx - barW - 2}
                    y={padT + plotH - h2}
                    width={barW}
                    height={Math.max(2, h2)}
                    rx={4}
                    className="fill-slate-300 dark:fill-slate-700"
                  />
                  <rect
                    x={cx + 2}
                    y={padT + plotH - h1}
                    width={barW}
                    height={Math.max(2, h1)}
                    rx={4}
                    fill="url(#barBlueGrad)"
                  />
                </>
              ) : (
                <rect
                  x={cx - barW / 2}
                  y={padT + plotH - h1}
                  width={barW}
                  height={Math.max(2, h1)}
                  rx={4}
                  fill="url(#barBlueGrad)"
                />
              )}
              <text
                x={cx}
                y={height - 10}
                textAnchor="middle"
                className="fill-slate-500 dark:fill-slate-400 text-[10px]"
              >
                {d.label.length > 10 ? `${d.label.slice(0, 9)}…` : d.label}
              </text>
            </g>
          );
        })}
      </svg>

      {hoverIdx !== null && data[hoverIdx] && (
        <div className="mt-2 flex flex-wrap items-center justify-between gap-2 rounded-xl bg-slate-900 dark:bg-slate-800 border border-slate-800 dark:border-slate-700 px-3.5 py-2 text-xs text-white">
          <span className="font-semibold">{data[hoverIdx].label}</span>
          <div className="flex items-center gap-4 tabular-nums font-mono">
            <span className="text-blue-300">
              {primaryLabel}: {formatCurrency(data[hoverIdx].primary)}
            </span>
            {data[hoverIdx].secondary !== undefined && (
              <span className="text-slate-300">
                {secondaryLabel}: {formatCurrency(data[hoverIdx].secondary || 0)}
              </span>
            )}
          </div>
        </div>
      )}
    </div>
  );
};

export interface TrendDatum {
  label: string;
  primary: number;
  secondary?: number;
}

export const TrendAreaChart: React.FC<{
  data: TrendDatum[];
  primaryLabel?: string;
  secondaryLabel?: string;
  isCurrency?: boolean;
  height?: number;
  accentColor?: string;
}> = ({
  data,
  primaryLabel = 'Amount',
  secondaryLabel = 'Results',
  isCurrency = true,
  height = 210,
  accentColor = '#2563EB',
}) => {
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  if (data.length === 0) {
    return (
      <div className="flex h-48 items-center justify-center rounded-xl border border-dashed border-slate-200 dark:border-slate-700 bg-slate-50/60 dark:bg-slate-800/40 text-sm text-slate-500 dark:text-slate-400">
        No trend history recorded yet
      </div>
    );
  }

  const maxVal = Math.max(10, ...data.map((d) => d.primary || 0));
  const w = 640;
  const padL = 52;
  const padR = 16;
  const padT = 18;
  const padB = 34;
  const plotW = w - padL - padR;
  const plotH = height - padT - padB;

  const points = data.map((d, i) => {
    const x = data.length === 1 ? padL + plotW / 2 : padL + (i / (data.length - 1)) * plotW;
    const y = padT + plotH - (d.primary / maxVal) * plotH;
    return { x, y, ...d };
  });

  const linePath = points.map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join(' ');
  const areaPath =
    points.length > 1
      ? `${linePath} L ${points[points.length - 1].x.toFixed(1)} ${(padT + plotH).toFixed(1)} L ${points[0].x.toFixed(1)} ${(padT + plotH).toFixed(1)} Z`
      : '';

  const gradId = `areaGrad_${accentColor.replace('#', '')}`;

  return (
    <div className="relative w-full">
      <svg
        viewBox={`0 0 ${w} ${height}`}
        className="w-full h-auto overflow-visible"
        role="img"
        aria-label="Performance trend chart"
      >
        <defs>
          <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={accentColor} stopOpacity="0.28" />
            <stop offset="100%" stopColor={accentColor} stopOpacity="0.01" />
          </linearGradient>
        </defs>

        {[0, 0.25, 0.5, 0.75, 1].map((ratio, idx) => {
          const y = padT + plotH * (1 - ratio);
          const val = maxVal * ratio;
          return (
            <g key={idx}>
              <line
                x1={padL}
                x2={w - padR}
                y1={y}
                y2={y}
                className="stroke-slate-200 dark:stroke-slate-800"
                strokeDasharray="3 3"
              />
              <text
                x={padL - 8}
                y={y + 4}
                textAnchor="end"
                className="fill-slate-400 dark:fill-slate-500 text-[10px] font-mono tabular-nums"
              >
                {isCurrency ? `$${val >= 1000 ? `${(val / 1000).toFixed(1)}k` : Math.round(val)}` : formatNumber(val)}
              </text>
            </g>
          );
        })}

        {areaPath && <path d={areaPath} fill={`url(#${gradId})`} />}
        {points.length > 1 && (
          <path d={linePath} fill="none" stroke={accentColor} strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />
        )}

        {points.map((p, i) => {
          const showLabel = data.length <= 8 || i === 0 || i === data.length - 1 || i % Math.ceil(data.length / 6) === 0;
          return (
            <g
              key={p.label + i}
              onMouseEnter={() => setHoverIdx(i)}
              onMouseLeave={() => setHoverIdx(null)}
              className="cursor-pointer"
            >
              <circle cx={p.x} cy={p.y} r={14} fill="transparent" />
              <circle
                cx={p.x}
                cy={p.y}
                r={hoverIdx === i ? 5 : 3.5}
                className="fill-white dark:fill-slate-900"
                stroke={accentColor}
                strokeWidth="2.5"
              />
              {showLabel && (
                <text x={p.x} y={height - 10} textAnchor="middle" className="fill-slate-500 dark:fill-slate-400 text-[10px]">
                  {p.label}
                </text>
              )}
            </g>
          );
        })}
      </svg>

      {hoverIdx !== null && data[hoverIdx] && (
        <div className="mt-2 flex flex-wrap items-center justify-between gap-2 rounded-xl bg-slate-900 dark:bg-slate-800 border border-slate-800 dark:border-slate-700 px-3.5 py-2 text-xs text-white">
          <span className="font-semibold">{data[hoverIdx].label}</span>
          <div className="flex items-center gap-4 tabular-nums font-mono">
            <span className="text-blue-300">
              {primaryLabel}:{' '}
              {isCurrency ? formatCurrency(data[hoverIdx].primary) : formatNumber(data[hoverIdx].primary)}
            </span>
            {data[hoverIdx].secondary !== undefined && (
              <span className="text-slate-300">
                {secondaryLabel}: {formatNumber(data[hoverIdx].secondary || 0)}
              </span>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
