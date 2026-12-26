// Общие помощники для страниц кабинета: короткое имя платформы, форматирование времени, выбор карточек.
import type { Backend, Job } from "../api/types";

/** «qpu:spinq» / «sim:qazsim-gemini» — короткое машинное имя платформы для карточек и таблиц. */
export function platformSlug(b: Pick<Backend, "id" | "kind">): string {
  return `${b.kind === "simulator" ? "sim" : "qpu"}:${b.id.replace(/_/g, "-")}`;
}

export const isQpu = (b: Pick<Backend, "kind">) => b.kind !== "simulator";

/** Приборы пула (spinq_1…7) пользователю отдельно не показываем — есть общий пункт «spinq». */
export const isPoolMember = (b: Backend) => Boolean((b as Backend & { pool?: string }).pool);

/** Четыре карточки на дашборде: реальный прибор, его эмулятор, GPU (если есть) и быстрый CPU-симулятор. */
export function featuredBackends(list: Backend[]): Backend[] {
  const order = ["spinq", "qazsim_gemini", "aer_sv_gpu", "qazsim", "lightning_gpu"];
  const visible = list.filter((b) => b.enabled && !isPoolMember(b));
  const rank = (b: Backend) => (order.includes(b.id) ? order.indexOf(b.id) : order.length);
  return [...visible].sort((a, b) => rank(a) - rank(b)).slice(0, 4);
}

export function fmtDuration(ms: number | null | undefined): string {
  if (ms == null) return "—";
  if (ms < 1000) return `${Math.round(ms)} ms`;
  const s = ms / 1000;
  if (s < 60) return `${s.toFixed(s < 10 ? 2 : 1)} s`;
  return `${Math.floor(s / 60)} min ${Math.round(s % 60)} s`;
}

export function fmtDateTime(iso: string | null | undefined, lang: string): string {
  if (!iso) return "—";
  return new Date(iso).toLocaleString(lang === "kk" ? "kk-KZ" : lang === "en" ? "en-GB" : "ru-RU", {
    day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit",
  });
}

/** Задачи пользователя без служебных прогонов цифрового двойника. */
export const userJobs = (jobs: Job[] | undefined) => (jobs ?? []).filter((j) => j.job_type !== "digital_twin");
