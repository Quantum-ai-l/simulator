// Шаблоны QML и алгоритмические блоки (ТЗ §5.6).
// Сейчас шаблон разворачивается в обычные операции (без сворачивания в один блок —
// это следующая итерация). Шаблон занимает провода от выбранного до последнего.

import { compact, INIT_MAX_QUBITS, insertColumns, LayoutError, maxColumn } from "./layout";
import { type CircuitIR, type Op, type ParamDef, newBlockId, newOpId, nQubits } from "./ir";

export interface TemplateSpec {
  name: string;
  label: string;
  group: "embedding" | "ansatz" | "algorithm";
  minQubits: number;
  maxQubits?: number; // больше проводов шаблон не займёт, даже если ниже есть ещё
}

export const TEMPLATES: TemplateSpec[] = [
  { name: "angle_embedding", label: "AngleEmbedding", group: "embedding", minQubits: 1 },
  { name: "basis_embedding", label: "BasisEmbedding", group: "embedding", minQubits: 1 },
  { name: "zz_feature_map", label: "ZZFeatureMap", group: "embedding", minQubits: 2 },
  // initialize должен стоять первым на своих проводах, данные правятся в свойствах |ψ⟩
  { name: "amplitude_embedding", label: "AmplitudeEmbedding", group: "embedding", minQubits: 1, maxQubits: INIT_MAX_QUBITS },
  { name: "real_amplitudes", label: "RealAmplitudes", group: "ansatz", minQubits: 2 },
  { name: "two_local", label: "TwoLocal", group: "ansatz", minQubits: 2 },
  { name: "efficient_su2", label: "EfficientSU2", group: "ansatz", minQubits: 2 },
  { name: "basic_entangler", label: "BasicEntangler", group: "ansatz", minQubits: 2 },
  { name: "strongly_entangling", label: "StronglyEntangling", group: "ansatz", minQubits: 2 },
  { name: "qft", label: "QFT", group: "algorithm", minQubits: 2 },
  { name: "iqft", label: "IQFT", group: "algorithm", minQubits: 2 },
  // многоуправляемого Z в палитре нет: CZ для 2 проводов, H·CCX·H для 3
  { name: "grover_diffusion", label: "Grover diffusion", group: "algorithm", minQubits: 2, maxQubits: 3 },
  { name: "qaoa_layer", label: "QAOA layer", group: "algorithm", minQubits: 2 },
  { name: "trotter_step", label: "Trotter step", group: "algorithm", minQubits: 2 },
];

type Step = Pick<Op, "gate" | "targets" | "controls"> & { params?: string[] };

function nextLayer(ir: CircuitIR, prefix: string): number {
  const re = new RegExp(`^${prefix}_(\\d+)_\\d+$`);
  return ir.parameters.reduce((m, p) => {
    const hit = re.exec(p.name);
    return hit ? Math.max(m, Number(hit[1]) + 1) : m;
  }, 0);
}

