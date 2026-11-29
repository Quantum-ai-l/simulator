// Чтение потокового ответа помощника (NDJSON: по одному JSON-событию на строку).

import { ApiError } from "../api/client";

export type AssistantEvent =
  | { type: "meta"; provider: "claude" | "ollama" | "offline"; fallback: boolean }
  | { type: "text"; text: string }
  | { type: "error"; code: string; message: string }
  | { type: "done" };

/** Разбирает накопленный буфер на события; возвращает неразобранный хвост. */
export function splitEvents(buffer: string): { events: AssistantEvent[]; rest: string } {
  const lines = buffer.split("\n");
  const rest = lines.pop() ?? "";
  const events = lines.filter((l) => l.trim()).map((l) => JSON.parse(l) as AssistantEvent);
  return { events, rest };
}

export async function streamAssistant(body: unknown, onEvent: (e: AssistantEvent) => void, signal?: AbortSignal) {
  const send = () =>
    fetch("/api/assistant/chat", {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal,
    });
  let res = await send();
  if (res.status === 401 && (await fetch("/api/auth/refresh", { method: "POST", credentials: "same-origin" })).ok) {
    res = await send();
  }
  if (!res.ok || !res.body) {
    let detail: { code?: string; message?: string; params?: Record<string, unknown> } = {};
    try {
      detail = (await res.json()).detail ?? {};
    } catch {
      /* без тела */
    }
    throw new ApiError(res.status, detail.message ?? res.statusText, detail.code, null, detail.params);
  }
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const { events, rest } = splitEvents(buffer);
    buffer = rest;
    events.forEach(onEvent);
  }
  if (buffer.trim()) splitEvents(buffer + "\n").events.forEach(onEvent);
}
