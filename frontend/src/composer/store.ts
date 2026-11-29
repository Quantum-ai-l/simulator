// Состояние редактора. Undo/Redo — через патчи immer, а не через копии схемы (правило 7):
// хранится стек патчей глубиной 100 шагов.

import { applyPatches, enablePatches, type Patch, produceWithPatches } from "immer";
import { create } from "zustand";
import type { Problem } from "../i18n/problems";
import { toProblem } from "./errors";
import { checkExpr, IDENT_RE, RESERVED } from "./expr";
import { type CircuitIR, COMPOSER_MAX_OPS, COMPOSER_MAX_QUBITS, emptyCircuit, nQubits, type ParamDef, type ParamRole } from "./ir";
import * as L from "./layout";
import { insertTemplate } from "./templates";

enablePatches();

const HISTORY_DEPTH = 100;
const DRAFT_KEY = "qplatform.composer.draft";

interface HistoryEntry {
  patches: Patch[];
  inverse: Patch[];
}

export interface ColumnRange {
  from: number;
  to: number;
}

interface ComposerState {
  ir: CircuitIR;
  past: HistoryEntry[];
  future: HistoryEntry[];
  selectedOpId: string | null;
  selectedBlockId: string | null;
  armed: { kind: "gate" | "template"; name: string } | null;
  columns: ColumnRange | null;
  circuitId: number | null;
  name: string;
  dirty: boolean;
  error: Problem | null;

  edit: (recipe: (draft: CircuitIR) => void) => boolean;
  undo: () => void;
  redo: () => void;
  load: (ir: CircuitIR, meta?: { id: number | null; name: string }) => void;
  setMeta: (meta: { id?: number | null; name?: string; dirty?: boolean }) => void;
  select: (id: string | null) => void;
  selectBlock: (id: string | null) => void;
  arm: (armed: ComposerState["armed"]) => void;
  setColumns: (range: ColumnRange | null) => void;
  clearError: () => void;

  addGate: (gate: string, wire: number, column: number) => void;
  addTemplate: (name: string, wire: number, column: number) => void;
  moveOp: (id: string, deltaWire: number, column: number) => void;
  setWire: (id: string, role: "controls" | "targets", index: number, wire: number) => void;
  setParamExpr: (id: string, index: number, expr: string) => void;
  setInitWidth: (id: string, k: number) => void;
  normalizeInit: (id: string) => void;
  removeOp: (id: string) => void;
  moveBlock: (id: string, deltaWire: number, column: number) => void;
  setBlockCollapsed: (id: string, collapsed: boolean) => void;
  removeBlock: (id: string) => void;
  compact: () => void;
  repeatLayer: (times: number) => void;
  setQubits: (n: number) => void;
  addParam: (name: string, role: ParamRole, value: number | null) => void;
  updateParam: (name: string, patch: Partial<Omit<ParamDef, "name">>) => void;
  removeParam: (name: string) => void;
}

function checkLimits(ir: CircuitIR): Problem | null {
  if (nQubits(ir) > COMPOSER_MAX_QUBITS) return { code: "LIMIT_QUBITS", params: { max: COMPOSER_MAX_QUBITS } };
  if (ir.ops.length > COMPOSER_MAX_OPS) return { code: "LIMIT_OPS", params: { max: COMPOSER_MAX_OPS } };
  return null;
}

function loadDraft(): { ir: CircuitIR; name: string; circuitId: number | null } | null {
  try {
    const raw = localStorage.getItem(DRAFT_KEY);
    const parsed = raw ? JSON.parse(raw) : null;
    const ok = parsed?.ir?.version === "1.0" && Array.isArray(parsed.ir.ops) && typeof parsed.ir.qregs?.[0]?.size === "number";
    return ok ? parsed : null;
  } catch {
    return null;
  }
}

const draft = loadDraft();

