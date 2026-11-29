// Живой фон в боковых полях широкого экрана — у каждой страницы своя сцена по смыслу:
//   interference — кабинет: два источника волн, поле точек показывает интерференцию амплитуд;
//   pipeline     — задачи: частицы-задачи идут по дорожкам через стадии очередь → транспиляция →
//                  выполнение → готово, поток гуще, когда у пользователя есть задачи в работе;
//   chip         — бэкенды: решётка кубитов со связями, по связям бегут импульсы двухкубитных
//                  гейтов, активность растёт с числом бэкендов в сети и задач в очередях.
// Видна только по бокам от содержимого (маска с мягким краем), на экранах уже 1400 px не рисуется.
// Цвета — из токенов темы; при «уменьшении движения» — один неподвижный кадр.

import { useEffect, useRef } from "react";

export type AmbientScene = "interference" | "pipeline" | "chip";

const CONTENT = 1280; // max-w-7xl
const MIN_WIDTH = 1400;
const HEADER = 48; // тёмная шапка (h-12) остаётся без фона

interface Palette {
  accent: string;
  ok: string;
  muted: string;
  line: string;
}

function readPalette(): Palette {
  const css = getComputedStyle(document.documentElement);
  const v = (n: string) => css.getPropertyValue(n).trim();
  return { accent: v("--color-accent"), ok: v("--color-ok"), muted: v("--color-muted"), line: v("--color-line") };
}

