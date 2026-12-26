// Графики Usage Explorer: задачи по дням (столбцы с накоплением по платформам) и машинное время по платформам.
// Цвет закреплён за платформой (не за местом в рейтинге), одинаков на обоих графиках; у каждой серии есть легенда,
// при наведении — подсказка со значениями, рядом — кнопка «Таблица» (для экранного диктора и печати).
import { useState } from "react";
import { useTranslation } from "react-i18next";
import type { Backend, Job } from "../api/types";
import { platformSlug } from "../ui/platform";
import { useWidth } from "../ui/charts";

/** Категориальная палитра: 4 платформы + «другие». Светлая и тёмная тема — свои ступени. */
const SERIES = ["var(--series-1)", "var(--series-2)", "var(--series-3)", "var(--series-4)"];
const OTHER = "var(--series-other)";
const OTHER_ID = "__other";

export interface Series { id: string; label: string; color: string }

/** Топ-4 платформы по числу задач — свои цвета, остальные — «другие». Порядок цвета фиксирован по id. */
export function buildSeries(jobs: Job[], backends: Backend[] | undefined, otherLabel: string): Series[] {
  const count = new Map<string, number>();
  for (const j of jobs) count.set(j.backend_id, (count.get(j.backend_id) ?? 0) + 1);
  const top = [...count.entries()].sort((a, b) => b[1] - a[1]).slice(0, 4).map(([id]) => id).sort();
  const label = (id: string) => { const b = backends?.find((x) => x.id === id); return b ? platformSlug(b) : id; };
  const out: Series[] = top.map((id, i) => ({ id, label: label(id), color: SERIES[i] }));
  if (count.size > top.length) out.push({ id: OTHER_ID, label: otherLabel, color: OTHER });
  return out;
}

export const seriesOf = (series: Series[], backendId: string) => series.find((s) => s.id === backendId) ?? series.find((s) => s.id === OTHER_ID);

const DAYS = 14;

