// Платформы: сетка карточек (симуляторы и QPU) и страница платформы с вкладками
// «Доступные команды · Параметры · Характеристики · Ограничения». Данные — /api/backends и квоты пользователя.
import { Workflow } from "lucide-react";
import { type ReactNode, useState } from "react";
import { useTranslation } from "react-i18next";
import { CalibrationTab } from "./Panels";
import { Link, useParams } from "react-router-dom";
import { useBackends, useMe } from "../api/hooks";
import type { Backend } from "../api/types";
import { BackendStatusPill, btn, Card, EmptyState, PageHeader, Skeleton } from "../ui";
import { isPoolMember, isQpu, platformSlug } from "../ui/platform";

type Filter = "all" | "qpu" | "sim";

function PlatformTile({ b }: { b: Backend }) {
  const { t } = useTranslation();
  return (
    <Link to={`/platforms/${b.id}`} className="group flex flex-col gap-3 rounded-[var(--radius-card)] border border-line bg-panel p-5 hover:border-accent">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <h2 className="truncate font-mono text-sm font-semibold text-ink">{platformSlug(b)}</h2>
          <p className="truncate text-sm text-muted">{b.display_name}</p>
        </div>
        <BackendStatusPill status={b.status} />
      </div>
      <dl className="grid grid-cols-3 gap-2 text-xs">
        <div><dt className="text-muted">{t("dash.type")}</dt><dd className="font-medium">{isQpu(b) ? t("ui.kind.qpu") : t("ui.kind.simulator")}</dd></div>
        <div><dt className="text-muted">{t("plat.qubits")}</dt><dd className="font-medium tabular-nums">{b.n_qubits}</dd></div>
        <div><dt className="text-muted">{t("dash.queue")}</dt><dd className="font-medium tabular-nums">{b.queue_length}</dd></div>
      </dl>
      {!b.allowed && b.enabled && <p className="text-xs text-warn">{t("plat.needRole", { role: t(`roles.${b.min_role}`) })}</p>}
      <span className={`${btn.link} mt-auto`}>{t("ui.details")}</span>
    </Link>
  );
}

export function PlatformsPage() {
  const { t } = useTranslation();
  const { data, isLoading } = useBackends();
  const [filter, setFilter] = useState<Filter>("all");
  const list = (data ?? []).filter((b) => !isPoolMember(b)).filter((b) => filter === "all" || (filter === "qpu") === isQpu(b));
  return (
    <>
      <PageHeader title={t("shell.nav.platforms")} subtitle={t("plat.subtitle")} />
      <div className="mb-5 flex gap-2" role="group" aria-label={t("plat.filter")}>
        {(["all", "qpu", "sim"] as const).map((f) => (
          <button key={f} type="button" aria-pressed={filter === f} onClick={() => setFilter(f)}
            className={`rounded-[var(--radius-control)] border px-3.5 py-1.5 text-sm ${filter === f ? "border-accent bg-accent-soft font-medium text-accent-ink" : "border-line bg-panel text-muted hover:text-ink"}`}>
            {t(`plat.f.${f}`)}
          </button>
        ))}
      </div>
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
        {isLoading ? Array.from({ length: 6 }, (_, i) => <Skeleton key={i} className="h-40 w-full" />) : list.map((b) => <PlatformTile key={b.id} b={b} />)}
      </div>
      {!isLoading && !list.length && <EmptyState />}
    </>
  );
}

const TABS = ["commands", "params", "specs", "limits", "calibration"] as const;
const calibratable = (id: string) => id.startsWith("spinq") || id === "qazsim_gemini";

function Row({ k, v }: { k: string; v: ReactNode }) {
  return (
    <div className="flex justify-between gap-4 border-b border-line py-2.5 text-sm last:border-0">
      <dt className="text-muted">{k}</dt>
      <dd className="text-right font-medium text-ink">{v}</dd>
    </div>
  );
}

