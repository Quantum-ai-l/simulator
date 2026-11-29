// Личный кабинет (ТЗ §7.2): квоты, последние задачи, состояние бэкендов, быстрые действия.

import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { AmbientBackground } from "../AmbientBackground";
import { useBackends, useCircuits, useJobs, useMe } from "../api/hooks";
import { TERMINAL } from "../api/types";
import { StatusChip } from "../results/ResultView";
import { ActivityChart } from "./ActivityChart";

const UNLIMITED = 1e8;

/** Число плавно «докручивается» до нового значения (при «уменьшении движения» — сразу). */
function useCountUp(value: number, ms = 700) {
  const [shown, setShown] = useState(value);
  const from = useRef(value);
  useEffect(() => {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      setShown(value);
      return;
    }
    const start = performance.now();
    const a = from.current;
    let raf = 0;
    const tick = (now: number) => {
      const u = Math.min(1, (now - start) / ms);
      const v = a + (value - a) * (1 - (1 - u) ** 3);
      from.current = v;
      setShown(v);
      if (u < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [value, ms]);
  return shown;
}

function Meter({ label, used, max, unit = "" }: { label: string; used: number; max: number; unit?: string }) {
  const { t } = useTranslation();
  const unlimited = max >= UNLIMITED;
  const share = unlimited || max === 0 ? 0 : Math.min(1, used / max);
  const shown = useCountUp(used);
  const tone = share > 0.9 ? "bg-bad" : share > 0.7 ? "bg-warn" : "bg-accent";
  return (
    <div className="panel p-4">
      <div className="text-sm text-muted">{label}</div>
      <div className="mt-2 text-4xl font-light tabular-nums">
        {Math.round(shown)}
        {unit}
        <span className="text-base font-normal text-muted"> / {unlimited ? t("dashboard.unlimited") : `${max}${unit}`}</span>
      </div>
      {!unlimited && (
        <div className="mt-3 h-1 rounded-full bg-sunken">
          <div
            className={`h-1 rounded-full ${tone} transition-[width] duration-700 ease-out motion-reduce:transition-none`}
            style={{ width: `${share * 100}%` }}
          />
        </div>
      )}
    </div>
  );
}

export function DashboardPage() {
  const { t, i18n } = useTranslation();
  const { data: me } = useMe();
  const { data: jobs } = useJobs();
  const { data: backends } = useBackends();
  const { data: circuits } = useCircuits();
  if (!me) return null;
  const last = circuits?.[0];

  return (
    <>
      <AmbientBackground scene="interference" activity={0} />
      <div className="relative z-10 mx-auto max-w-7xl space-y-5 p-4 sm:p-6">
        <div className="flex flex-wrap items-center gap-2">
          <h1 className="mr-auto text-2xl font-semibold">{t("dashboard.title", { name: me.user.full_name || me.user.email })}</h1>
          <Link to="/composer" className="btn-primary">
            {t("dashboard.newCircuit")}
          </Link>
          {last && (
            <Link to={`/composer/${last.id}`} className="btn">
              {t("dashboard.openLast", { name: last.name })}
            </Link>
          )}
        </div>

        <div className="grid gap-3 sm:grid-cols-3">
          <Meter label={t("dashboard.jobs24h")} used={me.usage.jobs_24h} max={me.quota.max_jobs_per_day} />
          <Meter label={t("dashboard.active")} used={me.usage.active_jobs} max={me.quota.max_concurrent_jobs} />
          <Meter label={t("dashboard.gpu")} used={me.usage.gpu_seconds_24h} max={me.quota.gpu_seconds_per_day} unit={t("dashboard.sec")} />
        </div>
        <p className="text-xs text-muted">
          {t("dashboard.limits", { qubits: me.quota.max_qubits, shots: me.quota.max_shots_per_job.toLocaleString(i18n.language) })}
        </p>

        {jobs && <ActivityChart jobs={jobs} />}

        <div className="grid gap-4 lg:grid-cols-[2fr_1fr]">
          <section className="panel">
            <div className="panel-title">{t("dashboard.recent")}</div>
            {jobs?.length === 0 && <p className="p-3 text-sm text-muted">{t("jobs.empty")}</p>}
            <ul>
              {jobs?.slice(0, 10).map((j) => (
                <li key={j.id} className="row-enter flex items-center gap-3 border-b border-line px-3 py-2 text-sm last:border-b-0">
                  <span className="flex items-center gap-1.5">
                    {!TERMINAL.includes(j.status) && (
                      <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-accent motion-reduce:animate-none" aria-hidden />
                    )}
                    <StatusChip status={j.status} />
                  </span>
                  <Link to={`/jobs/${j.id}`} className="font-mono text-xs text-accent hover:underline">
                    {j.backend_id}
                  </Link>
                  <span className="text-xs text-muted">
                    {j.n_qubits} q · {j.shots} shots
                  </span>
                  <span className="ml-auto text-xs text-muted">{new Date(j.submitted_at).toLocaleString(i18n.language)}</span>
                </li>
              ))}
            </ul>
          </section>
          <section className="panel">
            <div className="panel-title">{t("nav.backends")}</div>
            <ul>
              {backends?.map((b) => (
                <li key={b.id} className="flex items-center gap-2 border-b border-line px-3 py-2 text-sm last:border-b-0">
                  <span className="relative flex h-2 w-2" aria-hidden>
                    {/* «в сети» — мягкая пульсация: бэкенд жив прямо сейчас */}
                    {b.status === "online" && (
                      <span className="absolute inline-flex h-full w-full animate-[ping_2.4s_cubic-bezier(0,0,0.2,1)_infinite] rounded-full bg-ok opacity-50 motion-reduce:animate-none" />
                    )}
                    <span
                      className={`relative h-2 w-2 rounded-full ${b.status === "online" ? "bg-ok" : b.status === "disabled" ? "bg-muted" : b.status === "offline" ? "bg-bad" : "bg-warn"}`}
                    />
                  </span>
                  <span className={b.enabled ? "" : "text-muted"}>{b.display_name}</span>
                  <span className="ml-auto text-xs text-muted">
                    {t(`backends.status.${b.status}`)}
                    {b.queue_length ? ` · ${t("backends.inQueue", { n: b.queue_length })}` : ""}
                  </span>
                </li>
              ))}
            </ul>
          </section>
        </div>
      </div>
    </>
  );
}
