// Небольшие SVG-графики без библиотек: гистограмма, точечная диаграмма, тепловая карта, линии, столбики.
// Цвета — токены --series-* (цвет закреплён за группой, а не за местом), сетка и подписи — приглушённые.
import { useEffect, useRef, useState, type ReactNode } from "react";

export const SERIES = ["var(--series-1)", "var(--series-2)", "var(--series-3)", "var(--series-4)"];
export const OTHER = "var(--series-other)";

export function useWidth(min = 260) {
  const ref = useRef<HTMLDivElement>(null);
  const [w, setW] = useState(560);
  useEffect(() => {
    if (!ref.current) return;
    const ro = new ResizeObserver(([e]) => setW(Math.max(min, Math.floor(e.contentRect.width))));
    ro.observe(ref.current);
    return () => ro.disconnect();
  }, [min]);
  return { ref, w };
}

export const fmtNum = (v: number | null | undefined, digits = 3) => {
  if (v == null || Number.isNaN(v)) return "—";
  const a = Math.abs(v);
  if (a !== 0 && (a >= 1e5 || a < 1e-3)) return v.toExponential(2);
  return Number(v.toFixed(digits)).toLocaleString(undefined, { maximumFractionDigits: digits });
};

export function ticks(min: number, max: number, n = 4): number[] {
  if (!Number.isFinite(min) || !Number.isFinite(max)) return [];
  if (min === max) return [min];
  const raw = (max - min) / n;
  const p = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * p).find((s) => s >= raw) ?? raw;
  const out: number[] = [];
  for (let v = Math.ceil(min / step) * step; v <= max + step * 1e-9; v += step) out.push(Number(v.toPrecision(10)));
  return out;
}

function Tooltip({ x, y, w, children }: { x: number; y: number; w: number; children: ReactNode }) {
  return (
    <div className="pointer-events-none absolute z-10 max-w-56 rounded-[var(--radius-control)] border border-line bg-panel px-2.5 py-1.5 text-xs shadow-[var(--shadow-pop)]"
      style={{ left: Math.min(w - 160, Math.max(0, x - 70)), top: Math.max(0, y - 44) }}>{children}</div>
  );
}

/** Гистограмма по готовым корзинам (edges длиной counts+1). */
export function Histogram({ counts, edges, height = 120, label }: { counts: number[]; edges: number[]; height?: number; label: string }) {
  const { ref, w } = useWidth(160);
  const [hover, setHover] = useState<number | null>(null);
  const max = Math.max(1, ...counts);
  const padB = 16, bw = w / counts.length;
  return (
    <div ref={ref} className="relative">
      <svg width={w} height={height} role="img" aria-label={label}>
        {counts.map((c, i) => {
          const h = (c / max) * (height - padB - 4);
          return (
            <g key={i} onMouseEnter={() => setHover(i)} onMouseLeave={() => setHover(null)}>
              <rect x={i * bw} y={0} width={bw} height={height - padB} fill={hover === i ? "var(--color-sunken)" : "transparent"} />
              <rect x={i * bw + 1} y={height - padB - h} width={Math.max(1, bw - 2)} height={Math.max(c ? 1 : 0, h)} rx={2} fill={SERIES[0]} />
            </g>
          );
        })}
        <line x1={0} x2={w} y1={height - padB} y2={height - padB} stroke="var(--color-line)" />
        <text x={0} y={height - 3} fontSize={10} fill="var(--color-muted)">{fmtNum(edges[0])}</text>
        <text x={w} y={height - 3} fontSize={10} textAnchor="end" fill="var(--color-muted)">{fmtNum(edges[edges.length - 1])}</text>
      </svg>
      {hover !== null && (
        <Tooltip x={hover * bw + bw / 2} y={20} w={w}>
          <span className="text-muted">{fmtNum(edges[hover])} … {fmtNum(edges[hover + 1])}</span>, <b className="tabular-nums text-ink">{counts[hover]}</b>
        </Tooltip>
      )}
    </div>
  );
}

