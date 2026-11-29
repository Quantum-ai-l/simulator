// Предпросмотр состояния схемы прямо в браузере — без запуска задачи (как в IBM Composer).
// Вектор состояния из 2ⁿ комплексных амплитуд, порядок битов как в Qiskit (|q_{n−1}…q₀⟩),
// матрицы гейтов — в соглашениях Qiskit, чтобы предпросмотр совпадал с результатом запуска.
// Измерения и барьеры не меняют предпросмотр (показываем состояние до измерения),
// reset в середине схемы не унитарен — тогда предпросмотр недоступен.

import { evaluate } from "./expr";
import { type CircuitIR, nQubits } from "./ir";

export type Amp = [number, number];
type M2 = [Amp, Amp, Amp, Amp]; // [[a, b], [c, d]] построчно

export const PREVIEW_MAX_QUBITS = 10;

const c = (re: number, im = 0): Amp => [re, im];
const mul = (a: Amp, b: Amp): Amp => [a[0] * b[0] - a[1] * b[1], a[0] * b[1] + a[1] * b[0]];
const add = (a: Amp, b: Amp): Amp => [a[0] + b[0], a[1] + b[1]];
const eiph = (t: number): Amp => [Math.cos(t), Math.sin(t)];

/** Однокубитная матрица гейта; для управляемых — матрица на цели. */
function matrix(gate: string, p: number[]): M2 | null {
  const [t = 0, f = 0, l = 0] = p;
  const ch = Math.cos(t / 2);
  const sh = Math.sin(t / 2);
  const r = Math.SQRT1_2;
  switch (gate) {
    case "i":
      return [c(1), c(0), c(0), c(1)];
    case "x":
    case "cx":
    case "ccx":
      return [c(0), c(1), c(1), c(0)];
    case "y":
    case "cy":
      return [c(0), c(0, -1), c(0, 1), c(0)];
    case "z":
    case "cz":
      return [c(1), c(0), c(0), c(-1)];
    case "h":
    case "ch":
      return [c(r), c(r), c(r), c(-r)];
    case "s":
      return [c(1), c(0), c(0), c(0, 1)];
    case "sdg":
      return [c(1), c(0), c(0), c(0, -1)];
    case "t":
      return [c(1), c(0), c(0), eiph(Math.PI / 4)];
    case "tdg":
      return [c(1), c(0), c(0), eiph(-Math.PI / 4)];
    case "sx":
      return [c(0.5, 0.5), c(0.5, -0.5), c(0.5, -0.5), c(0.5, 0.5)];
    case "rx":
    case "crx":
      return [c(ch), c(0, -sh), c(0, -sh), c(ch)];
    case "ry":
    case "cry":
      return [c(ch), c(-sh), c(sh), c(ch)];
    case "rz":
    case "crz":
      return [eiph(-t / 2), c(0), c(0), eiph(t / 2)];
    case "p":
    case "cp":
      return [c(1), c(0), c(0), eiph(t)];
    case "u":
      return [c(ch), mul(eiph(l), c(-sh)), mul(eiph(f), c(sh)), mul(eiph(f + l), c(ch))];
    default:
      return null;
  }
}

/** Применяет 2×2 к кубиту q там, где все управляющие кубиты равны 1. */
function apply1(s: Amp[], m: M2, q: number, controls: number[]) {
  const bit = 1 << q;
  const mask = controls.reduce((acc, w) => acc | (1 << w), 0);
  for (let i = 0; i < s.length; i++) {
    if (i & bit || (i & mask) !== mask) continue;
    const [a, b] = [s[i], s[i | bit]];
    s[i] = add(mul(m[0], a), mul(m[1], b));
    s[i | bit] = add(mul(m[2], a), mul(m[3], b));
  }
}

