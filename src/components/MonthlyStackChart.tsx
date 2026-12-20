"use client";

import { useMemo, useRef } from "react";
import { formatMoney } from "@/lib/format";

export interface ChartSeries {
  id: string;
  name: string;
  color: string;
}

export interface MonthStack {
  /** YYYY-MM */
  month: string;
  /** Label for axis, e.g. Jan 26 */
  label: string;
  /** seriesId → amount (income positive; net spend may be negative) */
  values: Record<string, number>;
}

interface MonthlyStackChartProps {
  title: string;
  subtitle?: string;
  months: MonthStack[];
  series: ChartSeries[];
  /** Series ids currently visible in the stack. */
  enabled: Set<string>;
  onToggle: (seriesId: string) => void;
  onIsolate: (seriesId: string) => void;
  onShowAll: () => void;
  /** When true, stack uses Math.max(0, value); negatives are omitted from height. */
  stackPositiveOnly?: boolean;
  emptyLabel?: string;
}

function formatMonthShort(key: string): string {
  const [y, m] = key.split("-").map(Number);
  const d = new Date(y, (m ?? 1) - 1, 1);
  return d.toLocaleDateString("en-CA", { month: "short", year: "2-digit" });
}

export function monthAxisLabel(key: string): string {
  return formatMonthShort(key);
}

export function MonthlyStackChart({
  title,
  subtitle,
  months,
  series,
  enabled,
  onToggle,
  onIsolate,
  onShowAll,
  stackPositiveOnly = true,
  emptyLabel = "No data yet",
}: MonthlyStackChartProps) {
  const lastClick = useRef<{ id: string; at: number } | null>(null);

  const { maxTotal, bars } = useMemo(() => {
    let maxTotal = 0;
    const bars = months.map((m) => {
      const segments: { id: string; name: string; color: string; value: number }[] =
        [];
      let total = 0;
      for (const s of series) {
        if (!enabled.has(s.id)) continue;
        const raw = m.values[s.id] ?? 0;
        const value = stackPositiveOnly ? Math.max(0, raw) : raw;
        if (value === 0) continue;
        segments.push({
          id: s.id,
          name: s.name,
          color: s.color,
          value,
        });
        total += value;
      }
      maxTotal = Math.max(maxTotal, total);
      return { ...m, segments, total };
    });
    return { maxTotal: maxTotal || 1, bars };
  }, [months, series, enabled, stackPositiveOnly]);

  function handleLegendClick(seriesId: string) {
    const now = Date.now();
    const prev = lastClick.current;
    if (prev && prev.id === seriesId && now - prev.at < 400) {
      lastClick.current = null;
      onIsolate(seriesId);
      return;
    }
    lastClick.current = { id: seriesId, at: now };
    onToggle(seriesId);
  }

  const allEnabled = series.length > 0 && series.every((s) => enabled.has(s.id));
  const chartHeight = 220;

  return (
    <section className="surface rounded-2xl p-5 sm:p-6">
      <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="font-display text-xl text-navy">{title}</h2>
          {subtitle && (
            <p className="mt-1 text-sm text-ink-muted">{subtitle}</p>
          )}
        </div>
        {!allEnabled && series.length > 0 && (
          <button
            type="button"
            className="btn btn-ghost !py-1.5 text-xs"
            onClick={onShowAll}
          >
            Show all
          </button>
        )}
      </div>

      {months.length === 0 || series.length === 0 ? (
        <p className="py-10 text-center text-ink-muted">{emptyLabel}</p>
      ) : (
        <>
          <div className="overflow-x-auto pb-2">
            <div
              className="flex items-end gap-2"
              style={{
                minWidth: Math.max(months.length * 44, 280),
                height: chartHeight,
              }}
            >
              {bars.map((bar) => (
                <div
                  key={bar.month}
                  className="flex min-w-[2.25rem] flex-1 flex-col items-center justify-end gap-1"
                  style={{ height: chartHeight }}
                  title={`${bar.label}: ${formatMoney(bar.total)}`}
                >
                  <span className="text-[10px] tabular-nums text-ink-muted">
                    {bar.total > 0 ? formatMoney(bar.total) : ""}
                  </span>
                  <div
                    className="flex w-full max-w-[2.75rem] flex-col justify-end overflow-hidden rounded-t-md bg-paper-deep/80"
                    style={{
                      height: `${Math.max(4, (bar.total / maxTotal) * (chartHeight - 48))}px`,
                    }}
                  >
                    {/* Stack from bottom: reverse so first series is at base */}
                    <div className="flex h-full w-full flex-col-reverse">
                      {bar.segments.map((seg) => (
                        <div
                          key={seg.id}
                          className="w-full transition-opacity"
                          style={{
                            height: `${(seg.value / bar.total) * 100}%`,
                            background: seg.color,
                            minHeight: seg.value > 0 ? 2 : 0,
                          }}
                          title={`${seg.name}: ${formatMoney(seg.value)}`}
                        />
                      ))}
                    </div>
                  </div>
                  <span className="text-[10px] font-medium text-ink-muted">
                    {bar.label}
                  </span>
                </div>
              ))}
            </div>
          </div>

          <ul className="mt-5 flex flex-wrap gap-2">
            {series.map((s) => {
              const on = enabled.has(s.id);
              return (
                <li key={s.id}>
                  <button
                    type="button"
                    onClick={() => handleLegendClick(s.id)}
                    className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-semibold transition ${
                      on
                        ? "border-line bg-white text-ink"
                        : "border-transparent bg-paper-deep/60 text-ink-muted line-through opacity-60"
                    }`}
                    title="Click to toggle · double-click to show only this"
                  >
                    <span
                      className="h-2.5 w-2.5 shrink-0 rounded-full"
                      style={{
                        background: on ? s.color : "#9ca3af",
                      }}
                    />
                    {s.name}
                  </button>
                </li>
              );
            })}
          </ul>
          <p className="mt-3 text-xs text-ink-muted">
            Click a category to include/exclude · double-click to isolate
          </p>
        </>
      )}
    </section>
  );
}
