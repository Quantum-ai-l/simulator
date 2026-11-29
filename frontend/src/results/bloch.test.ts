import { describe, expect, it } from "vitest";
import { blochVectors } from "./BlochSpheres";

const s = Math.SQRT1_2;

describe("вектор Блоха", () => {
  it("базисные и равновесные состояния одного кубита", () => {
    const [zero] = blochVectors([[1, 0], [0, 0]]);
    expect(zero.x).toBeCloseTo(0); // toBeCloseTo, а не toBe: y получается −0
    expect(zero.y).toBeCloseTo(0);
    expect(zero.z).toBe(1);
    const [one] = blochVectors([[0, 0], [1, 0]]);
    expect(one.z).toBe(-1);
    const [plus] = blochVectors([[s, 0], [s, 0]]);
    expect(plus.x).toBeCloseTo(1);
    const [plusI] = blochVectors([[s, 0], [0, s]]); // (|0⟩ + i|1⟩)/√2
    expect(plusI.y).toBeCloseTo(1);
  });

  it("в состоянии Белла каждый кубит — в центре сферы (запутан)", () => {
    const bell = blochVectors([[s, 0], [0, 0], [0, 0], [s, 0]]);
    for (const v of bell) expect(v.r).toBeCloseTo(0);
  });

  it("порядок кубитов как в Qiskit: индекс 1 = |q1 q0⟩ = |01⟩ → q0 = 1", () => {
    const [q0, q1] = blochVectors([[0, 0], [1, 0], [0, 0], [0, 0]]);
    expect(q0.z).toBe(-1);
    expect(q1.z).toBe(1);
  });
});
