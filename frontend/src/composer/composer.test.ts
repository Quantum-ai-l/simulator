import { describe, expect, it } from "vitest";
import { toPennyLane, toQasm3, toQiskit } from "./codegen";
import { EXAMPLES } from "./examples";
import { checkExpr, evaluate, renameIdentifiers } from "./expr";
import { type CircuitIR, emptyCircuit } from "./ir";
import * as L from "./layout";
import { insertTemplate } from "./templates";

const cols = (ir: CircuitIR) => ir.ops.map((o) => `${o.gate}@${o.column}`).sort();

describe("expr", () => {
  it("совпадает с приоритетами Python", () => {
    expect(evaluate("-2**2", {})).toBe(-4);
    expect(evaluate("2**-1", {})).toBe(0.5);
    expect(evaluate("2**3**2", {})).toBe(512);
    expect(evaluate("2*theta + pi/4", { theta: 0.5 })).toBeCloseTo(1 + Math.PI / 4);
    expect(evaluate("sqrt(abs(-16))", {})).toBe(4);
  });
  it("отклоняет опасное и неверное", () => {
    for (const bad of ["alert(1)", "a.b", "x[0]", "1/0", "sin", "(1", "1 2", "2pi", "'x'"]) {
      expect(() => evaluate(bad, { a: 1, x: 1 })).toThrow();
    }
    expect(checkExpr("w + 1", new Set())).toEqual({ code: "EXPR_UNKNOWN_PARAM", params: { name: "w" } });
    expect(checkExpr("2 +", new Set())).toEqual({ code: "EXPR_TRUNCATED", params: {} });
    expect(checkExpr("w + 1", new Set(["w"]))).toBeNull();
  });
  it("переименовывает только целые идентификаторы", () => {
    expect(renameIdentifiers("w_0_0 + w_0_01*w_0_0", { w_0_0: "w_1_0" })).toBe("w_1_0 + w_0_01*w_1_0");
  });
});

describe("layout", () => {
  it("CX резервирует весь диапазон проводов (правило 1)", () => {
    const ir = emptyCircuit(4);
    const cx = L.addGate(ir, "cx", 0, 0);
    L.setWire(ir, cx.id, "targets", 0, 3);
    expect(L.spanOf(ir.ops[0])).toEqual([0, 3]);
    L.addGate(ir, "h", 2, 0); // q2 внутри диапазона CX → новая колонка
    expect(cols(ir)).toEqual(["cx@1", "h@0"]);
  });

  it("бросок на занятую ячейку вставляет колонку (правило 2)", () => {
    const ir = emptyCircuit(2);
    L.addGate(ir, "h", 0, 0);
    L.addGate(ir, "x", 0, 1);
    L.addGate(ir, "z", 0, 0);
    expect(cols(ir)).toEqual(["h@1", "x@2", "z@0"]);
    L.addGate(ir, "y", 1, 0); // q1 свободен в колонке 0
    expect(ir.ops.find((o) => o.gate === "y")!.column).toBe(0);
  });

  it("колонка не может уйти дальше конца схемы", () => {
    const ir = emptyCircuit(2);
    L.addGate(ir, "h", 0, 50);
    expect(ir.ops[0].column).toBe(0);
  });

  it("гейт у нижнего края сдвигается вверх", () => {
    const ir = emptyCircuit(3);
    const op = L.addGate(ir, "ccx", 2, 0);
    expect(op.controls).toEqual([0, 1]);
    expect(op.targets).toEqual([2]);
  });

  it("перемещение и выход за регистр", () => {
    const ir = emptyCircuit(3);
    const cx = L.addGate(ir, "cx", 0, 0);
    L.moveOp(ir, cx.id, 1, 2);
    expect(ir.ops[0]).toMatchObject({ controls: [1], targets: [2], column: 0 });
    expect(() => L.moveOp(ir, cx.id, 1, 0)).toThrow();
    expect(ir.ops).toHaveLength(1);
  });

  it("перетаскивание control на target меняет роли местами", () => {
    const ir = emptyCircuit(2);
    const cx = L.addGate(ir, "cx", 0, 0);
    L.setWire(ir, cx.id, "controls", 0, 1);
    expect(ir.ops[0]).toMatchObject({ controls: [1], targets: [0] });
  });

  it("уплотнение сохраняет порядок на проводах", () => {
    const ir = emptyCircuit(2);
    L.addGate(ir, "h", 0, 0);
    L.addGate(ir, "x", 1, 5);
    L.addGate(ir, "cx", 0, 7);
    L.addGate(ir, "z", 1, 9);
    for (const op of ir.ops) op.column *= 3; // искусственные пустые колонки
    L.compact(ir);
    expect(cols(ir)).toEqual(["cx@1", "h@0", "x@0", "z@2"]);
  });

  it("повтор слоя: новые обучаемые параметры, общие входные", () => {
    const ir = emptyCircuit(2);
    insertTemplate(ir, "angle_embedding", 0, 0);
    insertTemplate(ir, "real_amplitudes", 0, 1);
    const before = ir.ops.length;
    const from = 0;
    const to = L.maxColumn(ir);
    L.repeatLayer(ir, from, to, 2);
    expect(ir.ops.length).toBe(before * 3);
    const names = ir.parameters.map((p) => p.name);
    expect(names).toEqual(expect.arrayContaining(["x_0", "x_1", "w_0_0", "w_1_0", "w_2_0", "w_2_1"]));
    expect(names.filter((n) => n.startsWith("x_"))).toHaveLength(2);
  });

  it("нельзя убрать провод с операциями", () => {
    const ir = emptyCircuit(3);
    L.addGate(ir, "h", 2, 0);
    expect(() => L.setQubits(ir, 2)).toThrow(/LAYOUT_WIRE_IN_USE.*"wire":2/);
    L.setQubits(ir, 5);
    expect(ir.cregs[0].size).toBe(5);
  });
});

