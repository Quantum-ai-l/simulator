// Главная: живой опыт, полоса приборов, недавние задачи, текущий план (роль и квоты), «Что нового», документация.
import { ExternalLink } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { useBackends, useJobs, useMe } from "../api/hooks";
import type { Backend, Job } from "../api/types";
import { NEWS } from "../content/news";
import { LiveExperiment } from "./LiveExperiment";
import { BackendStatusPill, btn, Card, type Column, DataTable, JobStatusPill, Skeleton, StatusPill } from "../ui";
import { featuredBackends, fmtDateTime, fmtDuration, platformSlug, userJobs } from "../ui/platform";

/** Приборы одной узкой полосой: имя, статус, очередь. Подробности — на странице прибора. */
function PlatformStrip({ list, loading }: { list: Backend[]; loading: boolean }) {
  const { t } = useTranslation();
  return (
    <section data-tour="platforms" aria-labelledby="where" className="mb-6 border border-line bg-panel">
      <div className="flex items-center justify-between gap-3 px-5 pt-4">
        <h2 id="where" className="font-semibold text-ink">{t("live.status")}</h2>
        <Link to="/platforms" className={btn.link}>{t("ui.viewAll")}</Link>
      </div>
      <ul className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,280px),1fr))] gap-x-8 px-5 pb-2 pt-1">
        {loading ? Array.from({ length: 4 }, (_, i) => <li key={i} className="py-3"><Skeleton className="h-6 w-full" /></li>) : list.map((b) => (
          <li key={b.id}>
            <Link to={`/platforms/${b.id}`} className="group flex min-h-12 items-center justify-between gap-3 py-2">
              <span className="min-w-0"><span className="block truncate text-sm font-medium text-ink group-hover:underline">{b.display_name}</span>
                {b.queue_length > 0 && <span className="block text-xs text-muted">{t("live.queue", { count: b.queue_length })}</span>}</span>
              <BackendStatusPill status={b.status} />
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}

function RecentJobs({ jobs, backends, loading }: { jobs: Job[]; backends: Backend[]; loading: boolean }) {
  const { t, i18n } = useTranslation();
  const name = (id: string) => backends.find((b) => b.id === id);
  const cols: Column<Job>[] = [
    { key: "id", header: t("dash.col.job"), cell: (j) => <Link to={`/jobs/${j.id}`} className="font-mono text-xs text-accent-ink hover:underline">{j.id.slice(0, 8)}</Link> },
    { key: "b", header: t("dash.col.platform"), cell: (j) => { const b = name(j.backend_id); return <span className="font-mono text-xs">{b ? platformSlug(b) : j.backend_id}</span>; } },
    { key: "s", header: t("dash.col.status"), cell: (j) => <JobStatusPill status={j.status} label={t(`jobs.status.${j.status}`, { defaultValue: j.status })} /> },
    { key: "c", header: t("dash.col.created"), cell: (j) => <span className="whitespace-nowrap text-muted">{fmtDateTime(j.submitted_at, i18n.language)}</span> },
    { key: "d", header: t("dash.col.duration"), className: "text-right", cell: (j) => <span className="tabular-nums">{fmtDuration(j.runtime_ms)}</span> },
  ];
  return (
    <Card title={t("dash.recent")} action={<Link to="/jobs" className={btn.link}>{t("ui.viewAll")}</Link>} padded={false}>
      <DataTable columns={cols} rows={jobs.slice(0, 6)} rowKey={(j) => j.id} loading={loading} />
    </Card>
  );
}

function Meter({ label, used, max, unit = "" }: { label: string; used: number; max: number; unit?: string }) {
  const { t } = useTranslation();
  const unlimited = max >= 1e8;
  const pct = unlimited ? 0 : Math.min(100, (used / Math.max(1, max)) * 100);
  return (
    <div>
      <div className="mb-1.5 flex justify-between text-xs">
        <span className="text-muted">{label}</span>
        <span className="font-medium tabular-nums text-ink">
          {unlimited ? t("dashboard.unlimited") : t("dash.leftOf", { used: `${used}${unit}`, left: `${Math.max(0, max - used)}${unit}` })}
        </span>
      </div>
      <div className="h-2 overflow-hidden rounded-[var(--radius-control)] bg-sunken" role="progressbar" aria-label={label} aria-valuenow={Math.round(pct)} aria-valuemin={0} aria-valuemax={100}>
        <div className={`h-full rounded-[var(--radius-control)] ${pct > 85 ? "bg-bad" : "bg-accent"}`} style={{ width: `${pct}%` }} />
      </div>
    </div>
  );
}

function PlanCard() {
  const { t } = useTranslation();
  const { data: me } = useMe();
  if (!me) return <Card title={t("dash.plan")}><Skeleton className="h-20 w-full" /></Card>;
  const q = me.quota;
  return (
    <Card title={t("dash.plan")}>
      <div className="mb-4 flex items-center justify-between gap-3">
        <div>
          <p className="text-lg font-semibold text-ink">{t(`roles.${me.user.role}`)}</p>
          <p className="text-xs text-muted">{t("dash.planHint")}</p>
        </div>
        {me.user.role !== "admin" && <Link to="/guides/plans" className={btn.secondary}>{t("dash.upgrade")}</Link>}
      </div>
      <div className="space-y-4">
        <Meter label={t("dash.jobsDay")} used={me.usage.jobs_24h} max={q.max_jobs_per_day} />
        <Meter label={t("dash.gpuDay")} used={Math.round(me.usage.gpu_seconds_24h)} max={q.gpu_seconds_per_day} unit=" s" />
      </div>
    </Card>
  );
}

function NewsCard() {
  const { t, i18n } = useTranslation();
  const lang = (["ru", "en", "kk"].includes(i18n.language) ? i18n.language : "ru") as "ru" | "en" | "kk";
  return (
    <Card title={t("dash.news")}>
      <ul className="space-y-4">
        {NEWS.map((n) => (
          <li key={n.title.en} className="space-y-1">
            <div className="flex items-center gap-2 text-xs">
              <StatusPill tone={n.tag === "MAINTENANCE" ? "warn" : "accent"}>{t(`dash.tag.${n.tag}`)}</StatusPill>
              <time className="text-muted" dateTime={n.date}>{new Date(n.date).toLocaleDateString(lang === "en" ? "en-GB" : "ru-RU")}</time>
            </div>
            <p className="text-sm text-ink">{n.title[lang]}</p>
            <Link to={n.link} className={btn.link}>{t("ui.details")}</Link>
          </li>
        ))}
      </ul>
    </Card>
  );
}

const DOCS = [
  { key: "qplatform", href: "/guides/getting-started", internal: true },
  { key: "qiskit", href: "https://quantum.cloud.ibm.com/docs" },
  { key: "pennylane", href: "https://docs.pennylane.ai" },
];

export function DashboardPage() {
  const { t } = useTranslation();
  const { data: backends, isLoading: bl } = useBackends();
  const { data: jobs, isLoading: jl } = useJobs();
  return (
    <>
      <LiveExperiment />
      <PlatformStrip list={featuredBackends(backends ?? [])} loading={bl} />
      <div className="grid gap-6 lg:grid-cols-3">
        <div className="min-w-0 lg:col-span-2"><RecentJobs jobs={userJobs(jobs)} backends={backends ?? []} loading={jl} /></div>
        <div className="min-w-0 space-y-6"><PlanCard /><NewsCard /></div>
      </div>
      <section className="mt-6 grid gap-4 md:grid-cols-3" aria-label={t("dash.docs")}>
        {DOCS.map((d) => (
          <Card key={d.key}>
            <h3 className="font-semibold text-ink">{t(`dash.doc.${d.key}.title`)}</h3>
            <p className="mb-4 mt-1 text-sm text-muted">{t(`dash.doc.${d.key}.text`)}</p>
            {d.internal ? (
              <Link to={d.href} className={btn.primary}>{t("ui.start")}</Link>
            ) : (
              <a href={d.href} target="_blank" rel="noopener noreferrer" className={btn.secondary}>{t("ui.start")} <ExternalLink size={14} aria-hidden /></a>
            )}
          </Card>
        ))}
      </section>
    </>
  );
}
