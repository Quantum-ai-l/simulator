import { Check, Copy, Download, Eye, Search, Tag, Workflow, X } from "lucide-react";
import { useQueryClient } from "@tanstack/react-query";
import { api } from "../api/client";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, useParams } from "react-router-dom";
import { useBackends, useJob, useJobs } from "../api/hooks";
import { CancelJobButton } from "../results/CancelJobButton";
import { type Job, TERMINAL } from "../api/types";
import { btn, Card, type Column, DataTable, JobStatusPill, PageHeader, StatTile } from "../ui";
import { fmtDateTime, fmtDuration, platformSlug } from "../ui/platform";
import { useAssistant } from "../assistant/store";
import { ResultView } from "../results/ResultView";

type StatusFilter = "all" | "active" | "COMPLETED" | "failed" | "CANCELLED";
const FAILED = ["FAILED", "REJECTED", "TIMEOUT"];

export function JobsPage() {
  const { t, i18n } = useTranslation();
  const { data: jobs, isLoading } = useJobs();
  const { data: backends } = useBackends();
  const [q, setQ] = useState("");
  const [status, setStatus] = useState<StatusFilter>("all");
  const [platform, setPlatform] = useState("all");
  const [twins, setTwins] = useState(false);
  const [tag, setTag] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const allTags = [...new Set((jobs ?? []).flatMap((j) => j.tags ?? []))].sort();
  const inRange = (iso: string) => { const d = new Date(iso.endsWith("Z") || iso.includes("+") ? iso : `${iso}Z`); return (!from || d >= new Date(`${from}T00:00`)) && (!to || d < new Date(new Date(`${to}T00:00`).getTime() + 86_400_000)); };
  const csvHref = `/api/jobs/export.csv?${new URLSearchParams({ ...(tag ? { tag } : {}), ...(from ? { since: new Date(`${from}T00:00`).toISOString() } : {}), ...(to ? { until: new Date(new Date(`${to}T00:00`).getTime() + 86_400_000).toISOString() } : {}), ...(platform !== "all" ? { backend_id: platform } : {}) })}`;
  const slug = (id: string) => { const b = backends?.find((x) => x.id === id); return b ? platformSlug(b) : id; };
  const platforms = [...new Set((jobs ?? []).map((j) => j.backend_id))];
  const rows = (jobs ?? []).filter((j) =>
    (twins || j.job_type !== "digital_twin") &&
    (platform === "all" || j.backend_id === platform) &&
    (status === "all" || (status === "active" ? !TERMINAL.includes(j.status) : status === "failed" ? FAILED.includes(j.status) : j.status === status)) &&
    (!tag || (j.tags ?? []).includes(tag)) && inRange(j.submitted_at) &&
    (!q || `${j.id} ${j.backend_id} ${slug(j.backend_id)} ${j.device_id ?? ""} ${(j.tags ?? []).join(" ")}`.toLowerCase().includes(q.toLowerCase())),
  );
  const field = "h-9 rounded-[var(--radius-control)] border border-line bg-panel px-3 text-sm text-ink";
  const cols: Column<Job>[] = [
    { key: "c", header: t("jobs.submitted"), cell: (j) => (
      <span className="whitespace-nowrap">{fmtDateTime(j.submitted_at + (j.submitted_at.endsWith("Z") || j.submitted_at.includes("+") ? "" : "Z"), i18n.language)}
        {j.job_type === "digital_twin" && <span className="ml-2 text-xs text-muted">{t("jobs.twin")}</span>}
        {(j.tags ?? []).map((g) => <span key={g} className="ml-2 rounded-[var(--radius-control)] bg-accent-soft px-2 py-0.5 text-xs text-accent-ink">{g}</span>)}</span>
    ) },
    { key: "b", header: t("jobs.backend"), cell: (j) => <span className="whitespace-nowrap font-mono text-xs">{slug(j.backend_id)}{j.device_id && j.device_id !== j.backend_id ? ` (${j.device_id})` : ""}</span> },
    { key: "s", header: t("jobs.statusCol"), cell: (j) => <JobStatusPill status={j.status} label={t(`jobs.status.${j.status}`, { defaultValue: j.status })} /> },
    { key: "q", header: t("jobs.qubits"), className: "text-right tabular-nums", cell: (j) => j.n_qubits },
    { key: "n", header: t("jobs.shots"), className: "text-right tabular-nums", cell: (j) => j.shots },
    { key: "r", header: t("jobs.runtime"), className: "text-right tabular-nums", cell: (j) => fmtDuration(j.runtime_ms) },
    { key: "a", header: <span className="sr-only">{t("ui.details")}</span>, className: "text-right", cell: (j) => (
      <span className="inline-flex items-center gap-2">
        {!TERMINAL.includes(j.status) && <CancelJobButton jobId={j.id} />}
        <Link to={`/jobs/${j.id}`} aria-label={t("ui.details")} title={t("ui.details")} className="inline-flex h-8 w-8 items-center justify-center rounded-[var(--radius-control)] text-muted hover:bg-sunken hover:text-accent-ink">
          <Eye size={17} strokeWidth={1.75} aria-hidden />
        </Link>
      </span>
    ) },
  ];
  return (
    <>
      <PageHeader title={t("jobs.title")} subtitle={t("jobsx.count", { count: rows.length })}
        actions={<a href={csvHref} className={btn.secondary}><Download size={16} aria-hidden />CSV</a>} />
      <Card padded={false}>
        <div className="flex flex-wrap items-center gap-2 border-b border-line p-4">
          <label className="relative min-w-56 flex-1">
            <span className="sr-only">{t("jobsx.search")}</span>
            <Search size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted" aria-hidden />
            <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder={t("jobsx.search")} className={`${field} w-full pl-9`} />
          </label>
          <select aria-label={t("jobs.statusCol")} value={status} onChange={(e) => setStatus(e.target.value as StatusFilter)} className={field}>
            {(["all", "active", "COMPLETED", "failed", "CANCELLED"] as const).map((s) => <option key={s} value={s}>{t(`jobsx.st.${s}`)}</option>)}
          </select>
          <select aria-label={t("jobs.backend")} value={platform} onChange={(e) => setPlatform(e.target.value)} className={field}>
            <option value="all">{t("jobsx.allPlatforms")}</option>
            {platforms.map((p) => <option key={p} value={p}>{slug(p)}</option>)}
          </select>
          <label className="flex items-center gap-2 px-1 text-sm text-muted">
            <input type="checkbox" checked={twins} onChange={(e) => setTwins(e.target.checked)} className="accent-[var(--color-accent)]" />
            {t("jobsx.twins")}
          </label>
          {allTags.length > 0 && (
            <select aria-label={t("tags.filter")} value={tag} onChange={(e) => setTag(e.target.value)} className={field}>
              <option value="">{t("tags.all")}</option>{allTags.map((g) => <option key={g} value={g}>{g}</option>)}
            </select>
          )}
          <label className="flex items-center gap-1.5 text-sm text-muted">{t("tags.from")}<input type="date" value={from} onChange={(e) => setFrom(e.target.value)} className={field} /></label>
          <label className="flex items-center gap-1.5 text-sm text-muted">{t("tags.to")}<input type="date" value={to} onChange={(e) => setTo(e.target.value)} className={field} /></label>
        </div>
        <DataTable columns={cols} rows={rows} rowKey={(j) => j.id} loading={isLoading} empty={t("jobs.empty")} />
      </Card>
    </>
  );
}

