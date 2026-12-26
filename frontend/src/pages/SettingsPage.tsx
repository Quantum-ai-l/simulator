// Вкладка «Профиль» аккаунта: профиль (почта, роль, квоты), язык, тема.
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";
import { useMe } from "../api/hooks";
import { LANGUAGES } from "../i18n";
import { type ThemeMode, useTheme } from "../theme";
import { useTour } from "../shell/Tour";
import { btn, Card, Skeleton } from "../ui";

const QUOTA_KEYS = ["max_qubits", "max_shots_per_job", "max_jobs_per_day", "max_concurrent_jobs", "gpu_seconds_per_day", "max_job_runtime_sec"];

export function ProfilePanel() {
  const { t, i18n } = useTranslation();
  const { data: me } = useMe();
  const [mode, setMode] = useTheme();
  const navigate = useNavigate();
  const seg = (on: boolean) => `rounded-[var(--radius-control)] px-3.5 py-1.5 text-sm ${on ? "bg-accent text-on-accent" : "text-muted hover:text-ink"}`;
  return (
    <>
      <div className="grid gap-6 lg:grid-cols-2">
        <Card title={t("settings.profile")}>
          {me ? (
            <dl className="text-sm">
              <div className="flex justify-between border-b border-line py-2.5"><dt className="text-muted">E-mail</dt><dd className="font-medium">{me.user.email}</dd></div>
              <div className="flex justify-between border-b border-line py-2.5"><dt className="text-muted">{t("settings.role")}</dt><dd className="font-medium">{t(`roles.${me.user.role}`)}</dd></div>
              {QUOTA_KEYS.filter((k) => me.quota[k] != null).map((k) => (
                <div key={k} className="flex justify-between border-b border-line py-2.5 last:border-0">
                  <dt className="text-muted">{t(`settings.q.${k}`)}</dt>
                  <dd className="font-medium tabular-nums">{me.quota[k] >= 1e8 ? "∞" : me.quota[k].toLocaleString()}</dd>
                </div>
              ))}
            </dl>
          ) : <Skeleton className="h-40 w-full" />}
        </Card>
        <div className="space-y-6">
          <Card title={t("nav.language")}>
            <div className="inline-flex rounded-[var(--radius-control)] border border-line p-1" role="group" aria-label={t("nav.language")}>
              {LANGUAGES.map((l) => (
                <button key={l.code} type="button" aria-pressed={i18n.language === l.code} onClick={() => void i18n.changeLanguage(l.code)} className={seg(i18n.language === l.code)}>{l.label}</button>
              ))}
            </div>
          </Card>
          <Card title={t("theme.label")}>
            <div className="inline-flex rounded-[var(--radius-control)] border border-line p-1" role="group" aria-label={t("theme.label")}>
              {(["light", "system", "dark"] as const).map((m: ThemeMode) => (
                <button key={m} type="button" aria-pressed={mode === m} onClick={() => setMode(m)} className={seg(mode === m)}>{t(`theme.${m}`)}</button>
              ))}
            </div>
          </Card>
          <Card title={t("settings.tourTitle")}>
            <p className="mb-3 text-sm text-muted">{t("settings.tourHint")}</p>
            <button type="button" className={btn.secondary} onClick={() => { navigate("/dashboard"); setTimeout(() => useTour.getState().start(), 300); }}>{t("cmd.tour")}</button>
          </Card>
        </div>
      </div>
    </>
  );
}