function build(ir: CircuitIR, name: string, w: number[]): { steps: Step[]; params: ParamDef[] } {
  const k = w.length;
  const steps: Step[] = [];
  const params: ParamDef[] = [];
  const one = (gate: string, q: number, p?: string[]) => steps.push({ gate, targets: [q], controls: [], params: p });
  const two = (gate: string, c: number, t: number, p?: string[]) => steps.push({ gate, targets: [t], controls: [c], params: p });
  const trainable = (n: string) => params.push({ name: n, role: "trainable", value: 0.1, bounds: [-Math.PI, Math.PI] });
  const input = (n: string) => params.push({ name: n, role: "input", value: 0 });
  const chain = () => {
    for (let i = 0; i + 1 < k; i++) two("cx", w[i], w[i + 1]);
  };
  const ring = () => {
    if (k === 2) two("cx", w[0], w[1]);
    else for (let i = 0; i < k; i++) two("cx", w[i], w[(i + 1) % k]);
  };
  const barrier = () => steps.push({ gate: "barrier", targets: [...w], controls: [] });
  const L = nextLayer(ir, "w");

  switch (name) {
    case "angle_embedding":
      w.forEach((q, i) => {
        input(`x_${i}`);
        one("ry", q, [`x_${i}`]);
      });
      break;
    case "zz_feature_map":
      w.forEach((q) => one("h", q));
      w.forEach((q, i) => {
        input(`x_${i}`);
        one("p", q, [`2*x_${i}`]);
      });
      for (let i = 0; i + 1 < k; i++) {
        two("cx", w[i], w[i + 1]);
        one("p", w[i + 1], [`2*(pi - x_${i})*(pi - x_${i + 1})`]);
        two("cx", w[i], w[i + 1]);
      }
      barrier();
      break;
    case "basis_embedding":
      // x_i ∈ {0, 1}: RX(π·x_i) переводит |0⟩ в |x_i⟩ (с точностью до фазы)
      w.forEach((q, i) => {
        input(`x_${i}`);
        one("rx", q, [`pi*x_${i}`]);
      });
      barrier();
      break;
    case "amplitude_embedding": {
      // 2^k признаков в амплитудах; по умолчанию равномерная суперпозиция
      const amp = String(Number((1 / Math.sqrt(2 ** k)).toPrecision(12)));
      steps.push({ gate: "initialize", targets: [...w], controls: [], params: Array.from({ length: 2 ** k }, () => amp) });
      barrier();
      break;
    }
    case "two_local":
      // TwoLocal(rotation_blocks="ry", entanglement_blocks="cz", entanglement="linear"), один слой
      w.forEach((q, i) => {
        trainable(`w_${L}_${i}`);
        one("ry", q, [`w_${L}_${i}`]);
      });
      for (let i = 0; i + 1 < k; i++) two("cz", w[i], w[i + 1]);
      barrier();
      break;
    case "trotter_step": {
      // шаг Троттера 1-го порядка для модели Изинга H = J·ΣZ_iZ_{i+1} + h·ΣX_i:
      // e^{-iH·dt} ≈ Π RZZ(2J·dt) · Π RX(2h·dt)
      for (const n of ["J", "h", "dt"]) params.push({ name: n, role: "fixed", value: n === "dt" ? 0.1 : 1 });
      for (let i = 0; i + 1 < k; i++) steps.push({ gate: "rzz", targets: [w[i], w[i + 1]], controls: [], params: ["2*J*dt"] });
      w.forEach((q) => one("rx", q, ["2*h*dt"]));
      barrier();
      break;
    }
    case "real_amplitudes":
      w.forEach((q, i) => {
        trainable(`w_${L}_${i}`);
        one("ry", q, [`w_${L}_${i}`]);
      });
      chain();
      barrier();
      break;
    case "efficient_su2":
      w.forEach((q, i) => {
        trainable(`w_${L}_${2 * i}`);
        trainable(`w_${L}_${2 * i + 1}`);
        one("ry", q, [`w_${L}_${2 * i}`]);
        one("rz", q, [`w_${L}_${2 * i + 1}`]);
      });
      chain();
      barrier();
      break;
    case "basic_entangler":
      w.forEach((q, i) => {
        trainable(`w_${L}_${i}`);
        one("rx", q, [`w_${L}_${i}`]);
      });
      ring();
      barrier();
      break;
    case "strongly_entangling":
      w.forEach((q, i) => {
        for (let j = 0; j < 3; j++) trainable(`w_${L}_${3 * i + j}`);
        one("rz", q, [`w_${L}_${3 * i}`]);
        one("ry", q, [`w_${L}_${3 * i + 1}`]);
        one("rz", q, [`w_${L}_${3 * i + 2}`]);
      });
      if (k === 2) {
        two("cx", w[0], w[1]);
        two("cx", w[1], w[0]);
      } else ring();
      barrier();
      break;
    case "qft":
      for (let j = 0; j < k; j++) {
        one("h", w[j]);
        for (let m = j + 1; m < k; m++) two("cp", w[m], w[j], [`pi/${2 ** (m - j)}`]);
      }
      for (let j = 0; j < Math.floor(k / 2); j++) steps.push({ gate: "swap", targets: [w[j], w[k - 1 - j]], controls: [] });
      barrier();
      break;
    case "iqft":
      // обратный порядок QFT и противоположные фазы
      for (let j = Math.floor(k / 2) - 1; j >= 0; j--) steps.push({ gate: "swap", targets: [w[j], w[k - 1 - j]], controls: [] });
      for (let j = k - 1; j >= 0; j--) {
        for (let m = k - 1; m > j; m--) two("cp", w[m], w[j], [`-pi/${2 ** (m - j)}`]);
        one("h", w[j]);
      }
      barrier();
      break;
    case "grover_diffusion":
      w.forEach((q) => one("h", q));
      w.forEach((q) => one("x", q));
      if (k === 2) two("cz", w[0], w[1]);
      else {
        one("h", w[2]);
        steps.push({ gate: "ccx", targets: [w[2]], controls: [w[0], w[1]] });
        one("h", w[2]);
      }
      w.forEach((q) => one("x", q));
      w.forEach((q) => one("h", q));
      barrier();
      break;
    case "qaoa_layer": {
      // стоимость MaxCut на кольце (для 2 проводов — одно ребро) и смеситель; каждый слой — свои γ_l, β_l
      const l = ir.parameters.filter((p) => /^gamma_\d+$/.test(p.name)).length;
      trainable(`gamma_${l}`);
      trainable(`beta_${l}`);
      const edges = k === 2 ? [[0, 1]] : w.map((_, i) => [i, (i + 1) % k]);
      for (const [a, b] of edges) steps.push({ gate: "rzz", targets: [w[a], w[b]], controls: [], params: [`2*gamma_${l}`] });
      w.forEach((q) => one("rx", q, [`2*beta_${l}`]));
      barrier();
      break;
    }
    default:
      throw new LayoutError("TEMPLATE_UNKNOWN", { name });
  }
  return { steps, params };
}