/** #rrggbb + прозрачность → rgba(). */
function rgba(hex: string, a: number) {
  const h = hex.replace("#", "");
  const n = parseInt(h.length === 3 ? h.replace(/./g, "$&$&") : h, 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${Math.max(0, Math.min(1, a))})`;
}

type Draw = (ctx: CanvasRenderingContext2D, W: number, H: number, t: number, pal: Palette, sides: [number, number][]) => void;

// ---------- кабинет: интерференция ----------

const interference: Draw = (ctx, _W, H, t, pal, sides) => {
  const step = 12;
  for (const [x0, x1] of sides) {
    const cx = (x0 + x1) / 2;
    // два источника; медленно расходятся и сходятся — картина полос «дышит»
    const d = 46 + 18 * Math.sin(t * 0.15);
    const s1 = [cx - d, H * 0.34];
    const s2 = [cx + d, H * 0.34];
    const k = 0.075;
    for (let y = step / 2; y < H; y += step) {
      for (let x = x0 + step / 2; x < x1; x += step) {
        const r1 = Math.hypot(x - s1[0], y - s1[1]);
        const r2 = Math.hypot(x - s2[0], y - s2[1]);
        // сумма двух волн; интенсивность — квадрат амплитуды (как вероятность |a|²)
        const a = (Math.cos(k * r1 - t * 1.6) / Math.sqrt(1 + r1 / 120) + Math.cos(k * r2 - t * 1.6) / Math.sqrt(1 + r2 / 120)) / 2;
        const I = a * a;
        const fade = Math.min(1, (H - y) / 240) * Math.min(1, y / 80);
        ctx.fillStyle = rgba(pal.accent, (0.1 + 0.75 * I) * fade);
        const sz = 1.3 + 2.6 * I;
        ctx.fillRect(x - sz / 2, y - sz / 2, sz, sz);
      }
    }
    // фронты волн: окружность каждую длину волны, расходятся со временем
    const lambda = (2 * Math.PI) / k;
    for (const [sx, sy] of [s1, s2]) {
      for (let j = 0; j < 6; j++) {
        const r = ((t * 1.6) / k + j * lambda) % (6 * lambda);
        ctx.strokeStyle = rgba(pal.accent, 0.16 * (1 - r / (6 * lambda)));
        ctx.beginPath();
        ctx.arc(sx, sy, r, 0, Math.PI * 2);
        ctx.stroke();
      }
    }
    for (const [sx, sy] of [s1, s2]) {
      ctx.fillStyle = rgba(pal.accent, 0.8);
      ctx.beginPath();
      ctx.arc(sx, sy, 2.5, 0, Math.PI * 2);
      ctx.fill();
    }
  }
};

// ---------- задачи: конвейер стадий ----------

interface Particle {
  side: number;
  lane: number;
  y: number;
  v: number;
}
const STAGES = 4; // очередь, транспиляция, выполнение, готово

function makePipeline(activity: () => number, labels: string[]): Draw {
  const parts: Particle[] = [];
  let last = 0;
  let spawn = 0;
  let filled = false;
  return (ctx, _W, H, t, pal, sides) => {
    const dt = Math.min(0.05, t - last || 0);
    last = t;
    const lanes = 4;
    const rate = 2.2 + 4 * activity(); // частиц в секунду на сторону
    if (!filled) {
      // с первого кадра поток уже идёт по всей высоте
      filled = true;
      for (let i = 0; i < 28; i++) parts.push({ side: i % sides.length, lane: Math.floor(Math.random() * lanes), y: Math.random() * H, v: 40 + Math.random() * 30 });
    }
    spawn += rate * dt * sides.length;
    while (spawn >= 1) {
      spawn -= 1;
      parts.push({ side: Math.floor(Math.random() * sides.length), lane: Math.floor(Math.random() * lanes), y: -10, v: 40 + Math.random() * 30 });
    }
    const top = 40;
    const bandH = (H - top) / STAGES;
    sides.forEach(([x0, x1]) => {
      const lx = (l: number) => x0 + ((l + 1) * (x1 - x0)) / (lanes + 1);
      // дорожки и границы стадий
      for (let l = 0; l < lanes; l++) {
        ctx.strokeStyle = rgba(pal.muted, 0.12);
        ctx.setLineDash([2, 6]);
        ctx.beginPath();
        ctx.moveTo(lx(l), top);
        ctx.lineTo(lx(l), H);
        ctx.stroke();
      }
      ctx.setLineDash([]);
      for (let s = 0; s < STAGES; s++) {
        const y = top + s * bandH;
        if (s > 0) {
          ctx.strokeStyle = rgba(pal.muted, 0.22);
          ctx.beginPath();
          ctx.moveTo(x0 + 12, y);
          ctx.lineTo(x1 - 12, y);
          ctx.stroke();
        }
        ctx.fillStyle = rgba(s === 3 ? pal.ok : s === 2 ? pal.accent : pal.muted, 0.75);
        ctx.font = "11px 'IBM Plex Mono', monospace";
        ctx.fillText(labels[s] ?? "", x0 + 16, y + 18);
      }
    });
    for (let i = parts.length - 1; i >= 0; i--) {
      const p = parts[i];
      const stage = Math.max(0, Math.min(STAGES - 1, Math.floor((p.y - top) / bandH)));
      // в «выполнении» задачи замедляются — там они проводят больше всего времени
      p.y += p.v * dt * (stage === 2 ? 0.45 : 1);
      if (p.y > H + 10 || !sides[p.side]) {
        parts.splice(i, 1);
        continue;
      }
      const [x0, x1] = sides[p.side];
      const x = x0 + ((p.lane + 1) * (x1 - x0)) / (lanes + 1);
      const color = stage === 3 ? pal.ok : stage === 2 ? pal.accent : pal.muted;
      const glow = stage === 2 ? 0.5 + 0.5 * Math.sin(t * 6 + p.lane) : 0;
      const g = ctx.createLinearGradient(x, p.y - 26, x, p.y);
      g.addColorStop(0, rgba(color, 0));
      g.addColorStop(1, rgba(color, 0.45));
      ctx.strokeStyle = g;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(x, p.y - 26);
      ctx.lineTo(x, p.y);
      ctx.stroke();
      ctx.lineWidth = 1;
      ctx.fillStyle = rgba(color, 0.9);
      ctx.beginPath();
      ctx.arc(x, p.y, 3.5 + glow * 1.5, 0, Math.PI * 2);
      ctx.fill();
    }
  };
}

// ---------- бэкенды: квантовый чип ----------

interface Pulse {
  side: number;
  a: number;
  b: number;
  start: number;
}

function makeChip(activity: () => number): Draw {
  const pulses: Pulse[] = [];
  const lit = new Map<string, number>(); // "сторона:кубит" → момент вспышки
  let next = 0;
  return (ctx, _W, H, t, pal, sides) => {
    const gap = 58;
    sides.forEach(([x0, x1], side) => {
      const cols = Math.max(2, Math.floor((x1 - x0 - 40) / gap));
      const rows = Math.max(2, Math.floor((H - 80) / gap));
      const ox = x0 + (x1 - x0 - (cols - 1) * gap) / 2;
      const pos = (q: number) => [ox + (q % cols) * gap + ((Math.floor(q / cols) % 2) * gap) / 2, 60 + Math.floor(q / cols) * gap] as const;
      const n = cols * rows;
      const edges: [number, number][] = [];
      for (let q = 0; q < n; q++) {
        if ((q + 1) % cols !== 0) edges.push([q, q + 1]);
        if (q + cols < n) edges.push([q, q + cols]);
      }
      // связи — тонкие линии, как coupling map процессора
      ctx.strokeStyle = rgba(pal.muted, 0.16);
      for (const [a, b] of edges) {
        const [ax, ay] = pos(a);
        const [bx, by] = pos(b);
        if (ax > x1 - 10) continue;
        ctx.beginPath();
        ctx.moveTo(ax, ay);
        ctx.lineTo(bx, by);
        ctx.stroke();
      }
      // новые импульсы: гейты на случайных связях
      if (t > next) {
        next = t + 0.5 / (0.6 + 2.4 * activity());
        const [a, b] = edges[Math.floor(Math.random() * edges.length)];
        pulses.push({ side: Math.floor(Math.random() * sides.length), a, b, start: t });
      }
      for (let i = pulses.length - 1; i >= 0; i--) {
        const p = pulses[i];
        if (p.side !== side) continue;
        const u = (t - p.start) / 0.9;
        if (u > 1 || p.a >= n || p.b >= n) {
          if (u > 1) {
            lit.set(`${side}:${p.b}`, t);
            lit.set(`${side}:${p.a}`, t);
          }
          pulses.splice(i, 1);
          continue;
        }
        const [ax, ay] = pos(p.a);
        const [bx, by] = pos(p.b);
        const e = u * u * (3 - 2 * u);
        const x = ax + (bx - ax) * e;
        const y = ay + (by - ay) * e;
        ctx.strokeStyle = rgba(pal.accent, 0.5);
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.moveTo(ax, ay);
        ctx.lineTo(x, y);
        ctx.stroke();
        ctx.lineWidth = 1;
        ctx.fillStyle = rgba(pal.accent, 0.95);
        ctx.beginPath();
        ctx.arc(x, y, 2.5, 0, Math.PI * 2);
        ctx.fill();
      }
      // кубиты: вспыхивают после гейта и медленно гаснут (как релаксация T1)
      for (let q = 0; q < n; q++) {
        const [x, y] = pos(q);
        if (x > x1 - 10) continue;
        const since = t - (lit.get(`${side}:${q}`) ?? -99);
        const glow = Math.exp(-since / 1.4);
        ctx.fillStyle = rgba(pal.accent, 0.12 + 0.6 * glow);
        ctx.beginPath();
        ctx.arc(x, y, 9 + 3 * glow, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = rgba(glow > 0.05 ? pal.accent : pal.muted, 0.35 + 0.5 * glow);
        ctx.beginPath();
        ctx.arc(x, y, 9 + 3 * glow, 0, Math.PI * 2);
        ctx.stroke();
      }
    });
  };
}

/** activity — 0…1: насколько «занята» платформа сейчас (задачи в работе, очереди). */
export function AmbientBackground({ scene, activity = 0, labels = [] }: { scene: AmbientScene; activity?: number; labels?: string[] }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const act = useRef(activity);
  act.current = activity;

  useEffect(() => {
    const canvas = ref.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;
    const wide = window.matchMedia(`(min-width: ${MIN_WIDTH}px)`);
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const draw: Draw = scene === "interference" ? interference : scene === "pipeline" ? makePipeline(() => act.current, labels) : makeChip(() => act.current);
    let pal = readPalette();
    let W = 0;
    let H = 0;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const resize = () => {
      W = window.innerWidth;
      H = window.innerHeight - HEADER;
      canvas.width = W * dpr;
      canvas.height = H * dpr;
      canvas.style.width = `${W}px`;
      canvas.style.height = `${H}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    resize();
    window.addEventListener("resize", resize);
    // тема может смениться на лету — перечитываем цвета
    const mo = new MutationObserver(() => (pal = readPalette()));
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
    const dark = window.matchMedia("(prefers-color-scheme: dark)");
    const onScheme = () => (pal = readPalette());
    dark.addEventListener("change", onScheme);

    const sides = (): [number, number][] => {
      const gutter = (W - CONTENT) / 2;
      return [
        [0, gutter],
        [W - gutter, W],
      ];
    };
    let raf = 0;
    const t0 = performance.now();
    const frame = (now: number) => {
      ctx.clearRect(0, 0, W, H);
      if (wide.matches) draw(ctx, W, H, (now - t0) / 1000, pal, sides());
      raf = requestAnimationFrame(frame);
    };
    if (reduce) {
      if (wide.matches) draw(ctx, W, H, 4, pal, sides());
    } else raf = requestAnimationFrame(frame);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("resize", resize);
      mo.disconnect();
      dark.removeEventListener("change", onScheme);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- подписи меняются только со сменой языка, сцена перезапускается по scene
  }, [scene, labels.join()]);

  // маска: видно только боковые поля, к содержимому — мягкое затухание
  const fade = `linear-gradient(to right, black 0, black calc(50% - ${CONTENT / 2 + 40}px), transparent calc(50% - ${CONTENT / 2 - 10}px), transparent calc(50% + ${CONTENT / 2 - 10}px), black calc(50% + ${CONTENT / 2 + 40}px), black 100%)`;
  return (
    <canvas
      ref={ref}
      aria-hidden
      data-testid={`ambient-${scene}`}
      className="pointer-events-none fixed inset-x-0 bottom-0 top-12 z-0"
      style={{ maskImage: fade, WebkitMaskImage: fade }}
    />
  );
}
