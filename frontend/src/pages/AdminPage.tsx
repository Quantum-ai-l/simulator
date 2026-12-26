// Панель администратора (ТЗ §7.11): роли, блокировка, квоты без перезапуска сервисов (критерий №11).

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ChevronDown, ChevronLeft, ChevronRight, Search } from "lucide-react";
import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { AnalyticsPanel } from "./Panels";
import { type ApiError, api } from "../api/client";
import type { Me, User } from "../api/types";
import type { Problem } from "../i18n/problems";
import { useProblemText } from "../i18n/useProblemText";
import { btn, Card, PageHeader, SkeletonRows, StatTile, StatusPill } from "../ui";
import { SpinqCredsTable } from "./SpinqCredsTable";

const ROLES: User["role"][] = ["guest", "researcher", "admin"];
const QUOTA_FIELDS = [
  "max_qubits", "max_shots_per_job", "max_jobs_per_day", "max_concurrent_jobs", "gpu_seconds_per_day", "max_job_runtime_sec",
  "assistant_messages_per_day",
];

function UserRow({ row, open, onToggle }: { row: Me; open: boolean; onToggle: () => void }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const pt = useProblemText();
  const [role, setRole] = useState(row.user.role);
  const [active, setActive] = useState(row.user.is_active);
  const [quota, setQuota] = useState<Record<string, string>>(
    Object.fromEntries(QUOTA_FIELDS.map((f) => [f, String(row.quota[f])])),
  );
  const [state, setState] = useState<"idle" | "saving" | "saved">("idle");
  const [error, setError] = useState<Problem | null>(null);

  const save = async () => {
    setState("saving");
    setError(null);
    try {
      const roleChanged = role !== row.user.role;
      const quotaPatch = Object.fromEntries(
        QUOTA_FIELDS.filter((f) => Number(quota[f]) !== row.quota[f]).map((f) => [f, Number(quota[f])]),
      );
      // При смене роли сервер выставляет квоты роли — отдельные правки квот применяются поверх.
      const body = {
        role: roleChanged ? role : undefined,
        is_active: active !== row.user.is_active ? active : undefined,
        quota: !roleChanged && Object.keys(quotaPatch).length ? quotaPatch : undefined,
      };
      const updated = await api<Me>(`/api/admin/users/${row.user.id}`, { method: "PATCH", json: body });
      setQuota(Object.fromEntries(QUOTA_FIELDS.map((f) => [f, String(updated.quota[f])])));
      setState("saved");
      void qc.invalidateQueries({ queryKey: ["admin-users"] });
    } catch (e) {
      setError(e as ApiError);
      setState("idle");
    }
  };

  const unlimited = (v: number) => (v >= 1e8 ? "∞" : v.toLocaleString());
  return (
    <>
      <tr className="border-b border-line hover:bg-bg">
        <td className="px-5 py-3">
          <div className="font-medium text-ink">{row.user.email}</div>
          {row.user.full_name && <div className="text-xs text-muted">{row.user.full_name}</div>}
        </td>
        <td className="px-3 py-3"><StatusPill tone={row.user.role === "admin" ? "accent" : "idle"}>{t(`roles.${row.user.role}`)}</StatusPill></td>
        <td className="px-3 py-3">{row.user.is_active ? <StatusPill tone="ok">{t("admin.active")}</StatusPill> : <StatusPill tone="bad">{t("adminx.blocked")}</StatusPill>}</td>
        <td className="px-3 py-3 text-right tabular-nums">{row.usage.jobs_24h}</td>
        <td className="hidden px-3 py-3 text-xs tabular-nums text-muted md:table-cell">{row.quota.max_qubits} q, {unlimited(row.quota.max_jobs_per_day)} / {t("adminx.day")}</td>
        <td className="px-5 py-3 text-right">
          <button type="button" onClick={onToggle} aria-expanded={open} aria-label={`${t("adminx.edit")} ${row.user.email}`}
            className="inline-flex items-center gap-1 rounded-[var(--radius-control)] px-3 py-1 text-sm text-accent-ink hover:bg-accent-soft">
            {t("adminx.edit")} <ChevronDown size={14} className={open ? "rotate-180 transition-transform" : "transition-transform"} aria-hidden />
          </button>
        </td>
      </tr>
      {open && (
        <tr className="border-b border-line bg-bg" aria-label={row.user.email}>
          <td colSpan={6} className="px-5 py-4">
            <div className="grid gap-3 sm:grid-cols-3 lg:grid-cols-4">
              <label className="space-y-1">
                <span className="field-label">{t("admin.role")}</span>
                <select className="input w-full" value={role} onChange={(e) => setRole(e.target.value as User["role"])} aria-label={t("admin.role")}>
                  {ROLES.map((r) => <option key={r} value={r}>{t(`roles.${r}`)}</option>)}
                </select>
              </label>
              {QUOTA_FIELDS.map((f) => (
                <label key={f} className="space-y-1">
                  <span className="field-label">{t(`admin.quota.${f}`)}</span>
                  <input className="input w-full font-mono text-xs" type="number" min={0} disabled={role !== row.user.role} value={quota[f]}
                    onChange={(e) => setQuota({ ...quota, [f]: e.target.value })} aria-label={`${row.user.email} ${t(`admin.quota.${f}`)}`} />
                </label>
              ))}
            </div>
            <div className="mt-4 flex flex-wrap items-center gap-4">
              <label className="flex items-center gap-2 text-sm">
                <input type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} className="accent-[var(--color-accent)]" />
                {t("admin.active")}
              </label>
              {role !== row.user.role && <span className="text-xs text-muted">{t("adminx.roleResets")}</span>}
              <button className="btn-primary ml-auto" disabled={state === "saving"} onClick={save}>
                {state === "saved" ? t("admin.saved") : t("composer.save")}
              </button>
            </div>
            {error && <p className="mt-2 text-xs text-bad">{pt(error)}</p>}
          </td>
        </tr>
      )}
    </>
  );
}

