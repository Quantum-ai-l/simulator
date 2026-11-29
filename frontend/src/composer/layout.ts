// Правила раскладки сетки (ТЗ §5.3). Все функции мутируют переданный IR —
// в сторе они вызываются внутри immer-рецепта, поэтому оригинал не страдает.

import { CodedError } from "./errors";
import type { Problem } from "../i18n/problems";
import { evaluate, referencedNames, renameIdentifiers } from "./expr";
import { GATE_BY_NAME } from "./gates";
import { type CircuitIR, type Op, type ParamDef, newBlockId, newOpId, nQubits } from "./ir";

export class LayoutError extends CodedError {}

export function wiresOf(op: Pick<Op, "controls" | "targets">): number[] {
  return [...op.controls, ...op.targets];
}

/** Многокубитный гейт резервирует в своей колонке ВСЕ провода от min до max (правило 1). */
export function spanOf(op: Pick<Op, "controls" | "targets">): [number, number] {
  const w = wiresOf(op);
  return [Math.min(...w), Math.max(...w)];
}

export function maxColumn(ir: CircuitIR): number {
  return ir.ops.reduce((m, op) => Math.max(m, op.column), -1);
}

export function opsInColumn(ir: CircuitIR, column: number): Op[] {
  return ir.ops.filter((op) => op.column === column);
}

export function conflicts(ir: CircuitIR, column: number, lo: number, hi: number, ignoreId?: string): boolean {
  return ir.ops.some((op) => {
    if (op.column !== column || op.id === ignoreId) return false;
    const [a, b] = spanOf(op);
    return a <= hi && lo <= b;
  });
}

export function opAt(ir: CircuitIR, wire: number, column: number): Op | undefined {
  return ir.ops.find((op) => {
    if (op.column !== column) return false;
    const [a, b] = spanOf(op);
    return a <= wire && wire <= b;
  });
}

/** Сдвигает вправо все операции начиная с колонки column. */
export function insertColumns(ir: CircuitIR, column: number, count = 1): void {
  for (const op of ir.ops) if (op.column >= column) op.column += count;
}

/**
 * Ставит операцию в её колонку. Если любая ячейка диапазона занята —
 * вставляется новая колонка, пользователь никогда не видит «здесь занято» (правило 2).
 */
export function placeOp(ir: CircuitIR, op: Op): void {
  const [lo, hi] = spanOf(op);
  const n = nQubits(ir);
  if (lo < 0 || hi >= n) throw new LayoutError("LAYOUT_OUT_OF_REGISTER", { n });
  op.column = Math.max(0, Math.min(op.column, maxColumn(ir) + 1));
  if (conflicts(ir, op.column, lo, hi, op.id)) insertColumns(ir, op.column);
  ir.ops.push(op);
}

/** Раскладка гейта по умолчанию при бросании на провод wire. */
export function defaultWires(gate: string, wire: number, n: number): { targets: number[]; controls: number[] } {
  const spec = GATE_BY_NAME[gate];
  if (!spec) throw new LayoutError("LAYOUT_UNKNOWN_GATE", { gate });
  if (spec.kind === "barrier") return { targets: Array.from({ length: n }, (_, i) => i), controls: [] };
  const width = (spec.nTargets ?? 1) + spec.nControls;
  if (width > n) throw new LayoutError("LAYOUT_TOO_FEW_QUBITS", { gate: spec.label, need: width });
  const start = Math.min(wire, n - width); // у нижнего края сдвигаем блок вверх
  const wires = Array.from({ length: width }, (_, i) => start + i);
  return { controls: wires.slice(0, spec.nControls), targets: wires.slice(spec.nControls) };
}

export function addGate(ir: CircuitIR, gate: string, wire: number, column: number): Op {
  const spec = GATE_BY_NAME[gate];
  const n = nQubits(ir);
  const { targets, controls } = defaultWires(gate, wire, n);
  const op: Op = {
    id: newOpId(),
    gate,
    targets,
    controls,
    params: spec.defaultParams.map((expr) => ({ expr })),
    clbits: spec.kind === "measure" ? [targets[0]] : [],
    column,
  };
  placeOp(ir, op);
  return op;
}

function takeOp(ir: CircuitIR, id: string): Op {
  const idx = ir.ops.findIndex((op) => op.id === id);
  if (idx < 0) throw new LayoutError("LAYOUT_NOT_FOUND");
  return ir.ops.splice(idx, 1)[0];
}

