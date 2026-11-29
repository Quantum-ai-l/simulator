// Каталог бэкендов (ТЗ §7.6).

import { useTranslation } from "react-i18next";
import { useBackends } from "../api/hooks";
import { AmbientBackground } from "../AmbientBackground";
import { HelpButton } from "../assistant/HelpButton";

const STATUS_TONE: Record<string, string> = {
  online: "bg-ok",
  busy: "bg-warn",
  calibrating: "bg-warn",
  offline: "bg-bad",
  disabled: "bg-muted",
};

export function BackendsPage() {
  const { t } = useTranslation();
  const { data: backends, isLoading } = useBackends();
  // активность чипа: доля бэкендов в сети и задачи в очередях
  const online = (backends ?? []).filter((b) => b.status === "online").length;
  const queued = (backends ?? []).reduce((sum, b) => sum + b.queue_length, 0);
  const busy = Math.min(1, online / Math.max(1, backends?.length ?? 1) / 2 + queued / 4);
  return (
    <>
      <AmbientBackground scene="chip" activity={busy} />
      <div className="relative z-10 mx-auto max-w-7xl p-4 sm:p-6">
        <h1 className="mb-4 flex items-center gap-2 text-2xl font-semibold">
          {t("backends.title")}
          <HelpButton topic="backends" />
        </h1>
        {isLoading && <p className="text-sm text-muted">{t("common.loading")}</p>}
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {backends?.map((b) => (
            <div key={b.id} className={`panel space-y-2 p-4 ${b.enabled ? "" : "opacity-60"}`}>
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="font-medium">{b.display_name}</div>
                  <div className="font-mono text-xs text-muted">{b.id}</div>
                </div>
                <span className="flex items-center gap-1.5 text-xs">
                  <span className={`h-2 w-2 rounded-full ${STATUS_TONE[b.status]}`} />
                  {t(`backends.status.${b.status}`)}
                </span>
              </div>
              <dl className="grid grid-cols-2 gap-x-3 gap-y-1 text-sm">
                <dt className="text-muted">{t("backends.kindLabel")}</dt>
                <dd>{t(`backends.kind.${b.kind}`)}</dd>
                <dt className="text-muted">{t("backends.qubits")}</dt>
                <dd>{b.n_qubits}</dd>
                <dt className="text-muted">{t("backends.device")}</dt>
                <dd>{b.device}</dd>
                <dt className="text-muted">{t("backends.queue")}</dt>
                <dd>{b.queue_length}</dd>
                <dt className="text-muted">{t("backends.methods")}</dt>
                <dd className="font-mono text-xs">{b.methods.join(", ")}</dd>
                <dt className="text-muted">{t("backends.minRole")}</dt>
                <dd>{t(`roles.${b.min_role}`)}</dd>
              </dl>
              {b.basis_gates && <p className="font-mono text-[11px] text-muted">{b.basis_gates.join(" ")}</p>}
              {!b.allowed && b.enabled && <p className="text-xs text-warn">{t("backends.notAllowed")}</p>}
            </div>
          ))}
        </div>
      </div>
    </>
  );
}