/** Двухкубитные RXX/RYY/RZZ, SWAP, iSWAP (на кубитах a, b) с необязательными управляющими. */
function apply2(s: Amp[], gate: string, a: number, b: number, theta: number, controls: number[]) {
  const [ba, bb] = [1 << a, 1 << b];
  const mask = controls.reduce((acc, w) => acc | (1 << w), 0);
  const ch = Math.cos(theta / 2);
  const sh = Math.sin(theta / 2);
  for (let i = 0; i < s.length; i++) {
    if (i & ba || i & bb || (i & mask) !== mask) continue;
    // базис подпространства: |00⟩, |01⟩ (a=1), |10⟩ (b=1), |11⟩ — по битам (b, a)
    const idx = [i, i | ba, i | bb, i | ba | bb];
    const v = idx.map((k) => s[k]);
    let out: Amp[];
    if (gate === "swap" || gate === "cswap") out = [v[0], v[2], v[1], v[3]];
    else if (gate === "iswap") out = [v[0], mul(c(0, 1), v[2]), mul(c(0, 1), v[1]), v[3]];
    else if (gate === "rzz") out = [mul(eiph(-theta / 2), v[0]), mul(eiph(theta / 2), v[1]), mul(eiph(theta / 2), v[2]), mul(eiph(-theta / 2), v[3])];
    else {
      // RXX: cos·I − i·sin·XX; RYY: cos·I − i·sin·YY (YY|00⟩ = −|11⟩, YY|01⟩ = |10⟩)
      const yy = gate === "ryy" ? -1 : 1;
      const k = (x: Amp, sign: number) => mul(c(0, -sh * sign), x);
      out = [add(mul(c(ch), v[0]), k(v[3], yy)), add(mul(c(ch), v[1]), k(v[2], 1)), add(mul(c(ch), v[2]), k(v[1], 1)), add(mul(c(ch), v[3]), k(v[0], yy))];
    }
    idx.forEach((k, j) => (s[k] = out[j]));
  }
}

export type Preview = { sv: Amp[] } | { error: "too_many_qubits" | "reset" | "params" };

/** Вектор состояния схемы до измерений. */
export function simulate(ir: CircuitIR): Preview {
  const n = nQubits(ir);
  if (n > PREVIEW_MAX_QUBITS) return { error: "too_many_qubits" };
  const env: Record<string, number> = Object.fromEntries(ir.parameters.map((p) => [p.name, p.value ?? 0]));
  const s: Amp[] = Array.from({ length: 2 ** n }, (_, i) => c(i === 0 ? 1 : 0));
  const touched = new Set<number>();
  const ops = [...ir.ops].sort((a, b) => a.column - b.column);
  for (const op of ops) {
    const wires = [...op.controls, ...op.targets];
    if (op.gate === "barrier" || op.gate === "measure") continue;
    let params: number[];
    try {
      params = op.params.map((p) => evaluate(p.expr, env));
    } catch {
      return { error: "params" };
    }
    if (op.gate === "reset") {
      if (op.targets.some((q) => touched.has(q))) return { error: "reset" };
      continue; // reset в начале провода ничего не меняет
    }
    if (op.gate === "initialize") {
      // ставится первым на своих проводах: раскладываем амплитуды по этим кубитам
      const amps = params;
      const norm = Math.sqrt(amps.reduce((acc, a) => acc + a * a, 0)) || 1;
      const src = s.map((a) => [...a] as Amp);
      s.fill(c(0));
      for (let i = 0; i < src.length; i++) {
        if (op.targets.some((q) => i & (1 << q)) || (src[i][0] === 0 && src[i][1] === 0)) continue;
        amps.forEach((a, m) => {
          let k = i;
          op.targets.forEach((q, j) => (k |= ((m >> j) & 1) << q));
          s[k] = add(s[k], mul(src[i], c(a / norm)));
        });
      }
    } else if (["swap", "iswap", "rxx", "ryy", "rzz", "cswap"].includes(op.gate)) {
      apply2(s, op.gate, op.targets[0], op.targets[1], params[0] ?? 0, op.controls);
    } else {
      const m = matrix(op.gate, params);
      if (!m) continue;
      apply1(s, m, op.targets[0], op.controls);
    }
    wires.forEach((w) => touched.add(w));
  }
  return { sv: s };
}