export const useComposer = create<ComposerState>((set, get) => ({
  ir: draft?.ir ?? emptyCircuit(3),
  past: [],
  future: [],
  selectedOpId: null,
  selectedBlockId: null,
  armed: null,
  columns: null,
  circuitId: draft?.circuitId ?? null,
  name: draft?.name ?? "",
  dirty: false,
  error: null,

  edit: (recipe) => {
    try {
      const [next, patches, inverse] = produceWithPatches(get().ir, recipe);
      if (!patches.length) return true;
      const limit = checkLimits(next);
      if (limit) {
        set({ error: limit });
        return false;
      }
      set((s) => ({
        ir: next,
        past: [...s.past, { patches, inverse }].slice(-HISTORY_DEPTH),
        future: [],
        dirty: true,
        error: null,
      }));
      return true;
    } catch (e) {
      set({ error: toProblem(e) });
      return false;
    }
  },

  undo: () => {
    const { past, ir } = get();
    const entry = past.at(-1);
    if (!entry) return;
    set((s) => ({ ir: applyPatches(ir, entry.inverse), past: past.slice(0, -1), future: [entry, ...s.future], dirty: true }));
  },
  redo: () => {
    const { future, ir } = get();
    const entry = future[0];
    if (!entry) return;
    set((s) => ({ ir: applyPatches(ir, entry.patches), future: future.slice(1), past: [...s.past, entry], dirty: true }));
  },

  load: (ir, meta) =>
    set({
      ir,
      past: [],
      future: [],
      selectedOpId: null,
      selectedBlockId: null,
      columns: null,
      circuitId: meta?.id ?? null,
      name: meta?.name ?? "",
      dirty: false,
      error: null,
    }),
  setMeta: (meta) =>
    set((s) => ({
      circuitId: meta.id !== undefined ? meta.id : s.circuitId,
      name: meta.name ?? s.name,
      dirty: meta.dirty ?? s.dirty,
    })),
  select: (id) => set({ selectedOpId: id, selectedBlockId: null }),
  selectBlock: (id) => set({ selectedBlockId: id, selectedOpId: null }),
  arm: (armed) => set({ armed }),
  setColumns: (columns) => set({ columns }),
  clearError: () => set({ error: null }),

  addGate: (gate, wire, column) => {
    let id: string | null = null;
    if (get().edit((d) => void (id = L.addGate(d, gate, wire, column).id))) set({ selectedOpId: id });
  },
  addTemplate: (name, wire, column) => void get().edit((d) => void insertTemplate(d, name, wire, column)),
  moveOp: (id, deltaWire, column) => void get().edit((d) => L.moveOp(d, id, deltaWire, column)),
  setWire: (id, role, index, wire) => void get().edit((d) => L.setWire(d, id, role, index, wire)),
  setParamExpr: (id, index, expr) =>
    void get().edit((d) => {
      const op = d.ops.find((o) => o.id === id);
      if (op) op.params[index] = { expr };
    }),
  setInitWidth: (id, k) => void get().edit((d) => L.setInitWidth(d, id, k)),
  normalizeInit: (id) => void get().edit((d) => L.normalizeInit(d, id)),
  moveBlock: (id, deltaWire, column) => void get().edit((d) => L.moveBlock(d, id, deltaWire, column)),
  setBlockCollapsed: (id, collapsed) => {
    if (get().edit((d) => L.setBlockCollapsed(d, id, collapsed))) set(collapsed ? { selectedBlockId: id, selectedOpId: null } : { selectedBlockId: null });
  },
  removeBlock: (id) => {
    if (get().edit((d) => L.removeBlock(d, id))) set({ selectedBlockId: null });
  },
  removeOp: (id) => {
    if (get().edit((d) => L.removeOp(d, id))) set({ selectedOpId: null });
  },
  compact: () => void get().edit((d) => L.compact(d)),
  repeatLayer: (times) => {
    const range = get().columns;
    if (!range) return set({ error: { code: "SELECT_COLUMNS" } });
    if (get().edit((d) => L.repeatLayer(d, range.from, range.to, times))) set({ columns: null });
  },
  setQubits: (n) => void get().edit((d) => L.setQubits(d, n)),
  addParam: (name, role, value) => {
    if (!IDENT_RE.test(name)) return set({ error: { code: "PARAM_BAD_NAME" } });
    if (RESERVED.has(name)) return set({ error: { code: "PARAM_RESERVED", params: { name } } });
    if (get().ir.parameters.some((p) => p.name === name)) return set({ error: { code: "PARAM_EXISTS", params: { name } } });
    get().edit((d) => void d.parameters.push({ name, role, value }));
  },
  updateParam: (name, patch) =>
    void get().edit((d) => {
      const p = d.parameters.find((x) => x.name === name);
      if (p) Object.assign(p, patch);
    }),
  removeParam: (name) => {
    if (!L.unusedParams(get().ir).includes(name)) return set({ error: { code: "PARAM_IN_USE", params: { name } } });
    get().edit((d) => void (d.parameters = d.parameters.filter((p) => p.name !== name)));
  },
}));

// Черновик в браузере — чтобы не потерять работу при перезагрузке вкладки.
useComposer.subscribe((s, prev) => {
  if (s.ir === prev.ir && s.name === prev.name && s.circuitId === prev.circuitId) return;
  try {
    localStorage.setItem(DRAFT_KEY, JSON.stringify({ ir: s.ir, name: s.name, circuitId: s.circuitId }));
  } catch {
    /* приватный режим / нет места — черновик не критичен */
  }
});

/** Ошибки выражений и Initialize во всей схеме (для подсветки и блокировки запуска). */
export function exprErrors(ir: CircuitIR): Map<string, Problem> {
  const declared = new Set(ir.parameters.map((p) => p.name));
  const out = new Map<string, Problem>();
  for (const op of ir.ops)
    op.params.forEach((p, i) => {
      const err = checkExpr(p.expr, declared);
      if (err) out.set(`${op.id}:${i}`, err);
    });
  for (const [k, v] of L.initErrors(ir)) out.set(k, v);
  return out;
}
