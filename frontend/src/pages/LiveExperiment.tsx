// Живой опыт на главной: человек крутит угол или загадывает ячейку, схема считается в браузере точным симулятором,
// и каждое измерение падает точкой в столбец своего исхода. Черта в столбце показывает точную вероятность.
import { ArrowRight, RotateCw } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";
import { type CircuitIR, nQubits } from "../composer/ir";
import { useComposer } from "../composer/store";
import { buildLive, countOf, ket, LIVE, type LiveId, measure, probabilities, SHOTS, STEPS, turn } from "./live";

const HUES = ["#9ddcf2", "#f5ad6e", "#d2eb8f", "#eaa0f5"]; // пастель гейтов с тёмного сайта
const FALL = 620, SPREAD = 1500; // мс: полёт одной точки и время, за которое вылетают все

const reduced = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

function Rain({ hits, probs, live }: { hits: number[]; probs: number[]; live: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const start = useRef(0);
  useEffect(() => { start.current = performance.now(); }, [hits]);
  useEffect(() => {
    const cv = ref.current, g = cv?.getContext("2d");
    if (!cv || !g) return;
    let raf = 0;
    const draw = () => {
      const W = cv.clientWidth, H = cv.clientHeight, dpr = Math.min(2, window.devicePixelRatio || 1);
      if (cv.width !== Math.round(W * dpr) || cv.height !== Math.round(H * dpr)) { cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr); }
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      g.clearRect(0, 0, W, H);
      const n = probs.length, slot = W / n, gap = Math.min(28, slot * 0.14), bw = slot - gap, top = 26, area = H - top - 1;
      // размер ячейки такой, чтобы столбец заполнялся доверху, когда в него попали все измерения
      const cols = Math.max(1, Math.round(Math.sqrt((SHOTS * bw) / area))), cw = bw / cols, ch = area / Math.ceil(SHOTS / cols), r = Math.min(cw, ch) * 0.36;
      const t = reduced() ? Infinity : performance.now() - start.current;
      const filled = new Array<number>(n).fill(0);
      g.fillStyle = "rgb(255 255 255 / 0.045)";
      for (let i = 0; i < n; i++) g.fillRect(i * slot + gap / 2, top, bw, area);
      hits.forEach((h, k) => {
        const at = filled[h]++, x = h * slot + gap / 2 + ((at % cols) + 0.5) * cw, y = H - 1 - (Math.floor(at / cols) + 0.5) * ch;
        const p = Math.min(1, (t - (k / hits.length) * SPREAD) / FALL);
        if (p <= 0) return;
        const side = 1 - (1 - p) ** 3; // вбок быстро, вниз с ускорением
        g.globalAlpha = live ? 0.28 : 1;
        g.fillStyle = HUES[h % HUES.length];
        g.beginPath();
        g.arc(W / 2 + (x - W / 2) * side, y * p * p, r, 0, 7);
        g.fill();
      });
      g.globalAlpha = 1;
      g.fillStyle = "#ffffff";
      probs.forEach((p, i) => g.fillRect(i * slot + gap / 2 - 4, H - 1 - Math.max(1, p * area), bw + 8, 2));
      if (t < SPREAD + FALL + 50) raf = requestAnimationFrame(draw);
    };
    draw();
    const ro = new ResizeObserver(() => { cancelAnimationFrame(raf); draw(); });
    ro.observe(cv);
    return () => { cancelAnimationFrame(raf); ro.disconnect(); };
  }, [hits, probs, live]);
  return <canvas ref={ref} aria-hidden className="block h-56 w-full sm:h-72" />;
}

const FACE: Record<string, [string, string]> = { h: ["H", "--gate-h"], x: ["X", "--gate-pauli"], ry: ["RY", "--gate-rot"], p: ["P", "--gate-phase"], measure: ["M", "--gate-util"] };

