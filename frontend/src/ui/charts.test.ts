import { describe, expect, it } from "vitest";
import { fmtNum, ticks } from "./charts";

describe("fmtNum", () => {
  it("null/undefined/NaN → «—»", () => {
    expect(fmtNum(null)).toBe("—");
    expect(fmtNum(undefined)).toBe("—");
    expect(fmtNum(NaN)).toBe("—");
  });
  it("большие числа — в экспоненте", () => {
    expect(fmtNum(123456)).toBe("1.23e+5");
    expect(fmtNum(1e5)).toBe("1.00e+5");
    expect(fmtNum(-250000)).toBe("-2.50e+5");
  });
  it("малые числа — в экспоненте", () => {
    expect(fmtNum(0.0001234)).toBe("1.23e-4");
    expect(fmtNum(-0.0005)).toBe("-5.00e-4");
  });
  it("обычные числа — без экспоненты, 0 остаётся 0", () => {
    expect(fmtNum(0)).toBe("0");
    expect(fmtNum(99999)).not.toContain("e");
    expect(fmtNum(0.001)).not.toContain("e");
    expect(fmtNum(0.5)).toMatch(/^0[.,]5$/);
  });
  it("округляет до заданного числа знаков", () => {
    expect(fmtNum(0.123456, 2)).toMatch(/^0[.,]12$/);
    expect(fmtNum(0.123456)).toMatch(/^0[.,]123$/);
    expect(fmtNum(2, 3)).toBe("2");
  });
});

describe("ticks", () => {
  it("шаг 1", () => expect(ticks(0, 4)).toEqual([0, 1, 2, 3, 4]));
  it("шаг 2", () => expect(ticks(0, 8)).toEqual([0, 2, 4, 6, 8]));
  it("шаг 2.5", () => expect(ticks(0, 10)).toEqual([0, 2.5, 5, 7.5, 10]));
  it("шаг 5", () => expect(ticks(0, 20)).toEqual([0, 5, 10, 15, 20]));
  it("дробный масштаб", () => expect(ticks(0, 0.4)).toEqual([0, 0.1, 0.2, 0.3, 0.4]));
  it("метки лежат внутри диапазона и начинаются не раньше min", () => {
    const t = ticks(0.13, 0.87);
    expect(t.length).toBeGreaterThan(1);
    expect(t[0]).toBeGreaterThanOrEqual(0.13);
    expect(t[t.length - 1]).toBeLessThanOrEqual(0.87 + 1e-9);
  });
  it("min === max → одна метка; не конечные → пусто", () => {
    expect(ticks(3, 3)).toEqual([3]);
    expect(ticks(0, Infinity)).toEqual([]);
    expect(ticks(NaN, 1)).toEqual([]);
  });
});
