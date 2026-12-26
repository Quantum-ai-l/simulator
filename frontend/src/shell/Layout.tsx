// Каркас кабинета: TopBar (56px) + Sidebar (240px, сворачивается до иконок; на телефоне — выезжающее меню)
// + основная область на сером фоне + подвал в одну строку. Помощь — в шапке.
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ExternalLink, Bell, ChevronDown, ChevronsLeft, ChevronsRight, CircleHelp, Menu as MenuIcon, Search, X } from "lucide-react";
import { Suspense, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { ReservationBanner } from "../pages/BookingPage";
import { Link, NavLink, Navigate, Outlet, useLocation, useNavigate } from "react-router-dom";
import { api } from "../api/client";
import { useJobs, useMe } from "../api/hooks";
import { TERMINAL } from "../api/types";
import { AssistantPanel } from "../assistant/AssistantPanel";
import { useAssistant } from "../assistant/store";
import { LANGUAGES } from "../i18n";
import { Menu } from "../Menu";
import { type ThemeMode, useTheme } from "../theme";
import { CommandPalette, usePalette } from "./CommandPalette";
import { JobToasts } from "./JobToasts";
import { Tour } from "./Tour";
import { NAV } from "./nav";
import { Skeleton } from "../ui";


const LANGUAGE_NAMES: Record<string, string> = { kk: "Қазақша", ru: "Русский", en: "English" };
const COLLAPSE_KEY = "qp.sidebar.collapsed";
const SEEN_KEY = "qp.notifications.seen";
const store = {
  get: (k: string) => { try { return localStorage.getItem(k); } catch { return null; } },
  set: (k: string, v: string) => { try { localStorage.setItem(k, v); } catch { /* приватный режим */ } },
};

function Logo() {
  // Свой знак: орбита и кубит на ней.
  return (
    <svg width={26} height={26} viewBox="0 0 24 24" aria-hidden fill="none" className="text-accent-ink">
      <circle cx="12" cy="12" r="9.5" stroke="currentColor" strokeWidth="1.6" />
      <ellipse cx="12" cy="12" rx="9.5" ry="3.6" stroke="currentColor" strokeWidth="1.2" opacity="0.5" />
      <path d="M12 12 18.2 5.8" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
      <circle cx="18.2" cy="5.8" r="2.3" fill="currentColor" />
      <circle cx="12" cy="12" r="1.4" fill="currentColor" />
    </svg>
  );
}

function Sidebar({ collapsed, isAdmin, onNavigate }: { collapsed: boolean; isAdmin: boolean; onNavigate?: () => void }) {
  const { t } = useTranslation();
  return (
    <nav aria-label={t("shell.mainNav")} className="flex flex-1 flex-col gap-4 px-2 py-4">
      {NAV.map((g) => ({ ...g, items: g.items.filter((it) => !it.adminOnly || isAdmin) })).filter((g) => g.items.length).map((g) => (
        <div key={g.key} className={g.bottom ? "mt-auto border-t border-line pt-3" : ""}>
          {g.titled === false ? null : collapsed ? <hr className="mx-2 mb-2 border-line" /> : (
            <p className="mb-1 px-3 text-xs font-semibold text-muted">{t(`shell.groups.${g.key}`)}</p>
          )}
          <ul className="space-y-0.5">
            {g.items.map((it) => {
              const Icon = it.icon;
              const label = t(`shell.nav.${it.key}`);
              const base = `relative flex h-9 items-center gap-3 rounded-[var(--radius-control)] text-sm ${collapsed ? "justify-center px-0" : "px-3"}`;
              if (it.soon)
                return (
                  <li key={it.key}>
                    <span className={`${base} cursor-default text-muted/70`} title={collapsed ? `${label}: ${t("shell.soon")}` : undefined} aria-disabled>
                      <Icon size={18} strokeWidth={1.75} aria-hidden />
                      {!collapsed && <><span className="flex-1">{label}</span><span className="rounded-[var(--radius-control)] bg-sunken px-1.5 py-px text-xs">{t("shell.soon")}</span></>}
                    </span>
                  </li>
                );
              if (it.external)
                return (
                  <li key={it.key}>
                    <a href={it.to} target="_blank" rel="noopener noreferrer" onClick={onNavigate} title={collapsed ? label : undefined} aria-label={collapsed ? label : undefined} className={`${base} text-ink hover:bg-sunken`}>
                      <Icon size={18} strokeWidth={1.75} aria-hidden />
                      {!collapsed && <><span className="flex-1">{label}</span><ExternalLink size={14} className="text-muted" aria-hidden /></>}
                    </a>
                  </li>
                );
              return (
                <li key={it.key}>
                  <NavLink
                    to={it.to}
                    onClick={onNavigate}
                    title={collapsed ? label : undefined}
                    aria-label={collapsed ? label : undefined}
                    className={({ isActive }) => `${base} ${isActive ? "bg-accent-soft font-semibold text-accent-ink before:absolute before:inset-y-1 before:left-0 before:w-0.5 before:bg-accent-ink" : "text-ink hover:bg-sunken"}`}
                  >
                    <Icon size={18} strokeWidth={1.75} aria-hidden />
                    {!collapsed && label}
                  </NavLink>
                </li>
              );
            })}
          </ul>
        </div>
      ))}
    </nav>
  );
}

/** Колокольчик: задачи, завершённые с последнего открытия списка уведомлений (реальные данные /api/jobs). */
function Notifications() {
  const { t } = useTranslation();
  const { data: jobs } = useJobs();
  const navigate = useNavigate();
  const [seen, setSeen] = useState(() => store.get(SEEN_KEY) ?? new Date().toISOString());
  useEffect(() => { if (!store.get(SEEN_KEY)) store.set(SEEN_KEY, seen); }, [seen]);
  const fresh = (jobs ?? []).filter((j) => TERMINAL.includes(j.status) && j.finished_at && j.finished_at > seen && j.job_type !== "digital_twin");
  return (
    <Menu
      label={t("shell.notifications")}
      align="end"
      className="relative flex h-9 w-9 items-center justify-center rounded-[var(--radius-control)] text-shell-muted hover:bg-white/10 hover:text-shell-ink"
      onOpen={() => { const now = new Date().toISOString(); store.set(SEEN_KEY, now); setTimeout(() => setSeen(now), 4000); }}
      sections={[
        { title: fresh.length ? t("shell.notifCount", { count: fresh.length }) : t("shell.notifEmpty"),
          items: [
            ...fresh.slice(0, 5).map((j) => ({ label: `${t(`jobs.status.${j.status}`, { defaultValue: j.status })}, ${j.backend_id}`, onSelect: () => navigate(`/jobs/${j.id}`) })),
            { label: t("shell.notifAll"), onSelect: () => navigate("/jobs") },
          ] },
      ]}
    >
      <Bell size={18} strokeWidth={1.75} aria-hidden />
      {fresh.length > 0 && (
        <span className="absolute right-0.5 top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-bad px-1 text-xs font-semibold text-white" aria-hidden>
          {fresh.length > 9 ? "9+" : fresh.length}
        </span>
      )}
    </Menu>
  );
}

function TopBar({ email, role, onLogout, onBurger }: { email: string; role: string; onLogout: () => void; onBurger: () => void }) {
  const { t, i18n } = useTranslation();
  const [mode, setMode] = useTheme();
  const navigate = useNavigate();
  const setAssistant = useAssistant((s) => s.setOpen);
  const openPalette = usePalette((s) => s.setOpen);
  const { data: health } = useQuery({ queryKey: ["health"], queryFn: () => api<{ env: string }>("/api/health"), staleTime: Infinity });
  const iconBtn = "flex h-9 w-9 items-center justify-center rounded-[var(--radius-control)] text-shell-muted hover:bg-white/10 hover:text-shell-ink";
  const menuBtn = "flex h-9 items-center gap-1.5 rounded-[var(--radius-control)] px-2 text-sm text-shell-ink hover:bg-white/10";
  const lang = LANGUAGES.find((l) => l.code === i18n.language)?.label ?? i18n.language;
  return (
    <header className="sticky top-0 z-30 flex h-14 items-center gap-2 border-b border-white/10 bg-shell px-3 text-shell-ink sm:px-4">
      <button type="button" className={`${iconBtn} lg:hidden`} onClick={onBurger} aria-label={t("shell.openMenu")}>
        <MenuIcon size={20} strokeWidth={1.75} aria-hidden />
      </button>
      <Link to="/dashboard" className="mr-2 flex shrink-0 items-center gap-2 font-semibold">
        <Logo />
        <span className="hidden sm:inline">QPlatform</span>
      </Link>
      <div className="flex min-w-0 flex-1 justify-center">
        <button type="button" data-tour="search" onClick={() => openPalette(true)} aria-label={t("cmd.title")} aria-keyshortcuts="Control+K"
          className="ml-auto flex h-9 items-center gap-2 rounded-[var(--radius-control)] border border-white/15 bg-white/5 px-3 text-sm text-shell-muted hover:border-accent hover:text-shell-ink md:ml-0 md:w-full md:max-w-md">
          <Search size={16} aria-hidden />
          <span className="hidden flex-1 truncate text-left md:inline">{t("cmd.placeholderShort")}</span>
          <kbd className="hidden rounded-[var(--radius-control)] border border-white/20 px-1.5 text-xs md:inline">Ctrl K</kbd>
        </button>
      </div>
      <div className="flex shrink-0 items-center gap-1">
        {health && health.env !== "prod" && (
          <span className="mr-1 hidden items-center gap-1.5 rounded-[var(--radius-control)] border border-white/15 px-2 py-0.5 text-xs text-shell-muted xl:flex" title={t("shell.envHint")}>
            <span className="h-1.5 w-1.5 rounded-full bg-warn" aria-hidden />
            {health.env}
          </span>
        )}
        <button type="button" data-tour="help" className={iconBtn} aria-label={t("shell.help")} title={t("shell.help")} onClick={() => setAssistant(true)}>
          <CircleHelp size={18} strokeWidth={1.75} aria-hidden />
        </button>
        <Notifications />
        <Menu
          label={t("nav.language")}
          align="end"
          className={menuBtn}
          sections={[{ items: LANGUAGES.map((l) => ({ label: LANGUAGE_NAMES[l.code] ?? l.label, checked: i18n.language === l.code, onSelect: () => void i18n.changeLanguage(l.code) })) }]}
        >
          <span>{lang}</span>
          <ChevronDown size={14} aria-hidden className="opacity-70" />
        </Menu>
        <Menu
          label={email}
          align="end"
          className="flex h-9 items-center gap-1 rounded-[var(--radius-control)] pl-1 pr-1.5 hover:bg-white/10"
          sections={[
            { title: `${email}, ${t(`roles.${role}`)}`, items: [{ label: t("shell.nav.account"), onSelect: () => navigate("/account") }] },
            { title: t("theme.label"), items: (["light", "system", "dark"] as const).map((m: ThemeMode) => ({ label: t(`theme.${m}`), checked: mode === m, onSelect: () => setMode(m) })) },
            { items: [{ label: t("nav.logout"), onSelect: onLogout }] },
          ]}
        >
          <span className="flex h-8 w-8 items-center justify-center rounded-full bg-accent text-xs font-semibold uppercase text-on-accent" aria-hidden>{email[0]}</span>
          <ChevronDown size={14} aria-hidden className="text-shell-muted" />
        </Menu>
      </div>
    </header>
  );
}

function Footer() {
  const { t } = useTranslation();
  return (
    <footer className="mt-10 border-t border-line text-xs text-muted">
      <div className="mx-auto flex max-w-[1280px] flex-wrap items-center gap-x-6 gap-y-1 px-4 py-4 sm:px-6 lg:px-8">
        <span>{t("shell.footer.copyright", { year: new Date().getFullYear() })}</span>
        <Link to="/guides/terms" className="hover:text-ink">{t("shell.footer.terms")}</Link>
        <Link to="/guides/privacy" className="hover:text-ink">{t("shell.footer.privacy")}</Link>
      </div>
    </footer>
  );
}

export function Layout() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const { data: me, isLoading, isError } = useMe();
  const assistantOpen = useAssistant((s) => s.open);
  const [collapsed, setCollapsed] = useState(() => store.get(COLLAPSE_KEY) === "1");
  const [composerWide, setComposerWide] = useState(false); // в редакторе меню по умолчанию — узкая колонка иконок
  const [drawer, setDrawer] = useState(false);
  useEffect(() => setDrawer(false), [pathname]);
  if (isLoading) return <p className="p-6 text-sm text-muted">{t("common.loading")}</p>;
  if (isError || !me) return <Navigate to="/login" replace />;

  const isAdmin = me.user.role === "admin";
  const logout = async () => {
    await api("/api/auth/logout", { method: "POST" }).catch(() => undefined);
    qc.clear();
    navigate("/login");
  };
  // Редактор схем занимает всю ширину — ему не нужен футер и внутренние поля.
  const wide = pathname.startsWith("/composer");
  const rail = wide ? !composerWide : collapsed;
  const toggle = () => {
    if (wide) setComposerWide((v) => !v);
    else setCollapsed((c) => { store.set(COLLAPSE_KEY, c ? "0" : "1"); return !c; });
  };

  return (
    <div className={`min-h-screen bg-bg ${assistantOpen ? "xl:pr-[28rem]" : ""}`}>
      <TopBar email={me.user.email} role={me.user.role} onLogout={logout} onBurger={() => setDrawer(true)} />
      <div className="flex">
        <aside data-tour="nav" className={`sticky top-14 hidden h-[calc(100vh-3.5rem)] shrink-0 flex-col justify-between overflow-y-auto border-r border-line bg-panel transition-[width] lg:flex ${rail ? "w-16" : "w-60"}`}>
          <Sidebar collapsed={rail} isAdmin={isAdmin} />
          <button type="button" onClick={toggle} aria-label={rail ? t("shell.expand") : t("shell.collapse")} title={rail ? t("shell.expand") : t("shell.collapse")}
            className={`m-3 flex h-9 items-center gap-2 rounded-[var(--radius-control)] px-3 text-sm text-muted hover:bg-sunken hover:text-ink ${rail ? "justify-center px-0" : ""}`}>
            {rail ? <ChevronsRight size={18} aria-hidden /> : <><ChevronsLeft size={18} aria-hidden />{t("shell.collapse")}</>}
          </button>
        </aside>
        {drawer && (
          <div className="fixed inset-0 z-40 lg:hidden" role="dialog" aria-modal="true" aria-label={t("shell.mainNav")}>
            <button type="button" className="absolute inset-0 bg-black/30" aria-label={t("shell.closeMenu")} onClick={() => setDrawer(false)} />
            <div className="absolute inset-y-0 left-0 flex w-72 max-w-[85vw] flex-col overflow-y-auto bg-panel shadow-[var(--shadow-pop)]">
              <div className="flex h-14 items-center justify-between border-b border-line px-4 font-semibold">
                <span className="flex items-center gap-2"><Logo />QPlatform</span>
                <button type="button" onClick={() => setDrawer(false)} aria-label={t("shell.closeMenu")} className="flex h-9 w-9 items-center justify-center rounded-[var(--radius-control)] hover:bg-sunken">
                  <X size={18} aria-hidden />
                </button>
              </div>
              <Sidebar collapsed={false} isAdmin={isAdmin} onNavigate={() => setDrawer(false)} />
            </div>
          </div>
        )}
        {/* Подвал прижат к низу экрана: main — колонка на всю высоту под шапкой, содержимое растягивается */}
        <main className="flex min-h-[calc(100vh-3.5rem)] min-w-0 flex-1 flex-col">
          <ReservationBanner />
          <div className={wide ? "flex-1" : "mx-auto w-full max-w-[1280px] flex-1 px-4 py-6 sm:px-6 lg:px-8"}>
            <Suspense fallback={<PageSkeleton />}>
              <Outlet />
            </Suspense>
          </div>
          {!wide && <Footer />}
        </main>
      </div>
      <AssistantPanel />
      <CommandPalette />
      <JobToasts />
      <Tour />
    </div>
  );
}

/** Пока грузится чанк страницы: заголовок и три карточки-заглушки. */
function PageSkeleton() {
  return (
    <div className="space-y-6" aria-busy="true">
      <Skeleton className="h-8 w-56" />
      <div className="grid gap-4 md:grid-cols-3">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-32 w-full" />)}</div>
      <Skeleton className="h-64 w-full" />
    </div>
  );
}
