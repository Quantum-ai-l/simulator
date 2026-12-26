// Аккаунт: вкладки «Профиль», «Ключи», «Расход» (бывшие Настройки, Ключи доступа, Usage Explorer).
// Вкладка берётся из ?tab=…; старые адреса /settings, /keys, /usage перенаправляют сюда (см. App.tsx).
import { useTranslation } from "react-i18next";
import { useSearchParams } from "react-router-dom";
import { PageHeader } from "../ui";
import { KeysPanel } from "./KeysPage";
import { ProfilePanel } from "./SettingsPage";
import { UsagePanel } from "./UsagePage";

const TABS = ["profile", "keys", "usage"] as const;
type Tab = (typeof TABS)[number];

export function AccountPage() {
  const { t } = useTranslation();
  const [params, setParams] = useSearchParams();
  const raw = params.get("tab");
  const tab: Tab = (TABS as readonly string[]).includes(raw ?? "") ? (raw as Tab) : "profile";
  return (
    <>
      <PageHeader title={t("shell.nav.account")} subtitle={t("account.subtitle")} />
      <div role="tablist" aria-label={t("shell.nav.account")} className="mb-6 flex gap-1 border-b border-line">
        {TABS.map((k) => (
          <button key={k} role="tab" type="button" aria-selected={tab === k} onClick={() => setParams({ tab: k }, { replace: true })}
            className={`-mb-px border-b-2 px-4 py-2.5 text-sm ${tab === k ? "border-accent font-semibold text-ink" : "border-transparent text-muted hover:text-ink"}`}>
            {t(`account.tab.${k}`)}
          </button>
        ))}
      </div>
      {tab === "keys" ? <KeysPanel /> : tab === "usage" ? <UsagePanel /> : <ProfilePanel />}
    </>
  );
}