/** Перемещение внутри сетки: вся операция сдвигается на deltaWire проводов. */
export function moveOp(ir: CircuitIR, id: string, deltaWire: number, column: number): void {
  const op = takeOp(ir, id);
  const n = nQubits(ir);
  const moved = { ...op, targets: op.targets.map((w) => w + deltaWire), controls: op.controls.map((w) => w + deltaWire) };
  const [lo, hi] = spanOf(moved);
  if (lo < 0 || hi >= n) {
    ir.ops.push(op);
    throw new LayoutError("LAYOUT_OUT_OF_BOUNDS");
  }
  if (moved.gate === "measure") moved.clbits = [moved.targets[0]];
  moved.column = column;
  placeOp(ir, moved);
}

/**
 * Меняет один провод операции (перетаскивание «точки» control, правило 5).
 * Если провод уже занят этой же операцией — роли меняются местами.
 * Если новый диапазон конфликтует с соседями — операция получает свою колонку.
 */
export function setWire(ir: CircuitIR, id: string, role: "controls" | "targets", index: number, wire: number): void {
  const op = takeOp(ir, id);
  const n = nQubits(ir);
  if (wire < 0 || wire >= n) {
    ir.ops.push(op);
    throw new LayoutError("LAYOUT_OUT_OF_REGISTER", { n });
  }
  const next: Op = { ...op, controls: [...op.controls], targets: [...op.targets] };
  const current = next[role][index];
  const other = (["controls", "targets"] as const).flatMap((r) =>
    next[r].map((w, i) => ({ r, i, w })).filter((x) => x.w === wire && !(x.r === role && x.i === index)),
  )[0];
  next[role][index] = wire;
  if (other) next[other.r][other.i] = current;
  if (next.gate === "measure") next.clbits = [next.targets[0]];
  placeOp(ir, next);
}

export function removeOp(ir: CircuitIR, id: string): void {
  takeOp(ir, id);
  dropEmptyBlocks(ir);
}

/**
 * Уплотнение (правило 3) и жадная раскладка при импорте: каждая операция
 * ставится в самую раннюю колонку, свободную на всём её диапазоне проводов.
 * Порядок операций на каждом проводе и на каждом классическом бите сохраняется.
 */
export function compact(ir: CircuitIR): void {
  const order = ir.ops.map((op, i) => ({ op, i })).sort((a, b) => a.op.column - b.op.column || a.i - b.i);
  const frontier = new Array<number>(nQubits(ir)).fill(0);
  const clFrontier = new Map<number, number>();
  for (const { op } of order) {
    const [lo, hi] = spanOf(op);
    let c = 0;
    for (let w = lo; w <= hi; w++) c = Math.max(c, frontier[w]);
    for (const b of op.clbits) c = Math.max(c, clFrontier.get(b) ?? 0);
    op.column = c;
    for (let w = lo; w <= hi; w++) frontier[w] = c + 1;
    for (const b of op.clbits) clFrontier.set(b, c + 1);
  }
}

/** Схема вида w_<слой>_<индекс> — у нового слоя увеличивается номер слоя. */
export function nextLayerName(name: string, k: number, taken: Set<string>): string {
  const m = /^(.*)_(\d+)_(\d+)$/.exec(name);
  let candidate = m ? `${m[1]}_${Number(m[2]) + k}_${m[3]}` : `${name}_${k}`;
  let suffix = 2;
  while (taken.has(candidate)) candidate = `${m ? `${m[1]}_${Number(m[2]) + k}_${m[3]}` : `${name}_${k}`}_${suffix++}`;
  return candidate;
}

/**
 * Повтор слоя (правило 8): диапазон колонок [from, to] повторяется times раз.
 * Обучаемые параметры получают новые имена (w_0_0 → w_1_0 …), входные и
 * фиксированные остаются общими — это и есть data re-uploading.
 */