/** Горизонтальные столбики «значение — доля» (категории, важность признаков). */
export function BarList({ items, format = (v) => String(v) }: { items: { label: string; value: number }[]; format?: (v: number) => string }) {
  const max = Math.max(1e-12, ...items.map((i) => i.value));
  return (
    <ul className="space-y-2">
      {items.map((it) => (
        <li key={it.label}>
          <div className="mb-0.5 flex justify-between gap-3 text-xs"><span className="truncate font-mono text-ink" title={it.label}>{it.label}</span><span className="tabular-nums text-muted">{format(it.value)}</span></div>
          <div className="h-2 overflow-hidden rounded-[var(--radius-control)] bg-sunken" aria-hidden><div className="h-full rounded-[var(--radius-control)]" style={{ width: `${Math.max(1.5, (it.value / max) * 100)}%`, background: SERIES[0] }} /></div>
        </li>
      ))}
    </ul>
  );
}

/** Тепловая карта: corr — расходящаяся шкала [-1, 1] (два цвета + серый центр), иначе — последовательная (один цвет). */
export function Heatmap({ rows, cols, matrix, diverging, label, showValues = true, cell = 0 }: {
  rows: string[]; cols: string[]; matrix: (number | null)[][]; diverging?: boolean; label: string; showValues?: boolean; cell?: number;
}) {
  const { ref, w } = useWidth(200);
  const [hover, setHover] = useState<[number, number] | null>(null);
  const labW = cell && cell < 12 ? 4 : Math.min(120, Math.max(36, ...rows.map((r) => r.length * 6.5)));
  const size = cell || Math.max(14, Math.min(cols.length <= 4 ? 84 : 56, Math.floor((w - labW) / Math.max(1, cols.length))));
  const max = Math.max(1e-12, ...matrix.flat().map((v) => Math.abs(v ?? 0)));
  const fill = (v: number | null) => {
    if (v == null) return "var(--color-sunken)";
    if (diverging) {
      const a = Math.min(1, Math.abs(v));
      return `color-mix(in oklab, ${v >= 0 ? "var(--series-1)" : "var(--series-3)"} ${Math.round(a * 100)}%, var(--color-sunken))`;
    }
    return `color-mix(in oklab, var(--series-1) ${Math.round((v / max) * 100)}%, var(--color-sunken))`;
  };
  const strong = (v: number | null) => v != null && (diverging ? Math.abs(v) > 0.55 : v / max > 0.55);
  const H = rows.length * size + 4;
  const labels = size >= 12;
  const rotate = cols.some((c) => c.length > 3);
  const rx = size >= 16 ? 3 : 0.5;
  return (
    <div ref={ref} className="relative overflow-x-auto">
      <svg width={labW + cols.length * size} height={H + (labels ? (rotate ? 70 : 18) : 0)} role="img" aria-label={label}>
        {matrix.map((row, i) => (
          <g key={i}>
            {labels && <text x={labW - 6} y={i * size + size / 2 + 4} fontSize={10} textAnchor="end" fill="var(--color-muted)">{rows[i].slice(0, 18)}</text>}
            {row.map((v, j) => (
              <g key={j} onMouseEnter={() => setHover([i, j])} onMouseLeave={() => setHover(null)}>
                <rect x={labW + j * size + 1} y={i * size + 1} width={size - (size >= 12 ? 2 : 0.5)} height={size - (size >= 12 ? 2 : 0.5)} rx={rx} fill={fill(v)} />
                {showValues && size >= 28 && v != null && (
                  <text x={labW + j * size + size / 2} y={i * size + size / 2 + 4} fontSize={size >= 60 ? 13 : 10} textAnchor="middle"
                    fill={strong(v) ? "#fff" : "var(--color-ink)"}>{diverging ? v.toFixed(2) : fmtNum(v, 2)}</text>
                )}
              </g>
            ))}
          </g>
        ))}
        {labels && cols.map((c, j) => (
          <text key={c + j} x={labW + j * size + size / 2} y={H + (rotate ? 8 : 12)} fontSize={10} fill="var(--color-muted)" textAnchor={rotate ? "end" : "middle"}
            transform={rotate ? `rotate(-45 ${labW + j * size + size / 2} ${H + 8})` : undefined}>{c.slice(0, 18)}</text>
        ))}
      </svg>
      {hover && (
        <Tooltip x={labW + hover[1] * size + size / 2} y={hover[0] * size + 10} w={Math.max(w, 220)}>
          <span className="text-muted">{rows[hover[0]]} × {cols[hover[1]]}</span>, <b className="tabular-nums">{fmtNum(matrix[hover[0]][hover[1]])}</b>
        </Tooltip>
      )}
    </div>
  );
}

