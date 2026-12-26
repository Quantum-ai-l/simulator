// Экран результата задачи (ТЗ §7.5): гистограмма counts, вектор состояния,
// отчёт о транспиляции (§6.2), сравнение «симулятор vs реальное железо».

import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useJob } from "../api/hooks";
import { TERMINAL, type Job } from "../api/types";
import { CancelJobButton } from "./CancelJobButton";
import { useProblemText } from "../i18n/useProblemText";
import { BlochSpheres } from "./BlochSpheres";
import { QSphere } from "./QSphere";
import { IconButton, ResetIcon, ResultPanel, StatevectorChart, TipRow, useChartTip, type PanelView } from "./panels";

/** Полная вариация и Hellinger fidelity между двумя распределениями counts. */
export function distance(a: Record<string, number>, b: Record<string, number>) {
  const ta = Object.values(a).reduce((x, y) => x + y, 0) || 1;
  const tb = Object.values(b).reduce((x, y) => x + y, 0) || 1;
  let tvd = 0;
  let bc = 0;
  for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) {
    const p = (a[k] ?? 0) / ta;
    const q = (b[k] ?? 0) / tb;
    tvd += Math.abs(p - q) / 2;
    bc += Math.sqrt(p * q);
  }
  return { tvd, fidelity: bc * bc };
}

const total = (c: Record<string, number>) => Object.values(c).reduce((x, y) => x + y, 0) || 1;

/** Исходы, на которых прибор сильнее всего разошёлся с идеалом: |Δp| по убыванию. */
export function biggestDifferences(device: Record<string, number>, ideal: Record<string, number>, limit = 8) {
  const td = total(device);
  const ti = total(ideal);
  return [...new Set([...Object.keys(device), ...Object.keys(ideal)])]
    .map((state) => {
      const p = (device[state] ?? 0) / td;
      const q = (ideal[state] ?? 0) / ti;
      return { state, device: p, ideal: q, diff: p - q };
    })
    .filter((r) => Math.abs(r.diff) > 0)
    .sort((a, b) => Math.abs(b.diff) - Math.abs(a.diff) || a.state.localeCompare(b.state))
    .slice(0, limit);
}

/** CSV с распределением: состояние, число, вероятность; при сравнении — ещё столбцы идеала. */
export function countsCsv(counts: Record<string, number>, ideal?: Record<string, number>) {
  const tc = total(counts);
  const ti = ideal ? total(ideal) : 1;
  const states = [...new Set([...Object.keys(counts), ...Object.keys(ideal ?? {})])].sort();
  const head = ideal ? "state,count,probability,ideal_count,ideal_probability" : "state,count,probability";
  const lines = states.map((s) => {
    const row = [s, counts[s] ?? 0, ((counts[s] ?? 0) / tc).toFixed(6)];
    if (ideal) row.push(ideal[s] ?? 0, ((ideal[s] ?? 0) / ti).toFixed(6));
    return row.join(",");
  });
  return [head, ...lines].join("\n") + "\n";
}

function downloadText(name: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type: "text/csv;charset=utf-8" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  URL.revokeObjectURL(url);
}

function StatusChip({ status }: { status: Job["status"] }) {
  const { t } = useTranslation();
  const tone =
    status === "COMPLETED" ? "bg-ok/15 text-ok" : ["FAILED", "REJECTED", "TIMEOUT"].includes(status) ? "bg-bad/15 text-bad" : status === "CANCELLED" ? "bg-sunken text-muted" : "bg-accent-soft text-accent-ink";
  return <span className={`rounded-[var(--radius-control)] px-1.5 py-0.5 text-xs font-medium ${tone}`}>{t(`jobs.status.${status}`)}</span>;
}