export function JobPage() {
  const { t, i18n } = useTranslation();
  const { id } = useParams();
  const { data: job } = useJob(id);
  const { data: backends } = useBackends();
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (id) useAssistant.getState().setJobId(id); // «Почему такой результат?» — про открытую задачу
  }, [id]);
  const b = backends?.find((x) => x.id === job?.backend_id);
  const iso = (s: string | null | undefined) => (s && !s.endsWith("Z") && !s.includes("+") ? `${s}Z` : s);
  const waitMs = job?.started_at ? new Date(iso(job.started_at)!).getTime() - new Date(iso(job.submitted_at)!).getTime() : null;
  const copy = async () => {
    if (!id) return;
    try { await navigator.clipboard.writeText(id); setCopied(true); setTimeout(() => setCopied(false), 1500); } catch { /* буфер недоступен */ }
  };
  return (
    <>
      <PageHeader
        crumbs={[{ label: t("jobs.title"), to: "/jobs" }, { label: <span className="font-mono">{id?.slice(0, 8)}</span> }]}
        title={<span className="flex flex-wrap items-center gap-3">{t("jobx.title")} <span className="font-mono text-[22px] text-muted">{id?.slice(0, 8)}</span>{job && <JobStatusPill status={job.status} label={t(`jobs.status.${job.status}`, { defaultValue: job.status })} />}</span>}
        subtitle={job ? fmtDateTime(iso(job.submitted_at), i18n.language) : undefined}
        actions={
          <>
            <button type="button" onClick={copy} className={btn.secondary} aria-live="polite">
              {copied ? <Check size={15} aria-hidden /> : <Copy size={15} aria-hidden />}{copied ? t("jobx.copied") : t("jobx.copyId")}
            </button>
            {job?.twin_of && <Link to={`/jobs/${job.twin_of}`} className={btn.secondary}>{t("jobs.twinOf")}</Link>}
            {job?.twin_job_id && <Link to={`/jobs/${job.twin_job_id}`} className={btn.secondary}>{t("jobx.twin")}</Link>}
            {job?.circuit_id != null && <Link to={`/composer/${job.circuit_id}`} className={btn.primary}><Workflow size={15} aria-hidden />{t("jobx.openCircuit")}</Link>}
            {job && !TERMINAL.includes(job.status) && <CancelJobButton jobId={job.id} />}
          </>
        }
      />
      {job && (
        <div className="mb-6 grid gap-4 sm:grid-cols-2 xl:grid-cols-5">
          <StatTile label={t("jobs.backend")} value={<span className="font-mono text-base">{b ? platformSlug(b) : job.backend_id}</span>} hint={job.device_id && job.device_id !== job.backend_id ? `(${job.device_id})` : b?.display_name} />
          <StatTile label={t("jobs.qubits")} value={job.n_qubits} />
          <StatTile label={t("jobs.shots")} value={job.shots.toLocaleString(i18n.language)} />
          <StatTile label={t("jobx.queue")} value={fmtDuration(waitMs)} />
          <StatTile label={t("jobs.runtime")} value={fmtDuration(job.runtime_ms)} tone={job.status === "COMPLETED" ? "ok" : undefined} />
        </div>
      )}
      {job && job.job_type !== "digital_twin" && <TagEditor job={job} />}
      <Card title={t("jobx.result")}>{id && <ResultView jobId={id} compact />}</Card>
      {job?.transpiled_qasm && (
        <Card className="mt-6" padded={false}>
          <details>
            <summary className="cursor-pointer px-5 py-3.5 text-[15px] font-semibold text-ink">{t("jobs.transpiledQasm")}</summary>
            <pre className="mx-5 mb-5 max-h-96 overflow-auto rounded-[var(--radius-control)] bg-night p-4 font-mono text-xs text-[#e8e9ec]">{job.transpiled_qasm}</pre>
          </details>
        </Card>
      )}
    </>
  );
}

