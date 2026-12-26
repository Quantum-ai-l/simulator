// Ни одна строка интерфейса не должна остаться без перевода на одном из трёх языков (ТЗ §8.4).

import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import en from "./en.json";
import kk from "./kk.json";
import ru from "./ru.json";

function flatten(obj: object, prefix = ""): string[] {
  return Object.entries(obj).flatMap(([k, v]) => (v && typeof v === "object" ? flatten(v, `${prefix}${k}.`) : [`${prefix}${k}`]));
}

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    if (statSync(p).isDirectory()) return sources(p);
    return /\.tsx?$/.test(f) && !f.endsWith(".test.ts") ? [p] : [];
  });
}

function pySources(dir: string): string[] {
  return readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    if (statSync(p).isDirectory()) return f === "__pycache__" ? [] : pySources(p);
    return f.endsWith(".py") ? [p] : [];
  });
}

describe("i18n", () => {
  const ruKeys = new Set(flatten(ru));

  it("в казахском и английском те же ключи, что в русском", () => {
    expect(new Set(flatten(kk))).toEqual(ruKeys);
    expect(new Set(flatten(en))).toEqual(ruKeys);
  });

  it("у каждого кода ошибки бэкенда и редактора есть перевод", () => {
    const codes = new Set<string>();
    const backend = join(__dirname, "..", "..", "..", "backend", "app");
    // конструкторы ошибок, http_error(...), а также прямая запись в задачу:
    // error_code="X" и `job.status, job.error_code = JobStatus.failed, "X"`
    const py =
      /(?:Rejection|BackendError|Problem|notice)\(\s*"([A-Z_]+)"|http_error\([^,]+,\s*"([A-Z_]+)"|error_code="([A-Z_]+)"|JobStatus\.\w+, "([A-Z_]+)"/g;
    for (const file of pySources(backend))
      for (const m of readFileSync(file, "utf8").matchAll(py)) codes.add(m[1] ?? m[2] ?? m[3] ?? m[4]);
    const ts = /(?:LayoutError|ExprError)\(\s*"([A-Z_]+)"|code:\s*"([A-Z_]+)"/g;
    for (const file of sources(join(__dirname, ".."))) for (const m of readFileSync(file, "utf8").matchAll(ts)) codes.add(m[1] ?? m[2]);
    expect(codes).toContain("BAD_DEVICE_COUNTS");
    expect(codes).toContain("INTERRUPTED");
    expect(codes.size).toBeGreaterThan(50);
    expect([...codes].filter((c) => !ruKeys.has(`errors.${c}`)).sort()).toEqual([]);
  });

  it("все статические ключи из кода есть в переводах", () => {
    const used = new Set<string>();
    for (const file of sources(join(__dirname, ".."))) {
      for (const m of readFileSync(file, "utf8").matchAll(/\bt\(\s*"([a-zA-Z0-9_.]+)"/g)) used.add(m[1]);
    }
    expect(used.size).toBeGreaterThan(50);
    // ключ может указывать на массив или объект (t(..., { returnObjects: true })) — тогда в переводе есть его вложенные ключи
    const present = (k: string) => ruKeys.has(k) || [...ruKeys].some((r) => r.startsWith(`${k}.`));
    expect([...used].filter((k) => !present(k))).toEqual([]);
  });
});
