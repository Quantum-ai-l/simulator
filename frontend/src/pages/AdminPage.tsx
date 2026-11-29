// Панель администратора (ТЗ §7.11): роли, блокировка, квоты без перезапуска сервисов (критерий №11).

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { type ApiError, api } from "../api/client";
import type { Me, User } from "../api/types";
import type { Problem } from "../i18n/problems";
import { useProblemText } from "../i18n/useProblemText";

const ROLES: User["role"][] = ["guest", "student", "researcher", "instructor", "admin"];
const QUOTA_FIELDS = [
  "max_qubits", "max_shots_per_job", "max_jobs_per_day", "max_concurrent_jobs", "gpu_seconds_per_day", "max_job_runtime_sec",
  "assistant_messages_per_day",
];

function UserRow({ row }: { row: Me }) {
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

  return (
    <tr className="border-b border-line align-top last:border-b-0">
      <td className="px-3 py-2">
        <div className="font-medium">{row.user.email}</div>
        <div className="text-xs text-muted">{row.user.full_name}</div>
        <div className="text-xs text-muted">{t("admin.jobs24h", { n: row.usage.jobs_24h })}</div>
      </td>
      <td className="py-2">
        <select className="input py-0.5" value={role} onChange={(e) => setRole(e.target.value as User["role"])} aria-label={t("admin.role")}>
          {ROLES.map((r) => (
            <option key={r} value={r}>
              {t(`roles.${r}`)}
            </option>
          ))}
        </select>
        <label className="mt-1 flex items-center gap-1.5 text-xs">
          <input type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} />
          {t("admin.active")}
        </label>
      </td>
      {QUOTA_FIELDS.map((f) => (
        <td key={f} className="py-2 pr-2">
          <input
            className="input w-24 py-0.5 font-mono text-xs"
            type="number"
            min={0}
            disabled={role !== row.user.role}
            value={quota[f]}
            onChange={(e) => setQuota({ ...quota, [f]: e.target.value })}
            aria-label={`${row.user.email} ${t(`admin.quota.${f}`)}`}
          />
        </td>
      ))}
      <td className="py-2 pr-3 text-right">
        <button className="btn" disabled={state === "saving"} onClick={save}>
          {state === "saved" ? t("admin.saved") : t("composer.save")}
        </button>
        {error && <p className="mt-1 max-w-48 text-xs text-bad">{pt(error)}</p>}
      </td>
    </tr>
  );
}

export function AdminPage() {
  const { t } = useTranslation();
  const { data: users, isLoading } = useQuery({ queryKey: ["admin-users"], queryFn: () => api<Me[]>("/api/admin/users") });
  return (
    <div className="mx-auto max-w-7xl space-y-3 p-4 sm:p-6">
      <h1 className="text-2xl font-semibold">{t("admin.title")}</h1>
      <p className="text-sm text-muted">{t("admin.hint")}</p>
      <div className="panel overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="text-left text-xs text-muted">
            <tr className="border-b border-line">
              <th className="px-3 py-2">{t("admin.user")}</th>
              <th>{t("admin.role")}</th>
              {QUOTA_FIELDS.map((f) => (
                <th key={f} className="pr-2">
                  {t(`admin.quota.${f}`)}
                </th>
              ))}
              <th />
            </tr>
          </thead>
          <tbody>
            {isLoading && (
              <tr>
                <td className="px-3 py-3 text-muted">{t("common.loading")}</td>
              </tr>
            )}
            {users?.map((row) => <UserRow key={row.user.id} row={row} />)}
          </tbody>
        </table>
      </div>
    </div>
  );
}