function Histogram({ counts, title, compare, csvName, bare }: { counts: Record<string, number>; title?: string; compare?: Record<string, number>; csvName: string; bare?: boolean }) {
  const { t, i18n } = useTranslation();
  const { box, show, hide, node } = useChartTip();
  const [byProb, setByProb] = useState(false);
  const tc = total(counts);
  const ti = compare ? total(compare) : 1;
  const keys = [...new Set([...Object.keys(counts), ...Object.keys(compare ?? {})])];
  keys.sort(byProb ? (a, b) => (counts[b] ?? 0) - (counts[a] ?? 0) || a.localeCompare(b) : (a, b) => a.localeCompare(b));
  const shown = keys.slice(0, 64);
  const peak = Math.max(...shown.map((k) => Math.max((counts[k] ?? 0) / tc, compare ? (compare[k] ?? 0) / ti : 0)), 0.01);
  // «круглая» верхняя граница шкалы: 52 % → 60 %, а не деления по 26,1 %
  const max = Math.min(1, Math.ceil(peak * 10) / 10);
  const H = 160;
  const series = compare ? 2 : 1;
  const barW = Math.max(compare ? 8 : 10, Math.min(compare ? 32 : 56, 600 / shown.length / series));
  const groupW = series * barW + (series - 1) * 2 + 8;
  const W = shown.length * groupW + 40;
  // проценты над столбцами — только пока они не налезают друг на друга
  const labels = shown.length * series <= 16;
  const pct = (p: number) => `${(p * 100).toLocaleString(i18n.language, { maximumFractionDigits: 1 })}%`;

  return (
    <div>
      <div className={`mb-1 flex flex-wrap items-center gap-2 ${bare ? "justify-end" : "justify-between"}`}>
        {!bare && <span className="text-sm font-medium">{title ?? t("results.counts")}</span>}
        <div className="flex items-center gap-3 text-xs">
          {compare && (
            <span className="flex items-center gap-3 text-muted" data-testid="compare-legend">
              <span className="flex items-center gap-1">
                <span className="inline-block h-2.5 w-2.5 rounded-[var(--radius-control)] bg-accent" />
                {t("results.legendDevice")}
              </span>
              <span className="flex items-center gap-1">
                <span className="inline-block h-2.5 w-2.5 rounded-[var(--radius-control)] bg-wire" />
                {t("results.legendIdeal")}
              </span>
            </span>
          )}
          <button className="text-accent-ink hover:underline" onClick={() => setByProb(!byProb)}>
            {byProb ? t("results.sortByState") : t("results.sortByProb")}
          </button>
          <button className="text-accent-ink hover:underline" onClick={() => downloadText(csvName, countsCsv(counts, compare))}>
            {t("results.downloadCsv")}
          </button>
        </div>
      </div>
      <div ref={box} className="relative" onPointerLeave={hide}>
      <div className="overflow-x-auto">
        <svg width={W} height={H + 70} className="block" role="img" aria-label={title ?? t("results.counts")}>
          {[0, 0.5, 1].map((f) => (
            <g key={f}>
              <line x1={34} x2={W} y1={22 + H * (1 - f)} y2={22 + H * (1 - f)} stroke="var(--color-line)" />
              <text x={30} y={26 + H * (1 - f)} textAnchor="end" fontSize={9} fill="var(--color-muted)">
                {pct(max * f)}
              </text>
            </g>
          ))}
          {shown.map((k, i) => {
            const x = 40 + i * groupW;
            const bars = [{ p: (counts[k] ?? 0) / tc, fill: "var(--color-accent)" }];
            if (compare) bars.push({ p: (compare[k] ?? 0) / ti, fill: "var(--color-wire)" });
            const cx = x + (series * barW + (series - 1) * 2) / 2;
            const tip = (
              <>
                <div className="text-sm font-semibold">
                  {t("results.tipState")} {k}
                </div>
                <TipRow k={t("results.tipShots")}>{counts[k] ?? 0}</TipRow>
                <TipRow k={t("results.probability")}>{pct(bars[0].p)}</TipRow>
                {compare && <TipRow k={t("results.legendIdeal")}>{pct(bars[1].p)}</TipRow>}
              </>
            );
            return (
              <g key={k} onPointerEnter={(e) => show(e, tip)} onPointerMove={(e) => show(e, tip)}>
                <rect x={x - 3} y={22} width={groupW} height={H} fill="transparent" />
                {bars.map((b, j) => {
                  const h = (b.p / max) * H;
                  const bx = x + j * (barW + 2);
                  return (
                    <g key={j}>
                      <rect x={bx} y={22 + H - h} width={barW} height={h} rx={2} fill={b.fill} />
                      {labels && b.p > 0 && (
                        <text x={bx + barW / 2} y={18 + H - h} textAnchor="middle" fontSize={9} fill="var(--color-muted)">
                          {pct(b.p)}
                        </text>
                      )}
                    </g>
                  );
                })}
                <text x={cx} y={H + 34} fontSize={9} fontFamily="var(--font-mono)" fill="var(--color-muted)" transform={`rotate(-50 ${cx} ${H + 34})`} textAnchor="end">
                  {k}
                </text>
              </g>
            );
          })}
        </svg>
      </div>
      {node}
      </div>
      {keys.length > shown.length && <p className="text-xs text-muted">{t("results.truncated", { n: shown.length, total: keys.length })}</p>}
    </div>
  );
}