/** Линии по эпохам (loss, точность на обучении и тесте). Каждая серия — свой цвет + легенда. */
export function LineChart({ series, height = 220, label, xLabel }: {
  series: { label: string; values: number[] }[]; height?: number; label: string; xLabel: string;
}) {
  const { ref, w } = useWidth();
  const [hover, setHover] = useState<number | null>(null);
  const pad = { l: 44, r: 10, t: 10, b: 28 };
  const n = Math.max(...series.map((s) => s.values.length));
  const all = series.flatMap((s) => s.values);
  let [y0, y1] = [Math.min(...all), Math.max(...all)];
  if (y0 === y1) { y0 -= 0.5; y1 += 0.5; }
  const sx = (i: number) => pad.l + (n <= 1 ? 0 : (i / (n - 1)) * (w - pad.l - pad.r));
  const sy = (v: number) => pad.t + (1 - (v - y0) / (y1 - y0)) * (height - pad.t - pad.b);
  return (
    <div>
      {series.length > 1 && (
        <ul className="mb-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted">
          {series.map((s, k) => <li key={s.label} className="flex items-center gap-1.5"><span className="h-0.5 w-4 rounded-[var(--radius-control)]" style={{ background: SERIES[k % 4] }} aria-hidden />{s.label}</li>)}
        </ul>
      )}
      <div ref={ref} className="relative">
        <svg width={w} height={height} role="img" aria-label={label}
          onMouseMove={(ev) => { const x = ev.clientX - (ev.currentTarget.getBoundingClientRect().left); setHover(Math.max(0, Math.min(n - 1, Math.round(((x - pad.l) / (w - pad.l - pad.r)) * (n - 1))))); }}
          onMouseLeave={() => setHover(null)}>
          {ticks(y0, y1).map((v) => <g key={v}><line x1={pad.l} x2={w - pad.r} y1={sy(v)} y2={sy(v)} stroke="var(--color-line)" /><text x={pad.l - 6} y={sy(v) + 3} fontSize={10} textAnchor="end" fill="var(--color-muted)">{fmtNum(v, 3)}</text></g>)}
          {hover !== null && <line x1={sx(hover)} x2={sx(hover)} y1={pad.t} y2={height - pad.b} stroke="var(--color-muted)" strokeDasharray="3 3" />}
          {series.map((s, k) => (
            <g key={s.label}>
              <polyline fill="none" stroke={SERIES[k % 4]} strokeWidth={2} strokeLinejoin="round" points={s.values.map((v, i) => `${sx(i)},${sy(v)}`).join(" ")} />
              {hover !== null && s.values[hover] != null && <circle cx={sx(hover)} cy={sy(s.values[hover])} r={4} fill={SERIES[k % 4]} stroke="var(--color-panel)" strokeWidth={2} />}
            </g>
          ))}
          <text x={(w + pad.l) / 2} y={height - 4} fontSize={11} textAnchor="middle" fill="var(--color-muted)">{xLabel}</text>
        </svg>
        {hover !== null && (
          <Tooltip x={sx(hover)} y={30} w={w}>
            <div className="mb-0.5 font-medium">{xLabel} {hover + 1}</div>
            {series.map((s, k) => s.values[hover] != null && (
              <div key={s.label} className="flex justify-between gap-3"><span className="flex items-center gap-1.5 text-muted"><span className="h-0.5 w-3" style={{ background: SERIES[k % 4] }} />{s.label}</span><b className="tabular-nums">{fmtNum(s.values[hover], 4)}</b></div>
            ))}
          </Tooltip>
        )}
      </div>
    </div>
  );
}
