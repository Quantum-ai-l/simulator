import { describe, expect, it } from "vitest";
import { type CircuitIR, emptyCircuit } from "./ir";
import FIXTURES from "./preview.fixtures.json";
import { type Amp, simulate } from "./simulate";

type Case = { n: number; ops: { gate: string; targets: number[]; controls: number[]; params: string[]; column: number }[]; sv: Amp[] };

const irOf = (c: Case): CircuitIR => ({
  ...emptyCircuit(c.n),
  ops: c.ops.map((o, i) => ({ id: `o${i}`, gate: o.gate, targets: o.targets, controls: o.controls, params: o.params.map((expr) => ({ expr })), clbits: [], column: o.column })),
});

// Глобальная фаза ненаблюдаема, но наши матрицы совпадают с Qiskit — сравниваем амплитуды напрямую.
const close = (a: Amp[], b: Amp[]) => a.every((x, i) => Math.abs(x[0] - b[i][0]) < 1e-9 && Math.abs(x[1] - b[i][1]) < 1e-9);

describe("предпросмотр состояния", () => {
  it("совпадает с Qiskit на 40 случайных схемах из всех гейтов палитры", () => {
    const bad = (FIXTURES as Case[]).filter((c) => {
      const r = simulate(irOf(c));
      return !("sv" in r) || !close(r.sv, c.sv);
    });
    expect(bad.map((c) => c.ops.map((o) => o.gate).join(" "))).toEqual([]);
  });

  it("Белл, параметры из схемы, измерение не меняет предпросмотр, reset в середине — недоступно", () => {
    const ir = emptyCircuit(2);
    ir.parameters.push({ name: "theta", role: "trainable", value: Math.PI, bounds: null });
    ir.ops.push(
      { id: "a", gate: "h", targets: [0], controls: [], params: [], clbits: [], column: 0 },
      { id: "b", gate: "cx", targets: [1], controls: [0], params: [], clbits: [], column: 1 },
      { id: "c", gate: "measure", targets: [0], controls: [], params: [], clbits: [0], column: 2 },
    );
    const r = simulate(ir);
    expect("sv" in r && r.sv.map(([re]) => Number(re.toFixed(6)))).toEqual([0.707107, 0, 0, 0.707107]);
    ir.ops.push({ id: "d", gate: "rx", targets: [1], controls: [], params: [{ expr: "theta" }], clbits: [], column: 3 });
    const r2 = simulate(ir); // RX(π) на q1: |00⟩ → −i|10⟩, |11⟩ → −i|01⟩
    expect("sv" in r2 && r2.sv.map(([, im]) => Number(im.toFixed(6)))).toEqual([0, -0.707107, -0.707107, 0]);
    ir.ops.push({ id: "e", gate: "reset", targets: [0], controls: [], params: [], clbits: [], column: 4 });
    expect(simulate(ir)).toEqual({ error: "reset" });
  });
});
