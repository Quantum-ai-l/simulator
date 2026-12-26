// Правая колонка: свойства выбранного гейта и параметры схемы (роли trainable / input / fixed, ТЗ §5.4).

import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { HelpButton } from "../../assistant/HelpButton";
import { useProblemText } from "../../i18n/useProblemText";
import { evaluate } from "../expr";
import { GATE_BY_NAME } from "../gates";
import { nQubits, type Op, type ParamRole } from "../ir";
import { blockBounds, blockOps, INIT_MAX_QUBITS, initAmplitudes, unusedParams } from "../layout";
import { exprErrors, useComposer } from "../store";

const PARAM_SYMBOLS = ["θ", "φ", "λ"];
const ROLES: ParamRole[] = ["trainable", "input", "fixed"];

function ExprInput({ opId, index, value, readOnly, label }: { opId: string; index: number; value: string; readOnly: boolean; label?: string }) {
  const { t } = useTranslation();
  const pt = useProblemText();
  const ir = useComposer((s) => s.ir);
  const setParamExpr = useComposer((s) => s.setParamExpr);
  const [text, setText] = useState(value);
  useEffect(() => setText(value), [value, opId]);
  const error = exprErrors(ir).get(`${opId}:${index}`);
  const preview = useMemo(() => {
    try {
      const env = Object.fromEntries(ir.parameters.filter((p) => p.value !== null).map((p) => [p.name, p.value as number]));
      return evaluate(value, env).toFixed(4);
    } catch {
      return null;
    }
  }, [ir.parameters, value]);
  const commit = () => text !== value && setParamExpr(opId, index, text);
  return (
    <div>
      <div className="flex items-center gap-2">
        <span className={`${label ? "w-14 font-mono text-xs" : "w-4 text-sm"} text-muted`}>{label ?? PARAM_SYMBOLS[index]}</span>
        <input
          className={`input flex-1 font-mono ${error ? "border-bad" : ""}`}
          value={text}
          disabled={readOnly}
          onChange={(e) => setText(e.target.value)}
          onBlur={commit}
          onKeyDown={(e) => e.key === "Enter" && commit()}
          aria-invalid={!!error}
        />
      </div>
      <div className={`mt-0.5 ${label ? "pl-16" : "pl-6"} text-xs ${error ? "text-bad" : "text-muted"}`}>
        {error ? pt(error) : preview !== null ? `= ${preview}` : t("composer.props.needValues")}
      </div>
    </div>
  );
}

function WireSelect({ value, n, onChange, disabled }: { value: number; n: number; onChange: (w: number) => void; disabled: boolean }) {
  return (
    <select className="input py-0.5" value={value} disabled={disabled} onChange={(e) => onChange(Number(e.target.value))}>
      {Array.from({ length: n }, (_, w) => (
        <option key={w} value={w}>
          q[{w}]
        </option>
      ))}
    </select>
  );
}

/** Initialize: число проводов, амплитуды в порядке Qiskit (|q_{k-1} … q_0⟩), нормировка. */
function InitEditor({ op, n, readOnly }: { op: Op; n: number; readOnly: boolean }) {
  const { t } = useTranslation();
  const pt = useProblemText();
  const ir = useComposer((s) => s.ir);
  const setInitWidth = useComposer((s) => s.setInitWidth);
  const normalizeInit = useComposer((s) => s.normalizeInit);
  const k = op.targets.length;
  const lo = Math.min(...op.targets);
  const amps = initAmplitudes(op);
  const sum = amps ? amps.reduce((s, a) => s + a * a, 0) : null;
  const error = exprErrors(ir).get(`${op.id}:init`);
  return (
    <div className="space-y-2" data-testid="init-editor">
      <div className="grid grid-cols-[auto_1fr] items-center gap-x-3 gap-y-1.5">
        <span className="text-muted">{t("composer.init.width")}</span>
        <select className="input py-0.5" value={k} disabled={readOnly} onChange={(e) => setInitWidth(op.id, Number(e.target.value))}>
          {Array.from({ length: Math.min(INIT_MAX_QUBITS, n) }, (_, i) => i + 1).map((w) => (
            <option key={w} value={w}>
              {w}
            </option>
          ))}
        </select>
        <span className="text-muted">{t("composer.init.wires")}</span>
        <span className="font-mono">{k === 1 ? `q[${lo}]` : `q[${lo}]…q[${lo + k - 1}]`}</span>
      </div>
      <div className="space-y-1.5">
        {op.params.map((p, i) => (
          <ExprInput key={`${k}:${i}`} opId={op.id} index={i} value={p.expr} readOnly={readOnly} label={`|${i.toString(2).padStart(k, "0")}⟩`} />
        ))}
      </div>
      <div className={`text-xs ${error ? "text-bad" : "text-muted"}`}>
        {sum !== null && <div>{t("composer.init.sum", { sum: Number(sum.toPrecision(6)) })}</div>}
        {error && <div>{pt(error)}</div>}
      </div>
      {!readOnly && error?.code === "INIT_NORM" && (
        <button className="btn" onClick={() => normalizeInit(op.id)}>
          {t("composer.init.normalize")}
        </button>
      )}
      <p className="text-xs text-muted">{t("composer.init.help")}</p>
    </div>
  );
}