export function PlatformPage() {
  const { id } = useParams();
  const { t } = useTranslation();
  const { data, isLoading } = useBackends();
  const { data: me } = useMe();
  const [tab, setTab] = useState<(typeof TABS)[number]>("commands");
  const b = data?.find((x) => x.id === id);
  if (isLoading) return <Skeleton className="h-64 w-full" />;
  if (!b) return <EmptyState>{t("plat.notFound")}</EmptyState>;
  const members = (data ?? []).filter((x) => x.pool === b.id);
  const yes = (v: boolean) => (v ? t("plat.yes") : t("plat.no"));
  const q = me?.quota ?? {};
  const mid = (b as Backend & { supports_midcircuit_measure?: boolean }).supports_midcircuit_measure;

  return (
    <>
      <PageHeader
        crumbs={[{ label: t("shell.nav.platforms"), to: "/platforms" }, { label: platformSlug(b) }]}
        title={<span className="font-mono">{platformSlug(b)}</span>}
        subtitle={b.display_name}
        actions={<><BackendStatusPill status={b.status} />{b.allowed && <Link to="/composer" className={btn.primary}><Workflow size={16} aria-hidden />{t("plat.open")}</Link>}</>}
      />
      <div className="grid gap-6 lg:grid-cols-5">
        <div className="space-y-6 lg:col-span-2">
          <Card title={t("plat.about")}>
            <p className="text-sm leading-relaxed text-ink">{t(`plat.desc.${b.provider}`, { defaultValue: t("plat.desc.default") })}</p>
            <dl className="mt-4">
              <Row k={t("dash.type")} v={isQpu(b) ? t("ui.kind.qpu") : t("ui.kind.simulator")} />
              <Row k={t("dash.queue")} v={t("dash.jobsN", { count: b.queue_length })} />
              <Row k={t("plat.access")} v={b.allowed ? t("plat.allowed") : t("plat.needRole", { role: t(`roles.${b.min_role}`) })} />
            </dl>
          </Card>
          {members.length > 0 && (
            <Card title={t("plat.devices", { free: b.devices_free ?? 0, total: b.devices_total ?? members.length })} padded={false}>
              <ul className="divide-y divide-line">
                {members.map((m) => (
                  <li key={m.id} className="flex items-center justify-between px-5 py-2.5 text-sm">
                    <span><span className="font-mono">{m.id}</span> <span className="text-muted">({m.display_name})</span></span>
                    <BackendStatusPill status={m.status} />
                  </li>
                ))}
              </ul>
            </Card>
          )}
        </div>
        <div className="min-w-0 lg:col-span-3">
          <Card padded={false}>
            <div role="tablist" aria-label={t("plat.tabs")} className="flex flex-nowrap overflow-x-auto border-b border-line px-2">
              {TABS.filter((k) => k !== "calibration" || calibratable(b.id)).map((k) => (
                <button key={k} role="tab" type="button" aria-selected={tab === k} onClick={() => setTab(k)}
                  className={`shrink-0 whitespace-nowrap border-b-2 px-3 py-3 text-sm ${tab === k ? "border-accent font-medium text-accent-ink" : "border-transparent text-muted hover:text-ink"}`}>
                  {t(`plat.tab.${k}`)}
                </button>
              ))}
            </div>
            <div role="tabpanel" className="p-5">
              {tab === "commands" && (
                b.basis_gates?.length ? (
                  <ul className="flex flex-wrap gap-1.5">
                    {b.basis_gates.map((g) => <li key={g} className="rounded-[var(--radius-control)] bg-accent-soft px-2 py-0.5 font-mono text-xs text-accent-ink">{g}</li>)}
                  </ul>
                ) : <p className="text-sm text-muted">{t("plat.anyGates")}</p>
              )}
              {tab === "params" && (
                <dl>
                  <Row k={t("plat.methods")} v={b.methods.join(", ") || "—"} />
                  <Row k={t("plat.noise")} v={yes(b.supports_noise)} />
                  <Row k={t("plat.maxShots")} v={b.max_shots.toLocaleString()} />
                  <Row k={t("plat.queueName")} v={<span className="font-mono">{b.queue}</span>} />
                </dl>
              )}
              {tab === "specs" && (
                <dl>
                  <Row k={t("plat.qubits")} v={b.n_qubits} />
                  <Row k={t("plat.device")} v={b.device} />
                  <Row k={t("plat.provider")} v={b.provider} />
                  <Row k={t("plat.coupling")} v={b.coupling_map ? t("plat.pairs", { count: b.coupling_map.length }) : t("plat.allToAll")} />
                </dl>
              )}
              {tab === "calibration" && <CalibrationTab id={b.id} />}
              {tab === "limits" && (
                <dl>
                  <Row k={t("plat.maxQubits")} v={Math.min(b.n_qubits, q.max_qubits ?? b.n_qubits)} />
                  <Row k={t("plat.shotsPerJob")} v={Math.min(b.max_shots, q.max_shots_per_job ?? b.max_shots).toLocaleString()} />
                  <Row k={t("plat.midMeasure")} v={yes(Boolean(mid))} />
                  <Row k={t("plat.minRole")} v={t(`roles.${b.min_role}`)} />
                  {q.max_job_runtime_sec != null && <Row k={t("plat.runtime")} v={`${q.max_job_runtime_sec} s`} />}
                </dl>
              )}
            </div>
          </Card>
        </div>
      </div>
    </>
  );
}
