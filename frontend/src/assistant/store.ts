// Состояние помощника. Разговор живёт в памяти вкладки и переживает переходы между страницами.

import { create } from "zustand";
import type { ApiError } from "../api/client";
import { useComposer } from "../composer/store";
import i18n from "../i18n";
import type { Problem } from "../i18n/problems";
import { streamAssistant } from "./stream";

export interface ChatMessage {
  role: "user" | "assistant";
  content: string;
  provider?: "claude" | "ollama" | "offline";
  fallback?: boolean;
  error?: Problem;
}

interface AssistantState {
  open: boolean;
  busy: boolean;
  messages: ChatMessage[];
  page: string;
  jobId: string | null;
  setOpen: (open: boolean) => void;
  setPage: (page: string) => void;
  setJobId: (jobId: string | null) => void;
  clear: () => void;
  ask: (question: string) => Promise<void>;
}

const HISTORY = 12;

export const useAssistant = create<AssistantState>((set, get) => ({
  open: false,
  busy: false,
  messages: [],
  page: "",
  jobId: null,
  setOpen: (open) => set({ open }),
  setPage: (page) => set({ page }),
  setJobId: (jobId) => set({ jobId }),
  clear: () => set({ messages: [] }),

  ask: async (question) => {
    const q = question.trim();
    if (!q || get().busy) return;
    const history = [...get().messages.filter((m) => !m.error && m.content), { role: "user" as const, content: q }];
    set((s) => ({ open: true, busy: true, messages: [...s.messages, { role: "user", content: q }, { role: "assistant", content: "" }] }));

    const update = (patch: (m: ChatMessage) => ChatMessage) =>
      set((s) => ({ messages: [...s.messages.slice(0, -1), patch(s.messages[s.messages.length - 1])] }));

    try {
      await streamAssistant(
        {
          messages: history.slice(-HISTORY).map(({ role, content }) => ({ role, content })),
          lang: i18n.language,
          // Схема из редактора и последняя задача — чтобы помощник мог разобрать именно их.
          context: { page: get().page, ir: useComposer.getState().ir, job_id: get().jobId },
        },
        (e) => {
          if (e.type === "meta") update((m) => ({ ...m, provider: e.provider, fallback: e.fallback, content: e.fallback ? "" : m.content }));
          else if (e.type === "text") update((m) => ({ ...m, content: m.content + e.text }));
          else if (e.type === "error") update((m) => ({ ...m, error: { code: e.code, message: e.message } }));
        },
      );
    } catch (err) {
      update((m) => ({ ...m, error: err as ApiError }));
    } finally {
      set({ busy: false });
    }
  },
}));
