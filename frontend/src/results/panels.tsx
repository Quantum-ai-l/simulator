// Панели экрана результата (по образцу IBM Quantum Composer): в заголовке — выбор вида,
// кнопка «i» с пояснением и свои действия; всплывающая подсказка над столбцами графиков.

import { useRef, useState, type ReactNode, type PointerEvent } from "react";
import { useTranslation } from "react-i18next";
import { fmtPhase, phaseColor } from "./QSphere";

export type PanelView = "counts" | "amplitudes" | "svTable" | "qsphere" | "bloch";

export function ResultPanel({
  view,
  views,
  onView,
  hint,
  actions,
  footer,
  children,
}: {
  view: PanelView;
  views: PanelView[];
  onView: (v: PanelView) => void;
  hint: string;
  actions?: ReactNode;
  footer?: ReactNode;
  children: ReactNode;
}) {
  const { t } = useTranslation();
  const [info, setInfo] = useState(false);
  return (
    <section className="flex min-w-0 flex-col rounded-[var(--radius-control)] border border-line bg-panel" data-testid={`panel-${view}`}>
      <header className="flex items-center gap-1 border-b border-line px-3 py-1.5">
        <select
          value={view}
          onChange={(e) => onView(e.target.value as PanelView)}
          aria-label={t("results.panelView")}
          className="min-w-0 cursor-pointer truncate rounded-[var(--radius-control)] border-0 bg-transparent py-1 pr-6 text-sm font-medium hover:bg-sunken"
        >
          {views.map((v) => (
            <option key={v} value={v}>
              {t(`results.view.${v}`)}
            </option>
          ))}
        </select>
        <div className="ml-auto flex items-center gap-1">
          {actions}
          <button
            type="button"
            onClick={() => setInfo(!info)}
            aria-expanded={info}
            aria-label={t("results.panelInfo")}
            title={t("results.panelInfo")}
            className={`flex h-7 w-7 items-center justify-center rounded-[var(--radius-control)] text-xs font-semibold hover:bg-sunken ${info ? "bg-accent-soft text-accent-ink" : "text-muted"}`}
          >
            <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden>
              <circle cx="8" cy="8" r="7" fill="none" stroke="currentColor" strokeWidth="1.3" />
              <circle cx="8" cy="4.8" r="0.9" fill="currentColor" />
              <path d="M8 7v4.5" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
            </svg>
          </button>
        </div>
      </header>
      {info && <p className="border-b border-line bg-sunken px-3 py-2 text-xs text-muted">{hint}</p>}
      <div className="min-w-0 flex-1 p-3">{children}</div>
      {footer && <div className="px-3 pb-3">{footer}</div>}
    </section>
  );
}

export function IconButton({ label, onClick, children }: { label: string; onClick: () => void; children: ReactNode }) {
  return (
    <button type="button" onClick={onClick} aria-label={label} title={label} className="flex h-7 w-7 items-center justify-center rounded-[var(--radius-control)] text-muted hover:bg-sunken hover:text-ink">
      {children}
    </button>
  );
}

export const ResetIcon = () => (
  <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round">
    <path d="M3.5 6.5A5 5 0 1 1 3 9" />
    <path d="M3 3v3.5h3.5" />
  </svg>
);

/** Всплывающая подсказка над графиком: координаты считаются от контейнера с position: relative. */
export function useChartTip() {
  const box = useRef<HTMLDivElement>(null);
  const [tip, setTip] = useState<{ x: number; y: number; body: ReactNode } | null>(null);
  const show = (e: PointerEvent<Element>, body: ReactNode) => {
    const r = box.current?.getBoundingClientRect();
    if (!r) return;
    setTip({ x: e.clientX - r.left, y: e.clientY - r.top, body });
  };
  const hide = () => setTip(null);
  const node = tip && (
    <div
      role="tooltip"
      className="pointer-events-none absolute z-20 min-w-[150px] rounded-[var(--radius-control)] bg-ink px-3 py-2 text-xs text-panel shadow-[var(--shadow-pop)]"
      style={{ left: tip.x + 14, top: Math.max(0, tip.y - 20), transform: tip.x > (box.current?.clientWidth ?? 0) - 190 ? "translateX(calc(-100% - 28px))" : undefined }}
    >
      {tip.body}
    </div>
  );
  return { box, show, hide, node };
}

