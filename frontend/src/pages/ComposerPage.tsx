import {
  DndContext,
  type DragEndEvent,
  type DragMoveEvent,
  DragOverlay,
  type DragStartEvent,
  KeyboardSensor,
  type KeyboardCoordinateGetter,
  PointerSensor,
  useSensor,
  useSensors,
} from "@dnd-kit/core";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useParams, useSearchParams } from "react-router-dom";
import { EXAMPLES } from "../composer/examples";
import { api } from "../api/client";
import { useJob } from "../api/hooks";
import { TERMINAL } from "../api/types";
import { HelpButton } from "../assistant/HelpButton";
import { useAssistant } from "../assistant/store";
import { CODE_TABS, CodeView } from "../composer/components/CodeTabs";
import { type Cell, CH, CW, cellAt, Grid } from "../composer/components/Grid";
import { Parameters, Properties } from "../composer/components/Inspector";
import { Palette } from "../composer/components/Palette";
import { RunPanel } from "../composer/components/RunPanel";
import { StatePreview } from "../composer/components/StatePreview";
import { Toolbar } from "../composer/components/Toolbar";
import { toProblem } from "../composer/errors";
import { GATE_BY_NAME } from "../composer/gates";
import { type CircuitIR, COMPOSER_MAX_OPS, nQubits } from "../composer/ir";
import { blockBounds, spanOf } from "../composer/layout";
import { useComposer } from "../composer/store";
import { TEMPLATES } from "../composer/templates";
import { useProblemText } from "../i18n/useProblemText";
import { ResultView } from "../results/ResultView";

type DragData =
  | { type: "palette"; kind: "gate" | "template"; name: string }
  | { type: "op"; opId: string }
  | { type: "control"; opId: string; index: number }
  | { type: "block"; blockId: string };

// Клавиатурное перетаскивание шагает ровно на клетку сетки (ТЗ §5.3, правило 11).
const gridSteps: KeyboardCoordinateGetter = (event, { currentCoordinates: c }) => {
  const d: Record<string, [number, number]> = { ArrowRight: [CW, 0], ArrowLeft: [-CW, 0], ArrowDown: [0, CH], ArrowUp: [0, -CH] };
  const step = d[event.code];
  if (!step) return undefined;
  event.preventDefault();
  return { x: c.x + step[0], y: c.y + step[1] };
};

function useNarrow(limit = 1024): boolean {
  const [narrow, setNarrow] = useState(() => window.innerWidth < limit);
  useEffect(() => {
    const on = () => setNarrow(window.innerWidth < limit);
    window.addEventListener("resize", on);
    return () => window.removeEventListener("resize", on);
  }, [limit]);
  return narrow;
}