describe("templates and examples", () => {
  it("QFT на 3 проводах", () => {
    const ir = emptyCircuit(3);
    insertTemplate(ir, "qft", 0, 0);
    const gates = ir.ops.map((o) => o.gate);
    expect(gates.filter((g) => g === "h")).toHaveLength(3);
    expect(gates.filter((g) => g === "cp")).toHaveLength(3);
    expect(gates.filter((g) => g === "swap")).toHaveLength(1);
  });

  it("все примеры — корректные схемы без пересечений в колонках", () => {
    for (const ex of EXAMPLES) {
      const ir = ex.build();
      for (const op of ir.ops) {
        const [lo, hi] = L.spanOf(op);
        expect(L.conflicts(ir, op.column, lo, hi, op.id), `${ex.id}: ${op.gate}@${op.column}`).toBe(false);
      }
    }
  });
});

describe("codegen", () => {
  const ir = EXAMPLES.find((e) => e.id === "vqc")!.build();

  it("QASM 3 объявляет параметры и измерения", () => {
    const q = toQasm3(ir);
    expect(q).toContain("input float[64] x_0;");
    expect(q).toContain("ry(w_0_0) q[0];");
    expect(q).toContain("c[0] = measure q[0];");
  });
  it("Qiskit и PennyLane", () => {
    expect(toQiskit(ir)).toContain('w_0_0 = Parameter("w_0_0")');
    const pl = toPennyLane(ir);
    expect(pl).toContain("qml.RY(x_0, wires=0)");
    expect(pl).toContain("return qml.counts(wires=[0])");
  });
});