export function DailyJobsChart({ jobs, series }: { jobs: Job[]; series: Series[] }) {
  const { t, i18n } = useTranslation();
  const { ref, w } = useWidth(280);
  const [hover, setHover] = useState<number | null>(null);
  const [table, setTable] = useState(false);

  // дни: последние 14 по местному времени, от старых к новым
  const today = new Date(); today.setHours(0, 0, 0, 0);
  const days = Array.from({ length: DAYS }, (_, i) => new Date(today.getTime() - (DAYS - 1 - i) * 86_400_000));
  const iso = (s: string) => new Date(s.endsWith("Z") || s.includes("+") ? s : `${s}Z`);
  const grid = days.map(() => new Map<string, number>());
  for (const j of jobs) {
    const d = iso(j.submitted_at); d.setHours(0, 0, 0, 0);
    const i = Math.round((d.getTime() - days[0].getTime()) / 86_400_000);
    if (i < 0 || i >= DAYS) continue;
    const s = seriesOf(series, j.backend_id);
    if (s) grid[i].set(s.id, (grid[i].get(s.id) ?? 0) + 1);
  }
  const totals = grid.map((m) => [...m.values()].reduce((a, b) => a + b, 0));
  const max = Math.max(1, ...totals);
  const step = max <= 4 ? 1 : max <= 10 ? 2 : max <= 25 ? 5 : Math.ceil(max / 5 / 10) * 10;
  const top = Math.ceil(max / step) * step;
  const H = 220, padL = 32, padB = 26, padT = 8;
  const plotW = w - padL - 8, plotH = H - padB - padT;
  const bw = plotW / DAYS;
  const barW = Math.min(28, bw * 0.62);
  const y = (v: number) => padT + plotH - (v / top) * plotH;
  const fmtDay = (d: Date) => d.toLocaleDateString(i18n.language === "en" ? "en-GB" : "ru-RU", { day: "2-digit", month: "2-digit" });

  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center gap-x-4 gap-y-1">
        <ul className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted" aria-label={t("usage.legend")}>
          {series.map((s) => (
            <li key={s.id} className="flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-[var(--radius-control)]" style={{ background: s.color }} aria-hidden /><span className="font-mono">{s.label}</span></li>
          ))}
        </ul>
        <button type="button" className="ml-auto text-xs font-medium text-accent-ink hover:underline" aria-pressed={table} onClick={() => setTable(!table)}>
          {table ? t("usage.showChart") : t("usage.showTable")}
        </button>
      </div>
      {table ? (
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead><tr className="border-b border-line text-left text-muted"><th className="py-1.5 pr-3 font-medium">{t("usage.day")}</th>{series.map((s) => <th key={s.id} className="py-1.5 pr-3 text-right font-mono font-medium">{s.label}</th>)}<th className="py-1.5 text-right font-medium">{t("usage.total")}</th></tr></thead>
            <tbody>{days.map((d, i) => (
              <tr key={i} className="border-b border-line last:border-0"><td className="py-1.5 pr-3">{fmtDay(d)}</td>{series.map((s) => <td key={s.id} className="py-1.5 pr-3 text-right tabular-nums">{grid[i].get(s.id) ?? 0}</td>)}<td className="py-1.5 text-right font-medium tabular-nums">{totals[i]}</td></tr>
            ))}</tbody>
          </table>
        </div>
      ) : (
        <div ref={ref} className="relative">
          <svg width={w} height={H} role="img" aria-label={t("usage.dailyAria", { total: totals.reduce((a, b) => a + b, 0) })}>
            {Array.from({ length: top / step + 1 }, (_, k) => k * step).map((v) => (
              <g key={v}>
                <line x1={padL} x2={w - 8} y1={y(v)} y2={y(v)} stroke="var(--color-line)" strokeWidth={1} />
                <text x={padL - 6} y={y(v) + 3} textAnchor="end" fontSize={10} fill="var(--color-muted)">{v}</text>
              </g>
            ))}
            {days.map((d, i) => {
              const cx = padL + bw * i + bw / 2;
              let acc = 0;
              return (
                <g key={i}>
                  {hover === i && <rect x={padL + bw * i} y={padT} width={bw} height={plotH} fill="var(--color-sunken)" />}
                  {series.map((s) => {
                    const v = grid[i].get(s.id) ?? 0;
                    if (!v) return null;
                    const y1 = y(acc + v), h = y(acc) - y1;
                    acc += v;
                    // 2px просвет цвета фона между сегментами
                    return <rect key={s.id} x={cx - barW / 2} y={y1} width={barW} height={Math.max(1, h - 2)} fill={s.color} rx={2} />;
                  })}
                  {(i % 2 === (DAYS - 1) % 2 || w > 700) && <text x={cx} y={H - 8} textAnchor="middle" fontSize={10} fill="var(--color-muted)">{fmtDay(d)}</text>}
                  {/* зона наведения шире столбца */}
                  <rect x={padL + bw * i} y={padT} width={bw} height={plotH} fill="transparent" onMouseEnter={() => setHover(i)} onMouseLeave={() => setHover(null)} />
                </g>
              );
            })}
          </svg>
          {hover !== null && (
            <div className="pointer-events-none absolute z-10 min-w-40 rounded-[var(--radius-control)] border border-line bg-panel p-2.5 text-xs shadow-[var(--shadow-pop)]"
              style={{ left: Math.min(w - 170, Math.max(0, padL + bw * hover + bw / 2 - 80)), top: 0 }}>
              <p className="mb-1 font-medium text-ink">{fmtDay(days[hover])}, {t("usage.total")}: {totals[hover]}</p>
              {series.filter((s) => grid[hover].get(s.id)).map((s) => (
                <p key={s.id} className="flex items-center justify-between gap-3 text-muted">
                  <span className="flex items-center gap-1.5"><span className="h-2 w-2 rounded-[var(--radius-control)]" style={{ background: s.color }} aria-hidden /><span className="font-mono">{s.label}</span></span>
                  <span className="tabular-nums text-ink">{grid[hover].get(s.id)}</span>
                </p>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
