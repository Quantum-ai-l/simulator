// Запуск (ТЗ §7.3): настройки — бэкенд с индикацией доступности, метод, шум, shots, оптимизация, seed —
// живут в общем хранилище, чтобы кнопка «Запустить» стояла в верхней панели (как в IBM Composer),
// а панель справа оставалась панелью настроек.

import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { create } from "zustand";
import { ApiError, api } from "../../api/client";
import { useBackends } from "../../api/hooks";
import { HelpButton } from "../../assistant/HelpButton";
import type { Job, NoiseSpec } from "../../api/types";
import type { Problem } from "../../i18n/problems";
import { useProblemText } from "../../i18n/useProblemText";
import { exprErrors, useComposer } from "../store";
import { SpinqLogin, useSpinqCred } from "./SpinqLogin";

const METHODS = ["statevector", "density_matrix", "matrix_product_state", "stabilizer"];
const NOISE_METHODS = ["statevector", "density_matrix"];
// Как PRESETS["nisq"] в backend/app/backends/noise.py — значения в процентах.
const NISQ_PCT = { p1: 0.2, p2: 0.6, readout: 4 };

type NoiseMode = "off" | "nisq" | "custom";

function noiseSpec(mode: NoiseMode, pct: typeof NISQ_PCT): NoiseSpec | null {
  if (mode === "off") return null;
  if (mode === "nisq") return { preset: "nisq", p1: 0, p2: 0, readout: 0 };
  return { preset: "custom", p1: pct.p1 / 100, p2: pct.p2 / 100, readout: pct.readout / 100 };
}

