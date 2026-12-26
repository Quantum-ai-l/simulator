// Панели для существующих страниц: API-ключи (Ключи доступа), калибровка (страница платформы), аналитика (Админ).
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, Copy, Download, KeyRound, Play } from "lucide-react";
import { api, ApiError } from "../api/client";
import { useMe } from "../api/hooks";
import { type ApiKey, useAnalytics, useApiKeys, useCalibration } from "../api/lab";
import { problemText } from "../i18n/problems";
import { btn, Card, EmptyState, SkeletonRows, StatTile, StatusPill } from "../ui";
import { BarList, fmtNum, Heatmap, LineChart } from "../ui/charts";
import { fmtDateTime, fmtDuration } from "../ui/platform";

// ---------- API-ключи ----------

export function ApiKeysPanel() {
  const { t, i18n } = useTranslation();
  const qc = useQueryClient();
  const { data, isLoading } = useApiKeys();
  const [name, setName] = useState("");
  const [fresh, setFresh] = useState<ApiKey | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const create = async () => {
    setErr(null);
    try { setFresh(await api<ApiKey>("/api/keys", { method: "POST", json: { name: name || "SDK" } })); setName(""); qc.invalidateQueries({ queryKey: ["apikeys"] }); }
    catch (e) { setErr(problemText(t, i18n.language, e instanceof ApiError ? e : null) || String(e)); }
  };
  const revoke = async (k: ApiKey) => { await api(`/api/keys/${k.id}`, { method: "DELETE" }); qc.invalidateQueries({ queryKey: ["apikeys"] }); };
  const origin = typeof window !== "undefined" ? window.location.origin : "";
  return (
    <div className="grid gap-6 lg:grid-cols-5">
      <Card title={t("apikeys.title")} className="lg:col-span-3">
        <form className="mb-4 flex gap-2" onSubmit={(e) => { e.preventDefault(); void create(); }}>
          <input className="input flex-1" aria-label={t("apikeys.name")} placeholder={t("apikeys.namePh")} value={name} maxLength={100} onChange={(e) => setName(e.target.value)} />
          <button type="submit" className={btn.primary}><KeyRound size={16} aria-hidden />{t("apikeys.create")}</button>
        </form>
        {err && <p role="alert" className="mb-3 text-sm text-bad">{err}</p>}
        {fresh?.key && (
          <div className="mb-4 rounded-[var(--radius-control)] border border-warn/40 bg-warn-soft p-3 text-sm">
            <p className="mb-2 font-medium text-warn">{t("apikeys.once")}</p>
            <div className="flex gap-2"><code className="flex-1 break-all rounded-[var(--radius-control)] bg-panel px-2 py-1.5 font-mono text-xs">{fresh.key}</code>
              <button type="button" className={btn.secondary} onClick={() => void navigator.clipboard?.writeText(fresh.key!)}><Copy size={14} aria-hidden />{t("apikeys.copy")}</button></div>
          </div>
        )}
        {isLoading ? <SkeletonRows /> : !data?.length ? <p className="text-sm text-muted">{t("apikeys.empty")}</p> : (
          <ul className="divide-y divide-line">
            {data.map((k) => (
              <li key={k.id} className="flex items-center justify-between gap-3 py-2.5 text-sm">
                <span><b className="text-ink">{k.name}</b> <code className="ml-1 text-xs text-muted">{k.prefix}…</code>
                  <span className="block text-xs text-muted">{t("apikeys.created", { when: fmtDateTime(k.created_at, i18n.language) })}, {k.last_used_at ? t("apikeys.used", { when: fmtDateTime(k.last_used_at, i18n.language) }) : t("apikeys.never")}</span></span>
                <button type="button" className="shrink-0 rounded-[var(--radius-control)] px-2 py-1 text-sm font-medium text-bad hover:bg-bad-soft" aria-label={t("apikeys.revoke", { name: k.name })} onClick={() => void revoke(k)}>{t("apikeys.revokeBtn")}</button>
              </li>
            ))}
          </ul>
        )}
      </Card>
      <Card title={t("apikeys.sdk")} className="lg:col-span-2">
        <p className="mb-3 text-sm text-muted">{t("apikeys.sdkHint")}</p>
        <pre className="overflow-x-auto rounded-[var(--radius-control)] bg-sunken p-3 text-[12px] leading-relaxed">{`pip install ./sdk/python   # из репозитория платформы

from qiskit import QuantumCircuit
from qplatform import Client

qp = Client("${origin}", api_key="qp_…")
qc = QuantumCircuit(2); qc.h(0); qc.cx(0, 1); qc.measure_all()
job = qp.run(qc, backend="qazsim", shots=1000)
print(job.counts)`}</pre>
        <Link to="/guides/sdk" className={`${btn.link} mt-3`}>{t("apikeys.docs")}</Link>
      </Card>
    </div>
  );
}

// ---------- калибровка прибора ----------

