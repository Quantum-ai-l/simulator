// Вторая авторизация: на реальный прибор SpinQ задача уходит под логином и паролем
// самого пользователя от прибора. Платформа хранит их зашифрованными и отдаёт только агенту прибора.

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { ApiError, api } from "../../api/client";

interface SpinqCred {
  login: string;
  updated_at: string;
  last_used_at: string | null;
  activated: boolean; // админ завёл логин на приборах
}

/** Один логин SpinQ на все приборы (или null, если не введён). Пока ждёт админа — опрашиваем раз в 30 с. */
export const useSpinqCred = () =>
  useQuery({
    queryKey: ["spinq-cred"],
    queryFn: () => api<SpinqCred | null>("/api/spinq/credential"),
    refetchInterval: (q) => (q.state.data && !q.state.data.activated ? 30_000 : false),
  });

export function SpinqLogin() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const { data: saved } = useSpinqCred();
  const [editing, setEditing] = useState(false);
  const [login, setLogin] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api("/api/spinq/credential", { method: "PUT", json: { login, password } });
      setPassword("");
      setEditing(false);
      await qc.invalidateQueries({ queryKey: ["spinq-cred"] });
    } catch (err) {
      setError((err as ApiError).message);
    } finally {
      setBusy(false);
    }
  };

  if (saved && !editing) {
    return (
      <div className="flex items-center justify-between gap-2 rounded-[var(--radius-control)] border border-line bg-accent-soft px-2 py-1.5 text-xs">
        <span>
          {t("spinq.loggedAs")} <b className="font-mono">{saved.login}</b>
          <span className={`ml-1 ${saved.activated ? "text-good" : "text-amber-700"}`}>
           , {saved.activated ? t("spinq.active") : t("spinq.pending")}
          </span>
        </span>
        <button
          type="button"
          className="btn-ghost h-6 px-1.5 text-xs"
          onClick={() => {
            setLogin(saved.login);
            setEditing(true);
          }}
        >
          {t("spinq.change")}
        </button>
      </div>
    );
  }

  return (
    <form onSubmit={save} className="space-y-2 rounded-[var(--radius-control)] border border-line bg-sunken p-2">
      <div className="text-xs font-semibold">{t("spinq.title")}</div>
      <p className="text-xs text-muted">{t("spinq.hint")}</p>
      <input className="input w-full" autoComplete="username" placeholder={t("spinq.login")} aria-label={t("spinq.login")} value={login} onChange={(e) => setLogin(e.target.value)} required />
      <input className="input w-full" type="password" autoComplete="current-password" placeholder={t("spinq.password")} aria-label={t("spinq.password")} value={password} onChange={(e) => setPassword(e.target.value)} required />
      {error && <p className="text-xs text-bad">{error}</p>}
      <div className="flex gap-2">
        <button className="btn-primary h-7" disabled={busy}>
          {t("spinq.save")}
        </button>
        {saved && (
          <button type="button" className="btn-ghost h-7" onClick={() => setEditing(false)}>
            {t("spinq.cancel")}
          </button>
        )}
      </div>
    </form>
  );
}
