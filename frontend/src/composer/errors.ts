import type { Problem } from "../i18n/problems";

/** Ошибка редактора с кодом для перевода (errors.<code> в src/i18n/*.json). */
export class CodedError extends Error implements Problem {
  constructor(
    public code: string,
    public params: Record<string, unknown> = {},
  ) {
    super(`${code} ${JSON.stringify(params)}`);
  }
}

export function toProblem(e: unknown): Problem {
  if (e instanceof CodedError) return { code: e.code, params: e.params };
  if (e && typeof e === "object" && "code" in e) return e as Problem;
  return { message: e instanceof Error ? e.message : String(e) };
}
