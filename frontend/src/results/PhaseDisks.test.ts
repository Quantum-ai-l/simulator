import { describe, expect, it } from "vitest";
import { qubitStates } from "./PhaseDisks";

type Amp = [number, number];
const s = Math.SQRT1_2;

describe("qubitStates", () => {
  it("|0⟩: p1=0, чистое состояние", () => {
    const [q] = qubitStates([[1, 0], [0, 0]]);
    expect(q.p1).toBeCloseTo(0);
    expect(q.purity).toBeCloseTo(1);
    expect(q.coherence).toBeCloseTo(0);
  });

  it("|1⟩: p1=1, чистое состояние", () => {
    const [q] = qubitStates([[0, 0], [1, 0]]);
    expect(q.p1).toBeCloseTo(1);
    expect(q.purity).toBeCloseTo(1);
    expect(q.coherence).toBeCloseTo(0);
  });

  it("|+⟩: p1=0.5, фаза 0, когерентность 1", () => {
    const [q] = qubitStates([[s, 0], [s, 0]]);
    expect(q.p1).toBeCloseTo(0.5);
    expect(q.phase).toBeCloseTo(0);
    expect(q.coherence).toBeCloseTo(1);
    expect(q.purity).toBeCloseTo(1);
  });

  it("|−⟩: фаза π", () => {
    const [q] = qubitStates([[s, 0], [-s, 0]]);
    expect(Math.abs(q.phase)).toBeCloseTo(Math.PI);
    expect(q.coherence).toBeCloseTo(1);
  });

  it("|+i⟩: фаза π/2", () => {
    const [q] = qubitStates([[s, 0], [0, s]]);
    expect(q.p1).toBeCloseTo(0.5);
    expect(q.phase).toBeCloseTo(Math.PI / 2);
    expect(q.coherence).toBeCloseTo(1);
  });

  it("|−i⟩: фаза −π/2", () => {
    const [q] = qubitStates([[s, 0], [0, -s]]);
    expect(q.phase).toBeCloseTo(-Math.PI / 2);
  });

  it("Белл на 2 кубитах: у каждого кубита purity≈0 и coherence≈0, p1=0.5", () => {
    const qs = qubitStates([[s, 0], [0, 0], [0, 0], [s, 0]]);
    expect(qs).toHaveLength(2);
    for (const q of qs) {
      expect(q.purity).toBeCloseTo(0);
      expect(q.coherence).toBeCloseTo(0);
      expect(q.p1).toBeCloseTo(0.5);
    }
  });

  it("порядок little-endian: индекс 1 → q0 в |1⟩, q1 в |0⟩", () => {
    const sv: Amp[] = [[0, 0], [1, 0], [0, 0], [0, 0]];
    const [q0, q1] = qubitStates(sv);
    expect(q0.p1).toBeCloseTo(1);
    expect(q1.p1).toBeCloseTo(0);
  });

  it("индекс 2 → q1 в |1⟩, q0 в |0⟩; число кубитов из длины вектора", () => {
    const sv: Amp[] = Array.from({ length: 8 }, () => [0, 0] as Amp);
    sv[2] = [1, 0];
    const qs = qubitStates(sv);
    expect(qs).toHaveLength(3);
    expect(qs.map((q) => Math.round(q.p1))).toEqual([0, 1, 0]);
  });

  it("произведение |+⟩⊗|0⟩ не запутано: оба кубита чистые", () => {
    // q0 = |+⟩, q1 = |0⟩ → индексы 0 и 1 с амплитудой 1/√2
    const qs = qubitStates([[s, 0], [s, 0], [0, 0], [0, 0]]);
    expect(qs[0].purity).toBeCloseTo(1);
    expect(qs[0].coherence).toBeCloseTo(1);
    expect(qs[1].p1).toBeCloseTo(0);
    expect(qs[1].purity).toBeCloseTo(1);
  });

  it("общая фаза не меняет результат", () => {
    const a = qubitStates([[s, 0], [0, s]])[0];
    const b = qubitStates([[0, s], [-s, 0]])[0]; // умножено на i
    expect(b.p1).toBeCloseTo(a.p1);
    expect(b.phase).toBeCloseTo(a.phase);
    expect(b.purity).toBeCloseTo(a.purity);
  });
});
