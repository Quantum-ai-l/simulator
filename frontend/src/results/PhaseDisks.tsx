// Диски фазы (как в IBM Composer): по одному на кубит, из приведённой матрицы плотности ρ_k.
// Заливка снизу — вероятность |1⟩; линия из центра — фаза φ (длина — когерентность √(x²+y²));
// внутреннее кольцо — чистота: у запутанного кубита вектор Блоха короче и кольцо сжимается.
import { useTranslation } from "react-i18next";

type Amp = [number, number];

export interface QubitState { p1: number; phase: number; coherence: number; purity: number }

export function qubitStates(sv: Amp[]): QubitState[] {
  const n = Math.round(Math.log2(sv.length));
  return Array.from({ length: n }, (_, k) => {
    const bit = 1 << k;
    let p0 = 0, re = 0, im = 0;
    for (let i = 0; i < sv.length; i++) {
      if (i & bit) continue;
      const [ar, ai] = sv[i], [br, bi] = sv[i | bit];
      p0 += ar * ar + ai * ai;
      re += ar * br + ai * bi; // ρ01 = a·conj(b)
      im += ai * br - ar * bi;
    }
    const x = 2 * re, y = -2 * im, z = 2 * p0 - 1;
    return { p1: Math.max(0, Math.min(1, 1 - p0)), phase: Math.atan2(y, x), coherence: Math.min(1, Math.hypot(x, y)), purity: Math.min(1, Math.hypot(x, y, z)) };
  });
}

export function PhaseDisks({ sv, size = 52 }: { sv: Amp[]; size?: number }) {
  const { t } = useTranslation();
  const R = size / 2 - 3;
  const c = size / 2;
  return (
    <ul className="grid grid-cols-[repeat(auto-fill,minmax(64px,1fr))] gap-2" aria-label={t("disks.label")}>
      {qubitStates(sv).map((q, k) => {
        const deg = Math.round(((q.phase * 180) / Math.PI + 360) % 360);
        const fillH = q.p1 * 2 * R;
        return (
          <li key={k} className="flex flex-col items-center text-xs text-muted"
            title={t("disks.tip", { q: k, p: (q.p1 * 100).toFixed(1), phase: q.coherence > 0.02 ? `${deg}°` : "—", purity: q.purity.toFixed(2) })}>
            <svg width={size} height={size} role="img" aria-label={t("disks.aria", { q: k, p: Math.round(q.p1 * 100), phase: q.coherence > 0.02 ? deg : "—" })}>
              <defs><clipPath id={`pd-${k}`}><circle cx={c} cy={c} r={R} /></clipPath></defs>
              <circle cx={c} cy={c} r={R} fill="var(--color-sunken)" />
              <rect x={c - R} y={c + R - fillH} width={2 * R} height={fillH} fill="var(--series-1)" fillOpacity={0.35} clipPath={`url(#pd-${k})`} />
              <circle cx={c} cy={c} r={R} fill="none" stroke="var(--color-line)" strokeWidth={1.5} />
              <circle cx={c} cy={c} r={Math.max(1, R * q.purity)} fill="none" stroke="var(--series-1)" strokeWidth={1.5} strokeDasharray={q.purity < 0.98 ? "3 2" : undefined} />
              {q.coherence > 0.02 && (
                <line x1={c} y1={c} x2={c + Math.cos(q.phase) * R * q.coherence} y2={c - Math.sin(q.phase) * R * q.coherence} stroke="var(--color-ink)" strokeWidth={2} strokeLinecap="round" />
              )}
              <circle cx={c} cy={c} r={2} fill="var(--color-ink)" />
            </svg>
            <span className="font-mono text-ink">q{k}</span>
            <span className="tabular-nums">{Math.round(q.p1 * 100)}%{q.coherence > 0.02 ? `, ${deg}°` : ""}</span>
          </li>
        );
      })}
    </ul>
  );
}
