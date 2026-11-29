// Сцена на панели входа: схема на трёх проводах «втекает» в Q-сферу.
// Курсор идёт по схеме; на каждом гейте вектор состояния пересчитывается настоящим
// симулятором (8 комплексных амплитуд), и сфера плавно переходит к новому состоянию.
// После схемы — измерение: исходы выпадают с вероятностями |a|², под схемой копится счёт.
// Две схемы по очереди. При «уменьшении движения» — один неподвижный кадр с итогом GHZ.

import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

const N = 3;
const DIM = 2 ** N;
type Cx = [number, number];
type Gate = { g: "h" | "x" | "z" | "s" | "t"; q: number } | { g: "cx"; c: number; q: number };
interface Program {
  id: "ghz" | "phases";
  gates: Gate[];
}

const PROGRAMS: Program[] = [
  { id: "ghz", gates: [{ g: "h", q: 0 }, { g: "cx", c: 0, q: 1 }, { g: "cx", c: 1, q: 2 }, { g: "z", q: 0 }] },
  { id: "phases", gates: [{ g: "h", q: 0 }, { g: "h", q: 1 }, { g: "h", q: 2 }, { g: "t", q: 0 }, { g: "s", q: 1 }] },
];

// ---------- симулятор вектора состояния (порядок битов как в Qiskit: |q2 q1 q0⟩) ----------

const mul = (a: Cx, b: Cx): Cx => [a[0] * b[0] - a[1] * b[1], a[0] * b[1] + a[1] * b[0]];
const PHASE: Record<"z" | "s" | "t", Cx> = { z: [-1, 0], s: [0, 1], t: [Math.SQRT1_2, Math.SQRT1_2] };

function apply(state: Cx[], gate: Gate): Cx[] {
  const s = state.map((a) => [...a] as Cx);
  const bit = 1 << gate.q;
  for (let i = 0; i < DIM; i++) {
    if (gate.g === "h" && !(i & bit)) {
      const [a, b] = [s[i], s[i | bit]];
      s[i] = [(a[0] + b[0]) * Math.SQRT1_2, (a[1] + b[1]) * Math.SQRT1_2];
      s[i | bit] = [(a[0] - b[0]) * Math.SQRT1_2, (a[1] - b[1]) * Math.SQRT1_2];
    } else if (gate.g === "x" && !(i & bit)) {
      [s[i], s[i | bit]] = [s[i | bit], s[i]];
    } else if (gate.g === "cx" && i & (1 << gate.c) && !(i & bit)) {
      [s[i], s[i | bit]] = [s[i | bit], s[i]];
    } else if ((gate.g === "z" || gate.g === "s" || gate.g === "t") && i & bit) {
      s[i] = mul(s[i], PHASE[gate.g]);
    }
  }
  return s;
}

const ZERO: Cx[] = Array.from({ length: DIM }, (_, i): Cx => (i === 0 ? [1, 0] : [0, 0]));

/** Раскладка по колонкам, как в редакторе: гейт встаёт в первую колонку, где свободны его провода. */
function columns(gates: Gate[]): Gate[][] {
  const last = new Array(N).fill(-1);
  const cols: Gate[][] = [];
  for (const g of gates) {
    const wires = g.g === "cx" ? range(Math.min(g.c, g.q), Math.max(g.c, g.q)) : [g.q];
    const col = Math.max(...wires.map((w) => last[w])) + 1;
    wires.forEach((w) => (last[w] = col));
    (cols[col] ??= []).push(g);
  }
  return cols;
}
const range = (a: number, b: number) => Array.from({ length: b - a + 1 }, (_, i) => a + i);
/** Состояния после каждой колонки: [0] — |000⟩, [k] — после k колонок. */
const trajectory = (cols: Gate[][]) => cols.reduce<Cx[][]>((acc, col) => [...acc, col.reduce(apply, acc[acc.length - 1])], [ZERO]);

