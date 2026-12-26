import { describe, expect, it } from "vitest";
import { buildLive, countOf, ket, LIVE, measure, probabilities, SHOTS, STEPS } from "./live";

const near = (a: number[], b: number[]) => a.forEach((x, i) => expect(x).toBeCloseTo(b[i], 9));

describe("опыты на главной", () => {
  it("пара: чужих ответов 01 и 10 не бывает ни при каком угле", () => {
    for (let k = 0; k <= STEPS; k++) {
      const p = probabilities(buildLive("pair", k, 0)), s = Math.sin((Math.PI * k) / STEPS / 2) ** 2;
      near(p, [1 - s, 0, 0, s]);
    }
  });
  it("интерференция: посередине всё уходит в 1, на краях в 0", () => {
    near(probabilities(buildLive("waves", 0, 0)), [1, 0]);
    near(probabilities(buildLive("waves", STEPS / 2, 0)), [0, 1]);
    near(probabilities(buildLive("waves", STEPS, 0)), [1, 0]);
  });
  it("монета: середина даёт поровну", () => near(probabilities(buildLive("coin", STEPS / 2, 0)), [0.5, 0.5]));
  it("поиск находит любую загаданную ячейку", () => {
    for (const s of [0, 1, 2, 3]) near(probabilities(buildLive("search", 0, s)), [0, 1, 2, 3].map((i) => (i === s ? 1 : 0)));
  });
  it("измерения следуют вероятностям, невозможный исход не выпадает даже у края", () => {
    expect(measure([1, 0], 3, () => 0.9999999999999999)).toEqual([0, 0, 0]);
    expect(measure([0.5, 0, 0, 0.5], 2, () => 0.5)).toEqual([3, 3]);
    for (const id of LIVE) {
      const p = probabilities(buildLive(id, 7, 1)), n = countOf(measure(p, SHOTS), p.length);
      expect(n.reduce((a, b) => a + b)).toBe(SHOTS);
      p.forEach((x, i) => expect(Math.abs(n[i] / SHOTS - x)).toBeLessThan(0.15));
    }
  });
  it("подпись состояния: старший кубит слева", () => expect(ket(1, 2)).toBe("|01⟩"));
});
