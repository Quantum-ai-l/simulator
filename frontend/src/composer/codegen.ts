// Схема → код (ТЗ §5.7): OpenQASM 3, Qiskit, PennyLane. Генерация на фронтенде для
// отзывчивости; сервер при сохранении и запуске строит схему заново из того же IR.

import { renameIdentifiers } from "./expr";
import { GATE_BY_NAME } from "./gates";
import type { CircuitIR, Op } from "./ir";

export function orderedOps(ir: CircuitIR): Op[] {
  return ir.ops.map((op, i) => ({ op, i })).sort((a, b) => a.op.column - b.op.column || a.i - b.i).map((x) => x.op);
}

const fmtNum = (v: number | null) => (v === null ? "None" : String(v));

// ---------- OpenQASM 3 ----------

const QASM_EXTRA_GATES: Record<string, string> = {
  iswap: "gate iswap a, b { s a; s b; h a; cx a, b; cx b, a; h b; }",
  rxx: "gate rxx(theta) a, b { h a; h b; cx a, b; rz(theta) b; cx a, b; h a; h b; }",
  ryy: "gate ryy(theta) a, b { rx(pi/2) a; rx(pi/2) b; cx a, b; rz(theta) b; cx a, b; rx(-pi/2) a; rx(-pi/2) b; }",
  rzz: "gate rzz(theta) a, b { cx a, b; rz(theta) b; cx a, b; }",
};

export function toQasm3(ir: CircuitIR): string {
  const q = (w: number) => `q[${w}]`;
  const ex = (s: string) => renameIdentifiers(s, { e: "euler" });
  const lines = ["OPENQASM 3.0;", 'include "stdgates.inc";'];
  const used = new Set(ir.ops.map((o) => o.gate));
  for (const [g, def] of Object.entries(QASM_EXTRA_GATES)) if (used.has(g)) lines.push(def);
  for (const p of ir.parameters) {
    lines.push(p.role === "fixed" ? `const float[64] ${p.name} = ${p.value ?? 0};` : `input float[64] ${p.name};`);
  }
  lines.push(`qubit[${ir.qregs[0].size}] q;`);
  if (ir.cregs[0].size) lines.push(`bit[${ir.cregs[0].size}] c;`);
  for (const op of orderedOps(ir)) {
    const wires = [...op.controls, ...op.targets].map(q).join(", ");
    const args = op.params.length ? `(${op.params.map((p) => ex(p.expr)).join(", ")})` : "";
    if (op.gate === "measure") lines.push(`c[${op.clbits[0]}] = measure ${q(op.targets[0])};`);
    else if (op.gate === "initialize")
      // в OpenQASM 3 нет подготовки состояния — сервер раскладывает её в гейты при запуске
      lines.push(`// initialize [${op.params.map((p) => p.expr).join(", ")}] ${op.targets.map(q).join(", ")}`);
    else if (op.gate === "reset") lines.push(`reset ${q(op.targets[0])};`);
    else if (op.gate === "barrier") lines.push(`barrier ${wires};`);
    else if (op.gate === "u") lines.push(`U${args} ${wires};`);
    else if (op.gate === "i") lines.push(`id ${wires};`);
    else lines.push(`${op.gate}${args} ${wires};`);
  }
  return lines.join("\n") + "\n";
}

// ---------- Qiskit ----------

export function toQiskit(ir: CircuitIR): string {
  const pyExpr = (s: string) =>
    renameIdentifiers(s, { pi: "np.pi", e: "np.e", sin: "np.sin", cos: "np.cos", tan: "np.tan", exp: "np.exp", sqrt: "np.sqrt" });
  const symbolic = ir.parameters.filter((p) => p.role !== "fixed");
  const lines = ["import numpy as np", "from qiskit import QuantumCircuit"];
  if (symbolic.length) lines.push("from qiskit.circuit import Parameter");
  lines.push("");
  for (const p of ir.parameters) {
    lines.push(p.role === "fixed" ? `${p.name} = ${p.value ?? 0}  # fixed` : `${p.name} = Parameter("${p.name}")  # ${p.role}`);
  }
  if (ir.parameters.length) lines.push("");
  lines.push(`qc = QuantumCircuit(${ir.qregs[0].size}, ${ir.cregs[0].size})`);
  for (const op of orderedOps(ir)) {
    const args = [...op.params.map((p) => pyExpr(p.expr)), ...op.controls, ...op.targets];
    if (op.gate === "measure") lines.push(`qc.measure(${op.targets[0]}, ${op.clbits[0]})`);
    else if (op.gate === "initialize") lines.push(`qc.prepare_state([${op.params.map((p) => pyExpr(p.expr)).join(", ")}], [${op.targets.join(", ")}])`);
    else if (op.gate === "barrier") lines.push(`qc.barrier(${op.targets.join(", ")})`);
    else if (op.gate === "i") lines.push(`qc.id(${op.targets[0]})`);
    else lines.push(`qc.${op.gate}(${args.join(", ")})`);
  }
  if (symbolic.length) {
    lines.push("", "# значения параметров для запуска");
    lines.push(`bound = qc.assign_parameters({${symbolic.map((p) => `${p.name}: ${fmtNum(p.value)}`).join(", ")}})`);
  }
  return lines.join("\n") + "\n";
}