/** Сравнение прибора с цифровым двойником: две метрики с пояснением и таблица расхождений. */
function Comparison({ device, ideal }: { device: Record<string, number>; ideal: Record<string, number> }) {
  const { t, i18n } = useTranslation();
  const { tvd, fidelity } = distance(device, ideal);
  const pct = (p: number) => (p * 100).toLocaleString(i18n.language, { maximumFractionDigits: 1 });
  const rows = biggestDifferences(device, ideal);
  return (
    <div className="space-y-2">
      <div className="grid gap-2 sm:grid-cols-2">
        <div className="rounded-[var(--radius-control)] border border-line p-2" data-testid="fidelity-tile">
          <div className="text-xs text-muted">{t("results.fidelityTile")}</div>
          <div className="text-xl font-semibold">{pct(fidelity)} %</div>
          <div className="text-xs text-muted">{t("results.fidelityHint")}</div>
        </div>
        <div className="rounded-[var(--radius-control)] border border-line p-2">
          <div className="text-xs text-muted">{t("results.tvdTile")}</div>
          <div className="text-xl font-semibold">{pct(tvd)} %</div>
          <div className="text-xs text-muted">{t("results.tvdHint")}</div>
        </div>
      </div>
      <p className="text-xs text-muted">{t("results.divergence", { tvd: tvd.toFixed(3), fidelity: fidelity.toFixed(3) })}</p>
      {rows.length > 0 && (
        <details open>
          <summary className="cursor-pointer text-sm font-medium">{t("results.diffTitle")}</summary>
          <table className="mt-1 w-full text-xs">
            <thead className="text-left text-muted">
              <tr>
                <th className="py-1">{t("results.basis")}</th>
                <th>{t("results.legendDevice")}</th>
                <th>{t("results.legendIdeal")}</th>
                <th>{t("results.diffCol")}</th>
              </tr>
            </thead>
            <tbody className="font-mono">
              {rows.map((r) => (
                <tr key={r.state} className="border-t border-line">
                  <td className="py-1">|{r.state}⟩</td>
                  <td>{pct(r.device)} %</td>
                  <td>{pct(r.ideal)} %</td>
                  <td className={r.diff > 0 ? "text-warn" : "text-muted"}>
                    {r.diff > 0 ? "+" : "−"}
                    {pct(Math.abs(r.diff))}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </details>
      )}
    </div>
  );
}

function StatevectorTable({ sv }: { sv: [number, number][] }) {
  const { t } = useTranslation();
  const n = Math.log2(sv.length);
  const rows = sv
    .map(([re, im], i) => ({ i, re, im, p: re * re + im * im, phase: Math.atan2(im, re) }))
    .filter((r) => r.p > 1e-10)
    .sort((a, b) => b.p - a.p)
    .slice(0, 32);
  return (
    <table className="w-full text-xs">
      <thead className="text-left text-muted">
        <tr>
          <th className="py-1">{t("results.basis")}</th>
          <th>{t("results.amplitude")}</th>
          <th>{t("results.probability")}</th>
          <th>{t("results.phase")}</th>
        </tr>
      </thead>
      <tbody className="font-mono">
        {rows.map((r) => (
          <tr key={r.i} className="border-t border-line">
            <td className="py-1">|{r.i.toString(2).padStart(n, "0")}⟩</td>
            <td>
              {r.re.toFixed(4)} {r.im < 0 ? "−" : "+"} {Math.abs(r.im).toFixed(4)}i
            </td>
            <td>{r.p.toFixed(4)}</td>
            <td>
              <span className="mr-1 inline-block h-2.5 w-2.5 rounded-full align-middle" style={{ background: `hsl(${((r.phase / Math.PI) * 180 + 360) % 360} 70% 50%)` }} />
              {(r.phase / Math.PI).toFixed(3)}π
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function TranspileReport({ m }: { m: NonNullable<Job["transpile_metrics"]> }) {
  const { t } = useTranslation();
  const rows: [string, string | number, string | number][] = [
    [t("results.qubits"), m.before.num_qubits, m.after.num_qubits],
    [t("results.depth"), m.before.depth, m.after.depth],
    [t("results.gates"), m.before.gates, m.after.gates],
    [t("results.twoQubit"), m.before.two_qubit_gates, m.after.two_qubit_gates],
    [t("results.basisGates"), m.before.basis.join(", "), m.after.basis.join(", ")],
  ];
  if (m.layout) rows.push([t("results.layout"), "—", m.layout.map((p, v) => `q${v}→${p}`).join(", ")]);
  return (
    <table className="w-full text-xs">
      <thead className="text-left text-muted">
        <tr>
          <th className="py-1">{t("results.metric")}</th>
          <th>{t("results.before")}</th>
          <th>{t("results.after")}</th>
        </tr>
      </thead>
      <tbody>
        {rows.map(([k, a, b]) => (
          <tr key={k} className="border-t border-line">
            <td className="py-1 text-muted">{k}</td>
            <td className="font-mono">{a}</td>
            <td className="font-mono">{b}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

const PANELS_KEY = "qp.resultPanels";
const DEFAULT_PANELS: PanelView[] = ["counts", "amplitudes", "qsphere", "bloch"];

function loadPanels(): PanelView[] {
  try {
    const v = JSON.parse(localStorage.getItem(PANELS_KEY) ?? "null");
    if (Array.isArray(v) && v.length === DEFAULT_PANELS.length) return v;
  } catch {
    /* хранилище недоступно — берём раскладку по умолчанию */
  }
  return DEFAULT_PANELS;
}

/** Панели результата 2×2, как в IBM Composer: в каждой можно выбрать свой вид. */
function ResultPanels({ job }: { job: Job }) {
  const { t } = useTranslation();
  const [slots, setSlots] = useState<PanelView[]>(loadPanels);
  const [sphere, setSphere] = useState({ reset: 0, state: true, phase: false });
  const counts = job.result?.counts;
  const sv = job.result?.statevector;
  const n = job.n_qubits;
  const available: PanelView[] = [];
  if (counts) available.push("counts");
  if (sv) available.push("amplitudes", "svTable");
  if (sv && n <= 7) available.push("qsphere");
  if (sv && n <= 6) available.push("bloch");
  if (!available.length) return null;
  // вид, недоступный для этой задачи (например, Q-сфера у 10 кубитов), заменяем первым свободным
  const shown: PanelView[] = [];
  for (const v of slots) {
    const pick = available.includes(v) && !shown.includes(v) ? v : available.find((a) => !shown.includes(a));
    if (pick) shown.push(pick);
  }
  const setSlot = (i: number, v: PanelView) => {
    const next = [...slots];
    const j = shown.indexOf(v);
    if (j >= 0) next[j] = shown[i]; // выбрали вид соседней панели — меняем их местами
    next[i] = v;
    setSlots(next);
    try {
      localStorage.setItem(PANELS_KEY, JSON.stringify(next));
    } catch {
      /* не запомним — не страшно */
    }
  };
  const idealNote = job.options.noise && <p className="mt-2 text-xs text-warn">{t("results.idealStateNote")}</p>;

  const body = (v: PanelView) => {
    switch (v) {
      case "counts":
        return <Histogram counts={counts!} csvName={`${job.id}-counts.csv`} bare />;
      case "amplitudes":
        return (
          <>
            <StatevectorChart sv={sv!} />
            {idealNote}
          </>
        );
      case "svTable":
        return (
          <>
            <StatevectorTable sv={sv!} />
            {idealNote}
          </>
        );
      case "qsphere":
        return (
          <>
            <QSphere key={sphere.reset} sv={sv!} showState={sphere.state} showPhase={sphere.phase} />
            {idealNote}
          </>
        );
      case "bloch":
        return (
          <>
            <BlochSpheres sv={sv!} />
            {idealNote}
          </>
        );
    }
  };

  return (
    <div className={`grid gap-3 ${shown.length > 1 ? "lg:grid-cols-2" : ""}`}>
      {shown.map((v, i) => (
        <ResultPanel
          key={i}
          view={v}
          views={available}
          onView={(nv) => setSlot(i, nv)}
          hint={t(`results.hint.${v}`)}
          actions={
            v === "qsphere" && (
              <IconButton label={t("results.qsphereReset")} onClick={() => setSphere({ ...sphere, reset: sphere.reset + 1 })}>
                <ResetIcon />
              </IconButton>
            )
          }
          footer={
            v === "qsphere" && (
              <div className="flex justify-end gap-4 text-xs">
                <label className="flex cursor-pointer items-center gap-1.5">
                  <input type="checkbox" checked={sphere.state} onChange={(e) => setSphere({ ...sphere, state: e.target.checked })} />
                  {t("results.showState")}
                </label>
                <label className="flex cursor-pointer items-center gap-1.5">
                  <input type="checkbox" checked={sphere.phase} onChange={(e) => setSphere({ ...sphere, phase: e.target.checked })} />
                  {t("results.phaseAngle")}
                </label>
              </div>
            )
          }
        >
          {body(v)}
        </ResultPanel>
      ))}
    </div>
  );
}

/** compact — без строки статуса (её показывает шапка страницы задачи). */
export function ResultView({ jobId, compact = false }: { jobId: string; compact?: boolean }) {
  const { t, i18n } = useTranslation();
  const pt = useProblemText();
  const { data: job } = useJob(jobId);
  const { data: twin } = useJob(job?.twin_job_id);
  if (!job) return <p className="text-sm text-muted">{t("common.loading")}</p>;
  const counts = job.result?.counts;
  const meta = job.result?.meta ?? {};
  const noise = job.options.noise;
  const pct = (p: number) => (p * 100).toLocaleString(i18n.language, { maximumFractionDigits: 2 });

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2 text-sm">
        {!compact && (<>
        <StatusChip status={job.status} />
        <span className="font-mono text-xs text-muted">{job.backend_id}{job.device_id && job.device_id !== job.backend_id ? ` (${job.device_id})` : ""}</span>
        <span className="text-xs text-muted">
          {t("results.shotsN", { n: job.shots })}, {job.n_qubits} q{job.runtime_ms !== null ? `, ${(job.runtime_ms / 1000).toFixed(2)} s` : ""}
        </span>
        </>)}
        {noise && (
          <span className="rounded-[var(--radius-control)] bg-warn/10 px-1.5 py-0.5 text-xs text-warn" data-testid="noise-badge">
            {t("results.noise", { p1: pct(noise.p1), p2: pct(noise.p2), readout: pct(noise.readout) })}
          </span>
        )}
        {!TERMINAL.includes(job.status) && (
          <span className="ml-auto">
            <CancelJobButton jobId={job.id} />
          </span>
        )}
      </div>
      {job.error_code && (
        <p className="rounded-[var(--radius-control)] bg-bad-soft p-2 text-sm text-bad">
          {pt({ code: job.error_code, message: job.error_message, params: job.error_params })}
        </p>
      )}
      {job.warnings.map((w, i) => (
        <p key={i} className="rounded-[var(--radius-control)] bg-warn/10 p-2 text-sm text-warn">
          {pt(w)}
        </p>
      ))}

      {counts && job.twin_job_id ? (
        <div className="space-y-2">
          <Histogram counts={counts} title={t("results.device")} compare={twin?.result?.counts ?? undefined} csvName={`${job.id}-counts.csv`} />
          <p className="text-xs text-muted">{twin?.result?.counts ? t("results.twinLegend") : t("results.twinPending")}</p>
          {twin?.result?.counts && <Comparison device={counts} ideal={twin.result.counts} />}
        </div>
      ) : (
        <ResultPanels job={job} />
      )}

      {job.transpile_metrics && (
        <details open={!!job.twin_job_id}>
          <summary className="cursor-pointer text-sm font-medium">{t("results.transpile")}</summary>
          <div className="mt-2">
            <TranspileReport m={job.transpile_metrics} />
          </div>
        </details>
      )}
      {job.result && (
        <p className="font-mono text-xs text-muted">
          seed_transpiler={job.options.seed_transpiler}, seed_simulator={job.options.seed_simulator}
          {meta.method ? `, method=${String(meta.method)}` : ""}
        </p>
      )}
    </div>
  );
}
