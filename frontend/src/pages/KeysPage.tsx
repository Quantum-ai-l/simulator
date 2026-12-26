// Вкладка «Ключи» аккаунта: логин и пароль к приборам SpinQ (вторая авторизация, /api/spinq/credential).
// Вкладка «Разрешения» показывает, каким платформам нужен этот ключ и доступны ли они по роли.
import { Code2, KeyRound, ShieldCheck } from "lucide-react";
import { ApiKeysPanel } from "./Panels";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useBackends } from "../api/hooks";
import { SpinqLogin } from "../composer/components/SpinqLogin";
import { BackendStatusPill, Card, StatusPill } from "../ui";
import { isPoolMember, isQpu, platformSlug } from "../ui/platform";

export function KeysPanel() {
  const { t } = useTranslation();
  const [tab, setTab] = useState<"key" | "api" | "perms">("key");
  const { data: backends } = useBackends();
  const list = (backends ?? []).filter((b) => b.enabled && !isPoolMember(b));
  return (
    <>
      <p className="mb-4 max-w-[72ch] text-sm text-muted">{t("keys.subtitle")}</p>
      <div role="tablist" aria-label={t("account.tab.keys")} className="mb-5 flex gap-1 border-b border-line">
        {(["key", "api", "perms"] as const).map((k) => (
          <button key={k} role="tab" type="button" aria-selected={tab === k} onClick={() => setTab(k)}
            className={`flex items-center gap-2 border-b-2 px-3 py-2.5 text-sm ${tab === k ? "border-accent font-medium text-accent-ink" : "border-transparent text-muted hover:text-ink"}`}>
            {k === "key" ? <KeyRound size={16} aria-hidden /> : k === "api" ? <Code2 size={16} aria-hidden /> : <ShieldCheck size={16} aria-hidden />}
            {t(`keys.tab.${k}`)}
          </button>
        ))}
      </div>
      {tab === "api" ? <ApiKeysPanel /> : tab === "key" ? (
        <div className="grid gap-6 lg:grid-cols-5">
          <Card title={t("keys.spinqTitle")} className="lg:col-span-3"><SpinqLogin /></Card>
          <Card title={t("keys.howTitle")} className="lg:col-span-2">
            <ol className="list-decimal space-y-2 pl-5 text-sm text-ink">
              {[1, 2, 3, 4].map((i) => <li key={i}>{t(`keys.how${i}`)}</li>)}
            </ol>
          </Card>
        </div>
      ) : (
        <Card padded={false}>
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-line text-left text-xs text-muted">
                <th scope="col" className="px-5 py-2.5 font-medium">{t("dash.col.platform")}</th>
                <th scope="col" className="px-5 py-2.5 font-medium">{t("keys.needKey")}</th>
                <th scope="col" className="px-5 py-2.5 font-medium">{t("plat.access")}</th>
                <th scope="col" className="px-5 py-2.5 font-medium">{t("dash.col.status")}</th>
              </tr>
            </thead>
            <tbody>
              {list.map((b) => (
                <tr key={b.id} className="border-b border-line last:border-0">
                  <td className="px-5 py-3"><span className="font-mono text-xs">{platformSlug(b)}</span><span className="block text-xs text-muted">{b.display_name}</span></td>
                  <td className="px-5 py-3">{b.kind === "local_hw" ? <StatusPill tone="accent">{t("keys.spinqKey")}</StatusPill> : <span className="text-muted">{isQpu(b) ? t("keys.provider") : t("keys.none")}</span>}</td>
                  <td className="px-5 py-3">{b.allowed ? <StatusPill tone="ok">{t("plat.allowed")}</StatusPill> : <StatusPill tone="idle">{t("plat.needRole", { role: t(`roles.${b.min_role}`) })}</StatusPill>}</td>
                  <td className="px-5 py-3"><BackendStatusPill status={b.status} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}
    </>
  );
}
