// Q-сфера (как в IBM Quantum Composer): весь вектор состояния на одной сфере.
// Базисное состояние |b⟩ лежит на широте по числу единиц w: θ = π·w/n (|00…0⟩ — северный полюс,
// |11…1⟩ — южный); состояния с одинаковым w равномерно разложены по своему кольцу.
// Размер точки — вероятность |a|², цвет — фаза a. Глобальная фаза ненаблюдаема, поэтому все фазы
// сдвигаются так, чтобы у самой большой амплитуды фаза была 0 (так же делает Qiskit).
// Рисуем в SVG своей проекцией: без three.js, сфера вращается мышью, пальцем и стрелками.
// «Живая» сфера: сама медленно вращается, замирает под курсором и при фокусе, после броска
// мышью докручивается по инерции, а при смене состояния точки плавно перетекают к новым
// вероятностям и фазам. При «уменьшении движения» в системе — без анимации.

import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { useTranslation } from "react-i18next";

export interface QNode {
  index: number;
  label: string;
  p: number;
  /** Фаза после снятия глобальной, в [0, 2π). */
  phase: number;
  x: number;
  y: number;
  z: number;
}

const popcount = (i: number) => {
  let c = 0;
  for (; i; i >>= 1) c += i & 1;
  return c;
};

