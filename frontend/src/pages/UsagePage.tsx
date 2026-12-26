// Вкладка «Расход» аккаунта: расход по платформам (задачи и машинное время) по моим последним задачам, активность за сутки,
// остаток суточных квот и оценка стоимости.
import { useTranslation } from "react-i18next";
import { useBackends, useJobs, useMe } from "../api/hooks";
import { Card, EmptyState, SkeletonRows } from "../ui";
import { fmtDuration, platformSlug, userJobs } from "../ui/platform";
import { ActivityChart } from "./ActivityChart";
import { buildSeries, DailyJobsChart, seriesOf } from "./UsageCharts";

// TODO: тарифов нет — условная цена секунды машинного времени для оценки «как в облаке».
// Заменить, когда появится тарифная сетка (или убрать блок).
const PRICE_PER_SECOND: Record<string, number> = { CPU: 0.001, GPU: 0.01, NMR: 0.5, QPU: 1 };

export function UsagePanel() {
  const { t } = useTranslation();
  const { data: me } = useMe();
  const { data: jobs, isLoading } = useJobs();
  const { data: backends } = useBackends();
  const mine = userJobs(jobs);
  const byBackend = new Map<string, { n: number; ms: number }>();
  for (const j of mine) {
    const r = byBackend.get(j.backend_id) ?? { n: 0, ms: 0 };
    r.n += 1;
    r.ms += j.runtime_ms ?? 0;
    byBackend.set(j.backend_id, r);
  }
  const rows = [...byBackend.entries()].sort((a, b) => b[1].ms - a[1].ms);
  const maxMs = Math.max(1, ...rows.map(([, r]) => r.ms));
  const device = (id: string) => backends?.find((b) => b.id === id)?.device ?? "CPU";
  const cost = rows.reduce((s, [id, r]) => s + (r.ms / 1000) * (PRICE_PER_SECOND[device(id)] ?? 0), 0);
  const q = me?.quota;
  const series = buildSeries(mine, backends, t("usage.other"));
  const totalMs = rows.reduce((s2, [, r]) => s2 + r.ms, 0) || 1;

  return (
    <>
      <p className="mb-4 max-w-[72ch] text-sm text-muted">{t("usage.subtitle", { count: mine.length })}</p>
      <div className="mb-6 grid gap-4 sm:grid-cols-3">
        <Card><p className="text-xs text-muted">{t("usage.jobsLeft")}</p><p className="mt-1 text-2xl font-semibold tabular-nums">{q ? (q.max_jobs_per_day >= 1e8 ? "∞" : Math.max(0, q.max_jobs_per_day - (me?.usage.jobs_24h ?? 0))) : "—"}</p></Card>
        <Card><p className="text-xs text-muted">{t("usage.gpuLeft")}</p><p className="mt-1 text-2xl font-semibold tabular-nums">{q ? (q.gpu_seconds_per_day >= 1e8 ? "∞" : `${Math.max(0, Math.round(q.gpu_seconds_per_day - (me?.usage.gpu_seconds_24h ?? 0)))} s`) : "—"}</p></Card>
        <Card><p className="text-xs text-muted">{t("usage.cost")}</p><p className="mt-1 text-2xl font-semibold tabular-nums">${cost.toFixed(2)}</p><p className="text-xs text-muted">{t("usage.costHint")}</p></Card>
      </div>
      <Card title={t("usage.daily")} className="mb-6">{isLoading ? <SkeletonRows /> : mine.length ? <DailyJobsChart jobs={mine} series={series} /> : <EmptyState />}</Card>
      <div className="grid gap-6 lg:grid-cols-2">
        <Card title={t("usage.byPlatform")}>
          {isLoading ? <SkeletonRows /> : rows.length ? (
            <ul className="space-y-3">
              {rows.map(([id, r]) => {
                const b = backends?.find((x) => x.id === id);
                return (
                  <li key={id}>
                    <div className="mb-1 flex justify-between gap-3 text-xs">
                      <span className="font-mono text-ink">{b ? platformSlug(b) : id}</span>
                      <span className="tabular-nums text-muted">{t("dash.jobsN", { count: r.n })}, {fmtDuration(r.ms)}, {Math.round((r.ms / totalMs) * 100)} %</span>
                    </div>
                    <div className="h-2.5 overflow-hidden rounded-[var(--radius-control)] bg-sunken" aria-hidden>
                      <div className="h-full rounded-[var(--radius-control)]" style={{ width: `${Math.max(2, (r.ms / maxMs) * 100)}%`, background: seriesOf(series, id)?.color ?? "var(--series-other)" }} />
                    </div>
                  </li>
                );
              })}
            </ul>
          ) : <EmptyState />}
        </Card>
        {/* у графика активности своя рамка и заголовок — без лишней карточки */}
        <div>{isLoading ? <Card><SkeletonRows /></Card> : <ActivityChart jobs={mine} />}</div>
      </div>
    </>
  );
}