// ---------- PennyLane ----------

const PL: Record<string, string> = {
  i: "Identity", x: "PauliX", y: "PauliY", z: "PauliZ", h: "Hadamard", s: "S", t: "T", sx: "SX",
  rx: "RX", ry: "RY", rz: "RZ", p: "PhaseShift", u: "U3",
  cx: "CNOT", cy: "CY", cz: "CZ", ch: "CH", crx: "CRX", cry: "CRY", crz: "CRZ", cp: "ControlledPhaseShift",
  swap: "SWAP", iswap: "ISWAP", rxx: "IsingXX", ryy: "IsingYY", rzz: "IsingZZ", ccx: "Toffoli", cswap: "CSWAP",
};

export function toPennyLane(ir: CircuitIR, shots = 1024): string {
  const pyExpr = (s: string) =>
    renameIdentifiers(s, { pi: "np.pi", e: "np.e", sin: "np.sin", cos: "np.cos", tan: "np.tan", exp: "np.exp", sqrt: "np.sqrt" });
  const n = ir.qregs[0].size;
  const args = ir.parameters.filter((p) => p.role !== "fixed");
  const measured = new Map<number, number>(); // clbit -> qubit
  const body: string[] = [];
  for (const op of orderedOps(ir)) {
    const wires = [...op.controls, ...op.targets];
    const w = wires.length === 1 ? String(wires[0]) : `[${wires.join(", ")}]`;
    const params = op.params.map((p) => pyExpr(p.expr));
    if (op.gate === "measure") measured.set(op.clbits[0], op.targets[0]);
    else if (op.gate === "reset") body.push(`qml.measure(${op.targets[0]}, reset=True)`);
    else if (op.gate === "barrier") body.push(`qml.Barrier(wires=[${op.targets.join(", ")}])`);
    // у PennyLane первый провод — старший бит, у Qiskit — младший: провода в обратном порядке
    else if (op.gate === "initialize")
      body.push(`qml.StatePrep(np.array([${params.join(", ")}]), wires=[${[...op.targets].reverse().join(", ")}])`);
    else if (op.gate === "sdg" || op.gate === "tdg") body.push(`qml.adjoint(qml.${op.gate === "sdg" ? "S" : "T"})(wires=${w})`);
    else body.push(`qml.${PL[op.gate] ?? GATE_BY_NAME[op.gate]?.label}(${[...params, `wires=${w}`].join(", ")})`);
  }
  // Порядок проводов как в ключах counts Qiskit: c[n-1] … c[0].
  const order = [...measured.keys()].sort((a, b) => b - a).map((c) => measured.get(c));
  const ret = measured.size ? `qml.counts(wires=[${order.join(", ")}])` : "qml.state()";

  const lines = ["import numpy as np", "import pennylane as qml", ""];
  for (const p of ir.parameters.filter((p) => p.role === "fixed")) lines.push(`${p.name} = ${p.value ?? 0}  # fixed`);
  lines.push(`dev = qml.device("lightning.qubit", wires=${n})`, "");
  if (measured.size) lines.push(`@qml.set_shots(shots=${shots})`);
  lines.push("@qml.qnode(dev)");
  lines.push(`def circuit(${args.map((p) => p.name).join(", ")}):`);
  for (const b of body) lines.push(`    ${b}`);
  lines.push(`    return ${ret}`, "");
  lines.push(`print(circuit(${args.map((p) => `${p.name}=${fmtNum(p.value)}`).join(", ")}))`);
  return lines.join("\n") + "\n";
}