function Wires({ ir }: { ir: CircuitIR }) {
  const n = nQubits(ir), last = Math.max(...ir.ops.map((o) => o.column)), X = (c: number) => 44 + c * 40, Y = (q: number) => 22 + q * 40, W = X(last) + 30;
  return (
    <svg viewBox={`0 0 ${W} ${n * 40 + 4}`} className="mx-auto block h-auto w-full" style={{ maxWidth: W * (n === 1 || last < 5 ? 1.5 : 1.15) }} aria-hidden>
      {Array.from({ length: n }, (_, q) => <g key={q}><text x={2} y={Y(q) + 4} fill="#9aa0ab" fontSize={12} className="font-mono">q{q}</text><line x1={24} x2={W} y1={Y(q)} y2={Y(q)} stroke="#6b707a" /></g>)}
      {ir.ops.map((o) => {
        const x = X(o.column), y = Y(o.targets[0]);
        if (o.controls.length) return (
          <g key={o.id} stroke="#cbddd1" strokeWidth={1.5}>
            <line x1={x} x2={x} y1={Y(o.controls[0])} y2={y} />
            <circle cx={x} cy={Y(o.controls[0])} r={4.5} fill="#cbddd1" />
            {o.gate === "cz" ? <circle cx={x} cy={y} r={4.5} fill="#cbddd1" /> : <><circle cx={x} cy={y} r={11} fill="#08090c" /><path d={`M${x - 11} ${y}h22M${x} ${y - 11}v22`} /></>}
          </g>
        );
        const [label, color] = FACE[o.gate] ?? [o.gate, "--gate-util"];
        return <g key={o.id}><rect x={x - 15} y={y - 15} width={30} height={30} fill={`var(${color})`} /><text x={x} y={y + 4.5} textAnchor="middle" fontSize={13} fontWeight={600} fill="#111111">{label}</text></g>;
      })}
    </svg>
  );
}