export function qsphereNodes(sv: [number, number][], eps = 1e-8): QNode[] {
  const n = Math.round(Math.log2(sv.length));
  const byWeight: number[][] = Array.from({ length: n + 1 }, () => []);
  sv.forEach((_, i) => byWeight[popcount(i)].push(i));
  let top = 0;
  sv.forEach(([re, im], i) => {
    if (re * re + im * im > sv[top][0] ** 2 + sv[top][1] ** 2 + 1e-12) top = i;
  });
  const global = Math.atan2(sv[top][1], sv[top][0]);
  const nodes: QNode[] = [];
  byWeight.forEach((ring, w) => {
    const theta = n ? (Math.PI * w) / n : 0;
    ring.forEach((i, j) => {
      const [re, im] = sv[i];
      const p = re * re + im * im;
      if (p < eps) return;
      const phi = (2 * Math.PI * j) / ring.length;
      let phase = Math.atan2(im, re) - global;
      phase = ((phase % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);
      if (phase > 2 * Math.PI - 1e-9) phase = 0;
      nodes.push({
        index: i,
        label: i.toString(2).padStart(n, "0"),
        p,
        phase,
        x: Math.sin(theta) * Math.cos(phi),
        y: Math.sin(theta) * Math.sin(phi),
        z: Math.cos(theta),
      });
    });
  });
  return nodes;
}

/** Цвет фазы — тот же, что в таблице вектора состояния. */
export const phaseColor = (phase: number) => `hsl(${((phase / Math.PI) * 180 + 360) % 360} 70% 50%)`;

const DEG = Math.PI / 180;

interface View {
  yaw: number;
  elev: number;
}
const START: View = { yaw: -35 * DEG, elev: 18 * DEG };

/** Поворот вокруг вертикали (yaw) и взгляд сверху под углом elev; лёгкая перспектива. */
function project(v: View, x: number, y: number, z: number, C: number, R: number) {
  const x1 = x * Math.cos(v.yaw) - y * Math.sin(v.yaw);
  const y1 = x * Math.sin(v.yaw) + y * Math.cos(v.yaw);
  const up = y1 * Math.sin(v.elev) + z * Math.cos(v.elev);
  const depth = -y1 * Math.cos(v.elev) + z * Math.sin(v.elev); // > 0 — ближе к зрителю
  const f = 4 / (4 - depth);
  return { px: C + R * f * x1, py: C - R * f * up, depth, f };
}

/** Кольцо широты θ: передняя половина сплошной линией, задняя — пунктиром. */
function ringPaths(v: View, theta: number, C: number, R: number) {
  const front: string[] = [];
  const back: string[] = [];
  let prev: boolean | null = null;
  for (let i = 0; i <= 72; i++) {
    const a = (i / 72) * 2 * Math.PI;
    const p = project(v, Math.sin(theta) * Math.cos(a), Math.sin(theta) * Math.sin(a), Math.cos(theta), C, R);
    const isFront = p.depth >= 0;
    const seg = `${p.px.toFixed(1)} ${p.py.toFixed(1)}`;
    const list = isFront ? front : back;
    list.push(`${prev === isFront ? "L" : "M"}${seg}`);
    prev = isFront;
  }
  return { front: front.join(""), back: back.join("") };
}

function PhaseWheel() {
  const { t } = useTranslation();
  // conic-gradient идёт по часовой от «3 часов», фаза — против часовой: оттенок 360 − угол.
  const stops = Array.from({ length: 13 }, (_, k) => `hsl(${(360 - 30 * k) % 360} 70% 50%) ${30 * k}deg`).join(", ");
  return (
    <div className="relative h-[84px] w-[84px] shrink-0 text-[9px] text-muted" aria-hidden>
      <div className="absolute inset-[12px] rounded-full" style={{ background: `conic-gradient(from 90deg, ${stops})` }} />
      <div className="absolute inset-[22px] flex items-center justify-center rounded-full bg-[var(--color-panel)] text-[9px]">
        {t("results.phase")}
      </div>
      <span className="absolute left-1/2 top-0 -translate-x-1/2">π/2</span>
      <span className="absolute bottom-0 left-1/2 -translate-x-1/2">3π/2</span>
      <span className="absolute left-0 top-1/2 -translate-y-1/2">π</span>
      <span className="absolute right-0 top-1/2 -translate-y-1/2">0</span>
    </div>
  );
}

/** Фаза для подписи: кратные π/4 — дробью, как в IBM (π/2, 3π/4), остальные — десятичной. */
export const fmtPhase = (ph: number) => {
  const q = ph / (Math.PI / 4);
  const r = Math.round(q);
  if (Math.abs(q - r) > 1e-3) return `${(ph / Math.PI).toFixed(3)}π`;
  return ["0", "π/4", "π/2", "3π/4", "π", "5π/4", "3π/2", "7π/4"][((r % 8) + 8) % 8];
};

/** Положения всех 2ⁿ базисных состояний на сфере — не зависят от амплитуд (как в qsphereNodes). */
function positions(n: number): [number, number, number][] {
  const out: [number, number, number][] = new Array(2 ** n);
  const byWeight: number[][] = Array.from({ length: n + 1 }, () => []);
  for (let i = 0; i < 2 ** n; i++) byWeight[popcount(i)].push(i);
  byWeight.forEach((ring, w) => {
    const theta = n ? (Math.PI * w) / n : 0;
    ring.forEach((i, j) => {
      const phi = (2 * Math.PI * j) / ring.length;
      out[i] = [Math.sin(theta) * Math.cos(phi), Math.sin(theta) * Math.sin(phi), Math.cos(theta)];
    });
  });
  return out;
}

/** Оболочка из частиц (спираль Фибоначчи) — даёт сфере объём. */
const SHELL = Array.from({ length: 140 }, (_, i) => {
  const z = 1 - (2 * (i + 0.5)) / 140;
  const r = Math.sqrt(1 - z * z);
  const a = Math.PI * (3 - Math.sqrt(5)) * i;
  return [Math.cos(a) * r, Math.sin(a) * r, z] as const;
});

const reducedMotion = () => typeof window !== "undefined" && !!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
const SPIN = 0.12; // рад/с
const MORPH = 0.6; // с — переход к новому состоянию
const MAX_ANIMATED = 128; // больше точек — без самовращения, чтобы не грузить страницу

interface Shown {
  p: Float64Array;
  phase: Float64Array;
}
const shownOf = (sv: [number, number][]): Shown => {
  const p = new Float64Array(sv.length);
  const phase = new Float64Array(sv.length);
  for (const q of qsphereNodes(sv)) {
    p[q.index] = q.p;
    phase[q.index] = q.phase;
  }
  return { p, phase };
};

export function QSphere({
  sv,
  showState = true,
  showPhase = false,
  size = 320,
  wheel = true,
}: {
  sv: [number, number][];
  showState?: boolean;
  showPhase?: boolean;
  size?: number;
  wheel?: boolean; // круг фаз рядом со сферой
}) {
  const { t } = useTranslation();
  const uid = useId().replace(/:/g, "");
  const C = size / 2;
  const R = size * 0.35;
  const n = Math.round(Math.log2(sv.length));
  const pos = useMemo(() => positions(n), [n]);
  const target = useMemo(() => shownOf(sv), [sv]);
  const nodes = qsphereNodes(sv);
  const still = reducedMotion();
  const spins = !still && nodes.length <= MAX_ANIMATED;

  const [view, setView] = useState<View>(START);
  const [clock, setClock] = useState(0); // время для мерцания частиц
  const [shown, setShown] = useState<Shown>(target);
  const shownRef = useRef(shown);
  shownRef.current = shown;
  const live = useRef({ view: START, vy: 0, ve: 0, spin: 1, hover: false, focus: false, drag: null as null | { x: number; y: number } });
  const morph = useRef({ from: target, to: target, start: -1 });

  // новое состояние — плавный переход от того, что показано сейчас
  useEffect(() => {
    const now = shownRef.current;
    if (still || now.p.length !== target.p.length) {
      setShown(target);
      morph.current = { from: target, to: target, start: -1 };
    } else {
      morph.current = { from: now, to: target, start: performance.now() };
    }
  }, [target, still]);

  useEffect(() => {
    if (still) return;
    let raf = 0;
    let prev = performance.now();
    const tick = (now: number) => {
      const dt = Math.min(0.05, (now - prev) / 1000);
      prev = now;
      const L = live.current;
      if (!L.drag) {
        L.spin += ((L.hover || L.focus || !spins ? 0 : 1) - L.spin) * Math.min(1, dt * 4);
        const yaw = L.view.yaw + L.vy + SPIN * dt * L.spin;
        const elev = Math.max(-80 * DEG, Math.min(80 * DEG, L.view.elev + L.ve));
        L.vy *= 0.92;
        L.ve *= 0.92;
        if (Math.abs(yaw - L.view.yaw) > 1e-6 || Math.abs(elev - L.view.elev) > 1e-6) {
          L.view = { yaw, elev };
          setView(L.view);
        }
      }
      const m = morph.current;
      if (m.start >= 0) {
        const u = Math.min(1, (now - m.start) / (MORPH * 1000));
        const e = u * u * (3 - 2 * u);
        const p = new Float64Array(m.to.p.length);
        const phase = new Float64Array(m.to.p.length);
        for (let i = 0; i < p.length; i++) {
          p[i] = m.from.p[i] + (m.to.p[i] - m.from.p[i]) * e;
          let d = m.to.phase[i] - m.from.phase[i];
          if (d > Math.PI) d -= 2 * Math.PI;
          if (d < -Math.PI) d += 2 * Math.PI;
          phase[i] = m.from.p[i] < 1e-9 ? m.to.phase[i] : m.from.phase[i] + d * e;
        }
        setShown({ p, phase });
        if (u >= 1) m.start = -1;
      }
      if (spins) setClock(now / 1000);
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [still, spins]);

  const setBoth = (v: View) => {
    live.current.view = v;
    setView(v);
  };
  const showAll = nodes.length <= 16;
  const labelled = new Set([...nodes].sort((a, b) => b.p - a.p).slice(0, showAll ? 16 : 8).map((q) => q.index));

  const clampElev = (e: number) => Math.max(-80 * DEG, Math.min(80 * DEG, e));
  const onDown = (e: PointerEvent<SVGSVGElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    live.current.drag = { x: e.clientX, y: e.clientY };
    live.current.vy = 0;
    live.current.ve = 0;
  };
  const onMove = (e: PointerEvent<SVGSVGElement>) => {
    const d = live.current.drag;
    if (!d) return;
    const dy = (e.clientX - d.x) * 0.01;
    const de = (e.clientY - d.y) * 0.01;
    live.current.drag = { x: e.clientX, y: e.clientY };
    live.current.vy = dy; // скорость броска — для инерции
    live.current.ve = de;
    setBoth({ yaw: live.current.view.yaw + dy, elev: clampElev(live.current.view.elev + de) });
  };
  const onUp = () => {
    live.current.drag = null;
    if (still) {
      live.current.vy = 0;
      live.current.ve = 0;
    }
  };
  const onKey = (e: KeyboardEvent<SVGSVGElement>) => {
    const step = 10 * DEG;
    const next: Record<string, View> = {
      ArrowLeft: { ...view, yaw: view.yaw - step },
      ArrowRight: { ...view, yaw: view.yaw + step },
      ArrowUp: { ...view, elev: clampElev(view.elev - step) },
      ArrowDown: { ...view, elev: clampElev(view.elev + step) },
      Home: START,
    };
    if (next[e.key]) {
      e.preventDefault();
      setBoth(next[e.key]);
    }
  };

  const rings = Array.from({ length: n + 1 }, (_, w) => w)
    .filter((w) => w > 0 && w < n)
    .map((w) => ({ w, ...ringPaths(view, (Math.PI * w) / n, C, R) }));
  const equator = n % 2 === 0 ? null : ringPaths(view, Math.PI / 2, C, R); // при чётном n экватор уже среди колец
  const axisTop = project(view, 0, 0, 1, C, R);
  const axisBottom = project(view, 0, 0, -1, C, R);
  const byIndex = new Map(nodes.map((q) => [q.index, q]));
  const items = Array.from(shown.p, (p, i) => ({ i, p }))
    .filter(({ p }) => p > 1e-4)
    .map(({ i, p }) => ({ i, p, phase: shown.phase[i], label: i.toString(2).padStart(n, "0"), ...project(view, ...pos[i], C, R) }))
    .sort((a, b) => a.depth - b.depth);
  const summary = [...nodes]
    .sort((a, b) => b.p - a.p)
    .slice(0, 8)
    .map((q) => `|${q.label}⟩ ${(q.p * 100).toFixed(1)}% ${(q.phase / Math.PI).toFixed(2)}π`)
    .join(", ");

  return (
    <div className="flex flex-col-reverse items-center justify-center gap-2 sm:flex-row sm:items-end">
      {wheel && <PhaseWheel />}
      <svg
        width={size}
        height={size}
        viewBox={`0 0 ${size} ${size}`}
        className="max-w-full cursor-grab touch-none select-none rounded-[var(--radius-control)] outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-accent)] active:cursor-grabbing"
        role="img"
        tabIndex={0}
        aria-label={t("results.qsphereAria", { states: summary })}
        onPointerDown={onDown}
        onPointerMove={onMove}
        onPointerUp={onUp}
        onPointerCancel={onUp}
        onPointerEnter={() => (live.current.hover = true)}
        onPointerLeave={() => (live.current.hover = false)}
        onFocus={() => (live.current.focus = true)}
        onBlur={() => (live.current.focus = false)}
        onDoubleClick={() => setBoth(START)}
        onKeyDown={onKey}
        data-testid="qsphere"
      >
        <defs>
          <radialGradient id={`${uid}-shade`} cx="38%" cy="32%" r="75%">
            <stop offset="0%" stopColor="var(--color-panel)" stopOpacity={0.95} />
            <stop offset="70%" stopColor="var(--color-sunken)" stopOpacity={0.9} />
            <stop offset="100%" stopColor="var(--color-line)" stopOpacity={0.9} />
          </radialGradient>
          <radialGradient id={`${uid}-glow`}>
            <stop offset="55%" stopColor="var(--color-accent)" stopOpacity={0.16} />
            <stop offset="100%" stopColor="var(--color-accent)" stopOpacity={0} />
          </radialGradient>
        </defs>
        <circle cx={C} cy={C} r={R * 1.38} fill={`url(#${uid}-glow)`} />
        <circle cx={C} cy={C} r={R} fill={`url(#${uid}-shade)`} stroke="var(--color-line)" />
        {SHELL.map(([x, y, z], i) => {
          const q = project(view, x, y, z, C, R);
          const a = (0.12 + 0.45 * ((q.depth + 1) / 2) ** 2) * (spins ? 0.65 + 0.35 * Math.sin(clock * 1.2 + i * 2.1) : 1);
          return <circle key={i} cx={q.px} cy={q.py} r={0.9 * q.f} fill="var(--color-muted)" opacity={a} />;
        })}
        {rings.map((r) => (
          <path key={`b${r.w}`} d={r.back} fill="none" stroke="var(--color-line)" strokeDasharray="2 3" />
        ))}
        {equator && <path d={equator.back} fill="none" stroke="var(--color-line)" strokeDasharray="2 3" />}
        <line x1={axisTop.px} y1={axisTop.py} x2={axisBottom.px} y2={axisBottom.py} stroke="var(--color-line)" strokeDasharray="1 3" />
        {items.map(({ i, p, phase, label, px, py, depth, f }) => {
          const behind = depth < 0;
          const color = phaseColor(phase);
          const r = (2.5 + (size / 36) * Math.sqrt(p)) * f;
          const q = byIndex.get(i);
          return (
            <g key={i} opacity={behind ? 0.45 : 1}>
              <line x1={C} y1={C} x2={px} y2={py} stroke={color} strokeWidth={1.6} />
              <circle
                cx={px}
                cy={py}
                r={r}
                fill={color}
                stroke="var(--color-panel)"
                strokeWidth={1}
                style={behind ? undefined : { filter: `drop-shadow(0 0 ${(2 + 6 * Math.sqrt(p)).toFixed(1)}px ${color})` }}
              >
                {q && (
                  <title>
                    |{q.label}⟩ — {t("results.probability")} {(q.p * 100).toFixed(1)} %, {t("results.phase")} {fmtPhase(q.phase)}
                  </title>
                )}
              </circle>
              {q && labelled.has(i) && (showState || showPhase) && (
                <text
                  x={px + (px >= C ? r + 3 : -r - 3)}
                  y={py + 3}
                  fontSize={behind ? 9 : 11}
                  fontFamily="var(--font-mono)"
                  fill={behind ? "var(--color-muted)" : "var(--color-ink)"}
                  textAnchor={px >= C ? "start" : "end"}
                >
                  {[showState && `|${label}⟩`, showPhase && fmtPhase(q.phase)].filter(Boolean).join(" ")}
                </text>
              )}
            </g>
          );
        })}
        {rings.map((r) => (
          <path key={`f${r.w}`} d={r.front} fill="none" stroke="var(--color-muted)" strokeOpacity={0.5} />
        ))}
        {equator && <path d={equator.front} fill="none" stroke="var(--color-muted)" strokeOpacity={0.5} />}
        <circle cx={C} cy={C} r={2} fill="var(--color-muted)" />
      </svg>
    </div>
  );
}
