import { useState } from 'react';
import { GradeRecord } from '../types';
import { useTranslation } from '../i18n/LanguageContext';

interface ProgressLineChartProps {
  grades: GradeRecord[];
}

export function ProgressLineChart({ grades }: ProgressLineChartProps) {
  const { t } = useTranslation();
  const sorted = [...grades].sort((a, b) => a.date.localeCompare(b.date));
  const [activeIdx, setActiveIdx] = useState<number | null>(
    sorted.length > 0 ? sorted.length - 1 : null
  );

  if (sorted.length === 0) {
    return (
      <div className="py-12 text-center text-sm text-slate-500 dark:text-slate-400">
        {t.reports.noProgressData}
      </div>
    );
  }

  const width = 640;
  const height = 240;
  const padLeft = 40;
  const padRight = 24;
  const padTop = 20;
  const padBottom = 38;
  const plotW = width - padLeft - padRight;
  const plotH = height - padTop - padBottom;

  const points = sorted.map((g, idx) => {
    const x =
      sorted.length === 1
        ? padLeft + plotW / 2
        : padLeft + (idx / (sorted.length - 1)) * plotW;
    const y = padTop + plotH - (Math.min(100, Math.max(0, g.score)) / 100) * plotH;
    return { x, y, grade: g };
  });

  const polylinePoints = points.map((p) => `${p.x},${p.y}`).join(' ');
  const areaPath =
    points.length > 0
      ? `M ${points[0].x},${padTop + plotH} ` +
        points.map((p) => `L ${p.x},${p.y}`).join(' ') +
        ` L ${points[points.length - 1].x},${padTop + plotH} Z`
      : '';

  const selectedPoint =
    activeIdx !== null && points[activeIdx]
      ? points[activeIdx]
      : points[points.length - 1];

  const yTicks = [0, 25, 50, 75, 100];

  return (
    <div className="space-y-4">
      <div className="w-full overflow-x-auto">
        <svg
          viewBox={`0 0 ${width} ${height}`}
          className="w-full min-w-[360px] h-auto select-none"
          role="img"
          aria-label={t.reports.progressChartTitle}
        >
          <defs>
            <linearGradient id="caProgressFill" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#0943FF" stopOpacity="0.22" />
              <stop offset="100%" stopColor="#0943FF" stopOpacity="0.01" />
            </linearGradient>
          </defs>

          {yTicks.map((tick) => {
            const y = padTop + plotH - (tick / 100) * plotH;
            return (
              <g key={tick}>
                <line
                  x1={padLeft}
                  y1={y}
                  x2={width - padRight}
                  y2={y}
                  className="stroke-slate-200 dark:stroke-slate-800"
                  strokeDasharray={tick === 0 ? undefined : '4 4'}
                  strokeWidth={1}
                />
                <text
                  x={padLeft - 8}
                  y={y + 4}
                  textAnchor="end"
                  className="fill-slate-400 dark:fill-slate-500 text-[11px] font-mono"
                >
                  {tick}
                </text>
              </g>
            );
          })}

          {points.length > 1 && <path d={areaPath} fill="url(#caProgressFill)" />}

          {points.length > 1 && (
            <polyline
              fill="none"
              stroke="#0943FF"
              strokeWidth={2.5}
              strokeLinecap="round"
              strokeLinejoin="round"
              points={polylinePoints}
            />
          )}

          {points.map((p, idx) => {
            const isSelected = selectedPoint.grade.id === p.grade.id;
            const shortDate = p.grade.date.slice(5);
            return (
              <g
                key={p.grade.id}
                className="cursor-pointer"
                onClick={() => setActiveIdx(idx)}
                onMouseEnter={() => setActiveIdx(idx)}
              >
                <circle cx={p.x} cy={p.y} r={14} fill="transparent" />
                <circle
                  cx={p.x}
                  cy={p.y}
                  r={isSelected ? 6 : 4.5}
                  className={
                    isSelected
                      ? 'fill-[#0132AB] dark:fill-[#60A5FA] stroke-white dark:stroke-[#0F172A]'
                      : 'fill-[#0943FF] dark:fill-[#3B82F6] stroke-white dark:stroke-[#0F172A]'
                  }
                  strokeWidth={2}
                />
                <text
                  x={p.x}
                  y={height - 12}
                  textAnchor="middle"
                  className="fill-slate-500 dark:fill-slate-400 text-[11px] font-mono"
                >
                  {shortDate}
                </text>
              </g>
            );
          })}
        </svg>
      </div>

      {selectedPoint && (
        <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/40 text-xs">
          <div className="flex items-center gap-2.5">
            <span className="font-mono-tabular font-semibold text-slate-800 dark:text-slate-200">
              {selectedPoint.grade.date}
            </span>
            <span className="text-slate-400" aria-hidden="true">·</span>
            <span className="font-mono-tabular font-bold text-[#0943FF] dark:text-[#60A5FA]">
              {selectedPoint.grade.score} / 100
            </span>
          </div>
          <span className="text-slate-600 dark:text-slate-400 truncate max-w-full">
            {selectedPoint.grade.comment || t.reports.noComment}
          </span>
        </div>
      )}
    </div>
  );
}
