// Командная палитра (Ctrl/⌘+K или «/»): переход по разделам, платформам, задачам и статьям,
// быстрые действия (новая схема, тема, язык, помощник).
import {
  ArrowRight, BookOpen, CircleHelp, CornerDownLeft, Languages, ListChecks, Moon, Plus, Compass, Search, Server, Sun,
  type LucideIcon,
} from "lucide-react";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";
import { create } from "zustand";
import { useBackends, useJobs, useMe } from "../api/hooks";
import { useAssistant } from "../assistant/store";
import { ARTICLES } from "../guides";
import { LANGUAGES } from "../i18n";
import { useTheme } from "../theme";
import { isPoolMember, platformSlug, userJobs } from "../ui/platform";
import { NAV } from "./nav";
import { useTour } from "./Tour";

export const usePalette = create<{ open: boolean; setOpen: (v: boolean) => void }>((set) => ({
  open: false,
  setOpen: (open) => set({ open }),
}));

interface Cmd { id: string; group: string; label: string; hint?: string; icon: LucideIcon; keywords?: string; run: () => void }

const norm = (s: string) => s.toLowerCase().replace(/ё/g, "е");

export function CommandPalette() {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const { open, setOpen } = usePalette();
  const [q, setQ] = useState("");
  const [active, setActive] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const listId = useId();
  const { data: me } = useMe();
  const { data: backends } = useBackends();
  const { data: jobs } = useJobs();
  const [, setMode] = useTheme();
  const setAssistant = useAssistant((s) => s.setOpen);

  // Горячие клавиши работают на любой странице; «/» — только вне полей ввода.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const typing = e.target instanceof HTMLElement && (["INPUT", "TEXTAREA", "SELECT"].includes(e.target.tagName) || e.target.isContentEditable);
      if ((e.key === "k" || e.key === "K" || e.key === "л" || e.key === "Л") && (e.ctrlKey || e.metaKey)) {
        e.preventDefault();
        setOpen(!usePalette.getState().open);
      } else if (e.key === "/" && !typing && !usePalette.getState().open) {
        e.preventDefault();
        setOpen(true);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [setOpen]);

  useEffect(() => {
    if (open) { setQ(""); setActive(0); setTimeout(() => input.current?.focus(), 0); }
  }, [open]);

  const go = (to: string) => () => navigate(to);
  const commands = useMemo<Cmd[]>(() => {
    const isAdmin = me?.user.role === "admin";
    const out: Cmd[] = [
      { id: "new", group: t("cmd.actions"), label: t("dashboard.newCircuit"), icon: Plus, keywords: "new circuit схема жаңа", run: go("/composer") },
      { id: "help", group: t("cmd.actions"), label: t("cmd.assistant"), icon: CircleHelp, keywords: "assistant помощник help", run: () => setAssistant(true) },
      { id: "tour", group: t("cmd.actions"), label: t("cmd.tour"), icon: Compass, keywords: "tour тур обучение onboarding", run: () => { navigate("/dashboard"); setTimeout(() => useTour.getState().start(), 300); } },
      { id: "light", group: t("cmd.actions"), label: t("cmd.theme", { mode: t("theme.light") }), icon: Sun, keywords: "theme тема light", run: () => setMode("light") },
      { id: "dark", group: t("cmd.actions"), label: t("cmd.theme", { mode: t("theme.dark") }), icon: Moon, keywords: "theme тема dark", run: () => setMode("dark") },
      ...LANGUAGES.filter((l) => l.code !== i18n.language).map((l) => ({
        id: `lang-${l.code}`, group: t("cmd.actions"), label: t("cmd.language", { lang: l.label }), icon: Languages, keywords: `language язык тіл ${l.code}`,
        run: () => void i18n.changeLanguage(l.code),
      })),
    ];
    out.push({ id: "nav-about", group: t("cmd.goto"), label: t("shell.nav.about"), icon: BookOpen, keywords: "/about lab лаборатория", run: go("/about") });
    for (const g of NAV) {
      for (const it of g.items) if (!it.soon && (!it.adminOnly || isAdmin)) out.push({ id: `nav-${it.key}`, group: t("cmd.goto"), label: t(`shell.nav.${it.key}`), icon: it.icon, keywords: it.to, run: it.external ? () => { window.open(it.to, "_blank", "noopener"); } : go(it.to) });
    }
    for (const b of (backends ?? []).filter((x) => x.enabled && !isPoolMember(x)))
      out.push({ id: `b-${b.id}`, group: t("shell.nav.platforms"), label: platformSlug(b), hint: b.display_name, icon: Server, keywords: `${b.display_name} ${b.provider}`, run: go(`/platforms/${b.id}`) });
    for (const j of userJobs(jobs).slice(0, 8))
      out.push({ id: `j-${j.id}`, group: t("shell.nav.jobs"), label: j.id.slice(0, 8), hint: `${j.backend_id}, ${t(`jobs.status.${j.status}`, { defaultValue: j.status })}`, icon: ListChecks, keywords: j.id, run: go(`/jobs/${j.id}`) });
    for (const a of ARTICLES)
      out.push({ id: `g-${a.slug}`, group: t("shell.nav.guides"), label: a.title, hint: a.group, icon: BookOpen, run: go(`/guides/${a.slug}`) });
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [backends, jobs, me, i18n.language, t]);

  const results = useMemo(() => {
    const words = norm(q).split(/\s+/).filter(Boolean);
    const list = words.length ? commands.filter((c) => words.every((w) => norm(`${c.label} ${c.hint ?? ""} ${c.keywords ?? ""} ${c.group}`).includes(w))) : commands.filter((c) => !c.id.startsWith("g-") && !c.id.startsWith("b-"));
    return list.slice(0, 40);
  }, [q, commands]);

  if (!open) return null;
  const run = (c: Cmd | undefined) => { if (!c) return; setOpen(false); c.run(); };
  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "ArrowDown") { e.preventDefault(); setActive((a) => Math.min(results.length - 1, a + 1)); }
    else if (e.key === "ArrowUp") { e.preventDefault(); setActive((a) => Math.max(0, a - 1)); }
    else if (e.key === "Enter") { e.preventDefault(); run(results[active]); }
    else if (e.key === "Escape") { e.preventDefault(); setOpen(false); }
  };

  let lastGroup = "";
  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center bg-black/30 px-4 pt-[12vh] backdrop-blur-[2px]" onMouseDown={(e) => e.target === e.currentTarget && setOpen(false)}>
      <div role="dialog" aria-modal="true" aria-label={t("cmd.title")} className="w-full max-w-xl overflow-hidden rounded-[var(--radius-card)] border border-line bg-panel shadow-[var(--shadow-pop)]">
        <div className="flex items-center gap-3 border-b border-line px-4">
          <Search size={18} className="shrink-0 text-muted" aria-hidden />
          <input
            ref={input}
            value={q}
            onChange={(e) => { setQ(e.target.value); setActive(0); }}
            onKeyDown={onKeyDown}
            placeholder={t("cmd.placeholder")}
            role="combobox"
            aria-expanded="true"
            aria-controls={listId}
            aria-activedescendant={results[active] ? `${listId}-${results[active].id}` : undefined}
            className="h-12 flex-1 bg-transparent text-[15px] text-ink outline-none placeholder:text-muted focus-visible:outline-none"
          />
          <kbd className="rounded-[var(--radius-control)] border border-line px-1.5 py-0.5 text-xs text-muted">Esc</kbd>
        </div>
        <ul id={listId} role="listbox" aria-label={t("cmd.title")} className="max-h-[52vh] overflow-y-auto p-2">
          {results.length === 0 && <li className="px-3 py-6 text-center text-sm text-muted">{t("cmd.empty")}</li>}
          {results.map((c, i) => {
            const header = c.group !== lastGroup ? (lastGroup = c.group) : null;
            const Icon = c.icon;
            return (
              <li key={c.id} role="presentation">
                {header && <p className="px-3 pb-1 pt-3 text-xs font-semibold text-muted first:pt-1">{header}</p>}
                <div
                  id={`${listId}-${c.id}`}
                  role="option"
                  aria-selected={i === active}
                  onMouseMove={() => setActive(i)}
                  onClick={() => run(c)}
                  className={`flex cursor-pointer items-center gap-3 rounded-[var(--radius-control)] px-3 py-2 text-sm ${i === active ? "bg-accent-soft text-accent-ink" : "text-ink"}`}
                >
                  <Icon size={16} strokeWidth={1.75} aria-hidden className={i === active ? "" : "text-muted"} />
                  <span className={c.id.startsWith("b-") || c.id.startsWith("j-") ? "font-mono text-[13px]" : ""}>{c.label}</span>
                  {c.hint && <span className="truncate text-xs text-muted">{c.hint}</span>}
                  {i === active && <CornerDownLeft size={14} className="ml-auto shrink-0" aria-hidden />}
                </div>
              </li>
            );
          })}
        </ul>
        <div className="flex items-center gap-4 border-t border-line px-4 py-2 text-xs text-muted">
          <span><kbd className="font-sans">↑↓</kbd> {t("cmd.navigate")}</span>
          <span className="flex items-center gap-1"><ArrowRight size={12} aria-hidden /> Enter {t("cmd.open")}</span>
          <span className="ml-auto">Ctrl K</span>
        </div>
      </div>
    </div>
  );
}