const PAGE = 15;

export function AdminPage() {
  const { t } = useTranslation();
  const { data: users, isLoading } = useQuery({ queryKey: ["admin-users"], queryFn: () => api<Me[]>("/api/admin/users") });
  const [tab, setTab] = useState<"users" | "spinq" | "analytics">("users");
  const [q, setQ] = useState("");
  const [role, setRole] = useState<"all" | User["role"]>("all");
  const [page, setPage] = useState(0);
  const [open, setOpen] = useState<number | null>(null);
  const list = useMemo(
    () => (users ?? []).filter((u) => (role === "all" || u.user.role === role) && (!q || `${u.user.email} ${u.user.full_name ?? ""}`.toLowerCase().includes(q.toLowerCase()))),
    [users, q, role],
  );
  const pages = Math.max(1, Math.ceil(list.length / PAGE));
  const cur = Math.min(page, pages - 1);
  const shown = list.slice(cur * PAGE, cur * PAGE + PAGE);
  const all = users ?? [];
  const field = "h-9 rounded-[var(--radius-control)] border border-line bg-panel px-3 text-sm text-ink";
  return (
    <>
      <PageHeader title={t("admin.title")} subtitle={t("admin.hint")} />
      <div className="mb-6 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatTile label={t("adminx.users")} value={all.length} />
        <StatTile label={t("adminx.activeUsers")} value={all.filter((u) => u.user.is_active).length} tone="ok" />
        <StatTile label={t("adminx.jobs24")} value={all.reduce((s, u) => s + u.usage.jobs_24h, 0)} />
        <StatTile label={t("adminx.running")} value={all.reduce((s, u) => s + u.usage.active_jobs, 0)} />
      </div>
      <div role="tablist" aria-label={t("admin.title")} className="mb-4 flex gap-1 border-b border-line">
        {(["users", "analytics", "spinq"] as const).map((k) => (
          <button key={k} role="tab" type="button" aria-selected={tab === k} onClick={() => setTab(k)}
            className={`border-b-2 px-3 py-2.5 text-sm ${tab === k ? "border-accent font-medium text-accent-ink" : "border-transparent text-muted hover:text-ink"}`}>
            {t(`adminx.tab.${k}`)}
          </button>
        ))}
      </div>
      {tab === "analytics" ? <AnalyticsPanel /> : tab === "spinq" ? <SpinqCredsTable /> : (
        <Card padded={false}>
          <div className="flex flex-wrap items-center gap-2 border-b border-line p-4">
            <label className="relative min-w-56 flex-1">
              <span className="sr-only">{t("adminx.search")}</span>
              <Search size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted" aria-hidden />
              <input type="search" value={q} onChange={(e) => { setQ(e.target.value); setPage(0); }} placeholder={t("adminx.search")} className={`${field} w-full pl-9`} />
            </label>
            <select aria-label={t("adminx.roleFilter")} value={role} onChange={(e) => { setRole(e.target.value as typeof role); setPage(0); }} className={field}>
              <option value="all">{t("adminx.allRoles")}</option>
              {ROLES.map((r) => <option key={r} value={r}>{t(`roles.${r}`)}</option>)}
            </select>
          </div>
          {isLoading ? <div className="p-5"><SkeletonRows /></div> : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-line text-left text-xs font-medium text-muted">
                    <th scope="col" className="px-5 py-2.5 font-medium">{t("admin.user")}</th>
                    <th scope="col" className="px-3 py-2.5 font-medium">{t("admin.role")}</th>
                    <th scope="col" className="px-3 py-2.5 font-medium">{t("dash.col.status")}</th>
                    <th scope="col" className="px-3 py-2.5 text-right font-medium">{t("adminx.jobs24short")}</th>
                    <th scope="col" className="hidden px-3 py-2.5 font-medium md:table-cell">{t("adminx.limits")}</th>
                    <th scope="col" className="px-5 py-2.5"><span className="sr-only">{t("adminx.edit")}</span></th>
                  </tr>
                </thead>
                <tbody>
                  {shown.map((row) => <UserRow key={row.user.id} row={row} open={open === row.user.id} onToggle={() => setOpen(open === row.user.id ? null : row.user.id)} />)}
                </tbody>
              </table>
            </div>
          )}
          <div className="flex items-center justify-between gap-3 px-5 py-3 text-sm text-muted">
            <span>{t("adminx.shown", { from: list.length ? cur * PAGE + 1 : 0, to: Math.min(list.length, cur * PAGE + PAGE), total: list.length })}</span>
            <span className="flex gap-1">
              <button type="button" className={btn.secondary} disabled={cur === 0} onClick={() => setPage(cur - 1)} aria-label={t("adminx.prev")}><ChevronLeft size={15} aria-hidden /></button>
              <button type="button" className={btn.secondary} disabled={cur >= pages - 1} onClick={() => setPage(cur + 1)} aria-label={t("adminx.next")}><ChevronRight size={15} aria-hidden /></button>
            </span>
          </div>
        </Card>
      )}
    </>
  );
}
