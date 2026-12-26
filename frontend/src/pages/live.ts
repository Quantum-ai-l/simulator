// Опыты на главной: схема для редактора, точные вероятности и случайные измерения. Без React, чтобы проверять тестами.
import { circuit } from "../composer/examples";
import type { CircuitIR } from "../composer/ir";
import { simulate } from "../composer/simulate";

export type LiveId = "pair" | "waves" | "coin" | "search";
export const LIVE: LiveId[] = ["pair", "waves", "coin", "search"];
export const SHOTS = 400;
export const STEPS = 24; // угол ходит шагами π/24 от 0 до π (у интерференции до 2π)

/** Угол опыта в долях π. */
export const turn = (id: LiveId, knob: number) => (id === "waves" ? 2 : 1) * (knob / STEPS);

export function buildLive(id: LiveId, knob: number, secret: number): CircuitIR {
  const k = Math.round(turn(id, knob) * STEPS);
  const angle = `${k}*pi/${STEPS}`;
  if (id === "coin") return circuit(1, [["ry", [0], [], [angle]]]);
  if (id === "pair") return circuit(2, [["ry", [0], [], [angle]], ["cx", [1], [0]]]);
  if (id === "waves") return circuit(1, [["h", [0]], ["p", [0], [], [angle]], ["h", [0]]]);
  // поиск Гровера на 4 ячейках: метка меняет знак загаданного состояния, отражение собирает в нём всю вероятность
  const flip = [0, 1].filter((q) => !(secret & (1 << q))).map((q): [string, number[]] => ["x", [q]]);
  return circuit(2, [
    ["h", [0]], ["h", [1]], ...flip, ["cz", [1], [0]], ...flip,
    ["h", [0]], ["h", [1]], ["x", [0]], ["x", [1]], ["cz", [1], [0]], ["x", [0]], ["x", [1]], ["h", [0]], ["h", [1]],
  ]);
}

export function probabilities(ir: CircuitIR): number[] {
  const r = simulate(ir);
  return "sv" in r ? r.sv.map(([re, im]) => re * re + im * im) : [];
}

/** n независимых измерений: номера исходов в порядке выпадения. */
export function measure(probs: number[], n: number, random: () => number = Math.random): number[] {
  const last = probs.reduce((m, p, i) => (p > 1e-12 ? i : m), 0);
  return Array.from({ length: n }, () => {
    let r = random();
    for (let i = 0; i < last; i++) if ((r -= probs[i]) < 0) return i;
    return last;
  });
}

export function countOf(hits: number[], size: number): number[] {
  const out = new Array<number>(size).fill(0);
  for (const h of hits) out[h] += 1;
  return out;
}

export const ket = (i: number, qubits: number) => `|${i.toString(2).padStart(qubits, "0")}⟩`;
