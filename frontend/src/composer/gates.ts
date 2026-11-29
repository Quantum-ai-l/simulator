// Палитра MVP (ТЗ §5.5). Синхронизировано с backend/app/ir/gates.py.

export type GateKind = "unitary" | "measure" | "reset" | "barrier" | "init";
export type GateCategory = "single" | "rotation" | "two" | "three" | "utility";

export interface GateSpec {
  name: string;
  label: string;
  nTargets: number | null; // null — barrier на произвольное число проводов; у initialize ширина меняется в свойствах
  nControls: number;
  nParams: number;
  kind: GateKind;
  category: GateCategory;
  defaultParams: string[];
}

function g(
  name: string,
  label: string,
  category: GateCategory,
  nTargets: number | null,
  nControls = 0,
  defaultParams: string[] = [],
  kind: GateKind = "unitary",
): GateSpec {
  return { name, label, category, nTargets, nControls, nParams: defaultParams.length, kind, defaultParams };
}

export const GATES: GateSpec[] = [
  g("i", "I", "single", 1),
  g("x", "X", "single", 1),
  g("y", "Y", "single", 1),
  g("z", "Z", "single", 1),
  g("h", "H", "single", 1),
  g("s", "S", "single", 1),
  g("sdg", "S†", "single", 1),
  g("t", "T", "single", 1),
  g("tdg", "T†", "single", 1),
  g("sx", "√X", "single", 1),

  g("rx", "RX", "rotation", 1, 0, ["pi/2"]),
  g("ry", "RY", "rotation", 1, 0, ["pi/2"]),
  g("rz", "RZ", "rotation", 1, 0, ["pi/2"]),
  g("p", "P", "rotation", 1, 0, ["pi/2"]),
  g("u", "U", "rotation", 1, 0, ["pi/2", "0", "pi"]),

  g("cx", "CX", "two", 1, 1),
  g("cy", "CY", "two", 1, 1),
  g("cz", "CZ", "two", 1, 1),
  g("ch", "CH", "two", 1, 1),
  g("swap", "SWAP", "two", 2),
  g("iswap", "iSWAP", "two", 2),
  g("crx", "CRX", "two", 1, 1, ["pi/2"]),
  g("cry", "CRY", "two", 1, 1, ["pi/2"]),
  g("crz", "CRZ", "two", 1, 1, ["pi/2"]),
  g("cp", "CP", "two", 1, 1, ["pi/2"]),
  g("rxx", "RXX", "two", 2, 0, ["pi/2"]),
  g("ryy", "RYY", "two", 2, 0, ["pi/2"]),
  g("rzz", "RZZ", "two", 2, 0, ["pi/2"]),

  g("ccx", "CCX", "three", 1, 2),
  g("cswap", "CSWAP", "three", 2, 1),

  g("barrier", "║", "utility", null, 0, [], "barrier"),
  g("measure", "M", "utility", 1, 0, [], "measure"),
  g("reset", "|0⟩", "utility", 1, 0, [], "reset"),
  // начальное состояние: 2^k амплитуд на k проводах (ТЗ v2.0 E3)
  g("initialize", "|ψ⟩", "utility", 1, 0, ["1", "0"], "init"),
];

export const GATE_BY_NAME: Record<string, GateSpec> = Object.fromEntries(GATES.map((s) => [s.name, s]));

export const CATEGORY_ORDER: GateCategory[] = ["single", "rotation", "two", "three", "utility"];

export const CLIFFORD = new Set(["i", "x", "y", "z", "h", "s", "sdg", "sx", "cx", "cy", "cz", "swap", "iswap"]);

// Цвет по семейству — как в привычных редакторах: паули/клиффорд, фазовые, вращения, многокубитные.
export function gateColor(name: string): string {
  if (["x", "y", "z", "i"].includes(name)) return "var(--gate-pauli)";
  if (["h", "sx"].includes(name)) return "var(--gate-h)";
  if (["s", "sdg", "t", "tdg", "p", "cp", "crz", "rz", "rzz"].includes(name)) return "var(--gate-phase)";
  if (["rx", "ry", "u", "crx", "cry", "rxx", "ryy"].includes(name)) return "var(--gate-rot)";
  if (["measure", "reset", "barrier"].includes(name)) return "var(--gate-util)";
  return "var(--gate-multi)";
}
