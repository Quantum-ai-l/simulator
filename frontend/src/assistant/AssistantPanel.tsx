// Помощник для новичков: боковая панель с чатом; открывается кнопкой в шапке (App.tsx).
// Объясняет термины, кнопки и панели, разбирает схему и последний результат пользователя.

import { type FormEvent, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useLocation } from "react-router-dom";
import { useProblemText } from "../i18n/useProblemText";
import { Markdown } from "./markdown";
import { useAssistant } from "./store";

const CHIPS = ["qubit", "circuit", "result", "start"] as const;

function pageName(path: string): string {
  return path.split("/")[1] || "dashboard";
}

export function AssistantPanel() {
  const { t } = useTranslation();
  const pt = useProblemText();
  const location = useLocation();
  const { open, busy, messages, setOpen, setPage, clear, ask } = useAssistant();
  const [draft, setDraft] = useState("");
  const listRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => setPage(pageName(location.pathname)), [location.pathname, setPage]);
  useEffect(() => {
    listRef.current?.scrollTo({ top: listRef.current.scrollHeight });
  }, [messages]);
  useEffect(() => {
    if (open) inputRef.current?.focus();
  }, [open]);

  const submit = (e?: FormEvent) => {
    e?.preventDefault();
    if (!draft.trim() || busy) return;
    void ask(draft);
    setDraft("");
  };

  if (!open) return null; // открывается кнопкой «Помощник» в шапке

  const last = messages[messages.length - 1];
  const provider = [...messages].reverse().find((m) => m.provider)?.provider;

  return (
    <aside
      className="fixed top-0 right-0 bottom-0 z-40 flex w-full max-w-md flex-col border-l border-line bg-panel shadow-[var(--shadow-pop)]"
      role="complementary"
      aria-label={t("assistant.title")}
    >
      <header className="flex items-start gap-2 border-b border-line px-4 py-3">
        <div className="mr-auto">
          <h2 className="font-semibold">{t("assistant.title")}</h2>
          <p className="text-xs text-muted">{t("assistant.subtitle")}</p>
        </div>
        {provider && (
          <span className="mt-0.5 rounded-[var(--radius-control)] bg-sunken px-1.5 py-0.5 text-xs text-muted" title={t("assistant.providerHint")}>
            {t(`assistant.provider.${provider}`)}
          </span>
        )}
        {messages.length > 0 && (
          <button className="btn text-xs" onClick={clear} disabled={busy}>
            {t("assistant.clear")}
          </button>
        )}
        <button className="btn text-xs" onClick={() => setOpen(false)} aria-label={t("common.close")}>
          ✕
        </button>
      </header>

      <div ref={listRef} className="flex-1 space-y-3 overflow-y-auto px-4 py-3" aria-live="polite">
        {messages.length === 0 && <p className="text-sm text-muted">{t("assistant.empty")}</p>}
        {messages.map((m, i) =>
          m.role === "user" ? (
            <div key={i} className="ml-8 rounded-[var(--radius-control)] bg-accent-soft px-3 py-2 text-sm whitespace-pre-wrap">
              {m.content}
            </div>
          ) : (
            <div key={i} className="mr-4 text-sm leading-relaxed" data-testid="assistant-answer">
              {m.fallback && <p className="mb-1 text-xs text-warn">{t("assistant.fallback")}</p>}
              {m.content ? <Markdown text={m.content} /> : !m.error && busy && i === messages.length - 1 && (
                <p className="animate-pulse text-muted">{t("assistant.thinking")}</p>
              )}
              {m.error && <p className="mt-1 rounded-[var(--radius-control)] bg-bad-soft p-2 text-xs text-bad">{pt(m.error)}</p>}
            </div>
          ),
        )}
      </div>

      <div className="border-t border-line px-4 pt-2 pb-3">
        <div className="mb-2 flex flex-wrap gap-1.5">
          {CHIPS.map((c) => (
            <button
              key={c}
              className="rounded-[var(--radius-control)] border border-line px-2.5 py-1 text-xs hover:bg-sunken disabled:opacity-50"
              disabled={busy}
              onClick={() => void ask(t(`assistant.chips.${c}`))}
            >
              {t(`assistant.chips.${c}`)}
            </button>
          ))}
        </div>
        <form onSubmit={submit} className="flex items-end gap-2">
          <textarea
            ref={inputRef}
            className="input max-h-32 min-h-10 flex-1 resize-none"
            rows={2}
            placeholder={t("assistant.placeholder")}
            aria-label={t("assistant.placeholder")}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) submit(e);
            }}
          />
          <button className="btn-primary" disabled={busy || !draft.trim()}>
            {t("assistant.send")}
          </button>
        </form>
        {last?.provider === "offline" && !last.fallback && <p className="mt-1.5 text-xs text-muted">{t("assistant.offlineNote")}</p>}
      </div>
    </aside>
  );
}