function CalibrationPanel({ backendId }: { backendId: string }) {
  const { t, i18n } = useTranslation();
  const qc = useQueryClient();
  const { data: me } = useMe();
  const [days, setDays] = useState(30);
  const { data, isLoading } = useCalibration(backendId, days);
  const [err, setErr] = useState<string | null>(null);
  if (isLoading || !data) return <SkeletonRows />;
  if (!data.calibrated) return <EmptyState>{t("cal.notCalibrated")}</EmptyState>;
  const done = data.runs.filter((r) => r.status === "COMPLETED" && r.fidelity != null);
  const runNow = async () => {
    setErr(null);
    try { await api(`/api/backends/${backendId}/calibration`, { method: "POST" }); qc.invalidateQueries({ queryKey: ["calibration", backendId] }); }
    catch (e) { setErr(problemText(t, i18n.language, e instanceof ApiError ? e : null) || String(e)); }
  };
  const pct = (v: number | null | undefined) => (v == null ? "—" : `${(v * 100).toFixed(1)} %`);
  return (
    <div className="space-y-5">
      {data.warning && (
        <p role="alert" className="flex items-center gap-2 rounded-[var(--radius-control)] bg-warn-soft px-3 py-2 text-sm text-warn">
          <AlertTriangle size={16} aria-hidden />{t("cal.warning", { f: pct(data.last?.fidelity), th: pct(data.threshold) })}
        </p>
      )}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-2 min-[1700px]:grid-cols-4">
        <StatTile label={t("cal.last")} value={pct(data.last?.fidelity)} hint={data.last ? fmtDateTime(data.last.finished_at, i18n.language) : t("cal.none")} tone={data.warning ? "warn" : undefined} />
        <StatTile label={t("cal.mean7")} value={pct(data.mean_7d)} />
        <StatTile label="TVD" value={fmtNum(data.last?.tvd, 3)} hint={t("cal.tvdHint")} />
        <StatTile label={t("cal.runs")} value={done.length} hint={t("cal.days", { count: days })} />
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <div className="inline-flex rounded-[var(--radius-control)] border border-line p-1" role="radiogroup" aria-label={t("cal.period")}>
          {[7, 30, 90].map((d) => <button key={d} type="button" role="radio" aria-checked={days === d} onClick={() => setDays(d)} className={`rounded-[var(--radius-control)] px-3 py-1 text-sm ${days === d ? "bg-accent-soft text-accent-ink" : "text-muted hover:text-ink"}`}>{t("cal.days", { count: d })}</button>)}
        </div>
        <span className="flex-1" />
        <a href={`/api/backends/${backendId}/calibration.csv?days=${days}`} className={btn.secondary}><Download size={15} aria-hidden />CSV</a>
        {me?.user.role === "admin" && <button type="button" className={btn.primary} onClick={() => void runNow()}><Play size={15} aria-hidden />{t("cal.runNow")}</button>}
      </div>
      {err && <p role="alert" className="text-sm text-bad">{err}</p>}
      {done.length >= 2 ? (
        <LineChart series={[{ label: t("cal.fidelity"), values: done.map((r) => r.fidelity!) }]} label={t("cal.chart")} xLabel={t("cal.check")} height={200} />
      ) : <p className="text-sm text-muted">{t("cal.needMore")}</p>}
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead><tr className="border-b border-line text-left text-xs text-muted">
            <th scope="col" className="py-2 pr-4 font-medium">{t("cal.when")}</th><th scope="col" className="py-2 pr-4 font-medium">{t("cal.status")}</th>
            <th scope="col" className="py-2 pr-4 text-right font-medium">{t("cal.fidelity")}</th><th scope="col" className="py-2 pr-4 text-right font-medium">TVD</th>
            <th scope="col" className="py-2 pr-4 font-medium">P(00), P(11)</th><th scope="col" className="py-2 font-medium"><span className="sr-only">{t("cal.job")}</span></th>
          </tr></thead>
          <tbody>
            {[...data.runs].reverse().slice(0, 30).map((r) => {
              const tot = Object.values(r.counts ?? {}).reduce((a, b) => a + b, 0) || 1;
              return (
                <tr key={r.id} className="border-b border-line last:border-0">
                  <td className="py-2 pr-4 tabular-nums">{fmtDateTime(r.created_at, i18n.language)}</td>
                  <td className="py-2 pr-4"><StatusPill tone={r.status === "COMPLETED" ? (r.fidelity! < data.threshold ? "warn" : "ok") : r.status === "FAILED" ? "bad" : "idle"}>{t(`cal.st.${r.status}`)}</StatusPill>{r.error && <span className="ml-2 font-mono text-xs text-muted">{r.error}</span>}</td>
                  <td className="py-2 pr-4 text-right tabular-nums">{pct(r.fidelity)}</td>
                  <td className="py-2 pr-4 text-right tabular-nums">{fmtNum(r.tvd, 3)}</td>
                  <td className="py-2 pr-4 tabular-nums text-muted">{r.counts ? `${((r.counts["00"] ?? 0) / tot).toFixed(3)}, ${((r.counts["11"] ?? 0) / tot).toFixed(3)}` : "—"}</td>
                  <td className="py-2 text-right">{r.job_id && <Link to={`/jobs/${r.job_id}`} className={btn.link}>{t("cal.job")}</Link>}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {data.properties && (
        <dl className="grid grid-cols-2 gap-3 text-sm md:grid-cols-4">
          {Object.entries(data.properties).map(([k, v]) => <div key={k}><dt className="text-xs text-muted">{k}</dt><dd className="font-medium tabular-nums">{String(v)}</dd></div>)}
        </dl>
      )}
      <p className="text-xs text-muted">{t("cal.about")}</p>
    </div>
  );
}

// ---------- аналитика ----------

const WD = { ru: ["Пн", "Вт", "Ср", "Чт", "Пт", "Сб", "Вс"], en: ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"], kk: ["Дс", "Сс", "Ср", "Бс", "Жм", "Сн", "Жк"] };

export function AnalyticsPanel() {
  const { t, i18n } = useTranslation();
  const [days, setDays] = useState(30);
  const { data, isLoading } = useAnalytics(days);
  if (isLoading || !data) return <SkeletonRows rows={6} />;
  const wd = WD[(i18n.language as keyof typeof WD) in WD ? (i18n.language as keyof typeof WD) : "ru"];
  const hours = Array.from({ length: 24 }, (_, h) => String(h));
  return (
    <div className="space-y-6">
      <div className="inline-flex rounded-[var(--radius-control)] border border-line p-1" role="radiogroup" aria-label={t("cal.period")}>
        {[7, 30, 90].map((d) => <button key={d} type="button" role="radio" aria-checked={days === d} onClick={() => setDays(d)} className={`rounded-[var(--radius-control)] px-3 py-1 text-sm ${days === d ? "bg-accent-soft text-accent-ink" : "text-muted hover:text-ink"}`}>{t("cal.days", { count: d })}</button>)}
      </div>
      <div className="grid grid-cols-2 gap-4 xl:grid-cols-4">
        <StatTile label={t("an.jobs")} value={data.totals.jobs} />
        <StatTile label={t("an.failed")} value={data.totals.jobs ? `${Math.round((data.totals.failed / data.totals.jobs) * 100)} %` : "—"} hint={String(data.totals.failed)} />
        <StatTile label={t("an.active")} value={data.totals.active_users} hint={t("an.ofUsers", { count: data.totals.users })} />
        <StatTile label={t("an.perDay")} value={fmtNum(data.totals.jobs / days, 1)} />
      </div>
      <Card title={t("an.heatmap")}>
        <p className="mb-3 text-xs text-muted">{t("an.heatmapHint")}</p>
        <Heatmap rows={wd} cols={hours} matrix={data.heatmap} label={t("an.heatmap")} showValues={false} />
      </Card>
      <div className="grid gap-6 xl:grid-cols-2">
        <Card title={t("an.daily")}>
          {data.per_day.length >= 2 ? <LineChart series={[{ label: t("an.jobs"), values: data.per_day.map((d) => d.jobs) }, { label: t("an.failed"), values: data.per_day.map((d) => d.failed) }]} label={t("an.daily")} xLabel={t("an.day")} />
            : <EmptyState>{t("an.noData")}</EmptyState>}
        </Card>
        <Card title={t("an.byBackend")}>
          <BarList items={data.by_backend.slice(0, 10).map((b) => ({ label: b.backend_id, value: b.jobs }))} format={(v) => t("dash.jobsN", { count: v })} />
        </Card>
        <Card title={t("an.byRole")}>
          <BarList items={data.by_role.map((r) => ({ label: `${t(`roles.${r.role}`, { defaultValue: r.role })}, ${t("an.usersN", { count: r.users })}`, value: r.jobs }))} format={(v) => t("dash.jobsN", { count: v })} />
        </Card>
        <Card title={t("an.top")} padded={false}>
          <table className="w-full text-sm">
            <tbody>{data.top_users.map((u) => (
              <tr key={u.email} className="border-b border-line last:border-0"><td className="px-5 py-2"><div className="text-ink">{u.email}</div><div className="text-xs text-muted">{t(`roles.${u.role}`, { defaultValue: u.role })}</div></td>
                <td className="px-5 py-2 text-right tabular-nums">{t("dash.jobsN", { count: u.jobs })}<div className="text-xs text-muted">{fmtDuration(u.runtime_ms)}</div></td></tr>
            ))}</tbody>
          </table>
        </Card>
      </div>
    </div>
  );
}

/** Вкладка «Калибровка» на странице платформы; у пула SpinQ — выбор прибора. */
export function CalibrationTab({ id }: { id: string }) {
  const { t } = useTranslation();
  const [dev, setDev] = useState(id === "spinq" ? "spinq_1" : id);
  return (
    <div>
      {id === "spinq" && (
        <label className="mb-4 block max-w-xs"><span className="mb-1 block text-xs font-medium text-muted">{t("booking.device")}</span>
          <select className="input w-full" value={dev} onChange={(e) => setDev(e.target.value)}>
            {Array.from({ length: 7 }, (_, i) => `spinq_${i + 1}`).map((d) => <option key={d} value={d}>{d}</option>)}
          </select>
        </label>
      )}
      <CalibrationPanel key={dev} backendId={dev} />
    </div>
  );
}