/** Вставляет шаблон свёрнутым блоком; возвращает id блока. */
export function insertTemplate(ir: CircuitIR, name: string, wire: number, column: number, collapsed = true): string {
  const spec = TEMPLATES.find((t) => t.name === name);
  if (!spec) throw new LayoutError("TEMPLATE_UNKNOWN", { name });
  const n = nQubits(ir);
  const wires = Array.from({ length: Math.min(n - wire, spec.maxQubits ?? n) }, (_, i) => wire + i);
  if (wires.length < spec.minQubits) {
    throw new LayoutError("TEMPLATE_MIN_QUBITS", { label: spec.label, min: spec.minQubits });
  }
  const { steps, params } = build(ir, name, wires);
  const group = newBlockId();

  // Раскладываем шаблон «на пустом месте», затем раздвигаем схему на его ширину.
  const local: CircuitIR = {
    ...ir,
    parameters: [],
    ops: steps.map((s, i) => ({
      id: newOpId(),
      gate: s.gate,
      targets: s.targets,
      controls: s.controls,
      params: (s.params ?? []).map((expr) => ({ expr })),
      clbits: [],
      column: i,
      group,
    })),
  };
  compact(local);
  const width = maxColumn(local) + 1;
  const at = Math.max(0, Math.min(column, maxColumn(ir) + 1));
  insertColumns(ir, at, width);
  for (const op of local.ops) ir.ops.push({ ...op, column: op.column + at });

  const existing = new Set(ir.parameters.map((p) => p.name));
  for (const p of params) if (!existing.has(p.name)) ir.parameters.push(p);
  (ir.templates ??= []).push({ id: group, name, label: spec.label, collapsed });
  return group;
}