/** Свёрнутый шаблон: что внутри, где стоит, развернуть или удалить целиком. */
function BlockPanel({ id, readOnly }: { id: string; readOnly: boolean }) {
  const { t } = useTranslation();
  const ir = useComposer((s) => s.ir);
  const setBlockCollapsed = useComposer((s) => s.setBlockCollapsed);
  const removeBlock = useComposer((s) => s.removeBlock);
  const block = ir.templates.find((b) => b.id === id);
  const b = blockBounds(ir, id);
  if (!block || !b) return null;
  const gates = blockOps(ir, id).filter((op) => op.gate !== "barrier").length;
  return (
    <div className="space-y-3 p-3 text-sm" data-testid="block-panel">
      <div className="flex items-baseline justify-between">
        <span className="text-base font-semibold">{block.label}</span>
        <span className="text-xs text-muted">{t("composer.block.title")}</span>
      </div>
      <div className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1">
        <span className="text-muted">{t("composer.init.wires")}</span>
        <span className="font-mono">{b.lo === b.hi ? `q[${b.lo}]` : `q[${b.lo}]…q[${b.hi}]`}</span>
        <span className="text-muted">{t("composer.block.columns")}</span>
        <span className="font-mono">{b.c0 === b.c1 ? b.c0 : `${b.c0}–${b.c1}`}</span>
        <span className="text-muted">{t("composer.block.gates")}</span>
        <span>{gates}</span>
      </div>
      {!readOnly && (
        <div className="flex flex-wrap gap-2">
          <button className="btn" onClick={() => setBlockCollapsed(id, !block.collapsed)}>
            {block.collapsed ? t("composer.block.expand") : t("composer.block.collapse")}
          </button>
          <button className="btn text-bad" onClick={() => removeBlock(id)}>
            {t("composer.block.delete")}
          </button>
        </div>
      )}
      <p className="text-xs text-muted">{t("composer.block.help")}</p>
    </div>
  );
}

export function Properties({ readOnly }: { readOnly: boolean }) {
  const { t } = useTranslation();
  const ir = useComposer((s) => s.ir);
  const selectedOpId = useComposer((s) => s.selectedOpId);
  const setWire = useComposer((s) => s.setWire);
  const removeOp = useComposer((s) => s.removeOp);
  const op = ir.ops.find((o) => o.id === selectedOpId);
  const selectedBlockId = useComposer((s) => s.selectedBlockId);
  const setBlockCollapsed = useComposer((s) => s.setBlockCollapsed);
  const n = nQubits(ir);
  const parent = op?.group ? ir.templates.find((b) => b.id === op.group) : undefined;

  return (
    <section className="panel">
      <div className="panel-title">
        {t("composer.props.title")}
        <HelpButton topic="props" />
      </div>
      {selectedBlockId ? (
        <BlockPanel id={selectedBlockId} readOnly={readOnly} />
      ) : !op ? (
        <p className="p-3 text-sm text-muted">{t("composer.props.none")}</p>
      ) : (
        <div className="space-y-3 p-3 text-sm">
          <div className="flex items-baseline justify-between">
            <span className="text-base font-semibold">{GATE_BY_NAME[op.gate].label}</span>
            <span className="text-xs text-muted">{t("composer.props.column", { column: op.column })}</span>
          </div>
          {parent && (
            <div className="flex items-center justify-between gap-2 rounded-[var(--radius-control)] bg-sunken px-2 py-1.5 text-xs">
              <span>{t("composer.block.partOf", { label: parent.label })}</span>
              {!readOnly && (
                <button className="text-accent-ink hover:underline" onClick={() => setBlockCollapsed(parent.id, true)}>
                  {t("composer.block.collapse")}
                </button>
              )}
            </div>
          )}
          {op.gate === "initialize" && <InitEditor op={op} n={n} readOnly={readOnly} />}
          {op.gate !== "barrier" && op.gate !== "initialize" && (
            <div className="grid grid-cols-[auto_1fr] items-center gap-x-3 gap-y-1.5">
              {op.controls.map((w, i) => (
                <div key={`c${i}`} className="contents">
                  <span className="text-muted">{t("composer.props.control")}</span>
                  <WireSelect value={w} n={n} disabled={readOnly} onChange={(v) => setWire(op.id, "controls", i, v)} />
                </div>
              ))}
              {op.targets.map((w, i) => (
                <div key={`t${i}`} className="contents">
                  <span className="text-muted">{t("composer.props.target")}</span>
                  <WireSelect value={w} n={n} disabled={readOnly} onChange={(v) => setWire(op.id, "targets", i, v)} />
                </div>
              ))}
              {op.gate === "measure" && (
                <>
                  <span className="text-muted">{t("composer.props.clbit")}</span>
                  <span className="font-mono">c[{op.clbits[0]}]</span>
                </>
              )}
            </div>
          )}
          {op.params.length > 0 && op.gate !== "initialize" && (
            <div className="space-y-2">
              {op.params.map((p, i) => (
                <ExprInput key={i} opId={op.id} index={i} value={p.expr} readOnly={readOnly} />
              ))}
              <p className="text-xs text-muted">{t("composer.props.paramHelp")}</p>
            </div>
          )}
          {!readOnly && (
            <button className="btn text-bad" onClick={() => removeOp(op.id)}>
              {t("composer.props.delete")}
            </button>
          )}
        </div>
      )}
    </section>
  );
}