export function TipRow({ k, children }: { k: string; children: ReactNode }) {
  return (
    <div className="mt-1 flex items-center gap-1.5">
      <span className="opacity-70">{k}:</span>
      <span className="font-semibold">{children}</span>
    </div>
  );
}


/** Вектор состояния столбцами: высота — |a|, цвет — фаза (как Statevector в IBM Composer). */
export function StatevectorChart({ sv }: { sv: [number, number][] }) {
  const { t } = useTranslation();
  const { box, show, hide, node } = useChartTip();
  const n = Math.round(Math.log2(sv.length));
  let rows = sv.map(([re, im], i) => ({ i, label: i.toString(2).padStart(n, "0"), amp: Math.hypot(re, im), phase: (Math.atan2(im, re) + 2 * Math.PI) % (2 * Math.PI) }));
  // до 5 кубитов — все 2^n состояний; больше — только ненулевые, не больше 64 самых крупных
  if (n > 5)
    rows = rows
      .filter((r) => r.amp > 1e-5)
      .sort((a, b) => b.amp - a.amp)
      .slice(0, 64)
      .sort((a, b) => a.i - b.i);
  const peak = Math.max(...rows.map((r) => r.amp), 0.01);
  const max = Math.min(1, Math.ceil(peak * 5) / 5);
  const H = 170;
  const L = 48;
  const barW = Math.max(6, Math.min(40, 520 / rows.length - 4));
  const step = barW + 4;
  const W = L + rows.length * step + 8;
  const ticks = [0, 0.25, 0.5, 0.75, 1].map((f) => f * max);
  const everyLabel = rows.length <= 32;

  return (
    <div ref={box} className="relative" onPointerLeave={hide}>
      <div className="overflow-x-auto">
      <svg width={W} height={H + 64} className="block" role="img" aria-label={t("results.view.amplitudes")}>
        <text x={10} y={14 + H / 2} fontSize={10} fill="var(--color-muted)" textAnchor="middle" transform={`rotate(-90 10 ${14 + H / 2})`}>
          {t("results.amplitude")}
        </text>
        {ticks.map((v) => {
          const y = 12 + H * (1 - v / max);
          return (
            <g key={v}>
              <line x1={L - 4} x2={W} y1={y} y2={y} stroke="var(--color-line)" />
              <text x={L - 8} y={y + 3} textAnchor="end" fontSize={9} fill="var(--color-muted)">
                {v.toFixed(2).replace(/0$/, "")}
              </text>
            </g>
          );
        })}
        {rows.map((r, k) => {
          const x = L + k * step + 2;
          const h = (r.amp / max) * H;
          const body = (
            <>
              <div className="text-sm font-semibold">
                {t("results.tipState")} {r.label}
              </div>
              <TipRow k={t("results.amplitude")}>{r.amp.toFixed(4).replace(/\.?0+$/, "")}</TipRow>
              <TipRow k={t("results.probability")}>{(r.amp * r.amp * 100).toFixed(2)} %</TipRow>
              {r.amp > 1e-9 && (
                <TipRow k={t("results.phaseAngle")}>
                  {fmtPhase(r.phase)} <span className="ml-1 inline-block h-2.5 w-2.5 rounded-full align-middle" style={{ background: phaseColor(r.phase) }} />
                </TipRow>
              )}
            </>
          );
          return (
            <g key={r.i} onPointerEnter={(e) => show(e, body)} onPointerMove={(e) => show(e, body)} data-state={r.label}>
              {/* невидимая колонна на всю высоту: подсказка ловится и над низким столбцом */}
              <rect x={x - 2} y={12} width={step} height={H} fill="transparent" />
              {h > 0 && <rect x={x} y={12 + H - h} width={barW} height={h} rx={1.5} fill={phaseColor(r.phase)} />}
              {(everyLabel || r.amp > 1e-5) && (
                <text x={x + barW / 2} y={H + 24} fontSize={9} fontFamily="var(--font-mono)" fill="var(--color-muted)" textAnchor="end" transform={`rotate(-60 ${x + barW / 2} ${H + 24})`}>
                  {r.label}
                </text>
              )}
            </g>
          );
        })}
        <line x1={L} x2={W} y1={12 + H} y2={12 + H} stroke="var(--color-muted)" />
      </svg>
      </div>
      {node}
    </div>
  );
}
