// Админка: логины пользователей к приборам SpinQ. Пароль скрыт и показывается по кнопке.

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { api } from "../api/client";

interface Row {
  id: number;
  email: string;
  full_name: string;
  login: string;
  updated_at: string;
  last_used_at: string | null;
  activated_at: string | null; // null — ждёт: админ ещё не завёл логин на приборах
}

function PasswordCell({ id }: { id: number }) {
  const { t } = useTranslation();
  const [pw, setPw] = useState<string | null>(null);
  if (pw !== null) {
    return (
      <span className="font-mono">
        {pw}{" "}
        <button className="btn-ghost h-6 px-1 text-xs" onClick={() => setPw(null)}>
          {t("admin.spinq.hide")}
        </button>
      </span>
    );
  }
  return (
    <button
      className="btn h-6 px-2 text-xs"
      onClick={async () => setPw((await api<{ password: string }>(`/api/admin/spinq-credentials/${id}/password`)).password)}
    >
      {t("admin.spinq.show")}
    </button>
  );
}

export function SpinqCredsTable() {
  const { t, i18n } = useTranslation();
  const qc = useQueryClient();
  const { data } = useQuery({ queryKey: ["admin-spinq"], queryFn: () => api<Row[]>("/api/admin/spinq-credentials"), refetchInterval: 30_000 });
  const pending = data?.filter((r) => !r.activated_at).length ?? 0;
  const activate = async (id: number) => {
    await api(`/api/admin/spinq-credentials/${id}/activate`, { method: "POST" });
    await qc.invalidateQueries({ queryKey: ["admin-spinq"] });
  };
  const fmt = (s: string | null) => (s ? new Date(s).toLocaleString(i18n.language) : "—");
  return (
    <section className="space-y-2">
      <h2 className="text-lg font-semibold">
        {t("admin.spinq.title")}
        {pending > 0 && <span className="ml-2 rounded-[var(--radius-control)] bg-amber-100 px-2 py-0.5 text-sm text-amber-900">{t("admin.spinq.pendingCount", { n: pending })}</span>}
      </h2>
      <p className="text-sm text-muted">{t("admin.spinq.hint")}</p>
      <div className="panel overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="text-left text-xs text-muted">
            <tr className="border-b border-line">
              <th className="px-3 py-2">{t("admin.user")}</th>
              <th>{t("admin.spinq.state")}</th>
              <th>{t("admin.spinq.login")}</th>
              <th>{t("admin.spinq.password")}</th>
              <th>{t("admin.spinq.updated")}</th>
              <th className="pr-3">{t("admin.spinq.used")}</th>
            </tr>
          </thead>
          <tbody>
            {data?.length === 0 && (
              <tr>
                <td className="px-3 py-3 text-muted" colSpan={6}>
                  {t("admin.spinq.empty")}
                </td>
              </tr>
            )}
            {data?.map((r) => (
              <tr key={r.id} className={`border-b border-line last:border-0 ${r.activated_at ? "" : "bg-amber-50"}`}>
                <td className="px-3 py-2">
                  {r.full_name || r.email}
                  <div className="text-xs text-muted">{r.email}</div>
                </td>
                <td>
                  {r.activated_at ? (
                    <span className="text-xs text-good">✓ {t("admin.spinq.active")}</span>
                  ) : (
                    <button className="btn-primary h-6 px-2 text-xs" title={t("admin.spinq.activateHint")} onClick={() => activate(r.id)}>
                      {t("admin.spinq.activate")}
                    </button>
                  )}
                </td>
                <td className="font-mono">{r.login}</td>
                <td>
                  <PasswordCell id={r.id} />
                </td>
                <td className="text-xs">{fmt(r.updated_at)}</td>
                <td className="pr-3 text-xs">{fmt(r.last_used_at)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
