// Тонкая обёртка над fetch. Сессия — в httpOnly-cookie; при 401 один раз пробуем refresh.

import type { Problem } from "../i18n/problems";

export class ApiError extends Error implements Problem {
  constructor(
    public status: number,
    message: string,
    public code?: string,
    public jobId?: string | null,
    public params?: Record<string, unknown>,
  ) {
    super(message);
  }
}

let refreshing: Promise<boolean> | null = null;

async function tryRefresh(): Promise<boolean> {
  refreshing ??= fetch("/api/auth/refresh", { method: "POST", credentials: "same-origin" })
    .then((r) => r.ok)
    .finally(() => (refreshing = null));
  return refreshing;
}

export async function api<T>(path: string, init: RequestInit & { json?: unknown } = {}, retry = true): Promise<T> {
  const { json, ...rest } = init;
  const res = await fetch(path, {
    credentials: "same-origin",
    ...rest,
    headers: { ...(json !== undefined ? { "Content-Type": "application/json" } : {}), ...rest.headers },
    body: json !== undefined ? JSON.stringify(json) : rest.body,
  });
  if (res.status === 401 && retry && !path.startsWith("/api/auth/")) {
    if (await tryRefresh()) return api<T>(path, init, false);
  }
  if (!res.ok) {
    let message = res.statusText;
    let code: string | undefined;
    let jobId: string | null | undefined;
    let params: Record<string, unknown> | undefined;
    try {
      const body = await res.json();
      const d = body.detail;
      if (typeof d === "string") message = d;
      else if (d && typeof d === "object" && !Array.isArray(d)) ({ message, code, job_id: jobId, params } = d);
      else if (Array.isArray(d)) message = d.map((x: { msg: string }) => x.msg).join("; ");
    } catch {
      /* ответ без JSON */
    }
    throw new ApiError(res.status, message, code, jobId, params);
  }
  return (res.status === 204 ? undefined : await res.json()) as T;
}
