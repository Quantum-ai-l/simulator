import { describe, expect, it } from "vitest";
import { qsphereNodes } from "./QSphere";

const s = Math.SQRT1_2;

describe("Q-сфера", () => {
  it("широта по числу единиц: |00⟩ на северном полюсе, |11⟩ на южном", () => {
    const [n00, n11] = qsphereNodes([[s, 0], [0, 0], [0, 0], [s, 0]]);
    expect(n00.label).toBe("00");
    expect(n00.z).toBeCloseTo(1);
    expect(n11.label).toBe("11");
    expect(n11.z).toBeCloseTo(-1);
    expect(n00.p).toBeCloseTo(0.5);
  });

  it("состояния с одной единицей — на экваторе при n = 2, нулевые амплитуды не рисуются", () => {
    const nodes = qsphereNodes([[0, 0], [s, 0], [0, s], [0, 0]]);
    expect(nodes.map((q) => q.label)).toEqual(["01", "10"]);
    for (const q of nodes) expect(q.z).toBeCloseTo(0);
  });

  it("глобальная фаза снимается, относительная остаётся", () => {
    // i·(|0⟩ − |1⟩)/√2: глобальная фаза π/2, относительная π
    const [zero, one] = qsphereNodes([[0, s], [0, -s]]);
    expect(zero.phase).toBeCloseTo(0);
    expect(one.phase).toBeCloseTo(Math.PI);
  });
});
