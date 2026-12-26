import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { lazy, Suspense } from "react";
import { useTranslation } from "react-i18next";
import { BrowserRouter, Navigate, Route, Routes } from "react-router-dom";
import { LANGUAGES } from "./i18n";
import { Layout } from "./shell/Layout";

// Каждая страница — отдельный чанк: вход не тянет редактор и 3D-сферу, кабинет — админку.
const AboutPage = lazy(() => import("./pages/AboutPage").then((m) => ({ default: m.AboutPage })));
const AdminPage = lazy(() => import("./pages/AdminPage").then((m) => ({ default: m.AdminPage })));
const GuidesPage = lazy(() => import("./pages/GuidesPage").then((m) => ({ default: m.GuidesPage })));
const AccountPage = lazy(() => import("./pages/AccountPage").then((m) => ({ default: m.AccountPage })));
const PlatformPage = lazy(() => import("./pages/PlatformsPage").then((m) => ({ default: m.PlatformPage })));
const PlatformsPage = lazy(() => import("./pages/PlatformsPage").then((m) => ({ default: m.PlatformsPage })));
const ToolboxPage = lazy(() => import("./pages/ToolboxPage").then((m) => ({ default: m.ToolboxPage })));
const DashboardPage = lazy(() => import("./pages/DashboardPage").then((m) => ({ default: m.DashboardPage })));
const ComposerPage = lazy(() => import("./pages/ComposerPage").then((m) => ({ default: m.ComposerPage })));
const JobPage = lazy(() => import("./pages/JobsPage").then((m) => ({ default: m.JobPage })));
const JobsPage = lazy(() => import("./pages/JobsPage").then((m) => ({ default: m.JobsPage })));
const BookingPage = lazy(() => import("./pages/BookingPage").then((m) => ({ default: m.BookingPage })));
const NotebooksPage = lazy(() => import("./pages/NotebooksPages").then((m) => ({ default: m.NotebooksPage })));
const NotebookPage = lazy(() => import("./pages/NotebooksPages").then((m) => ({ default: m.NotebookPage })));
const SharePage = lazy(() => import("./pages/SharePage").then((m) => ({ default: m.SharePage })));
const LoginPage = lazy(() => import("./pages/LoginPage").then((m) => ({ default: m.LoginPage })));

const queryClient = new QueryClient({ defaultOptions: { queries: { refetchOnWindowFocus: false } } });

export function LanguageSwitch({ onShell = false }: { onShell?: boolean }) {
  const { i18n } = useTranslation();
  return (
    <div className={`flex rounded-[var(--radius-control)] border text-xs ${onShell ? "border-white/20" : "border-line-strong"}`}>
      {LANGUAGES.map((l) => {
        const on = i18n.language === l.code;
        const tone = onShell ? (on ? "bg-white/15 font-medium text-white" : "text-white/65 hover:text-white") : on ? "bg-accent-soft font-medium text-accent-ink" : "text-muted hover:text-ink";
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
      <path d="M12 12 18.2 5.8" stroke="#7a937e" strokeWidth="1.8" strokeLinecap="round" />
      <circle cx="18.2" cy="5.8" r="2.3" fill="#7a937e" />
      <circle cx="12" cy="12" r="1.4" fill="currentColor" />
    </svg>
  );
}

export default function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <BrowserRouter>
        <Routes>
          <Route path="/login" element={<Suspense fallback={null}><LoginPage /></Suspense>} />
          <Route path="/s/:token" element={<Suspense fallback={null}><SharePage /></Suspense>} />
          <Route element={<Layout />}>
            <Route path="/dashboard" element={<DashboardPage />} />
            <Route path="/admin" element={<AdminPage />} />
            <Route path="/composer" element={<ComposerPage />} />
            <Route path="/composer/:id" element={<ComposerPage />} />
            <Route path="/jobs" element={<JobsPage />} />
            <Route path="/jobs/:id" element={<JobPage />} />
            <Route path="/platforms" element={<PlatformsPage />} />
            <Route path="/platforms/:id" element={<PlatformPage />} />
            <Route path="/backends" element={<Navigate to="/platforms" replace />} />
            <Route path="/booking" element={<BookingPage />} />
            <Route path="/notebooks" element={<NotebooksPage />} />
            <Route path="/notebooks/:id" element={<NotebookPage />} />
            <Route path="/toolbox" element={<ToolboxPage />} />
            <Route path="/account" element={<AccountPage />} />
            <Route path="/settings" element={<Navigate to="/account?tab=profile" replace />} />
            <Route path="/keys" element={<Navigate to="/account?tab=keys" replace />} />
            <Route path="/usage" element={<Navigate to="/account?tab=usage" replace />} />
            <Route path="/guides" element={<GuidesPage />} />
            <Route path="/guides/:slug" element={<GuidesPage />} />
            <Route path="/about" element={<AboutPage />} />
            <Route path="*" element={<Navigate to="/dashboard" replace />} />
          </Route>
        </Routes>
      </BrowserRouter>
    </QueryClientProvider>
  );
}