export function repeatLayer(ir: CircuitIR, from: number, to: number, times: number): void {
  if (to < from) [from, to] = [to, from];
  const layer = ir.ops.filter((op) => op.column >= from && op.column <= to);
  if (!layer.length) throw new LayoutError("LAYOUT_EMPTY_LAYER");
  if (times < 1) throw new LayoutError("LAYOUT_REPEAT_MIN");
  const width = to - from + 1;
  const params = new Map(ir.parameters.map((p) => [p.name, p]));
  const trainable = new Set<string>();
  for (const op of layer)
    for (const v of op.params)
      for (const name of referencedNames(v.expr)) if (params.get(name)?.role === "trainable") trainable.add(name);

  insertColumns(ir, to + 1, width * times);
  const taken = new Set(params.keys());
  const blocks = new Map((ir.templates ?? []).map((b) => [b.id, b]));
  for (let k = 1; k <= times; k++) {
    // копия слоя получает свои блоки: иначе два слоя слились бы в один прямоугольник
    const groups: Record<string, string> = {};
    for (const g of new Set(layer.map((op) => op.group).filter((g): g is string => !!g && blocks.has(g)))) {
      groups[g] = newBlockId();
      ir.templates.push({ ...blocks.get(g)!, id: groups[g] });
    }
    const mapping: Record<string, string> = {};
    for (const name of [...trainable].sort()) {
      const fresh = nextLayerName(name, k, taken);
      taken.add(fresh);
      mapping[name] = fresh;
      const src = params.get(name)!;
      ir.parameters.push({ ...src, name: fresh, bounds: src.bounds ? [...src.bounds] : src.bounds } as ParamDef);
    }
    for (const op of layer) {
      ir.ops.push({
        ...op,
        id: newOpId(),
        targets: [...op.targets],
        controls: [...op.controls],
        clbits: [...op.clbits],
        params: op.params.map((v) => ({ expr: renameIdentifiers(v.expr, mapping) })),
        column: op.column + k * width,
        group: op.group ? groups[op.group] ?? null : op.group,
      });
    }
  }
}

/** Изменение числа проводов. Уменьшать можно только пустые провода снизу. */
export function setQubits(ir: CircuitIR, n: number): void {
  if (n < 1) throw new LayoutError("LAYOUT_MIN_QUBITS");
  const used = ir.ops.reduce((m, op) => Math.max(m, spanOf(op)[1], ...op.clbits), -1);
  if (n <= used) throw new LayoutError("LAYOUT_WIRE_IN_USE", { wire: used });
  ir.qregs[0].size = n;
  ir.cregs[0].size = n;
  for (const op of ir.ops) if (op.gate === "barrier") op.targets = op.targets.filter((w) => w < n);
}

/** Параметры, которые нигде не используются. */
export function unusedParams(ir: CircuitIR): string[] {
  const used = new Set<string>();
  for (const op of ir.ops) for (const v of op.params) for (const n of referencedNames(v.expr)) used.add(n);
  return ir.parameters.filter((p) => !used.has(p.name)).map((p) => p.name);
}

// ---------- Initialize (ТЗ v2.0 E3) ----------

export const INIT_MAX_QUBITS = 5;
const INIT_NORM_TOL = 1e-6;

/** Амплитуды initialize; null — среди них есть не число (параметр или ошибка в выражении). */
export function initAmplitudes(op: Op): number[] | null {
  try {
    return op.params.map((p) => evaluate(p.expr, {}));
  } catch {
    return null;
  }
}

const fmtAmp = (v: number) => String(Number(v.toPrecision(12)));

/** Число проводов initialize: верхний провод остаётся, амплитуды сбрасываются в |0…0⟩. */
export function setInitWidth(ir: CircuitIR, id: string, k: number): void {
  const n = nQubits(ir);
  if (k < 1 || k > INIT_MAX_QUBITS) throw new LayoutError("INIT_WIDTH", { max: INIT_MAX_QUBITS });
  if (k > n) throw new LayoutError("LAYOUT_TOO_FEW_QUBITS", { gate: "|ψ⟩", need: k });
  const op = takeOp(ir, id);
  const start = Math.min(Math.min(...op.targets), n - k);
  const next: Op = {
    ...op,
    targets: Array.from({ length: k }, (_, i) => start + i),
    params: Array.from({ length: 2 ** k }, (_, i) => ({ expr: i === 0 ? "1" : "0" })),
  };
  placeOp(ir, next);
}

