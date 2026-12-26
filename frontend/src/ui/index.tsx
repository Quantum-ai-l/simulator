// Переиспользуемые блоки кабинета: Card, StatusPill, PageHeader, EmptyState, Skeleton, DataTable.
// Цвета, радиусы и тени — только из токенов index.css.
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { ChevronRight, Ellipsis, Inbox } from "lucide-react";
import { Link } from "react-router-dom";
import { Menu, type MenuSection } from "../Menu";

export function Card({ title, action, children, className = "", padded = true }: {
  title?: ReactNode; action?: ReactNode; children: ReactNode; className?: string; padded?: boolean;
}) {
  return (
    <section className={`rounded-[var(--radius-card)] border border-line bg-panel ${className}`}>
      {(title || action) && (
        <header className="flex items-center justify-between gap-3 border-b border-line px-5 py-3">
          {title && <h2 className="text-base font-semibold text-ink">{title}</h2>}
          {action}
        </header>
      )}
      <div className={padded ? "p-5" : ""}>{children}</div>
    </section>
  );
}

export type PillTone = "ok" | "warn" | "idle" | "bad" | "accent";
const PILL: Record<PillTone, string> = {
  ok: "bg-ok-soft text-ok",
  warn: "bg-warn-soft text-warn",
  idle: "bg-idle-soft text-muted",
  bad: "bg-bad-soft text-bad",
  accent: "bg-accent-soft text-accent-ink",
};