export function Parameters({ readOnly }: { readOnly: boolean }) {
  const { t } = useTranslation();
  const ir = useComposer((s) => s.ir);
  const addParam = useComposer((s) => s.addParam);
  const updateParam = useComposer((s) => s.updateParam);
  const removeParam = useComposer((s) => s.removeParam);
  const [name, setName] = useState("");
  const [role, setRole] = useState<ParamRole>("trainable");
  const unused = useMemo(() => new Set(unusedParams(ir)), [ir]);

  return (
    <section className="panel">
      <div className="panel-title">
        {t("composer.params.title")}
        <HelpButton topic="params" />
      </div>
      <div className="max-h-72 overflow-y-auto">
        {ir.parameters.length === 0 && <p className="p-3 text-sm text-muted">{t("composer.params.empty")}</p>}
        {ir.parameters.map((p) => (
          <div key={p.name} className="flex items-center gap-2 border-b border-line px-3 py-1.5 text-sm last:border-b-0">
            <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: `var(--role-${p.role})` }} />
            <span className="w-16 shrink-0 truncate font-mono" title={p.name}>
              {p.name}
            </span>
            <select
              className="input min-w-0 flex-1 py-0.5 text-xs"
              value={p.role}
              disabled={readOnly}
              onChange={(e) => updateParam(p.name, { role: e.target.value as ParamRole })}
            >
              {ROLES.map((r) => (
                <option key={r} value={r}>
                  {t(`composer.params.roles.${r}`)}
                </option>
              ))}
            </select>
            <input
              className="input w-20 shrink-0 py-0.5 font-mono text-xs"
              type="number"
              step="any"
              disabled={readOnly}
              value={p.value ?? ""}
              onChange={(e) => updateParam(p.name, { value: e.target.value === "" ? null : Number(e.target.value) })}
            />
            {!readOnly && unused.has(p.name) && (
              <button className="text-xs text-muted hover:text-bad" title={t("composer.params.remove")} onClick={() => removeParam(p.name)}>
                ✕
              </button>
            )}
          </div>
        ))}
      </div>
      {!readOnly && (
        <form
          className="flex items-center gap-1.5 border-t border-line p-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (!name.trim()) return;
            addParam(name.trim(), role, role === "input" ? 0 : 0.1);
            setName("");
          }}
        >
          <input className="input w-20 min-w-0 font-mono text-xs" placeholder={t("composer.params.name")} value={name} onChange={(e) => setName(e.target.value)} />
          <select className="input min-w-0 flex-1 py-0.5 text-xs" value={role} onChange={(e) => setRole(e.target.value as ParamRole)}>
            {ROLES.map((r) => (
              <option key={r} value={r}>
                {t(`composer.params.roles.${r}`)}
              </option>
            ))}
          </select>
          <button className="btn" type="submit">
            {t("composer.params.add")}
          </button>
        </form>
      )}
    </section>
  );
}
