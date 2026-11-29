import { QueryClient, QueryClientProvider, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { BrowserRouter, Navigate, NavLink, Outlet, Route, Routes, useNavigate } from "react-router-dom";
import { api } from "./api/client";
import { AssistantPanel } from "./assistant/AssistantPanel";
import { useAssistant } from "./assistant/store";
import { useMe } from "./api/hooks";
import { LANGUAGES } from "./i18n";
import { AdminPage } from "./pages/AdminPage";
import { BackendsPage } from "./pages/BackendsPage";
import { DashboardPage } from "./pages/DashboardPage";
import { ComposerPage } from "./pages/ComposerPage";
import { JobPage, JobsPage } from "./pages/JobsPage";
import { LoginPage } from "./pages/LoginPage";
import { Menu } from "./Menu";
import { type ThemeMode, useTheme } from "./theme";

const queryClient = new QueryClient({ defaultOptions: { queries: { refetchOnWindowFocus: false } } });

export function LanguageSwitch({ onShell = false }: { onShell?: boolean }) {
  const { i18n } = useTranslation();
  return (
    <div className={`flex rounded border text-xs ${onShell ? "border-white/20" : "border-line"}`}>
      {LANGUAGES.map((l) => {
        const on = i18n.language === l.code;
        const tone = onShell ? (on ? "bg-white/15 font-medium text-white" : "text-white/65 hover:text-white") : on ? "bg-accent-soft font-medium text-accent" : "text-muted hover:text-ink";
        return (
          <button key={l.code} onClick={() => void i18n.changeLanguage(l.code)} className={`px-2 py-1 ${tone}`}>
            {l.label}
          </button>
        );
      })}
    </div>
  );
}

/** Знак платформы: орбита и кубит на ней. */
export function Logo({ size = 22 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden fill="none">
      <circle cx="12" cy="12" r="9.5" stroke="currentColor" strokeWidth="1.6" opacity="0.9" />
      <ellipse cx="12" cy="12" rx="9.5" ry="3.6" stroke="currentColor" strokeWidth="1.2" opacity="0.55" />
      <path d="M12 12 18.2 5.8" stroke="#4589ff" strokeWidth="1.8" strokeLinecap="round" />
      <circle cx="18.2" cy="5.8" r="2.3" fill="#4589ff" />
      <circle cx="12" cy="12" r="1.4" fill="currentColor" />
    </svg>
  );
}

const LANGUAGE_NAMES: Record<string, string> = { kk: "Қазақша", ru: "Русский", en: "English" };

/** Меню аккаунта: редко меняемые настройки (язык, тема) и выход — не занимают шапку (Apple HIG, settings.md). */
function AccountMenu({ email, role, onLogout }: { email: string; role: string; onLogout: () => void }) {
  const { t, i18n } = useTranslation();
  const [mode, setMode] = useTheme();
  return (
    <Menu
      label={email}
      align="end"
      className="flex h-9 items-center gap-2 rounded px-1.5 text-left hover:bg-white/10"
      sections={[
        { title: t("nav.language"), items: LANGUAGES.map((l) => ({ label: LANGUAGE_NAMES[l.code] ?? l.label, checked: i18n.language === l.code, onSelect: () => void i18n.changeLanguage(l.code) })) },
        { title: t("theme.label"), items: (["light", "system", "dark"] as const).map((m: ThemeMode) => ({ label: t(`theme.${m}`), checked: mode === m, onSelect: () => setMode(m) })) },
        { items: [{ label: t("nav.logout"), onSelect: onLogout }] },
      ]}
    >
      <span className="flex h-7 w-7 items-center justify-center rounded-full bg-[#4589ff] text-xs font-semibold uppercase text-white" aria-hidden>
        {email[0]}
      </span>
      <span className="hidden leading-tight lg:block" aria-hidden>
        <span className="block text-xs text-white">{email}</span>
        <span className="block text-[11px] text-white/55">{t(`roles.${role}`)}</span>
      </span>
      <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden className="text-white/60">
        <path d="M2 3.5 5 6.5 8 3.5" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    </Menu>
  );
}

/** Кнопка помощника в шапке: открывает боковую панель и не закрывает собой содержимое страницы. */
function AssistantButton() {
  const { t } = useTranslation();
  const open = useAssistant((s) => s.open);
  const setOpen = useAssistant((s) => s.setOpen);
  return (
    <button
      type="button"
      aria-pressed={open}
      onClick={() => setOpen(!open)}
      className={`flex h-8 items-center gap-1.5 rounded px-2.5 text-sm ${open ? "bg-white/15 text-white" : "text-white/80 hover:bg-white/10 hover:text-white"}`}
    >
      <span className="flex h-4.5 w-4.5 items-center justify-center rounded-full border border-current text-[10px] font-bold" aria-hidden>
        ?
      </span>
      {t("assistant.button")}
    </button>
  );
}

function Shell() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const { data: me, isLoading, isError } = useMe();
  const assistantOpen = useAssistant((s) => s.open);
  if (isLoading) return <p className="p-6 text-sm text-muted">{t("common.loading")}</p>;
  if (isError || !me) return <Navigate to="/login" replace />;

  const logout = async () => {
    await api("/api/auth/logout", { method: "POST" }).catch(() => undefined);
    qc.clear();
    navigate("/login");
  };
  const link = ({ isActive }: { isActive: boolean }) =>
    `flex h-12 items-center whitespace-nowrap border-b-2 px-3 text-sm transition-colors ${
      isActive ? "border-[#4589ff] bg-white/10 font-medium text-white" : "border-transparent text-white/70 hover:bg-white/5 hover:text-white"
    }`;

  return (
    // На широком экране открытый помощник сдвигает страницу, а не закрывает правую колонку редактора:
    // иначе не видно панели, которую он объясняет, и её кнопки «?».
    <div className={`min-h-screen ${assistantOpen ? "xl:pr-[28rem]" : ""}`}>
      <header className="flex flex-wrap items-center gap-x-4 bg-shell px-4 text-shell-ink">
        <span className="flex h-12 items-center gap-2 whitespace-nowrap pr-2 font-semibold tracking-tight">
          <Logo />
          QPlatform <span className="font-normal text-white/55">Quantum AI</span>
        </span>
        <nav className="-mx-1 flex max-w-full overflow-x-auto px-1">
          <NavLink to="/dashboard" className={link}>
            {t("nav.dashboard")}
          </NavLink>
          <NavLink to="/composer" className={link}>
            {t("nav.composer")}
          </NavLink>
          <NavLink to="/jobs" className={link}>
            {t("nav.jobs")}
          </NavLink>
          <NavLink to="/backends" className={link}>
            {t("nav.backends")}
          </NavLink>
          {me.user.role === "admin" && (
            <NavLink to="/admin" className={link}>
              {t("nav.admin")}
            </NavLink>
          )}
        </nav>
        <div className="ml-auto flex flex-wrap items-center gap-3 py-2 text-sm">
          <span className="hidden rounded bg-white/10 px-2 py-1 text-xs text-white/80 md:inline" title={t("nav.quotaHint")}>
            {t("nav.quota", {
              used: me.usage.jobs_24h,
              max: me.quota.max_jobs_per_day >= 1e8 ? t("dashboard.unlimited") : me.quota.max_jobs_per_day,
            })}
          </span>
          <AssistantButton />
          <AccountMenu email={me.user.email} role={me.user.role} onLogout={logout} />
        </div>
      </header>
      <Outlet />
      <AssistantPanel />
    </div>
  );
}

export default function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <BrowserRouter>
        <Routes>
          <Route path="/login" element={<LoginPage />} />
          <Route element={<Shell />}>
            <Route path="/dashboard" element={<DashboardPage />} />
            <Route path="/admin" element={<AdminPage />} />
            <Route path="/composer" element={<ComposerPage />} />
            <Route path="/composer/:id" element={<ComposerPage />} />
            <Route path="/jobs" element={<JobsPage />} />
            <Route path="/jobs/:id" element={<JobPage />} />
            <Route path="/backends" element={<BackendsPage />} />
            <Route path="*" element={<Navigate to="/dashboard" replace />} />
          </Route>
        </Routes>
      </BrowserRouter>
    </QueryClientProvider>
  );
}