export function StatusPill({ tone, children }: { tone: PillTone; children: ReactNode }) {
  return (
    <span className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-[var(--radius-control)] px-2 py-0.5 text-xs font-medium ${PILL[tone]}`}>
      <span className="h-1.5 w-1.5 rounded-full bg-current" aria-hidden />
      {children}
    </span>
  );
}

/** Статус платформы → цвет пилюли: зелёная «доступна», жёлтая «занята», серая «офлайн». */
export function BackendStatusPill({ status }: { status: string }) {
  const { t } = useTranslation();
  const tone: PillTone = status === "online" ? "ok" : status === "busy" || status === "calibrating" ? "warn" : "idle";
  return <StatusPill tone={tone}>{t(`ui.status.${status}`, { defaultValue: status })}</StatusPill>;
}

/** Статус задачи → пилюля. */
export function JobStatusPill({ status, label }: { status: string; label: string }) {
  const tone: PillTone =
    status === "COMPLETED" ? "ok" : ["FAILED", "REJECTED", "TIMEOUT"].includes(status) ? "bad" : status === "CANCELLED" ? "idle" : "warn";
  return <StatusPill tone={tone}>{label}</StatusPill>;
}

export type Crumb = { label: ReactNode; to?: string };

/** Хлебные крошки над заголовком вложенной страницы: «Платформы / qpu:spinq». */
function Breadcrumbs({ items }: { items: Crumb[] }) {
  const { t } = useTranslation();
  return (
    <nav aria-label={t("crumbs.label")} className="mb-2">
      <ol className="flex flex-wrap items-center gap-1.5 text-sm text-muted">
        {items.map((c, i) => (
          <li key={i} className="flex items-center gap-1.5">
            {i > 0 && <ChevronRight size={14} aria-hidden className="text-muted/60" />}
            {c.to ? <Link to={c.to} className="hover:text-accent-ink">{c.label}</Link> : <span aria-current="page" className="text-ink">{c.label}</span>}
          </li>
        ))}
      </ol>
    </nav>
  );
}

/** Плитка ключевого показателя: подпись, значение, пояснение. */
export function StatTile({ label, value, hint, tone }: { label: ReactNode; value: ReactNode; hint?: ReactNode; tone?: PillTone }) {
  const color = tone === "ok" ? "text-ok" : tone === "warn" ? "text-warn" : tone === "bad" ? "text-bad" : "text-ink";
  return (
    <div className="rounded-[var(--radius-card)] border border-line bg-panel p-4">
      <p className="text-xs text-muted">{label}</p>
      <p className={`mt-1 text-xl font-semibold tabular-nums ${color}`}>{value}</p>
      {hint && <p className="mt-0.5 text-xs text-muted">{hint}</p>}
    </div>
  );
}

export function PageHeader({ title, subtitle, actions, crumbs }: { title: ReactNode; subtitle?: ReactNode; actions?: ReactNode; crumbs?: Crumb[] }) {
  return (
    <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
      <div className="min-w-0">
        {crumbs && <Breadcrumbs items={crumbs} />}
        <h1 className="text-[28px] font-semibold leading-tight tracking-[-0.01em] text-ink">{title}</h1>
        {subtitle && <p className="mt-1 max-w-[72ch] truncate text-sm text-muted">{subtitle}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

export function EmptyState({ children, icon }: { children?: ReactNode; icon?: ReactNode }) {
  const { t } = useTranslation();
  return (
    <div className="flex flex-col items-center justify-center gap-2 py-10 text-center text-sm text-muted">
      <span className="text-muted/70" aria-hidden>{icon ?? <Inbox size={28} strokeWidth={1.5} />}</span>
      {children ?? t("ui.noData")}
    </div>
  );
}

export function Skeleton({ className = "h-4 w-full" }: { className?: string }) {
  return <span className={`block animate-pulse rounded-[var(--radius-control)] bg-sunken ${className}`} aria-hidden />;
}

export function SkeletonRows({ rows = 4 }: { rows?: number }) {
  const { t } = useTranslation();
  return (
    <div className="space-y-3" role="status" aria-label={t("ui.loading")}>
      {Array.from({ length: rows }, (_, i) => <Skeleton key={i} className={`h-4 ${i % 2 ? "w-2/3" : "w-full"}`} />)}
    </div>
  );
}

export type Column<T> = { key: string; header: ReactNode; cell: (row: T) => ReactNode; className?: string };

export function DataTable<T>({ columns, rows, rowKey, loading, empty }: {
  columns: Column<T>[]; rows: T[] | undefined; rowKey: (row: T) => string; loading?: boolean; empty?: ReactNode;
}) {
  if (loading) return <div className="p-5"><SkeletonRows /></div>;
  if (!rows?.length) return <EmptyState>{empty}</EmptyState>;
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead>
          <tr className="border-b border-line text-left text-xs font-semibold text-muted">
            {columns.map((c) => <th key={c.key} scope="col" className={`px-5 py-2.5 font-semibold ${c.className ?? ""}`}>{c.header}</th>)}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={rowKey(r)} className="border-b border-line last:border-0 hover:bg-bg">
              {columns.map((c) => <td key={c.key} className={`px-5 py-3 align-middle ${c.className ?? ""}`}>{c.cell(r)}</td>)}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export const btn = {
  primary: "inline-flex h-9 items-center justify-center gap-1.5 rounded-[var(--radius-control)] bg-accent px-4 text-sm font-semibold text-on-accent transition-colors hover:bg-accent-hover disabled:opacity-50",
  secondary: "inline-flex h-9 items-center justify-center gap-1.5 rounded-[var(--radius-control)] border border-line-strong bg-panel px-4 text-sm font-medium text-ink transition-colors hover:bg-sunken disabled:opacity-50",
  link: "inline-flex items-center gap-1 text-sm font-medium text-accent-ink hover:underline",
  danger: "inline-flex h-9 items-center justify-center gap-1.5 rounded-[var(--radius-control)] px-3 text-sm font-medium text-bad hover:bg-bad-soft disabled:opacity-50",
};

/** Кнопка «⋯» с меню: сюда уходят редкие и опасные действия (удалить, отозвать, отменить бронь). */
export function ActionMenu({ label, sections }: { label: string; sections: MenuSection[] }) {
  return (
    <Menu label={label} align="end" sections={sections}
      className="inline-flex h-9 w-9 items-center justify-center rounded-[var(--radius-control)] border border-line-strong bg-panel text-ink hover:bg-sunken">
      <Ellipsis size={18} aria-hidden />
    </Menu>
  );
}
