import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";
import { api } from "../../api/client";
import { Menu, type MenuSection } from "../../Menu";
import { useCircuits } from "../../api/hooks";
import { toProblem } from "../errors";
import { EXAMPLES } from "../examples";
import { exportPng, exportSvg } from "../exportImage";
import { COMPOSER_MAX_QUBITS, type CircuitIR, emptyCircuit, nQubits } from "../ir";
import { useComposer } from "../store";
import { BuildPanel, SharePanel } from "./ShareBuild";
import { ImportPanel } from "./ImportPanel";
import { RunButton } from "./RunPanel";

type Pending = { label: string; run: () => void } | null;

export function Toolbar({ readOnly, onJob }: { readOnly: boolean; onJob: (id: string) => void }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const s = useComposer();
  const { data: circuits } = useCircuits();
  const [repeat, setRepeat] = useState(1);
  const [saving, setSaving] = useState(false);
  const [pending, setPending] = useState<Pending>(null);
  const [showImport, setShowImport] = useState(false);
  const [panel, setPanel] = useState<"build" | "share" | null>(null);
  const n = nQubits(s.ir);

  // Не теряем несохранённую работу молча: при изменениях — подтверждение в строке, без модальных окон.
  const guard = (label: string, action: () => void) => (s.dirty ? setPending({ label, run: action }) : action());

  const save = async () => {
    setSaving(true);
    try {
      const body = { name: s.name.trim() || t("composer.untitled"), ir: s.ir };
      const saved = s.circuitId
        ? await api<{ id: number }>(`/api/circuits/${s.circuitId}`, {
            method: "PUT",
            json: body,
          })
        : await api<{ id: number }>("/api/circuits", {
            method: "POST",
            json: body,
          });
      s.setMeta({ id: saved.id, name: body.name, dirty: false });
      navigate(`/composer/${saved.id}`, { replace: true });
      void qc.invalidateQueries({ queryKey: ["circuits"] });
    } catch (e) {
      useComposer.setState({ error: toProblem(e) });
    } finally {
      setSaving(false);
    }
  };

  const open = (id: number) =>
    guard(t("composer.open"), async () => {
      const c = await api<{ id: number; name: string; ir: CircuitIR }>(`/api/circuits/${id}`);
      s.load(c.ir, { id: c.id, name: c.name });
      navigate(`/composer/${c.id}`);
    });

  const exportAs = (kind: "svg" | "png") => {
    const svg = document.querySelector<SVGSVGElement>('[data-testid="circuit-grid"]');
    if (!svg) return;
    s.select(null); // рамка выделения не нужна на картинке
    requestAnimationFrame(() => (kind === "svg" ? exportSvg(svg, s.name) : void exportPng(svg, s.name)));
  };

  const fileMenu: MenuSection[] = [
    {
      items: [
        {
          label: t("composer.new"),
          onSelect: () =>
            guard(t("composer.new"), () => {
              s.load(emptyCircuit(3));
              navigate("/composer");
            }),
        },
        { label: t("composer.import.menu"), onSelect: () => setShowImport(true) },
        { label: t("build.menu"), onSelect: () => setPanel("build") },
        { label: t("share.menu"), onSelect: () => setPanel("share") },
      ],
    },
    {
      items: [
        { label: t("composer.export.svg"), onSelect: () => exportAs("svg") },
        { label: t("composer.export.png"), onSelect: () => exportAs("png") },
      ],
    },
  ];

  const openMenu: MenuSection[] = [
    ...(readOnly
      ? []
      : [
          {
            title: t("composer.examplesTitle"),
            items: EXAMPLES.map((ex) => ({
              label: t(`examples.${ex.id}`),
              onSelect: () => guard(t("composer.examples"), () => s.load(ex.build(), { id: null, name: t(`examples.${ex.id}`) })),
            })),
          },
        ]),
    {
      title: t("composer.myCircuits"),
      empty: t("composer.noCircuits"),
      items: (circuits ?? []).map((c) => ({ label: `${c.name}, ${c.n_qubits} q, v${c.version}`, onSelect: () => open(c.id) })),
    },
  ];

  const sep = <span className="mx-1 hidden h-6 w-px bg-line sm:block" />;
  const icon = (d: string) => (
    <svg
      width="14"
      height="14"
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
    >
      <path d={d} />
    </svg>
  );

  return (
    <div className="space-y-2">
      <div className="panel flex flex-wrap items-center gap-x-3 gap-y-2 px-3 py-2">
        <div className="flex min-w-0 items-center gap-2">
          <input
            className="h-8 w-52 min-w-0 rounded-[var(--radius-control)] border border-transparent bg-transparent px-2 text-base font-semibold text-ink outline-none hover:border-line focus:border-accent"
            placeholder={t("composer.untitled")}
            aria-label={t("composer.nameLabel")}
            value={s.name}
            disabled={readOnly}
            onChange={(e) => s.setMeta({ name: e.target.value, dirty: true })}
          />
          <span className={`hidden whitespace-nowrap text-xs md:inline ${s.dirty ? "text-warn" : "text-muted"}`}>
            {s.dirty ? t("composer.unsavedShort") : s.circuitId ? t("composer.savedState") : ""}
          </span>
        </div>
        {/* Три группы, как в toolbars.md › Item groupings: документ слева, правка в центре, главное действие справа. */}
        <div className="flex flex-wrap items-center gap-2">
          {!readOnly && (
            <button className="btn font-medium" disabled={saving} onClick={save}>
              {saving ? t("composer.saving") : t("composer.save")}
            </button>
          )}
          {!readOnly && <Menu label={t("composer.fileMenu")} sections={fileMenu} />}
          <Menu label={t("composer.openMenu")} sections={openMenu} />
          {!readOnly && <button type="button" className="btn whitespace-nowrap" onClick={() => setPanel(panel === "build" ? null : "build")} aria-pressed={panel === "build"}>{t("build.button")}</button>}
        </div>
        {!readOnly && (
          <>
            <div className="flex flex-1 items-center justify-center gap-2">
              <div className="btn-group">
                <button disabled={!s.past.length} onClick={s.undo} title={`${t("composer.undo")} (Ctrl+Z)`} aria-label={t("composer.undo")}>
                  {icon("M5.5 3.5 2.5 6.5l3 3M2.5 6.5h7a4 4 0 0 1 0 8h-2")}
                </button>
                <button disabled={!s.future.length} onClick={s.redo} title={`${t("composer.redo")} (Ctrl+Shift+Z)`} aria-label={t("composer.redo")}>
                  {icon("M10.5 3.5l3 3-3 3M13.5 6.5h-7a4 4 0 0 0 0 8h2")}
                </button>
                <button onClick={s.compact} title={t("composer.compactHint")}>
                  {t("composer.compact")}
                </button>
              </div>
              {sep}
              <span className="text-sm text-muted">{t("composer.qubits")}</span>
              <div className="btn-group">
                <button disabled={n <= 1} onClick={() => s.setQubits(n - 1)} aria-label="−">
                  −
                </button>
                <span className="flex h-8 w-8 items-center justify-center border-r border-line font-mono text-sm">{n}</span>
                <button disabled={n >= COMPOSER_MAX_QUBITS} onClick={() => s.setQubits(n + 1)} aria-label="+">
                  +
                </button>
              </div>
            </div>
          </>
        )}
        <div className="ml-auto">
          <RunButton onJob={onJob} />
        </div>
      </div>
      {s.columns && (
        <div className="flex flex-wrap items-center gap-2 rounded-[var(--radius-control)] border border-accent/40 bg-accent-soft px-3 py-1.5 text-sm">
          <span className="text-accent-ink">
            {t("composer.columnsSelected", {
              from: Math.min(s.columns.from, s.columns.to),
              to: Math.max(s.columns.from, s.columns.to),
            })}
          </span>
          <span className="text-muted">×</span>
          <input
            className="input w-16"
            type="number"
            min={1}
            max={20}
            aria-label={t("composer.repeatTimes")}
            value={repeat}
            disabled={readOnly}
            onChange={(e) => setRepeat(Math.max(1, Number(e.target.value)))}
          />
          <button className="btn" disabled={readOnly} onClick={() => s.repeatLayer(repeat)}>
            {t("composer.repeatLayer")}
          </button>
          <button className="btn-ghost ml-auto text-muted" onClick={() => s.setColumns(null)} aria-label={t("common.close")}>
            ✕
          </button>
        </div>
      )}
      {pending && (
        <div className="flex items-center gap-2 rounded-[var(--radius-control)] bg-warn/10 px-3 py-1.5 text-sm text-warn">
          {t("composer.unsavedWarning")}
          <button
            className="btn"
            onClick={() => {
              pending.run();
              setPending(null);
            }}
          >
            {pending.label}
          </button>
          <button className="btn" onClick={() => setPending(null)}>
            {t("common.cancel")}
          </button>
        </div>
      )}
      {panel === "build" && (
        <BuildPanel onClose={() => setPanel(null)} onBuilt={(ir, name) => guard(t("build.title"), () => { s.load(ir, { id: null, name }); setPanel(null); navigate("/composer"); })} />
      )}
      {panel === "share" && <SharePanel circuitId={s.circuitId} onClose={() => setPanel(null)} />}
      {showImport && (
        <ImportPanel
          onClose={() => setShowImport(false)}
          onImported={(ir) =>
            guard(t("composer.import.button"), () => {
              s.load(ir, { id: null, name: t("composer.import.defaultName") });
              setShowImport(false);
              navigate("/composer");
            })
          }
        />
      )}
    </div>
  );
}
