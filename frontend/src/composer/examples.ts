// Готовые схемы-примеры (ТЗ §5.6), загружаются одним кликом.

import { compact } from "./layout";
import { type CircuitIR, emptyCircuit, newOpId } from "./ir";
import { insertTemplate } from "./templates";

type Step = [gate: string, targets: number[], controls?: number[], params?: string[]];

export function circuit(qubits: number, steps: Step[], measureAll = true): CircuitIR {
  const ir = emptyCircuit(qubits);
  steps.forEach(([gate, targets, controls = [], params = []], i) =>
    ir.ops.push({ id: newOpId(), gate, targets, controls, params: params.map((expr) => ({ expr })), clbits: [], column: i }),
  );
  if (measureAll) {
    for (let q = 0; q < qubits; q++) {
      ir.ops.push({ id: newOpId(), gate: "measure", targets: [q], controls: [], params: [], clbits: [q], column: 10_000 });
    }
  }
  compact(ir);
  return ir;
}

export interface Example {
  id: string;
  build: () => CircuitIR;
}

export const EXAMPLES: Example[] = [
  { id: "bell", build: () => circuit(2, [["h", [0]], ["cx", [1], [0]]]) },
  { id: "ghz", build: () => circuit(3, [["h", [0]], ["cx", [1], [0]], ["cx", [2], [1]]]) },
  {
    // Телепортация с отложенным измерением: классические поправки заменены на CX/CZ (условные операции — вне MVP).
    id: "teleportation",
    build: () => {
      const ir = circuit(3, [
        ["ry", [0], [], ["pi/3"]],
        ["h", [1]],
        ["cx", [2], [1]],
        ["cx", [1], [0]],
        ["h", [0]],
        ["cx", [2], [1]],
        ["cz", [2], [0]],
      ], false);
      ir.ops.push({ id: newOpId(), gate: "measure", targets: [2], controls: [], params: [], clbits: [2], column: 10_000 });
      compact(ir);
      return ir;
    },
  },
  {
    id: "deutsch_jozsa",
    // Сбалансированный оракул f(x) = x0 ⊕ x1, ответ «не 00» на входных кубитах.
    build: () => {
      const ir = circuit(3, [["x", [2]], ["h", [0]], ["h", [1]], ["h", [2]], ["cx", [2], [0]], ["cx", [2], [1]], ["h", [0]], ["h", [1]]], false);
      for (const q of [0, 1]) ir.ops.push({ id: newOpId(), gate: "measure", targets: [q], controls: [], params: [], clbits: [q], column: 10_000 });
      compact(ir);
      return ir;
    },
  },
  {
    id: "bernstein_vazirani",
    // Скрытая строка s = 101: результат измерения q2 q1 q0 = 101.
    build: () => {
      const ir = circuit(4, [["x", [3]], ["h", [0]], ["h", [1]], ["h", [2]], ["h", [3]], ["cx", [3], [0]], ["cx", [3], [2]], ["h", [0]], ["h", [1]], ["h", [2]]], false);
      for (const q of [0, 1, 2]) ir.ops.push({ id: newOpId(), gate: "measure", targets: [q], controls: [], params: [], clbits: [q], column: 10_000 });
      compact(ir);
      return ir;
    },
  },
  {
    id: "grover2",
    // Поиск |11⟩ среди 4 состояний за одну итерацию.
    build: () => circuit(2, [["h", [0]], ["h", [1]], ["cz", [1], [0]], ["h", [0]], ["h", [1]], ["x", [0]], ["x", [1]], ["cz", [1], [0]], ["x", [0]], ["x", [1]], ["h", [0]], ["h", [1]]]),
  },
  {
    id: "qft4",
    build: () => {
      const ir = circuit(4, [["x", [0]], ["x", [2]]], false);
      insertTemplate(ir, "qft", 0, 1);
      return ir;
    },
  },
  {
    id: "vqe_h2",
    // Анзац VQE для H₂ в двухкубитном представлении: X готовит |01⟩ (Хартри — Фок),
    // RY(θ) и CX дают cos(θ/2)|01⟩ + sin(θ/2)|10⟩. Энергию по θ минимизирует классический оптимизатор.
    build: () => {
      const ir = circuit(2, [["x", [0]], ["ry", [1], [], ["theta"]], ["cx", [0], [1]]]);
      ir.parameters.push({ name: "theta", role: "trainable", value: 0.2, bounds: [-Math.PI, Math.PI] });
      return ir;
    },
  },
  {
    id: "qaoa_maxcut",
    // QAOA p = 1 для MaxCut на кольце из 4 вершин: стоимость RZZ(2γ) на каждом ребре, смеситель RX(2β).
    // γ, β подобраны перебором: средний разрез 2,99 из 4, исходы 0101 и 1010 — 54 % запусков.
    build: () => {
      const edges: [number, number][] = [[0, 1], [1, 2], [2, 3], [3, 0]];
      const ir = circuit(4, [
        ...[0, 1, 2, 3].map((q): Step => ["h", [q]]),
        ...edges.map(([i, j]): Step => ["rzz", [i, j], [], ["2*gamma"]]),
        ...[0, 1, 2, 3].map((q): Step => ["rx", [q], [], ["2*beta"]]),
      ]);
      ir.parameters.push(
        { name: "gamma", role: "trainable", value: 1.152, bounds: [0, Math.PI] },
        { name: "beta", role: "trainable", value: 1.99, bounds: [0, Math.PI] },
      );
      return ir;
    },
  },
  {
    id: "vqc",
    // Заготовка классификатора: кодирование признаков + обучаемый слой + измерение.
    build: () => {
      const ir = emptyCircuit(4);
      insertTemplate(ir, "angle_embedding", 0, 0);
      insertTemplate(ir, "real_amplitudes", 0, 1);
      ir.ops.push({ id: newOpId(), gate: "measure", targets: [0], controls: [], params: [], clbits: [0], column: 10_000 });
      compact(ir);
      return ir;
    },
  },
];
