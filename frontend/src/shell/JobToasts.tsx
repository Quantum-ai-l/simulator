// Всплывающие уведомления: задача пользователя перешла в конечный статус (готово / ошибка / отменена).
// Источник — тот же опрос /api/jobs, что и у списка задач; сравниваем статусы с прошлым опросом.
import { CircleAlert, CircleCheck, CircleSlash, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { useJobs } from "../api/hooks";
import { type Job, TERMINAL } from "../api/types";

interface Toast { id: string; job: Job }
const LIFETIME = 7000;

export function JobToasts() {
  const { t } = useTranslation();
  const { data: jobs } = useJobs();
  const prev = useRef<Map<string, string> | null>(null);
  const [toasts, setToasts] = useState<Toast[]>([]);

  useEffect(() => {
    if (!jobs) return;
    const now = new Map(jobs.map((j) => [j.id, j.status]));
    if (prev.current) {
      const done = jobs.filter((j) => j.job_type !== "digital_twin" && TERMINAL.includes(j.status) && j.status !== "REJECTED" && prev.current!.has(j.id) && !TERMINAL.includes(prev.current!.get(j.id) as Job["status"]));
      if (done.length) setToasts((cur) => [...done.map((job) => ({ id: `${job.id}-${job.status}`, job })), ...cur].slice(0, 3));
    }
    prev.current = now;
  }, [jobs]);

  useEffect(() => {
    if (!toasts.length) return;
    const timer = window.setTimeout(() => setToasts((cur) => cur.slice(0, -1)), LIFETIME);
    return () => window.clearTimeout(timer);
  }, [toasts]);

  return (
    <div className="pointer-events-none fixed right-5 top-[4.5rem] z-50 flex w-80 max-w-[calc(100vw-2.5rem)] flex-col gap-2" role="status" aria-live="polite">
      {toasts.map(({ id, job }) => {
        const ok = job.status === "COMPLETED";
        const cancelled = job.status === "CANCELLED";
        const Icon = ok ? CircleCheck : cancelled ? CircleSlash : CircleAlert;
        return (
          <div key={id} className="pointer-events-auto flex gap-3 rounded-[var(--radius-card)] border border-line bg-panel p-3.5 shadow-[var(--shadow-pop)]">
            <Icon size={20} className={`shrink-0 ${ok ? "text-ok" : cancelled ? "text-muted" : "text-bad"}`} aria-hidden />
            <div className="min-w-0 flex-1 text-sm">
              <p className="font-medium text-ink">{t(ok ? "toast.done" : cancelled ? "toast.cancelled" : "toast.failed")}</p>
              <p className="truncate text-xs text-muted"><span className="font-mono">{job.id.slice(0, 8)}</span>, {job.backend_id}{job.runtime_ms != null ? `, ${(job.runtime_ms / 1000).toFixed(2)} s` : ""}</p>
              <Link to={`/jobs/${job.id}`} className="mt-1 inline-block text-xs font-medium text-accent-ink hover:underline" onClick={() => setToasts((cur) => cur.filter((x) => x.id !== id))}>
                {t("toast.open")}
              </Link>
            </div>
            <button type="button" onClick={() => setToasts((cur) => cur.filter((x) => x.id !== id))} aria-label={t("common.close")} className="self-start rounded-[var(--radius-control)] p-0.5 text-muted hover:bg-sunken hover:text-ink">
              <X size={14} aria-hidden />
            </button>
          </div>
        );
      })}
    </div>
  );
}