export function ComposerPage() {
  const { t } = useTranslation();
  const pt = useProblemText();
  const { id } = useParams();
  const s = useComposer();
  const n = nQubits(s.ir);
  // На телефоне и планшете редактор тоже правит схему: гейт выбирается касанием в палитре (нижняя шторка),
  // ставится касанием клетки; перетаскивание — долгим нажатием, чтобы обычный свайп прокручивал сетку.
  const touch = useNarrow();
  const readOnly = false;
  const [sheet, setSheet] = useState(false);
  const gridRef = useRef<SVGSVGElement>(null);
  const resultRef = useRef<HTMLElement>(null);
  // курсор выполнения: пока задача идёт, и не меньше одного прохода — симулятор успевает за доли секунды
  const [sweepFrom, setSweepFrom] = useState(0);
  const [, setTick] = useState(0);
  const pointer = useRef<{ x: number; y: number } | null>(null);
  const grab = useRef({ offset: 0, byPointer: true });
  const [hover, setHover] = useState<Cell | null>(null);
  const [hoverSpan, setHoverSpan] = useState(1);
  const [overlay, setOverlay] = useState<string | null>(null);
  const [jobId, setJobId] = useState<string | null>(null);
  const [tab, setTab] = useState<"result" | (typeof CODE_TABS)[number]["id"]>("result");

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: touch ? { delay: 250, tolerance: 8 } : { distance: 4 } }),
    useSensor(KeyboardSensor, { coordinateGetter: gridSteps }),
  );

  // Открытие сохранённой схемы по ссылке /composer/:id
  useEffect(() => {
    if (!id || Number(id) === useComposer.getState().circuitId) return;
    api<{ id: number; name: string; ir: CircuitIR }>(`/api/circuits/${id}`)
      .then((c) => useComposer.getState().load(c.ir, { id: c.id, name: c.name }))
      .catch((e: unknown) => useComposer.setState({ error: toProblem(e) }));
  }, [id]);

  useEffect(() => {
    if (touch && s.armed) setSheet(false);
  }, [touch, s.armed]);

  // Открытие примера из Quantum Toolbox по ссылке /composer?example=bell (параметр сразу убираем из адреса)
  const [search, setSearch] = useSearchParams();
  useEffect(() => {
    const exId = search.get("example");
    const ex = exId ? EXAMPLES.find((e) => e.id === exId) : undefined;
    if (!ex) return;
    useComposer.getState().load(ex.build(), { id: null, name: t(`examples.${ex.id}`) });
    setSearch({}, { replace: true });
  }, [search, setSearch, t]);

  useEffect(() => {
    const move = (e: PointerEvent) => (pointer.current = { x: e.clientX, y: e.clientY });
    const keys = (e: KeyboardEvent) => {
      const typing = e.target instanceof HTMLElement && ["INPUT", "SELECT", "TEXTAREA"].includes(e.target.tagName);
      if (typing || readOnly) return;
      const st = useComposer.getState();
      const mod = e.ctrlKey || e.metaKey;
      if (mod && e.code === "KeyZ") {
        e.preventDefault();
        if (e.shiftKey) st.redo();
        else st.undo();
      } else if (mod && e.code === "KeyY") {
        e.preventDefault();
        st.redo();
      } else if ((e.key === "Delete" || e.key === "Backspace") && (st.selectedOpId || st.selectedBlockId)) {
        e.preventDefault();
        if (st.selectedOpId) st.removeOp(st.selectedOpId);
        else st.removeBlock(st.selectedBlockId!);
      } else if (e.key === "Escape") {
        st.arm(null);
        st.select(null);
        st.setColumns(null);
      }
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("keydown", keys);
    return () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("keydown", keys);
    };
  }, [readOnly]);

  useEffect(() => {
    if (!s.error) return;
    const timer = setTimeout(() => s.clearError(), 6000);
    return () => clearTimeout(timer);
  }, [s.error, s]);

  /** Где сейчас «точка броска»: под курсором, а при клавиатурном перетаскивании — центр перетаскиваемого. */
  const dropCell = (e: DragMoveEvent | DragEndEvent): Cell | null => {
    if (grab.current.byPointer && pointer.current) return cellAt(gridRef.current, pointer.current.x, pointer.current.y, n);
    const r = e.active.rect.current.translated;
    return r ? cellAt(gridRef.current, r.left + r.width / 2, r.top + r.height / 2, n) : null;
  };

  const spanFor = (data: DragData, cell: Cell): { top: number; len: number } => {
    if (data.type === "control") return { top: cell.wire, len: 1 };
    if (data.type === "block") {
      const b = blockBounds(s.ir, data.blockId);
      return b ? { top: cell.wire - grab.current.offset, len: b.hi - b.lo + 1 } : { top: cell.wire, len: 1 };
    }
    if (data.type === "palette") {
      if (data.kind === "template") return { top: cell.wire, len: n - cell.wire };
      const spec = GATE_BY_NAME[data.name];
      const len = spec.kind === "barrier" ? n : (spec.nTargets ?? 1) + spec.nControls;
      return { top: spec.kind === "barrier" ? 0 : Math.max(0, Math.min(cell.wire, n - len)), len };
    }
    const op = s.ir.ops.find((o) => o.id === data.opId);
    if (!op) return { top: cell.wire, len: 1 };
    const [lo, hi] = spanOf(op);
    return { top: cell.wire - grab.current.offset, len: hi - lo + 1 };
  };

  const onDragStart = (e: DragStartEvent) => {
    const data = e.active.data.current as DragData;
    const ev = e.activatorEvent as PointerEvent | KeyboardEvent;
    const byPointer = "clientX" in ev;
    let offset = 0;
    if (data.type === "op") {
      const op = s.ir.ops.find((o) => o.id === data.opId)!;
      const [lo, hi] = spanOf(op);
      const at = byPointer ? cellAt(gridRef.current, (ev as PointerEvent).clientX, (ev as PointerEvent).clientY, n) : null;
      offset = at ? Math.min(Math.max(at.wire, lo), hi) - lo : Math.floor((hi - lo) / 2);
      s.select(op.id);
    } else if (data.type === "block") {
      const b = blockBounds(s.ir, data.blockId)!;
      const at = byPointer ? cellAt(gridRef.current, (ev as PointerEvent).clientX, (ev as PointerEvent).clientY, n) : null;
      offset = at ? Math.min(Math.max(at.wire, b.lo), b.hi) - b.lo : Math.floor((b.hi - b.lo) / 2);
      s.selectBlock(data.blockId);
    }
    grab.current = { offset, byPointer };
    setOverlay(
      data.type === "control"
        ? "•"
        : data.type === "op"
          ? GATE_BY_NAME[s.ir.ops.find((o) => o.id === data.opId)!.gate].label
          : data.type === "block"
            ? (s.ir.templates.find((b) => b.id === data.blockId)?.label ?? "")
            : data.kind === "gate"
            ? GATE_BY_NAME[data.name].label
            : TEMPLATES.find((x) => x.name === data.name)!.label,
    );
  };

  const onDragMove = (e: DragMoveEvent) => {
    const cell = dropCell(e);
    if (!cell) return setHover(null);
    const { top, len } = spanFor(e.active.data.current as DragData, cell);
    setHover({ wire: Math.max(0, top), column: cell.column });
    setHoverSpan(len);
  };

  const onDragEnd = (e: DragEndEvent) => {
    const data = e.active.data.current as DragData;
    const cell = dropCell(e);
    setHover(null);
    setOverlay(null);
    if (data.type === "palette") {
      if (!cell) return;
      if (data.kind === "gate") s.addGate(data.name, cell.wire, cell.column);
      else s.addTemplate(data.name, cell.wire, cell.column);
    } else if (data.type === "op") {
      const op = s.ir.ops.find((o) => o.id === data.opId);
      if (!op) return;
      if (!cell) return s.removeOp(op.id); // вынесли за пределы сетки — удалить
      const [lo] = spanOf(op);
      s.moveOp(op.id, cell.wire - grab.current.offset - lo, cell.column);
    } else if (data.type === "block") {
      const b = blockBounds(s.ir, data.blockId);
      if (!b) return;
      if (!cell) return s.removeBlock(data.blockId); // вынесли за сетку — удалить блок целиком
      s.moveBlock(data.blockId, cell.wire - grab.current.offset - b.lo, cell.column);
    } else if (cell) {
      s.setWire(data.opId, "controls", data.index, cell.wire);
    }
  };

  const onCellClick = (cell: Cell) => {
    if (readOnly) return;
    if (s.armed?.kind === "gate") s.addGate(s.armed.name, cell.wire, cell.column);
    else if (s.armed?.kind === "template") s.addTemplate(s.armed.name, cell.wire, cell.column);
    else {
      s.select(null);
      s.setColumns(null);
    }
  };

  const onColumnClick = (column: number, shift: boolean) => {
    const cur = s.columns;
    if (shift && cur) s.setColumns({ from: cur.from, to: column });
    else s.setColumns(cur && cur.from === column && cur.to === column ? null : { from: column, to: column });
  };

  const showJob = (jid: string) => {
    setJobId(jid);
    setTab("result");
    setSweepFrom(performance.now());
    useAssistant.getState().setJobId(jid); // помощник сможет разобрать именно этот результат
  };

  const { data: job } = useJob(jobId);
  const sweeping = !!sweepFrom && (!job || !TERMINAL.includes(job.status) || performance.now() - sweepFrom < 1200);
  // Результат под сеткой часто ниже края экрана: когда курсор закончил, показываем его.
  const wasSweeping = useRef(false);
  useEffect(() => {
    if (wasSweeping.current && !sweeping) {
      const smooth = !window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      resultRef.current?.scrollIntoView({ behavior: smooth ? "smooth" : "auto", block: "start" });
    }
    wasSweeping.current = sweeping;
  }, [sweeping]);
  useEffect(() => {
    if (!sweeping) return;
    const id = window.setTimeout(() => setTick((x) => x + 1), 250); // перепроверить, не пора ли убрать курсор
    return () => window.clearTimeout(id);
  });

  return (
    <div className="space-y-3 p-3">
      <Toolbar readOnly={readOnly} onJob={showJob} />
      {touch && <p className="rounded-[var(--radius-control)] bg-accent-soft px-3 py-2 text-sm text-accent-ink">{t("composerx.touchHint")}</p>}
      {s.error && (
        <div className="flex items-center justify-between rounded-[var(--radius-control)] bg-bad-soft px-3 py-2 text-sm text-bad" role="alert">
          {pt(s.error)}
          <button onClick={s.clearError} aria-label={t("common.close")}>
            ✕
          </button>
        </div>
      )}

      <div className="flex flex-col gap-3 lg:flex-row lg:items-stretch">
        <DndContext sensors={readOnly ? [] : sensors} onDragStart={onDragStart} onDragMove={onDragMove} onDragEnd={onDragEnd} onDragCancel={() => (setHover(null), setOverlay(null))}>
          {!touch && <Palette readOnly={readOnly} />}
          {touch && sheet && (
            <div className="fixed inset-0 z-40" role="dialog" aria-modal="true" aria-label={t("composerx.paletteSheet")}>
              <button type="button" className="absolute inset-0 bg-black/30" aria-label={t("common.close")} onClick={() => setSheet(false)} />
              <div className="absolute inset-x-0 bottom-0 max-h-[72vh] overflow-y-auto rounded-none bg-panel p-3 shadow-[var(--shadow-pop)]">
                <div className="mx-auto mb-2 h-1 w-10 rounded-full bg-line" aria-hidden />
                <Palette readOnly={readOnly} />
              </div>
            </div>
          )}
          <main className="panel flex min-w-0 flex-1 flex-col">
            <div className="min-h-64 flex-1 overflow-auto p-2">
              <Grid ref={gridRef} readOnly={readOnly} hover={hover} hoverSpan={hoverSpan} onCellClick={onCellClick} onColumnClick={onColumnClick} running={sweeping} />
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line px-3 py-1.5 text-xs text-muted">
              <span>
                {s.armed
                  ? t("composer.armedHint", { name: s.armed.kind === "gate" ? GATE_BY_NAME[s.armed.name].label : TEMPLATES.find((x) => x.name === s.armed!.name)?.label })
                  : `${t("composer.dropHint")} ${t("composer.selectColumnsHint")}.`}
              </span>
              <span>{t("composer.limits", { ops: s.ir.ops.length, max: COMPOSER_MAX_OPS })}</span>
            </div>
          </main>
          <DragOverlay dropAnimation={null}>
            {overlay && (
              <div className="pointer-events-none flex h-9 min-w-9 items-center justify-center rounded-[var(--radius-control)] border border-accent bg-panel px-2 text-xs font-semibold shadow-[var(--shadow-pop)]">
                {overlay}
              </div>
            )}
          </DragOverlay>
        </DndContext>

        <aside className="flex w-full flex-col gap-3 lg:w-80 lg:shrink-0 lg:self-start">
          <RunPanel />
          <StatePreview />
          <Properties readOnly={readOnly} />
          <Parameters readOnly={readOnly} />
        </aside>
      </div>

      {touch && !sheet && (
        <button type="button" onClick={() => setSheet(true)}
          className="fixed bottom-5 left-1/2 z-30 flex h-12 -translate-x-1/2 items-center gap-2 rounded-[var(--radius-control)] bg-accent px-5 text-sm font-medium text-on-accent shadow-[var(--shadow-pop)]">
          <span aria-hidden className="text-lg leading-none">+</span>{s.armed ? t("composerx.changeGate") : t("composerx.addGate")}
        </button>
      )}

      <section ref={resultRef} className="panel scroll-mt-3">
        <div className="flex gap-1 overflow-x-auto border-b border-line px-2 pt-2">
          {[{ id: "result" as const, label: t("results.title") }, ...CODE_TABS].map((x) => (
            <button
              key={x.id}
              onClick={() => setTab(x.id)}
              className={`-mb-px border-b-2 px-3 py-2 text-sm whitespace-nowrap ${tab === x.id ? "border-accent font-medium text-ink" : "border-transparent text-muted hover:text-ink"}`}
            >
              {x.label}
            </button>
          ))}
          <span className="ml-auto self-center pr-1">
            <HelpButton topic="results" />
          </span>
        </div>
        <div className="p-3">
          {tab === "result" ? jobId ? <ResultView jobId={jobId} /> : <p className="text-sm text-muted">{t("results.noJob")}</p> : <CodeView tab={tab} />}
        </div>
      </section>
    </div>
  );
}