function idempotencyKey(): string {
  // crypto.randomUUID есть только в защищённом контексте (https/localhost).
  return globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

interface RunSettings {
  backendId: string;
  method: string;
  shots: number;
  level: string;
  seed: string;
  noiseMode: NoiseMode;
  noisePct: typeof NISQ_PCT;
  busy: boolean;
  error: Problem | null;
  set: (patch: Partial<Omit<RunSettings, "set">>) => void;
}

const useRunSettings = create<RunSettings>((set) => ({
  backendId: "auto",
  method: "statevector",
  shots: 1024,
  level: "",
  seed: "",
  noiseMode: "off",
  noisePct: NISQ_PCT,
  busy: false,
  error: null,
  set: (patch) => set(patch),
}));

/** Что реально уйдёт на сервер при текущих настройках и выбранном бэкенде. */
function useEffective() {
  const { data: backends } = useBackends();
  const { backendId, method } = useRunSettings();
  const backend = backends?.find((b) => b.id === backendId);
  const methods = backend ? backend.methods : METHODS;
  const effectiveMethod = methods.includes(method) ? method : "statevector";
  // Автовыбор идёт на QazSim или Aer GPU — оба поддерживают шум.
  const noiseSupported = backendId === "auto" || !!backend?.supports_noise;
  const noiseAvailable = noiseSupported && NOISE_METHODS.includes(effectiveMethod);
  return { backends, methods, effectiveMethod, noiseAvailable, noiseSupported };
}

/** Почему схему нельзя запустить на выбранном бэкенде (пустой список — можно). */
function useRunBlockers(): string[] {
  const { t } = useTranslation();
  const ir = useComposer((s) => s.ir);
  const { backendId } = useRunSettings();
  const { data: backends } = useBackends();
  const { data: cred, isSuccess: credLoaded } = useSpinqCred();
  const b = backends?.find((x) => x.id === backendId);
  if (!b) return [];
  const out: string[] = [];
  const qubits = ir.qregs.reduce((n, r) => n + r.size, 0);
  if (qubits > b.n_qubits) out.push(t("composer.run.blockQubits", { name: b.display_name, max: b.n_qubits, n: qubits }));
  if (b.status === "offline" || b.status === "disabled") out.push(t("composer.run.blockOffline", { name: b.display_name }));
  if (b.kind === "local_hw" && credLoaded && !cred) out.push(t("composer.run.blockLogin", { name: b.display_name }));
  if (b.kind === "local_hw" && cred && !cred.activated) out.push(t("composer.run.blockPending"));
  return out;
}

/** Кнопка «Запустить» для верхней панели редактора. */
export function RunButton({ onJob }: { onJob: (id: string) => void }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const ir = useComposer((s) => s.ir);
  const circuitId = useComposer((s) => s.circuitId);
  const st = useRunSettings();
  const { effectiveMethod, noiseAvailable } = useEffective();
  const hasExprErrors = useMemo(() => exprErrors(ir).size > 0, [ir]);
  const blockers = useRunBlockers();

  const run = async () => {
    st.set({ busy: true, error: null });
    try {
      const job = await api<Job>("/api/jobs", {
        method: "POST",
        json: {
          ir,
          backend_id: st.backendId,
          shots: st.shots,
          circuit_id: circuitId,
          idempotency_key: idempotencyKey(),
          options: {
            method: effectiveMethod,
            optimization_level: st.level === "" ? null : Number(st.level),
            seed_simulator: st.seed === "" ? null : Number(st.seed),
            seed_transpiler: st.seed === "" ? null : Number(st.seed),
            noise: noiseAvailable ? noiseSpec(st.noiseMode, st.noisePct) : null,
          },
        },
      });
      onJob(job.id);
    } catch (e) {
      const err = e as ApiError;
      useRunSettings.getState().set({ error: err });
      if (err.jobId) onJob(err.jobId);
    } finally {
      useRunSettings.getState().set({ busy: false });
      void qc.invalidateQueries({ queryKey: ["jobs"] });
      void qc.invalidateQueries({ queryKey: ["me"] });
    }
  };

  return (
    <button className="btn-primary min-w-32 justify-center" disabled={st.busy || hasExprErrors || ir.ops.length === 0 || blockers.length > 0} onClick={run} title={blockers[0] ?? (hasExprErrors ? t("composer.run.fixErrors") : undefined)}>
      <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden>
        <path d="M2.5 1.5v9l8-4.5z" fill="currentColor" />
      </svg>
      {st.busy ? t("composer.run.sending") : t("composer.run.run")}
    </button>
  );
}

// Цветная точка у реальных приборов: сразу видно, свободен ли прибор.
const STATUS_DOT: Record<string, string> = { online: "🟢", busy: "🟡", calibrating: "🟡", offline: "⚪", disabled: "⚪" };

/** Панель настроек запуска справа от сетки. */
export function RunPanel() {
  const { t, i18n } = useTranslation();
  const ir = useComposer((s) => s.ir);
  const st = useRunSettings();
  const { backends, methods, noiseAvailable, noiseSupported } = useEffective();
  useEffect(() => {
    if (!noiseSupported && st.noiseMode !== "off") st.set({ noiseMode: "off" });
  }, [noiseSupported, st.noiseMode]);
  const selected = backends?.find((b) => b.id === st.backendId);
  // Приборы SpinQ входят в общий пункт; конкретный прибор выбирается вторым списком.
  const pool = backends?.find((b) => b.id === (selected?.pool ?? selected?.id) && b.members?.length);
  const poolDevices = backends?.filter((b) => b.pool && b.pool === pool?.id) ?? [];
  const hasExprErrors = useMemo(() => exprErrors(ir).size > 0, [ir]);
  const pt = useProblemText();
  const blockers = useRunBlockers();
  // раскрыто сразу, если пользователь уже менял эти настройки
  const [advanced, setAdvanced] = useState(() => st.level !== "" || st.seed !== "");

  return (
    <section className="panel">
      <div className="panel-title">
        {t("composer.run.title")}
        <HelpButton topic="run" />
      </div>
      <div className="space-y-3 p-3 text-sm">
        <label className="block">
          <span className="field-label">{t("composer.run.backend")}</span>
          <select className="input mt-1 w-full" value={pool?.id ?? st.backendId} onChange={(e) => st.set({ backendId: e.target.value })}>
            <option value="auto">{t("composer.run.auto")}</option>
            {(["simulator", "local_hw", "remote_qpu"] as const).map((kind) => {
              const group = backends?.filter((b) => b.kind === kind && !b.pool) ?? [];
              if (group.length === 0) return null;
              return (
                <optgroup key={kind} label={t(`backends.group.${kind}`)}>
                  {group.map((b) => (
                    <option key={b.id} value={b.id} disabled={!b.allowed || b.status === "offline" || b.status === "disabled"}>
                      {b.kind === "local_hw" ? `${STATUS_DOT[b.status] ?? ""} ` : ""}
                      {b.display_name}, {b.n_qubits} q ·{" "}
                      {b.members ? t("backends.freeOf", { n: b.devices_free ?? 0, total: b.devices_total ?? 0 }) : t(`backends.status.${b.status}`)}
                      {b.queue_length ? `, ${t("backends.inQueue", { n: b.queue_length })}` : ""}
                    </option>
                  ))}
                </optgroup>
              );
            })}
          </select>
        </label>
        {pool && (
          <label className="block">
            <span className="field-label">{t("composer.run.device")}</span>
            <select className="input mt-1 w-full" value={st.backendId} onChange={(e) => st.set({ backendId: e.target.value })}>
              <option value={pool.id}>{t("composer.run.anyDevice")}</option>
              {poolDevices.map((b) => (
                <option key={b.id} value={b.id} disabled={b.status === "offline" || b.status === "disabled"}>
                  {STATUS_DOT[b.status] ?? ""} {b.display_name}, {t(`backends.status.${b.status}`)}
                  {b.queue_length ? `, ${t("backends.inQueue", { n: b.queue_length })}` : ""}
                </option>
              ))}
            </select>
          </label>
        )}
        {blockers.length > 0 && (
          <div role="alert" className="rounded-[var(--radius-control)] border border-amber-400/60 bg-amber-50 p-2 text-xs text-amber-900">
            {blockers.map((m) => (
              <p key={m}>⚠ {m}</p>
            ))}
          </div>
        )}
        {selected?.kind === "local_hw" && <SpinqLogin />}
        {!noiseSupported && (
          <div className="space-y-1">
            <label className="block">
              <span className="field-label">{t("composer.run.noise")}</span>
              <select className="input mt-1 w-full" aria-label={t("composer.run.noise")} value="off" disabled>
                <option value="off">{t("composer.run.noiseModes.off")}</option>
              </select>
            </label>
            <p className="text-xs text-muted">{t("composer.run.noiseUnsupported")}</p>
          </div>
        )}
        {noiseAvailable && (
          <div className="space-y-1">
            <label className="block">
              <span className="field-label">{t("composer.run.noise")}</span>
              <select className="input mt-1 w-full" aria-label={t("composer.run.noise")} value={st.noiseMode} onChange={(e) => st.set({ noiseMode: e.target.value as NoiseMode })}>
                {(["off", "nisq", "custom"] as const).map((m) => (
                  <option key={m} value={m}>
                    {t(`composer.run.noiseModes.${m}`)}
                  </option>
                ))}
              </select>
            </label>
            {st.noiseMode === "nisq" && (
              <p className="text-xs text-muted">
                {t("composer.run.noiseValues", {
                  p1: NISQ_PCT.p1.toLocaleString(i18n.language),
                  p2: NISQ_PCT.p2.toLocaleString(i18n.language),
                  readout: NISQ_PCT.readout.toLocaleString(i18n.language),
                })}
              </p>
            )}
            {st.noiseMode === "custom" && (
              <div className="grid grid-cols-3 gap-2">
                {(["p1", "p2", "readout"] as const).map((k) => (
                  <label key={k}>
                    <span className="field-label">{t(`composer.run.noiseFields.${k}`)}</span>
                    <input
                      className="input mt-1 w-full"
                      type="number"
                      min={0}
                      max={50}
                      step={0.1}
                      aria-label={t(`composer.run.noiseFields.${k}`)}
                      value={st.noisePct[k]}
                      onChange={(e) => st.set({ noisePct: { ...st.noisePct, [k]: Math.min(50, Math.max(0, Number(e.target.value))) } })}
                    />
                  </label>
                ))}
              </div>
            )}
          </div>
        )}
        <label className="block">
          <span className="field-label">{t("composer.run.shots")}</span>
          <input className="input mt-1 block w-32" type="number" min={1} value={st.shots} onChange={(e) => st.set({ shots: Number(e.target.value) })} />
        </label>
        {/* Редкие настройки — под раскрытием (layout.md › Visual hierarchy: progressive disclosure). */}
        <details className="group border-t border-line pt-2" open={advanced} onToggle={(e) => setAdvanced(e.currentTarget.open)}>
          <summary className="cursor-pointer list-none text-sm text-muted select-none hover:text-ink">
            <span className="mr-1 inline-block transition-transform group-open:rotate-90" aria-hidden>
              ›
            </span>
            {t("composer.run.advanced")}
          </summary>
          <div className="mt-2 space-y-3">
            {methods.length > 1 && (
              <label className="block">
                <span className="field-label">{t("composer.run.method")}</span>
                <select className="input mt-1 w-full" value={st.method} onChange={(e) => st.set({ method: e.target.value })}>
                  {methods.map((m) => (
                    <option key={m} value={m}>
                      {t(`composer.run.methods.${m}`)}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <div className="grid grid-cols-2 gap-2">
              <label>
                <span className="field-label">{t("composer.run.optLevel")}</span>
                <select className="input mt-1 w-full" value={st.level} onChange={(e) => st.set({ level: e.target.value })}>
                  <option value="">{t("composer.run.default")}</option>
                  {[0, 1, 2, 3].map((l) => (
                    <option key={l} value={l}>
                      {l}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                <span className="field-label">{t("composer.run.seed")}</span>
                <input className="input mt-1 w-full" type="number" min={0} placeholder={t("composer.run.seedAuto")} value={st.seed} onChange={(e) => st.set({ seed: e.target.value })} />
              </label>
            </div>
          </div>
        </details>
        {hasExprErrors && <p className="text-xs text-bad">{t("composer.run.fixErrors")}</p>}
        {st.error && <p className="rounded-[var(--radius-control)] bg-bad-soft p-2 text-xs text-bad">{pt(st.error)}</p>}
      </div>
    </section>
  );
}
