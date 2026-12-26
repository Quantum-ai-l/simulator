// Кнопка «?» у панелей: открывает помощника и спрашивает, что за что отвечает в этой панели.

import { useTranslation } from "react-i18next";
import { useAssistant } from "./store";

export type HelpTopic = "palette" | "run" | "props" | "params" | "results" | "backends";

export function HelpButton({ topic }: { topic: HelpTopic }) {
  const { t } = useTranslation();
  const ask = useAssistant((s) => s.ask);
  const busy = useAssistant((s) => s.busy);
  const question = t(`assistant.topics.${topic}`);
  return (
    <button
      type="button"
      className="ml-auto flex h-5 w-5 shrink-0 items-center justify-center rounded-[var(--radius-control)] border border-line text-xs font-semibold text-muted normal-case hover:border-accent hover:text-accent-ink disabled:opacity-50"
      title={question}
      aria-label={question}
      disabled={busy}
      onClick={() => void ask(question)}
    >
      ?
    </button>
  );
}