describe("Initialize", () => {
  const withInit = () => {
    const ir = emptyCircuit(3);
    const op = L.addGate(ir, "initialize", 0, 0);
    return { ir, id: op.id };
  };

  it("по умолчанию |0⟩ на одном проводе, ширина меняется с сбросом амплитуд", () => {
    const { ir, id } = withInit();
    expect(ir.ops[0].params.map((p) => p.expr)).toEqual(["1", "0"]);
    L.setInitWidth(ir, id, 2);
    const op = ir.ops.find((o) => o.id === id)!;
    expect(op.targets).toEqual([0, 1]);
    expect(op.params.map((p) => p.expr)).toEqual(["1", "0", "0", "0"]);
    expect(L.initErrors(ir).size).toBe(0);
    expect(() => L.setInitWidth(ir, id, 4)).toThrow();
  });

  it("находит ненормированный вектор и нормирует его", () => {
    const { ir, id } = withInit();
    ir.ops[0].params = [{ expr: "1" }, { expr: "1" }];
    expect(L.initErrors(ir).get(`${id}:init`)).toEqual({ code: "INIT_NORM", params: { sum: 2 } });
    L.normalizeInit(ir, id);
    expect(ir.ops[0].params.map((p) => Number(p.expr))).toEqual([Math.SQRT1_2, Math.SQRT1_2].map((v) => Number(v.toPrecision(12))));
    expect(L.initErrors(ir).size).toBe(0);
  });

  it("требует числа и место в начале провода", () => {
    const { ir, id } = withInit();
    ir.ops[0].params = [{ expr: "theta" }, { expr: "0" }];
    expect(L.initErrors(ir).get(`${id}:init`)?.code).toBe("INIT_CONST");
    ir.ops[0].params = [{ expr: "1" }, { expr: "0" }];
    L.addGate(ir, "h", 0, 0); // встаёт в колонку 0, Initialize сдвигается вправо
    expect(L.initErrors(ir).get(`${id}:init`)?.code).toBe("INIT_NOT_FIRST");
  });

  it("код: prepare_state в Qiskit, StatePrep с обратным порядком проводов в PennyLane", () => {
    const { ir, id } = withInit();
    L.setInitWidth(ir, id, 2);
    ir.ops[0].params = ["0", "1", "0", "0"].map((expr) => ({ expr }));
    expect(toQiskit(ir)).toContain("qc.prepare_state([0, 1, 0, 0], [0, 1])");
    expect(toPennyLane(ir)).toContain("qml.StatePrep(np.array([0, 1, 0, 0]), wires=[1, 0])");
    expect(toQasm3(ir)).toContain("// initialize [0, 1, 0, 0] q[0], q[1]");
  });
});

describe("новые шаблоны", () => {
  it("диффузия Гровера берёт не больше 3 проводов, слои QAOA получают свои γ_l и β_l", () => {
    const ir = emptyCircuit(5);
    insertTemplate(ir, "grover_diffusion", 0, 0);
    expect(Math.max(...ir.ops.flatMap((o) => [...o.targets, ...o.controls]))).toBe(2);
    insertTemplate(ir, "qaoa_layer", 0, 100);
    insertTemplate(ir, "qaoa_layer", 0, 100);
    expect(ir.parameters.map((p) => p.name)).toEqual(["gamma_0", "beta_0", "gamma_1", "beta_1"]);
    expect(ir.ops.filter((o) => o.gate === "rzz")).toHaveLength(10); // кольцо из 5 рёбер × 2 слоя
  });

  it("IQFT — зеркало QFT с обратными фазами", () => {
    const ir = emptyCircuit(3);
    insertTemplate(ir, "iqft", 0, 0);
    const cps = ir.ops.filter((o) => o.gate === "cp").map((o) => o.params[0].expr);
    expect(cps.sort()).toEqual(["-pi/2", "-pi/2", "-pi/4"]);
    expect(ir.ops.filter((o) => o.gate === "swap")).toHaveLength(1);
  });

  it("BasisEmbedding: входные параметры x_i и RX(π·x_i)", () => {
    const ir = emptyCircuit(2);
    insertTemplate(ir, "basis_embedding", 0, 0);
    expect(ir.parameters.map((p) => [p.name, p.role])).toEqual([["x_0", "input"], ["x_1", "input"]]);
    expect(ir.ops.filter((o) => o.gate === "rx").map((o) => o.params[0].expr)).toEqual(["pi*x_0", "pi*x_1"]);
  });

  it("AmplitudeEmbedding: |ψ⟩ не шире 5 проводов, равномерные амплитуды с нормой 1", () => {
    const ir = emptyCircuit(6);
    insertTemplate(ir, "amplitude_embedding", 0, 0);
    const init = ir.ops.find((o) => o.gate === "initialize")!;
    expect(init.targets).toEqual([0, 1, 2, 3, 4]);
    expect(init.params).toHaveLength(32);
    expect(L.initErrors(ir).size).toBe(0);
  });

  it("TwoLocal: RY на каждом проводе и цепочка CZ", () => {
    const ir = emptyCircuit(3);
    insertTemplate(ir, "two_local", 0, 0);
    expect(ir.ops.filter((o) => o.gate === "ry")).toHaveLength(3);
    expect(ir.ops.filter((o) => o.gate === "cz").map((o) => [o.controls[0], o.targets[0]])).toEqual([[0, 1], [1, 2]]);
    expect(ir.parameters.every((p) => p.role === "trainable")).toBe(true);
  });

  it("шаг Троттера: RZZ(2J·dt) по рёбрам, RX(2h·dt), параметры J, h, dt объявлены один раз", () => {
    const ir = emptyCircuit(3);
    insertTemplate(ir, "trotter_step", 0, 0);
    insertTemplate(ir, "trotter_step", 0, 100);
    expect(ir.parameters.map((p) => [p.name, p.role])).toEqual([["J", "fixed"], ["h", "fixed"], ["dt", "fixed"]]);
    expect(ir.ops.filter((o) => o.gate === "rzz")).toHaveLength(4);
    expect(new Set(ir.ops.filter((o) => o.gate === "rx").map((o) => o.params[0].expr))).toEqual(new Set(["2*h*dt"]));
  });
});