export function LiveExperiment() {
  const { t, i18n } = useTranslation();
  const nav = useNavigate();
  const [id, setId] = useState<LiveId>("pair");
  const [knob, setKnob] = useState(STEPS / 2);
  const [secret, setSecret] = useState(2);
  const [again, setAgain] = useState(0);
  const [turning, setTurning] = useState(false);
  const ir = useMemo(() => buildLive(id, knob, secret), [id, knob, secret]);
  const probs = useMemo(() => probabilities(ir), [ir]);
  const [hits, setHits] = useState<number[]>(() => measure(probs, SHOTS));
  const n = nQubits(ir);

  // пока угол крутят, двигается только черта; измерения идут, когда рука остановилась
  const first = useRef(true);
  useEffect(() => {
    if (first.current) { first.current = false; return; }
    const wait = setTimeout(() => { setHits(measure(probs, SHOTS)); setTurning(false); }, turning ? 280 : 0);
    return () => clearTimeout(wait);
  }, [probs, again]); // eslint-disable-line react-hooks/exhaustive-deps
  const pick = (next: LiveId) => { setTurning(false); setHits([]); setId(next); setKnob(STEPS / 2); setAgain((a) => a + 1); };

  const size = probs.length, fits = hits.every((h) => h < size);
  const counts = countOf(fits ? hits : [], size);
  const num = (v: number, d = 0) => v.toLocaleString(i18n.language === "en" ? "en-GB" : "ru-RU", { minimumFractionDigits: d, maximumFractionDigits: d });
  const angle = `${num(turn(id, knob), 2)}π`;
  const edge = id !== "search" && Math.max(...probs) > 0.999;
  const says = t(`live.${id}.${edge ? "edge" : "says"}`, { zero: counts[0], one: counts[size - 1], shots: SHOTS, cell: ket(secret, 2), sure: ket(probs.indexOf(Math.max(...probs)), n) });

  const open = () => {
    const s = useComposer.getState(), ours = LIVE.some((x) => s.name === t(`live.${x}.name`));
    if (s.ir.ops.length && (s.dirty || (s.circuitId === null && !ours)) && !window.confirm(t("live.replace"))) return;
    s.load(ir, { id: null, name: t(`live.${id}.name`) });
    nav("/composer");
  };

  return (
    <section aria-labelledby="live-title" className="mb-6 border border-line bg-night text-white">
      <div className="grid lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
        <div className="flex flex-col p-5 sm:p-8 lg:py-10">
          <h1 id="live-title" className="max-w-[18ch] text-balance text-[32px] font-semibold leading-[1.08] tracking-[-0.025em] sm:text-[44px]">{t("live.title")}</h1>
          <div role="group" aria-label={t("live.choose")} className="mt-7 flex flex-wrap gap-x-4 gap-y-1 border-b border-white/15">
            {LIVE.map((x) => (
              <button key={x} type="button" aria-pressed={x === id} onClick={() => pick(x)}
                className={`-mb-px min-h-10 border-b-2 text-sm font-medium transition-colors ${x === id ? "border-white text-white" : "border-transparent text-white/65 hover:text-white"}`}>{t(`live.${x}.name`)}</button>
            ))}
          </div>
          <p className="mt-5 max-w-[52ch] text-[15px] leading-relaxed text-white/80">{t(`live.${id}.about`)}</p>
          <div className="mt-6 min-h-16">
            {id === "search" ? (
              <div role="group" aria-label={t("live.search.knob")}>
                <p className="mb-2 text-sm text-white/80">{t("live.search.knob")}</p>
                <div className="flex gap-2">
                  {[0, 1, 2, 3].map((c) => <button key={c} type="button" aria-pressed={c === secret} onClick={() => setSecret(c)}
                    className={`h-10 flex-1 border font-mono text-sm transition-colors ${c === secret ? "border-white bg-white text-night" : "border-white/25 text-white hover:border-white/60"}`}>{ket(c, 2)}</button>)}
                </div>
              </div>
            ) : (
              <label className="block text-sm text-white/80">
                <span className="mb-2 flex justify-between"><span>{t(`live.${id}.knob`)}</span><output className="font-mono text-white">{angle}</output></span>
                <input type="range" min={0} max={STEPS} step={1} value={knob} aria-valuetext={angle} onChange={(e) => { setTurning(true); setKnob(Number(e.target.value)); }} className="h-8 w-full cursor-pointer accent-accent" />
              </label>
            )}
          </div>
          <div className="mt-6 flex flex-wrap gap-3 lg:mt-auto lg:pt-6">
            <button type="button" data-tour="new" onClick={open} className="inline-flex h-11 items-center gap-2 rounded-[var(--radius-control)] bg-accent px-4 text-sm font-semibold text-on-accent transition-colors hover:bg-accent-hover">{t("live.open")}<ArrowRight size={16} aria-hidden /></button>
            <button type="button" onClick={() => setAgain((a) => a + 1)} className="inline-flex h-11 items-center gap-2 rounded-[var(--radius-control)] border border-white/25 px-4 text-sm font-medium text-white transition-colors hover:border-white/60"><RotateCw size={16} aria-hidden />{t("live.again")}</button>
          </div>
        </div>
        <div className="flex min-w-0 flex-col border-t border-white/10 p-5 sm:p-8 lg:border-l lg:border-t-0">
          <div className="flex min-h-24 items-center"><Wires ir={ir} /></div>
          <Rain hits={fits ? hits : []} probs={probs} live={turning} />
          <ul className="grid" style={{ gridTemplateColumns: `repeat(${size}, minmax(0, 1fr))` }}>
            {probs.map((_, i) => <li key={i} className={`pt-2 text-center transition-opacity ${turning ? "opacity-40" : ""}`}><span className="block font-mono text-sm" style={{ color: HUES[i] }}>{ket(i, n)}</span><span className="block text-lg font-semibold tabular-nums">{counts[i]}</span></li>)}
          </ul>
          <p className="mt-4 min-h-12 text-[15px] leading-relaxed text-white/90" aria-live="polite">{turning ? t("live.turning") : says}</p>
          <p className="mt-1 text-xs text-white/60">{t("live.honest")}</p>
        </div>
      </div>
    </section>
  );
}
