// Ошибки и предупреждения приходят как {code, params, message}: code — ключ перевода
// в разделе errors.*, params — подстановки, message — русский текст на случай,
// если перевода для кода ещё нет. Так интерфейс остаётся трёхъязычным (ТЗ §8.4).

import type { TFunction } from "i18next";

export interface Problem {
  code?: string | null;
  message?: string | null;
  params?: Record<string, unknown> | null;
}

const UNITS: Record<string, string[]> = {
  ru: ["Б", "КБ", "МБ", "ГБ", "ТБ", "ПБ"],
  kk: ["Б", "КБ", "МБ", "ГБ", "ТБ", "ПБ"],
  en: ["B", "KB", "MB", "GB", "TB", "PB"],
};

export function formatBytes(bytes: number, lang: string): string {
  const units = UNITS[lang] ?? UNITS.en;
  let v = bytes;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i++;
  }
  const num = v >= 10 || Number.isInteger(v) ? Math.round(v).toString() : v.toFixed(1);
  return `${num.replace(".", lang === "en" ? "." : ",")} ${units[i]}`;
}

export function problemText(t: TFunction, lang: string, p: Problem | null | undefined): string {
  if (!p) return "";
  if (!p.code) return p.message ?? "";
  const params: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(p.params ?? {})) {
    if (k.endsWith("_bytes") && typeof v === "number") params[k.slice(0, -"_bytes".length)] = formatBytes(v, lang);
    else params[k] = v;
  }
  if (typeof params.device === "string") params.where = t(`errors.where.${params.device}`, { defaultValue: params.device });
  return t(`errors.${p.code}`, { ...params, defaultValue: p.message ?? p.code });
}