describe("блоки-шаблоны", () => {
  it("шаблон вставляется свёрнутым блоком, все его гейты помечены group", () => {
    const ir = emptyCircuit(3);
    const id = insertTemplate(ir, "qft", 0, 0);
    expect(ir.templates).toEqual([{ id, name: "qft", label: "QFT", collapsed: true }]);
    expect(ir.ops.every((op) => op.group === id)).toBe(true);
    expect(L.blockBounds(ir, id)).toMatchObject({ lo: 0, hi: 2, c0: 0 });
  });

  it("перенос блока на занятое место раздвигает схему, а не накладывает гейты", () => {
    const ir = emptyCircuit(3);
    L.addGate(ir, "x", 0, 0);
    const id = insertTemplate(ir, "grover_diffusion", 0, 1);
    const width = L.blockBounds(ir, id)!.c1 - L.blockBounds(ir, id)!.c0 + 1;
    L.moveBlock(ir, id, 0, 0);
    expect(L.blockBounds(ir, id)).toMatchObject({ c0: 0, c1: width - 1 });
    expect(ir.ops.find((o) => o.gate === "x" && !o.group)!.column).toBe(width);
    expect(() => L.moveBlock(ir, id, 1, 0)).toThrow(); // блок на 3 провода не влезет ниже
  });

  it("удаление блока и последнего гейта блока убирает его из templates", () => {
    const ir = emptyCircuit(2);
    const a = insertTemplate(ir, "qft", 0, 0);
    const b = insertTemplate(ir, "angle_embedding", 0, 100);
    L.removeBlock(ir, a);
    expect(ir.templates.map((t) => t.id)).toEqual([b]);
    for (const op of L.blockOps(ir, b)) L.removeOp(ir, op.id);
    expect(ir.templates).toEqual([]);
  });

  it("повтор слоя создаёт для копии отдельный блок", () => {
    const ir = emptyCircuit(2);
    const id = insertTemplate(ir, "real_amplitudes", 0, 0);
    const { c0, c1 } = L.blockBounds(ir, id)!;
    L.repeatLayer(ir, c0, c1, 1);
    expect(ir.templates).toHaveLength(2);
    const copy = ir.templates[1].id;
    expect(copy).not.toBe(id);
    expect(L.blockBounds(ir, copy)!.c0).toBe(c1 + 1);
  });
});
