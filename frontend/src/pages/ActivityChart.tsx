// «Активность за 24 часа» в кабинете: задачи по часам, столбики из трёх слоёв —
// выполнено / в работе / ошибки (синий между зелёным и красным: так их различают и при дальтонизме,
// ошибки ещё и заштрихованы). Данные — последние задачи пользователя, обновляются раз в 5 с,
// столбики плавно дорастают до новых значений.

import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import type { Job } from "../api/types";
import { TipRow, useChartTip } from "../results/panels";

const HOURS = 24;
const H = 150; // высота области столбиков
const PAD_TOP = 8;
const AXIS = 22;
const BAD = ["FAILED", "REJECTED", "TIMEOUT", "CANCELLED"];
const SERIES = [
  { key: "ok", color: "var(--chart-ok)" },
  { key: "run", color: "var(--chart-run)" },
  { key: "bad", color: "var(--chart-bad)" },
] as const;
type Key = (typeof SERIES)[number]["key"];

function useWidth() {
  const ref = useRef<HTMLDivElement>(null);
  const [w, setW] = useState(600);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setW(el.clientWidth));
    ro.observe(el);
    setW(el.clientWidth);
    return () => ro.disconnect();
  }, []);
  return { ref, w };
}

export function ActivityChart({ jobs }: { jobs: Job[] }) {
  const { t, i18n } = useTranslation();
  const { ref, w } = useWidth();
  const { box, show, hide, node } = useChartTip();

  // часовые корзины, последняя — текущий час
  const now = new Date();
  const end = new Date(now);
  end.setMinutes(0, 0, 0);
  end.setHours(end.getHours() + 1);
  const start = end.getTime() - HOURS * 3600e3;
  const bins = Array.from({ length: HOURS }, (_, i) => ({ from: start + i * 3600e3, ok: 0, run: 0, bad: 0 }));
  const recent = jobs.filter((j) => Date.parse(j.submitted_at) >= start);
  for (const j of recent) {
    const b = bins[Math.min(HOURS - 1, Math.floor((Date.parse(j.submitted_at) - start) / 3600e3))];
    b[j.status === "COMPLETED" ? "ok" : BAD.includes(j.status) ? "bad" : "run"]++;
  }
  const max = Math.max(4, ...bins.map((b) => b.ok + b.run + b.bad));
  const step = max <= 8 ? 2 : max <= 20 ? 5 : Math.ceil(max / 4 / 10) * 10;
  const top = Math.ceil(max / step) * step;
  const done = recent.filter((j) => j.status === "COMPLETED");
  const finished = recent.filter((j) => j.status === "COMPLETED" || BAD.includes(j.status));
  const runtimes = done.map((j) => j.runtime_ms).filter((x): x is number => x != null);
  const avg = runtimes.length ? runtimes.reduce((a, b) => a + b, 0) / runtimes.length / 1000 : null;

  const L = 28; // место под подписи оси
  const plotW = Math.max(100, w - L - 4);
  const slot = plotW / HOURS;
  const barW = Math.max(4, Math.min(22, slot - 4));
  const y = (v: number) => PAD_TOP + H - (v / top) * H;
  const hour = (ms: number) => new Date(ms).toLocaleTimeString(i18n.language, { hour: "2-digit", minute: "2-digit" });
  const fmt = (v: number) => v.toLocaleString(i18n.language, { maximumFractionDigits: 2 });

  return (
    <section className="panel" data-testid="activity-chart">
      <div className="panel-title">
        {t("dashboard.activity.title")}
        <span className="ml-auto flex flex-wrap items-center gap-x-3 text-xs font-normal text-muted">
          {SERIES.map((s) => (
            <span key={s.key} className="flex items-center gap-1.5">
              <svg width="10" height="10" aria-hidden>
                <rect width="10" height="10" rx="2" fill={s.color} />
                {s.key === "bad" && <path d="M-1 11 11 -1M-1 5 5 -1M5 11 11 5" stroke="var(--color-panel)" strokeWidth="1.2" />}
              </svg>
              {t(`dashboard.activity.${s.key}`)}
            </span>
          ))}
        </span>
      </div>
      <div className="flex flex-wrap gap-x-8 gap-y-2 px-3 pt-3">
        <Stat label={t("dashboard.activity.total")} value={fmt(recent.length)} />
        <Stat label={t("dashboard.activity.success")} value={finished.length ? `${fmt((100 * done.length) / finished.length)} %` : "—"} />
        <Stat label={t("dashboard.activity.avg")} value={avg == null ? "—" : `${fmt(avg)} ${t("dashboard.sec")}`} />
      </div>
      <div ref={ref} className="px-3 pb-3">
        <div ref={box} className="relative">
          <svg width={w} height={PAD_TOP + H + AXIS} role="img" aria-label={t("dashboard.activity.aria", { n: recent.length })} className="block">
            <defs>
              <pattern id="act-hatch" width="5" height="5" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
                <rect width="5" height="5" fill="var(--chart-bad)" />
                <line x1="0" y1="0" x2="0" y2="5" stroke="var(--color-panel)" strokeWidth="1.4" strokeOpacity="0.55" />
              </pattern>
            </defs>
            {Array.from({ length: top / step + 1 }, (_, i) => i * step).map((v) => (
              <g key={v}>
                <line x1={L} x2={w - 2} y1={y(v)} y2={y(v)} stroke="var(--color-line)" strokeDasharray={v ? "2 4" : undefined} />
                <text x={L - 6} y={y(v) + 3} textAnchor="end" fontSize={10} fill="var(--color-muted)" className="tabular-nums">
                  {v}
                </text>
              </g>
            ))}
            {bins.map((b, i) => {
              const x = L + i * slot + (slot - barW) / 2;
              let acc = 0;
              const total = b.ok + b.run + b.bad;
              return (
                <g
                  key={b.from}
                  onPointerMove={(e) =>
                    show(
                      e,
                      <>
                        <div className="font-semibold">
                          {hour(b.from)}–{hour(b.from + 3600e3)}
                        </div>
                        {SERIES.map((s) => (
                          <TipRow key={s.key} k={t(`dashboard.activity.${s.key}`)}>
                            {b[s.key as Key]}
                          </TipRow>
                        ))}
                      </>,
                    )
                  }
                  onPointerLeave={hide}
                >
                  <rect x={L + i * slot} y={PAD_TOP} width={slot} height={H} fill="transparent" />
                  {SERIES.map((s) => {
                    const v = b[s.key as Key];
                    if (!v) return null;
                    const y0 = y(acc);
                    acc += v;
                    const isTop = acc === total;
                    const h = Math.max(1, y0 - y(acc) - (isTop ? 0 : 2)); // 2px зазор между слоями
                    return (
                      <rect
                        key={s.key}
                        className="activity-bar"
                        x={x}
                        y={y0 - h}
                        width={barW}
                        height={h}
                        rx={isTop ? Math.min(4, barW / 2) : 0}
                        fill={s.key === "bad" ? "url(#act-hatch)" : s.color}
                      />
                    );
                  })}
                </g>
              );
            })}
            {bins.map((b, i) =>
              i % 6 === 0 || i === HOURS - 1 ? (
                <text key={b.from} x={L + i * slot + slot / 2} y={PAD_TOP + H + 15} textAnchor="middle" fontSize={10} fill="var(--color-muted)">
                  {i === HOURS - 1 ? t("dashboard.activity.now") : hour(b.from)}
                </text>
              ) : null,
            )}
          </svg>
          {node}
        </div>
      </div>
    </section>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <div className="text-xs text-muted">{label}</div>
      <div className="text-xl font-light tabular-nums">{value}</div>
    </div>
  );
}
