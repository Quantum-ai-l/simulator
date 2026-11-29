// Сфера Блоха для каждого кубита (ТЗ §7.5).
// Вектор Блоха кубита k считается из вектора состояния через частичный след:
//   ρ01 = Σ a_i · conj(a_{i|2^k}) по i с нулевым k-м битом,  x = 2·Re ρ01,  y = −2·Im ρ01,
//   z = P(k = 0) − P(k = 1).
// Длина вектора < 1 означает, что кубит запутан с остальными — отдельного «чистого» состояния у него нет.

import { useTranslation } from "react-i18next";

export interface Bloch {
  x: number;
  y: number;
  z: number;
  r: number;
}

export function blochVectors(sv: [number, number][]): Bloch[] {
  const n = Math.round(Math.log2(sv.length));
  return Array.from({ length: n }, (_, k) => {
    const bit = 1 << k;
    let re = 0;
    let im = 0;
    let z = 0;
    sv.forEach(([ar, ai], i) => {
      const p = ar * ar + ai * ai;
      if (i & bit) {
        z -= p;
        return;
      }
      z += p;
      const [br, bi] = sv[i | bit];
      // a_i · conj(b)
      re += ar * br + ai * bi;
      im += ai * br - ar * bi;
    });
    const x = 2 * re;
    const y = -2 * im;
    return { x, y, z, r: Math.sqrt(x * x + y * y + z * z) };
  });
}

const R = 48; // запас до края, чтобы подписи осей (1.2·R) не обрезались
const C = 66;
// Проекция: ось x смотрит «на зрителя» (влево-вниз), y — вправо, z — вверх.
const project = (x: number, y: number, z: number) => ({ px: C + R * (y - 0.42 * x), py: C + R * (0.32 * x - z) });

function Sphere({ v, label }: { v: Bloch; label: string }) {
  const { t } = useTranslation();
  const equator = Array.from({ length: 49 }, (_, i) => {
    const a = (i / 48) * 2 * Math.PI;
    const { px, py } = project(Math.cos(a), Math.sin(a), 0);
    return `${i ? "L" : "M"}${px.toFixed(1)} ${py.toFixed(1)}`;
  }).join("");
  const tip = project(v.x, v.y, v.z);
  const axes: [number, number, number, string][] = [
    [1.2, 0, 0, "x"],
    [0, 1.2, 0, "y"],
  ];
  const mixed = v.r < 0.99;
  return (
    <figure className="flex flex-col items-center">
      <svg width={C * 2} height={C * 2} role="img" aria-label={t("results.blochAria", { label, x: v.x.toFixed(2), y: v.y.toFixed(2), z: v.z.toFixed(2) })}>
        <circle cx={C} cy={C} r={R} fill="var(--color-sunken)" stroke="var(--color-line)" />
        <path d={equator} fill="none" stroke="var(--color-line)" strokeDasharray="3 3" />
        <line x1={C} x2={C} y1={C - R} y2={C + R} stroke="var(--color-line)" />
        {axes.map(([x, y, z, name]) => {
          const p = project(x, y, z);
          return (
            <g key={name}>
              <line x1={C} y1={C} x2={p.px} y2={p.py} stroke="var(--color-line)" />
              <text x={p.px} y={p.py + 4} fontSize={9} fill="var(--color-muted)" textAnchor="middle">
                {name}
              </text>
            </g>
          );
        })}
        <text x={C} y={C - R - 4} fontSize={9} fill="var(--color-muted)" textAnchor="middle">
          |0⟩
        </text>
        <text x={C} y={C + R + 11} fontSize={9} fill="var(--color-muted)" textAnchor="middle">
          |1⟩
        </text>
        <line x1={C} y1={C} x2={tip.px} y2={tip.py} stroke="var(--color-accent)" strokeWidth={2.5} />
        <circle cx={tip.px} cy={tip.py} r={4} fill="var(--color-accent)" />
      </svg>
      <figcaption className="text-center text-xs">
        <span className="font-mono">{label}</span>
        <span className="block font-mono text-[10px] text-muted">
          ({v.x.toFixed(2)}, {v.y.toFixed(2)}, {v.z.toFixed(2)})
        </span>
        {mixed && <span className="block text-[10px] text-warn">{t("results.blochMixed", { r: v.r.toFixed(2) })}</span>}
      </figcaption>
    </figure>
  );
}

export function BlochSpheres({ sv }: { sv: [number, number][] }) {
  const vectors = blochVectors(sv);
  return (
    <div className="flex flex-wrap gap-4">
      {vectors.map((v, k) => (
        <Sphere key={k} v={v} label={`q[${k}]`} />
      ))}
    </div>
  );
}
