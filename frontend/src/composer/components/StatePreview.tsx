// Живой предпросмотр: Q-сфера и самые вероятные состояния схемы обновляются сразу,
// как только поставлен или сдвинут гейт, — без запуска задачи (как в IBM Composer).

import { useMemo, useState } from "react";
import { PhaseDisks } from "../../results/PhaseDisks";
import { useTranslation } from "react-i18next";
import { fmtPhase, phaseColor, QSphere, qsphereNodes } from "../../results/QSphere";
import { PREVIEW_MAX_QUBITS, simulate } from "../simulate";
import { useComposer } from "../store";

export function StatePreview() {
  const { t } = useTranslation();
  const ir = useComposer((s) => s.ir);
  const result = useMemo(() => simulate(ir), [ir]);
  const [view, setView] = useState<"sphere" | "disks">("sphere");
  const top = "sv" in result ? qsphereNodes(result.sv, 1e-6).sort((a, b) => b.p - a.p).slice(0, 4) : [];

  return (
    <section className="panel" data-testid="state-preview">
      <div className="panel-title">
        {t("composer.preview.title")}
        <span className="ml-auto flex items-center gap-1.5 text-xs font-normal text-muted">
          <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-ok motion-reduce:animate-none" aria-hidden />
          {t("composer.preview.live")}
        </span>
      </div>
      <div className="p-3">
        {"sv" in result ? (
          <>
            <div className="mb-2 inline-flex rounded-[var(--radius-control)] border border-line p-0.5 text-xs" role="radiogroup" aria-label={t("disks.view")}>
              {(["sphere", "disks"] as const).map((v) => (
                <button key={v} type="button" role="radio" aria-checked={view === v} onClick={() => setView(v)}
                  className={`rounded-[var(--radius-control)] px-2.5 py-0.5 ${view === v ? "bg-accent-soft text-accent-ink" : "text-muted hover:text-ink"}`}>{t(`disks.${v}`)}</button>
              ))}
            </div>
            {view === "sphere" ? <QSphere sv={result.sv} size={248} wheel={false} /> : <PhaseDisks sv={result.sv} />}
            <ul className="mt-2 space-y-1" aria-label={t("composer.preview.top")}>
              {top.map((q) => (
                <li key={q.index} className="flex items-center gap-2 font-mono text-xs">
                  <span className="w-14 shrink-0 text-ink">|{q.label}⟩</span>
                  <span className="h-1.5 flex-1 overflow-hidden rounded-[var(--radius-control)] bg-sunken">
                    <span className="block h-full rounded-[var(--radius-control)] transition-[width] duration-500 motion-reduce:transition-none" style={{ width: `${q.p * 100}%`, background: phaseColor(q.phase) }} />
                  </span>
                  <span className="w-12 shrink-0 text-right text-muted">{(q.p * 100).toFixed(1)}%</span>
                  <span className="w-10 shrink-0 text-right text-muted">{fmtPhase(q.phase)}</span>
                </li>
              ))}
            </ul>
            <p className="mt-2 text-xs leading-snug text-muted">{t("composer.preview.note")}</p>
          </>
        ) : (
          <p className="text-sm text-muted">{t(`composer.preview.${result.error}`, { max: PREVIEW_MAX_QUBITS })}</p>
        )}
      </div>
    </section>
  );
}
