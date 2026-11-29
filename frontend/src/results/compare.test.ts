import { describe, expect, it } from "vitest";
import { biggestDifferences, countsCsv, distance } from "./ResultView";

const device = { "00": 470, "11": 460, "01": 40, "10": 30 };
const ideal = { "00": 500, "11": 500 };

describe("сравнение прибора с идеалом", () => {
  it("метрики совпадают с ручным расчётом", () => {
    const { tvd, fidelity } = distance(device, ideal);
    expect(tvd).toBeCloseTo(0.07, 6); // 4 % + 3 % ушли в 01 и 10
    expect(fidelity).toBeCloseTo((Math.sqrt(0.47 * 0.5) + Math.sqrt(0.46 * 0.5)) ** 2, 6);
  });

  it("расхождения отсортированы по модулю, лишние исходы со знаком +", () => {
    const rows = biggestDifferences({ "00": 480, "11": 440, "01": 50, "10": 30 }, ideal);
    expect(rows.map((r) => r.state)).toEqual(["11", "01", "10", "00"]);
    expect(rows[0].diff).toBeCloseTo(-0.06);
    expect(rows[1].diff).toBeCloseTo(0.05);
  });

  it("CSV: все состояния обоих распределений, по порядку", () => {
    expect(countsCsv(device, ideal).split("\n")).toEqual([
      "state,count,probability,ideal_count,ideal_probability",
      "00,470,0.470000,500,0.500000",
      "01,40,0.040000,0,0.000000",
      "10,30,0.030000,0,0.000000",
      "11,460,0.460000,500,0.500000",
      "",
    ]);
    expect(countsCsv({ "1": 3, "0": 1 }).split("\n")[1]).toBe("0,1,0.250000");
  });
});