/** Вероятности и фазы относительно самой большой амплитуды (глобальная фаза снята, как в QSphere.tsx). */
function display(state: Cx[]) {
  const p = state.map(([re, im]) => re * re + im * im);
  const ref = p.indexOf(Math.max(...p));
  const r0 = Math.atan2(state[ref][1], state[ref][0]);
  return state.map(([re, im], k) => ({ p: p[k], phase: (((Math.atan2(im, re) - r0) % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI) }));
}

const label = (k: number) => `|${k.toString(2).padStart(N, "0")}⟩`;

/** Запись состояния формулой: (|000⟩ − |111⟩)/√2. Фазы — кратные π/4, как у наших гейтов. */
function ket(state: Cx[]): string {
  const terms = display(state).map((d, k) => ({ ...d, k })).filter((d) => d.p > 1e-9);
  const coef = ["", "e^(iπ/4)", "i", "e^(i3π/4)", "−", "e^(−i3π/4)", "−i", "e^(−iπ/4)"];
  const parts = terms.map(({ phase, k }, i) => {
    const c = coef[Math.round(phase / (Math.PI / 4)) % 8];
    const neg = c.startsWith("−");
    const body = (neg ? c.slice(1) : c) + label(k);
    return i === 0 ? (neg ? "−" : "") + body : `${neg ? " − " : " + "}${body}`;
  });
  const shown = parts.length > 4 ? [...parts.slice(0, 4), " + …"] : parts;
  const norm = { 1: "", 2: "/√2", 4: "/2", 8: "/(2√2)" }[terms.length] ?? "";
  return terms.length === 1 ? shown.join("") : `(${shown.join("")})${norm}`;
}

// ---------- геометрия Q-сферы ----------

type Vec = [number, number, number];
const ones = (k: number) => [...k.toString(2)].filter((b) => b === "1").length;
const POS: Vec[] = (() => {
  const seen = new Map<number, number>();
  const count = (w: number) => Array.from({ length: DIM }, (_, k) => k).filter((k) => ones(k) === w).length;
  return Array.from({ length: DIM }, (_, k) => {
    const w = ones(k);
    const j = seen.get(w) ?? 0;
    seen.set(w, j + 1);
    const th = (Math.PI * w) / N;
    const ph = (2 * Math.PI * j) / count(w) + w * 0.9;
    return [Math.sin(th) * Math.cos(ph), Math.cos(th), Math.sin(th) * Math.sin(ph)];
  });
})();
const SHELL: Vec[] = Array.from({ length: 360 }, (_, i) => {
  const y = 1 - (2 * (i + 0.5)) / 360;
  const r = Math.sqrt(1 - y * y);
  const a = Math.PI * (3 - Math.sqrt(5)) * i;
  return [Math.cos(a) * r, y, Math.sin(a) * r];
});

// ---------- расписание одного прохода ----------

const INTRO = 1.0;
const STEP = 1.25;
const SHOT_EVERY = 0.22;
const SHOTS = 24;
const HOLD = 1.6;
const duration = (cols: Gate[][]) => INTRO + cols.length * STEP + SHOTS * SHOT_EVERY + HOLD;
const ease = (u: number) => (u < 0 ? 0 : u > 1 ? 1 : u * u * (3 - 2 * u));

/** Исходы измерения — детерминированно по зерну, чтобы каждый проход был одинаковым. */
function outcomes(state: Cx[], seed: number): number[] {
  const p = display(state).map((d) => d.p);
  let x = seed;
  return Array.from({ length: SHOTS }, () => {
    x = (x * 16807) % 2147483647;
    let u = (x - 1) / 2147483646;
    for (let k = 0; k < DIM; k++) if ((u -= p[k]) <= 0) return k;
    return DIM - 1;
  });
}

interface Caption {
  program: Program["id"];
  step: number; // 0 — до первого гейта, gates.length — все гейты применены
  gates?: Gate[];
  total: number;
  formula: string;
  shots: number;
  counts: [string, number][];
}

export function HeroScene() {
  const { t } = useTranslation();
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  const [cap, setCap] = useState<Caption>({ program: "ghz", step: 0, total: 1, formula: "|000⟩", shots: 0, counts: [] });

  useEffect(() => {
    const canvas = canvasRef.current;
    const box = boxRef.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !box || !ctx) return;
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    let W = 0;
    let H = 0;
    const resize = () => {
      W = box.clientWidth;
      H = box.clientHeight;
      canvas.width = W * dpr;
      canvas.height = H * dpr;
      canvas.style.width = `${W}px`;
      canvas.style.height = `${H}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(box);

    const runs = PROGRAMS.map((p, i) => {
      const cols = columns(p.gates);
      const traj = trajectory(cols);
      return { p, cols, traj, shots: outcomes(traj[cols.length], 11 + i * 7), dur: duration(cols) };
    });
    const cycle = runs.reduce((s, r) => s + r.dur, 0);
    // Вращение: само по себе медленно; курсор над сферой — плавно замирает;
    // зажал и тянешь — крутится за мышью, отпустил — докручивается по инерции.
    const view3d = { rotY: 0.6, tilt: 0.34, vy: 0, vt: 0, spin: 1, hover: false, drag: false, lx: 0, ly: 0 };
    const geom = { SX: 0, SY: 0, R: 1 };
    const local = (e: PointerEvent) => {
      const r = canvas.getBoundingClientRect();
      return { x: e.clientX - r.left, y: e.clientY - r.top };
    };
    const onSphere = (x: number, y: number) => Math.hypot(x - geom.SX, y - geom.SY) < geom.R * 1.08;
    const onDown = (e: PointerEvent) => {
      const { x, y } = local(e);
      if (!onSphere(x, y)) return;
      view3d.drag = true;
      view3d.lx = e.clientX;
      view3d.ly = e.clientY;
      canvas.setPointerCapture(e.pointerId);
      canvas.style.cursor = "grabbing";
    };
    const onMove = (e: PointerEvent) => {
      if (view3d.drag) {
        const dx = e.clientX - view3d.lx;
        const dy = e.clientY - view3d.ly;
        view3d.lx = e.clientX;
        view3d.ly = e.clientY;
        view3d.vy = dx * 0.008;
        view3d.vt = dy * 0.008;
        view3d.rotY += view3d.vy;
        view3d.tilt = Math.max(-1.3, Math.min(1.3, view3d.tilt + view3d.vt));
        return;
      }
      const { x, y } = local(e);
      view3d.hover = onSphere(x, y);
      canvas.style.cursor = view3d.hover ? "grab" : "";
    };
    const onUp = (e: PointerEvent) => {
      if (!view3d.drag) return;
      view3d.drag = false;
      canvas.releasePointerCapture(e.pointerId);
      const { x, y } = local(e);
      view3d.hover = onSphere(x, y);
      canvas.style.cursor = view3d.hover ? "grab" : "";
    };
    const onLeave = () => {
      if (!view3d.drag) {
        view3d.hover = false;
        canvas.style.cursor = "";
      }
    };
    canvas.addEventListener("pointerdown", onDown);
    canvas.addEventListener("pointermove", onMove);
    canvas.addEventListener("pointerup", onUp);
    canvas.addEventListener("pointercancel", onUp);
    canvas.addEventListener("pointerleave", onLeave);
    let prevTime = 0;

    let lastCaption = "";
    const draw = (time: number) => {
      // какой проход и где в нём
      let local = time % cycle;
      let idx = 0;
      while (local >= runs[idx].dur) local -= runs[idx++].dur;
      const run = runs[idx];
      // конечное состояние прошлого прохода; самый первый проход начинается с |000⟩
      const prevFinal = time < INTRO ? ZERO : runs[(idx + runs.length - 1) % runs.length].traj.at(-1)!;
      const { p: prog, cols, traj } = run;
      const gatesEnd = INTRO + cols.length * STEP;
      const head = (local - INTRO) / STEP; // курсор в единицах гейтов: гейт i срабатывает при head = i
      const n = cols.length;
      const step = head < 0 ? 0 : Math.min(n, Math.floor(head) + 1); // сколько гейтов пройдено
      // до первой колонки — сброс прошлого результата в |000⟩, без затемнения сцены
      const u = step === 0 ? ease(local / (INTRO * 0.8)) : ease((head - (step - 1)) / 0.5);
      const A = display(step === 0 ? prevFinal : traj[step - 1]);
      const B = display(traj[step]);
      const view = A.map((a, k) => {
        const b = B[k];
        let d = b.phase - a.phase;
        if (d > Math.PI) d -= 2 * Math.PI;
        if (d < -Math.PI) d += 2 * Math.PI;
        return { p: a.p + (b.p - a.p) * u, phase: a.p < 1e-9 ? b.phase : a.phase + d * u };
      });
      const shotIdx = local < gatesEnd ? -1 : Math.min(SHOTS, Math.floor((local - gatesEnd) / SHOT_EVERY) + 1);
      // меняются только гейты на проводах: старые гаснут в конце прохода, новые проявляются
      const gateAlpha = Math.min(1, local / 0.5, (run.dur - local) / 0.5);

      // подпись — в DOM, обновляем только при изменении
      const counts = new Map<string, number>();
      for (let i = 0; i < Math.max(0, shotIdx); i++) counts.set(label(run.shots[i]).slice(1, -1), (counts.get(label(run.shots[i]).slice(1, -1)) ?? 0) + 1);
      const next: Caption = {
        program: prog.id,
        step,
        gates: step > 0 ? cols[step - 1] : undefined,
        total: n,
        formula: ket(traj[step]),
        shots: Math.max(0, shotIdx),
        counts: [...counts].sort((a, b) => b[1] - a[1]),
      };
      const key = JSON.stringify(next);
      if (key !== lastCaption) {
        lastCaption = key;
        setCap(next);
      }

      ctx.clearRect(0, 0, W, H);

      // раскладка: сфера справа, провода схемы слева входят в неё
      const R = Math.min(190, H * 0.38, W * 0.27);
      const SX = W - R - Math.max(24, W * 0.07);
      const SY = H * 0.46;
      const WX0 = 4;
      const WX1 = SX - R * 0.98;
      const wireY = [-1, 0, 1].map((i) => SY - 26 + i * 38);
      const gateX = (i: number) => WX0 + 70 + (i * (WX1 - WX0 - 120)) / Math.max(1, n - 1);

      // проекция сферы
      geom.SX = SX;
      geom.SY = SY;
      geom.R = R;
      const dt = Math.min(0.05, Math.max(0, time - prevTime));
      prevTime = time;
      if (!view3d.drag) {
        view3d.spin += ((view3d.hover ? 0 : 1) - view3d.spin) * Math.min(1, dt * 4); // плавная остановка под курсором
        view3d.rotY += view3d.vy + 0.12 * dt * view3d.spin;
        view3d.tilt = Math.max(-1.3, Math.min(1.3, view3d.tilt + view3d.vt));
        view3d.tilt += (0.34 - view3d.tilt) * Math.min(1, dt * 0.6) * view3d.spin; // без мыши — к обычному наклону
        view3d.vy *= 0.94; // инерция после броска
        view3d.vt *= 0.94;
      }
      const { rotY, tilt } = view3d;
      const [cy, sy, cx, sx] = [Math.cos(rotY), Math.sin(rotY), Math.cos(tilt), Math.sin(tilt)];
      const project = ([x, y, z]: Vec) => {
        const x1 = x * cy + z * sy;
        const z1 = -x * sy + z * cy;
        const y2 = y * cx - z1 * sx;
        const z2 = y * sx + z1 * cx;
        const s = 4 / (4 - z2);
        return { x: SX + x1 * R * s, y: SY - y2 * R * s, z: z2, s };
      };
      const depth = (z: number) => 0.3 + 0.7 * ((z + 1) / 2);

      // свечение
      const glow = ctx.createRadialGradient(SX, SY, 0, SX, SY, R * 1.4);
      glow.addColorStop(0, "rgba(69,137,255,0.13)");
      glow.addColorStop(1, "rgba(69,137,255,0)");
      ctx.fillStyle = glow;
      ctx.fillRect(SX - R * 1.5, SY - R * 1.5, R * 3, R * 3);

      // провода: слева — схема, справа сходятся в центр сферы
      wireY.forEach((y, q) => {
        ctx.strokeStyle = "rgba(255,255,255,0.22)";
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(WX0 + 26, y);
        ctx.lineTo(WX1, y);
        ctx.stroke();
        const g = ctx.createLinearGradient(WX1, 0, SX, 0);
        g.addColorStop(0, "rgba(255,255,255,0.22)");
        g.addColorStop(1, "rgba(255,255,255,0)");
        ctx.strokeStyle = g;
        ctx.beginPath();
        ctx.moveTo(WX1, y);
        ctx.bezierCurveTo(WX1 + R * 0.45, y, SX - R * 0.5, SY, SX, SY);
        ctx.stroke();
        ctx.fillStyle = "rgba(255,255,255,0.45)";
        ctx.font = "11px 'IBM Plex Mono', monospace";
        ctx.fillText(`q${q}`, WX0, y + 4);
      });

      ctx.globalAlpha = gateAlpha;
      // гейты; пройденные — ярче
      cols.forEach((col, i) => col.forEach((gate) => {
        const x = gateX(i);
        const done = head >= i;
        const lit = Math.max(0, 1 - Math.abs(head - i) * 2.5);
        const a = done ? 1 : 0.4;
        if (gate.g === "cx") {
          const [yc, yt] = [wireY[gate.c], wireY[gate.q]];
          ctx.strokeStyle = `rgba(8,189,186,${a})`;
          ctx.fillStyle = `rgba(8,189,186,${a})`;
          ctx.lineWidth = 1.6;
          ctx.beginPath();
          ctx.moveTo(x, yc);
          ctx.lineTo(x, yt + (yt > yc ? 9 : -9));
          ctx.stroke();
          ctx.beginPath();
          ctx.arc(x, yc, 3.5, 0, Math.PI * 2);
          ctx.fill();
          ctx.beginPath();
          ctx.arc(x, yt, 9, 0, Math.PI * 2);
          ctx.moveTo(x - 9, yt);
          ctx.lineTo(x + 9, yt);
          ctx.stroke();
        } else {
          const color = { h: "250,77,86", x: "69,137,255", z: "69,137,255", s: "17,146,232", t: "17,146,232" }[gate.g];
          const y = wireY[gate.q];
          ctx.shadowColor = `rgba(${color},0.9)`;
          ctx.shadowBlur = 16 * lit;
          ctx.fillStyle = `rgba(${color},${a})`;
          ctx.beginPath();
          ctx.roundRect(x - 12, y - 12, 24, 24, 4);
          ctx.fill();
          ctx.shadowBlur = 0;
          ctx.fillStyle = `rgba(11,11,11,${done ? 0.9 : 0.6})`;
          ctx.font = "600 12px 'IBM Plex Sans', sans-serif";
          ctx.textAlign = "center";
          ctx.fillText(gate.g.toUpperCase(), x, y + 4);
          ctx.textAlign = "start";
        }
      }));

      // курсор выполнения: проходит гейт ровно в момент, когда тот срабатывает
      if (head > -0.7 && head < n - 0.3) {
        const x = gateX(head);
        const top = wireY[0] - 22;
        const h = wireY[2] - wireY[0] + 44;
        const g = ctx.createLinearGradient(x - 18, 0, x + 2, 0);
        g.addColorStop(0, "rgba(120,169,255,0)");
        g.addColorStop(1, "rgba(120,169,255,0.35)");
        ctx.fillStyle = g;
        ctx.fillRect(x - 18, top, 20, h);
        ctx.fillStyle = "rgba(120,169,255,0.9)";
        ctx.fillRect(x, top, 1.5, h);
      }

      ctx.globalAlpha = 1;

      // сфера: контур, параллели, меридианы, частицы
      ctx.lineWidth = 1;
      ctx.strokeStyle = "rgba(255,255,255,0.18)";
      ctx.beginPath();
      ctx.arc(SX, SY, R * (4 / Math.sqrt(15)), 0, Math.PI * 2);
      ctx.stroke();
      const curve = (f: (s: number) => Vec, n: number, a: number) => {
        let prev = project(f(0));
        for (let i = 1; i <= n; i++) {
          const cur = project(f(i / n));
          ctx.strokeStyle = `rgba(255,255,255,${a * depth((prev.z + cur.z) / 2)})`;
          ctx.beginPath();
          ctx.moveTo(prev.x, prev.y);
          ctx.lineTo(cur.x, cur.y);
          ctx.stroke();
          prev = cur;
        }
      };
      [1, 2].forEach((w) => {
        const th = (Math.PI * w) / N;
        curve((s) => [Math.sin(th) * Math.cos(2 * Math.PI * s), Math.cos(th), Math.sin(th) * Math.sin(2 * Math.PI * s)], 80, 0.18);
      });
      curve((s) => [Math.cos(2 * Math.PI * s), 0, Math.sin(2 * Math.PI * s)], 80, 0.12);
      for (let m = 0; m < 6; m++) {
        const ph = (Math.PI * m) / 6;
        curve((s) => [Math.sin(Math.PI * s) * Math.cos(ph), Math.cos(Math.PI * s), Math.sin(Math.PI * s) * Math.sin(ph)], 40, 0.06);
      }
      SHELL.forEach((v, i) => {
        const p = project(v);
        ctx.fillStyle = `rgba(190,210,255,${(0.05 + 0.3 * ((p.z + 1) / 2) ** 2) * (0.6 + 0.4 * Math.sin(time * 1.2 + i * 2.1))})`;
        ctx.fillRect(p.x - 0.7, p.y - 0.7, 1.4, 1.4);
      });

      // состояния: размер ~ √p, цвет — фаза; дальние рисуются первыми
      const nodes = view
        .map((d, k) => ({ ...d, k, pt: project(POS[k]) }))
        .filter((n) => n.p > 0.002)
        .sort((a, b) => a.pt.z - b.pt.z);
      const hit = shotIdx > 0 && shotIdx <= SHOTS ? run.shots[shotIdx - 1] : -1;
      const age = shotIdx > 0 ? (local - gatesEnd) % SHOT_EVERY : 1;
      ctx.font = "11px 'IBM Plex Mono', monospace";
      for (const n of nodes) {
        const dp = depth(n.pt.z);
        const hue = (n.phase * 180) / Math.PI;
        const col = (a: number) => `hsla(${hue},80%,64%,${a})`;
        ctx.strokeStyle = col(0.6 * dp);
        ctx.lineWidth = 1.3;
        ctx.beginPath();
        ctx.moveTo(SX, SY);
        ctx.lineTo(n.pt.x, n.pt.y);
        ctx.stroke();
        const r = (2.5 + 16 * Math.sqrt(n.p)) * n.pt.s;
        ctx.shadowColor = col(0.9);
        ctx.shadowBlur = 14 * dp;
        ctx.fillStyle = col(dp);
        ctx.beginPath();
        ctx.arc(n.pt.x, n.pt.y, r, 0, Math.PI * 2);
        ctx.fill();
        ctx.shadowBlur = 0;
        if (n.k === hit) {
          const k = age / SHOT_EVERY;
          ctx.strokeStyle = `rgba(255,255,255,${(1 - k) * 0.9})`;
          ctx.lineWidth = 1.5;
          ctx.beginPath();
          ctx.arc(n.pt.x, n.pt.y, r + 4 + k * 16, 0, Math.PI * 2);
          ctx.stroke();
        }
        if (n.p > 0.1) {
          ctx.fillStyle = `rgba(255,255,255,${0.75 * dp})`;
          ctx.fillText(label(n.k), n.pt.x + r + 5, n.pt.y + 4);
        }
      }
      ctx.fillStyle = "rgba(255,255,255,0.65)";
      ctx.beginPath();
      ctx.arc(SX, SY, 2.2, 0, Math.PI * 2);
      ctx.fill();
    };

    let raf = 0;
    const t0 = performance.now();
    const frame = (now: number) => {
      if (canvas.offsetParent !== null) draw((now - t0) / 1000);
      raf = requestAnimationFrame(frame);
    };
    if (reduce) draw(runs[0].dur - HOLD); // итог GHZ после измерения
    else raf = requestAnimationFrame(frame);
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      canvas.removeEventListener("pointerdown", onDown);
      canvas.removeEventListener("pointermove", onMove);
      canvas.removeEventListener("pointerup", onUp);
      canvas.removeEventListener("pointercancel", onUp);
      canvas.removeEventListener("pointerleave", onLeave);
    };
  }, []);

  const gateName = (g: Gate) => (g.g === "cx" ? `CX q${g.c} → q${g.q}` : `${g.g.toUpperCase()} q${g.q}`);
  const status =
    cap.shots > 0
      ? t("auth.scene.measure", { n: cap.shots })
      : cap.step === 0
        ? t("auth.scene.start")
        : t("auth.scene.step", { i: cap.step, n: cap.total, gate: cap.gates!.map(gateName).join(", ") });

  return (
    <div ref={boxRef} className="relative h-full w-full" aria-hidden>
      <canvas ref={canvasRef} className="absolute inset-0 touch-none" />
      <div className="absolute bottom-6 left-0 max-w-[55%] font-mono text-xs leading-relaxed">
        <div className="text-white/45">{t(`auth.scene.${cap.program}`)}</div>
        <div className="text-white/75">{status}</div>
        <div className="mt-1 text-sm text-white">|ψ⟩ = {cap.formula}</div>
        <div className="mt-1 h-4 text-white/55">{cap.counts.map(([s, n]) => `${s}: ${n}`).join("   ")}</div>
      </div>
    </div>
  );
}