/** Делит амплитуды на норму вектора. */
export function normalizeInit(ir: CircuitIR, id: string): void {
  const op = ir.ops.find((o) => o.id === id);
  if (!op) throw new LayoutError("LAYOUT_NOT_FOUND");
  const amps = initAmplitudes(op);
  if (!amps) throw new LayoutError("INIT_CONST");
  const norm = Math.sqrt(amps.reduce((s, a) => s + a * a, 0));
  if (norm === 0) throw new LayoutError("INIT_ZERO");
  op.params = amps.map((a) => ({ expr: fmtAmp(a / norm) }));
}

/** Ошибки initialize, которые сервер всё равно отклонит, — показываем их сразу и с переводом. */
export function initErrors(ir: CircuitIR): Map<string, Problem> {
  const out = new Map<string, Problem>();
  for (const op of ir.ops) {
    if (op.gate !== "initialize") continue;
    const amps = initAmplitudes(op);
    if (!amps) {
      out.set(`${op.id}:init`, { code: "INIT_CONST" });
      continue;
    }
    const sum = amps.reduce((s, a) => s + a * a, 0);
    if (Math.abs(sum - 1) > INIT_NORM_TOL) {
      out.set(`${op.id}:init`, { code: "INIT_NORM", params: { sum: Number(sum.toPrecision(4)) } });
      continue;
    }
    const wires = new Set(op.targets);
    const before = ir.ops.some(
      (o) => o !== op && o.gate !== "barrier" && o.column < op.column && wiresOf(o).some((w) => wires.has(w)),
    );
    if (before) out.set(`${op.id}:init`, { code: "INIT_NOT_FIRST" });
  }
  return out;
}

// ---------- блоки-шаблоны (ТЗ v2.0 E1) ----------

export function blockOps(ir: CircuitIR, id: string): Op[] {
  return ir.ops.filter((op) => op.group === id);
}

/** Прямоугольник блока на сетке: провода lo…hi и колонки c0…c1. */
export function blockBounds(ir: CircuitIR, id: string): { lo: number; hi: number; c0: number; c1: number } | null {
  const ops = blockOps(ir, id);
  if (!ops.length) return null;
  const spans = ops.map(spanOf);
  const cols = ops.map((op) => op.column);
  return { lo: Math.min(...spans.map((s) => s[0])), hi: Math.max(...spans.map((s) => s[1])), c0: Math.min(...cols), c1: Math.max(...cols) };
}

/** Блоки без операций (все гейты удалены по одному) убираются из списка. */
export function dropEmptyBlocks(ir: CircuitIR): void {
  const used = new Set(ir.ops.map((op) => op.group).filter(Boolean));
  ir.templates = (ir.templates ?? []).filter((b) => used.has(b.id));
}

export function setBlockCollapsed(ir: CircuitIR, id: string, collapsed: boolean): void {
  const block = ir.templates.find((b) => b.id === id);
  if (!block) throw new LayoutError("LAYOUT_NOT_FOUND");
  block.collapsed = collapsed;
}

export function removeBlock(ir: CircuitIR, id: string): void {
  ir.ops = ir.ops.filter((op) => op.group !== id);
  dropEmptyBlocks(ir);
}

/**
 * Перенос блока целиком: провода сдвигаются на deltaWire, первая колонка блока встаёт в column.
 * Если на новом месте есть чужие операции — под блок вставляются свободные колонки (как правило 2 для гейта).
 */
export function moveBlock(ir: CircuitIR, id: string, deltaWire: number, column: number): void {
  const b = blockBounds(ir, id);
  if (!b) throw new LayoutError("LAYOUT_NOT_FOUND");
  const n = nQubits(ir);
  if (b.lo + deltaWire < 0 || b.hi + deltaWire >= n) throw new LayoutError("LAYOUT_OUT_OF_BOUNDS");
  const moving = blockOps(ir, id);
  ir.ops = ir.ops.filter((op) => op.group !== id);
  const width = b.c1 - b.c0 + 1;
  const at = Math.max(0, Math.min(column, maxColumn(ir) + 1));
  let busy = false;
  for (let c = at; c < at + width && !busy; c++) busy = conflicts(ir, c, b.lo + deltaWire, b.hi + deltaWire);
  if (busy) insertColumns(ir, at, width);
  for (const op of moving) {
    op.targets = op.targets.map((w) => w + deltaWire);
    op.controls = op.controls.map((w) => w + deltaWire);
    if (op.gate === "measure") op.clbits = [op.targets[0]];
    op.column = op.column - b.c0 + at;
    ir.ops.push(op);
  }
}