/** Метки задачи («лаб-3», «опыт-E2»): по ним фильтруется список и выгрузка CSV. */
function TagEditor({ job }: { job: Job }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [val, setVal] = useState("");
  const tags = job.tags ?? [];
  const save = async (next: string[]) => {
    const j = await api<Job>(`/api/jobs/${job.id}`, { method: "PATCH", json: { tags: next } });
    qc.setQueryData(["job", job.id], (old: Job | undefined) => (old ? { ...old, tags: j.tags } : old));
    qc.invalidateQueries({ queryKey: ["jobs"] });
  };
  return (
    <div className="mb-6 flex flex-wrap items-center gap-2" role="group" aria-label={t("tags.label")}>
      <Tag size={15} className="text-muted" aria-hidden />
      {tags.map((g) => (
        <span key={g} className="inline-flex items-center gap-1 rounded-[var(--radius-control)] bg-accent-soft py-0.5 pl-2.5 pr-1 text-xs text-accent-ink">
          {g}<button type="button" className="rounded-[var(--radius-control)] p-0.5 hover:bg-accent hover:text-on-accent" aria-label={t("tags.remove", { tag: g })} onClick={() => void save(tags.filter((x) => x !== g))}><X size={12} /></button>
        </span>
      ))}
      {tags.length < 10 && (
        <form onSubmit={(e) => { e.preventDefault(); const v = val.trim(); if (v) { void save([...tags, v]); setVal(""); } }}>
          <input value={val} onChange={(e) => setVal(e.target.value)} maxLength={32} placeholder={t("tags.add")} aria-label={t("tags.add")}
            className="h-7 w-36 rounded-[var(--radius-control)] border border-dashed border-line bg-transparent px-3 text-xs focus:border-accent focus:outline-none" />
        </form>
      )}
    </div>
  );
}
