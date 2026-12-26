// Сетка схемы: строки — кубитные провода, столбцы — моменты времени (ТЗ §5.2).
// Рендеринг — SVG (ТЗ §5.1): попадание курсора решает браузер, легко экспортировать.

import { useDraggable } from "@dnd-kit/core";
import { forwardRef, type MouseEvent, useMemo } from "react";
import { useTranslation } from "react-i18next";
import { GATE_BY_NAME, gateColor } from "../gates";
import { type Op, type TemplateBlock, nQubits } from "../ir";
import { blockBounds, maxColumn, spanOf } from "../layout";
import { exprErrors, useComposer } from "../store";

export const CW = 52;
export const CH = 46;
export const LEFT = 58;
export const TOP = 26;
const BOX = 34;

export interface Cell {
  wire: number;
  column: number;
}

const cx = (column: number) => LEFT + column * CW + CW / 2;
const cy = (wire: number) => TOP + wire * CH + CH / 2;

/** Ячейка сетки под точкой экрана (или null, если точка вне сетки). */
export function cellAt(svg: SVGSVGElement | null, clientX: number, clientY: number, n: number): Cell | null {
  if (!svg) return null;
  const r = svg.getBoundingClientRect();
  const x = clientX - r.left - LEFT;
  const y = clientY - r.top - TOP;
  if (x < 0 || y < 0 || clientX > r.right || clientY > r.bottom) return null;
  const wire = Math.floor(y / CH);
  if (wire >= n) return null;
  return { wire, column: Math.floor(x / CW) };
}

function shortExpr(expr: string): string {
  const s = expr.replace(/\s+/g, "").replace(/pi/g, "π");
  return s.length > 7 ? `${s.slice(0, 6)}…` : s;
}

function GateBox({ x, y, label, sub, fill, bad, h = BOX }: { x: number; y: number; label: string; sub?: string; fill: string; bad?: boolean; h?: number }) {
  return (
    <g>
      <rect x={x - BOX / 2} y={y - h / 2} width={BOX} height={h} rx={5} fill={fill} stroke={bad ? "var(--color-bad)" : "rgba(0,0,0,0.12)"} strokeWidth={bad ? 2 : 1} />
      <text x={x} y={sub ? y - 3 : y + 4} textAnchor="middle" fontSize={label.length > 3 ? 9 : 12} fontWeight={600} fill="var(--gate-ink)">
        {label}
      </text>
      {sub && (
        <text x={x} y={y + 10} textAnchor="middle" fontSize={8} fill="var(--gate-ink)" opacity={0.8}>
          {sub}
        </text>
      )}
    </g>
  );
}

function Target({ op, x, w, bad }: { op: Op; x: number; w: number; bad: boolean }) {
  const y = cy(w);
  const spec = GATE_BY_NAME[op.gate];
  if (op.gate === "cx" || op.gate === "ccx") {
    return (
      <g>
        <circle cx={x} cy={y} r={11} fill="var(--color-panel)" stroke="var(--color-ink)" strokeWidth={1.5} />
        <path d={`M${x - 11} ${y}H${x + 11}M${x} ${y - 11}V${y + 11}`} stroke="var(--color-ink)" strokeWidth={1.5} />
      </g>
    );
  }
  if (op.gate === "cz") return <circle cx={x} cy={y} r={5} fill="var(--color-ink)" />;
  if (op.gate === "swap" || op.gate === "cswap") {
    return <path d={`M${x - 7} ${y - 7}L${x + 7} ${y + 7}M${x + 7} ${y - 7}L${x - 7} ${y + 7}`} stroke="var(--color-ink)" strokeWidth={2} />;
  }
  const label = spec.nControls ? spec.label.slice(spec.nControls) : spec.label;
  return <GateBox x={x} y={y} label={label} sub={op.params[0] && op.gate !== "initialize" ? shortExpr(op.params[0].expr) : undefined} fill={gateColor(op.gate)} bad={bad} />;
}

function MeasureGlyph({ x, y, clbit }: { x: number; y: number; clbit: number }) {
  return (
    <g>
      <rect x={x - BOX / 2} y={y - BOX / 2} width={BOX} height={BOX} rx={5} fill="var(--gate-util)" stroke="rgba(0,0,0,0.12)" />
      <path d={`M${x - 10} ${y + 6}A11 11 0 0 1 ${x + 10} ${y + 6}`} fill="none" stroke="var(--gate-ink)" strokeWidth={1.4} />
      <path d={`M${x} ${y + 6}L${x + 7} ${y - 6}`} stroke="var(--gate-ink)" strokeWidth={1.4} />
      <text x={x + BOX / 2 - 2} y={y + BOX / 2 + 9} textAnchor="end" fontSize={8} fill="var(--color-muted)">
        c{clbit}
      </text>
    </g>
  );
}

const OpGlyph = forwardRef<SVGGElement, { op: Op; selected: boolean; bad: boolean; dragging: boolean } & React.SVGProps<SVGGElement>>(
  function OpGlyph({ op, selected, bad, dragging, ...rest }, ref) {
    const spec = GATE_BY_NAME[op.gate];
    const x = cx(op.column);
    const [lo, hi] = spanOf(op);
    const multiTarget = op.targets.length >= 2 && !op.controls.length && !["swap", "cswap"].includes(op.gate);
    let body: React.ReactNode;

    if (op.gate === "barrier") {
      body = (
        <g>
          <rect x={x - 6} y={cy(lo) - CH / 2 + 3} width={12} height={(hi - lo + 1) * CH - 6} fill="var(--gate-util)" opacity={0.7} />
          <line x1={x} x2={x} y1={cy(lo) - CH / 2 + 3} y2={cy(hi) + CH / 2 - 3} stroke="var(--color-muted)" strokeDasharray="4 3" />
        </g>
      );
    } else if (op.gate === "measure") {
      body = <MeasureGlyph x={x} y={cy(op.targets[0])} clbit={op.clbits[0]} />;
    } else if (multiTarget) {
      // RXX/RYY/RZZ/iSWAP, Initialize на нескольких проводах — один высокий блок.
      const [a, b] = [Math.min(...op.targets), Math.max(...op.targets)];
      body = <GateBox x={x} y={(cy(a) + cy(b)) / 2} h={cy(b) - cy(a) + BOX} label={spec.label} sub={op.params[0] && op.gate !== "initialize" ? shortExpr(op.params[0].expr) : undefined} fill={gateColor(op.gate)} bad={bad} />;
    } else {
      body = (
        <g>
          {hi > lo && <line x1={x} x2={x} y1={cy(lo)} y2={cy(hi)} stroke="var(--color-ink)" strokeWidth={1.5} />}
          {op.controls.map((w) => (
            <circle key={`c${w}`} cx={x} cy={cy(w)} r={5} fill="var(--color-ink)" />
          ))}
          {op.targets.map((w) => (
            <Target key={`t${w}`} op={op} x={x} w={w} bad={bad} />
          ))}
        </g>
      );
    }

    return (
      <g ref={ref} className="gate cursor-grab" opacity={dragging ? 0.35 : 1} {...rest}>
        {/* прозрачная подложка — чтобы весь диапазон операции был «хватаемым» */}
        <rect x={x - CW / 2 + 3} y={cy(lo) - CH / 2 + 3} width={CW - 6} height={(hi - lo + 1) * CH - 6} fill="transparent" />
        {selected && (
          <rect x={x - CW / 2 + 2} y={cy(lo) - CH / 2 + 2} width={CW - 4} height={(hi - lo + 1) * CH - 4} rx={7} fill="none" stroke="var(--color-accent)" strokeWidth={2} />
        )}
        {body}
      </g>
    );
  },
);

function DraggableOp({ op, selected, bad, readOnly }: { op: Op; selected: boolean; bad: boolean; readOnly: boolean }) {
  const { t } = useTranslation();
  const select = useComposer((s) => s.select);
  const { setNodeRef, listeners, attributes, isDragging } = useDraggable({
    id: `op:${op.id}`,
    data: { type: "op", opId: op.id },
    disabled: readOnly,
  });
  return (
    <OpGlyph
      ref={setNodeRef as unknown as React.Ref<SVGGElement>}
      op={op}
      selected={selected}
      bad={bad}
      dragging={isDragging}
      {...listeners}
      {...attributes}
      aria-label={t("composer.opAria", { gate: GATE_BY_NAME[op.gate].label, column: op.column })}
      onClick={(e: MouseEvent) => {
        e.stopPropagation();
        select(op.id);
      }}
    />
  );
}

/** Свёрнутый шаблон: один прямоугольник на свои провода и колонки. Клик — выбрать, двойной клик — развернуть. */
/** Подбирает, как надпись поместится в блок: обычно → вертикально → мельче → с «…». */
function fitLabel(label: string, w: number, h: number): { text: string; size: number; vertical: boolean } {
  const width = (s: string, size: number) => s.length * size * 0.62; // примерная ширина жирного шрифта
  for (const size of [12, 10]) {
    if (width(label, size) <= w) return { text: label, size, vertical: false };
    if (width(label, size) <= h) return { text: label, size, vertical: true };
  }
  const vertical = h > w;
  const room = Math.max(3, Math.floor((vertical ? h : w) / (10 * 0.62)) - 1);
  return { text: label.slice(0, room) + "…", size: 10, vertical };
}

function BlockLabel({ label, x0, x1, y0, y1 }: { label: string; x0: number; x1: number; y0: number; y1: number }) {
  const { text, size, vertical } = fitLabel(label, x1 - x0 - 10, y1 - y0 - 22); // место под значок ⊞
  const x = (x0 + x1) / 2;
  const y = (y0 + y1) / 2 + (vertical ? 0 : 4);
  return (
    <text
      x={x}
      y={y}
      textAnchor="middle"
      dominantBaseline={vertical ? "middle" : undefined}
      transform={vertical ? `rotate(-90 ${x} ${y})` : undefined}
      fontSize={size}
      fontWeight={600}
      fill="var(--gate-ink)"
    >
      {text}
    </text>
  );
}

function DraggableBlock({ block, bounds, selected, bad, readOnly }: { block: TemplateBlock; bounds: { lo: number; hi: number; c0: number; c1: number }; selected: boolean; bad: boolean; readOnly: boolean }) {
  const { t } = useTranslation();
  const selectBlock = useComposer((s) => s.selectBlock);
  const setBlockCollapsed = useComposer((s) => s.setBlockCollapsed);
  const { setNodeRef, listeners, attributes, isDragging } = useDraggable({ id: `blk:${block.id}`, data: { type: "block", blockId: block.id }, disabled: readOnly });
  const x0 = cx(bounds.c0) - CW / 2 + 4;
  const x1 = cx(bounds.c1) + CW / 2 - 4;
  const y0 = cy(bounds.lo) - BOX / 2;
  const y1 = cy(bounds.hi) + BOX / 2;
  return (
    <g
      ref={setNodeRef as unknown as React.Ref<SVGGElement>}
      className="gate cursor-grab"
      opacity={isDragging ? 0.35 : 1}
      data-testid="template-block"
      {...listeners}
      {...attributes}
      aria-label={t("composer.block.aria", { label: block.label })}
      onClick={(e: MouseEvent) => {
        e.stopPropagation();
        selectBlock(block.id);
      }}
      onDoubleClick={(e: MouseEvent) => {
        e.stopPropagation();
        if (!readOnly) setBlockCollapsed(block.id, false);
      }}
    >
      <rect x={x0} y={y0} width={x1 - x0} height={y1 - y0} rx={7} fill="var(--gate-multi)" stroke={bad ? "var(--color-bad)" : selected ? "var(--color-accent)" : "rgba(0,0,0,0.15)"} strokeWidth={bad || selected ? 2 : 1} />
      <title>{block.label}</title>
      <BlockLabel label={block.label} x0={x0} x1={x1} y0={y0} y1={y1} />
      <text x={x1 - 6} y={y0 + 12} textAnchor="end" fontSize={10} fill="var(--color-muted)">
        ⊞
      </text>
    </g>
  );
}

/** «Точка» control — отдельный хендл: тянем её на другой провод, не пересоздавая гейт (правило 5). */
function ControlHandle({ op, index, readOnly }: { op: Op; index: number; readOnly: boolean }) {
  const { setNodeRef, listeners, attributes } = useDraggable({
    id: `ctl:${op.id}:${index}`,
    data: { type: "control", opId: op.id, index },
    disabled: readOnly,
  });
  return (
    <circle
      ref={setNodeRef as unknown as React.Ref<SVGCircleElement>}
      cx={cx(op.column)}
      cy={cy(op.controls[index])}
      r={9}
      fill="transparent"
      className="gate cursor-ns-resize"
      {...listeners}
      {...attributes}
    />
  );
}

export interface GridProps {
  readOnly: boolean;
  hover: Cell | null;
  hoverSpan: number;
  onCellClick: (cell: Cell, shift: boolean) => void;
  onColumnClick: (column: number, shift: boolean) => void;
  running?: boolean; // задача выполняется — по схеме бежит курсор
}

export const Grid = forwardRef<SVGSVGElement, GridProps>(function Grid({ readOnly, hover, hoverSpan, onCellClick, onColumnClick, running = false }, ref) {
  const ir = useComposer((s) => s.ir);
  const selectedOpId = useComposer((s) => s.selectedOpId);
  const columns = useComposer((s) => s.columns);
  const n = nQubits(ir);
  const nCols = Math.max(maxColumn(ir) + 3, 12);
  const width = LEFT + nCols * CW + 8;
  const height = TOP + n * CH + 8;
  const errors = useMemo(() => exprErrors(ir), [ir]);
  const badOps = useMemo(() => new Set([...errors.keys()].map((k) => k.split(":")[0])), [errors]);
  const selectedBlockId = useComposer((s) => s.selectedBlockId);
  const collapsed = useMemo(
    () => (ir.templates ?? []).filter((b) => b.collapsed).map((b) => ({ block: b, bounds: blockBounds(ir, b.id) })).filter((x) => x.bounds),
    [ir],
  );
  const hidden = useMemo(() => new Set(collapsed.map((x) => x.block.id)), [collapsed]);
  const visible = ir.ops.filter((op) => !op.group || !hidden.has(op.group));

  const click = (e: MouseEvent<SVGRectElement>) => {
    const svg = (e.currentTarget.ownerSVGElement ?? null) as SVGSVGElement | null;
    const cell = cellAt(svg, e.clientX, e.clientY, n);
    if (cell) onCellClick(cell, e.shiftKey);
  };

  return (
    <svg ref={ref} width={width} height={height} className="block select-none" role="application" data-testid="circuit-grid">
      <rect x={0} y={0} width={width} height={height} fill="transparent" onClick={click} />

      {columns && (
        <rect
          x={LEFT + Math.min(columns.from, columns.to) * CW}
          y={TOP - 4}
          width={(Math.abs(columns.to - columns.from) + 1) * CW}
          height={n * CH + 4}
          fill="var(--color-accent-soft)"
          pointerEvents="none"
        />
      )}

      {Array.from({ length: nCols }, (_, c) => (
        <text
          key={c}
          x={cx(c)}
          y={15}
          textAnchor="middle"
          fontSize={10}
          fill="var(--color-muted)"
          className="cursor-pointer"
          onClick={(e) => onColumnClick(c, e.shiftKey)}
        >
          {c}
        </text>
      ))}

      {Array.from({ length: n }, (_, w) => (
        <g key={w} pointerEvents="none">
          <text x={8} y={cy(w) + 4} fontSize={12} fontFamily="var(--font-mono)" fill="var(--color-muted)">
            q[{w}]
          </text>
          <line x1={LEFT - 8} x2={width - 4} y1={cy(w)} y2={cy(w)} stroke="var(--color-wire)" strokeWidth={1} />
        </g>
      ))}

      {hover && (
        <rect
          x={LEFT + hover.column * CW + 2}
          y={TOP + hover.wire * CH + 2}
          width={CW - 4}
          height={Math.min(hoverSpan, n - hover.wire) * CH - 4}
          rx={6}
          fill="var(--color-accent-soft)"
          stroke="var(--color-accent)"
          strokeDasharray="4 3"
          pointerEvents="none"
        />
      )}

      {visible.map((op) => (
        <DraggableOp key={op.id} op={op} selected={op.id === selectedOpId} bad={badOps.has(op.id)} readOnly={readOnly} />
      ))}
      {collapsed.map(({ block, bounds }) => (
        <DraggableBlock
          key={block.id}
          block={block}
          bounds={bounds!}
          selected={block.id === selectedBlockId}
          bad={ir.ops.some((op) => op.group === block.id && badOps.has(op.id))}
          readOnly={readOnly}
        />
      ))}
      {visible.flatMap((op) => op.controls.map((_, i) => <ControlHandle key={`${op.id}:${i}`} op={op} index={i} readOnly={readOnly} />))}

      {running && (
        // курсор выполнения: проходит от первой колонки до последней занятой
        <g pointerEvents="none" className="exec-sweep" style={{ ["--sweep" as string]: `${(maxColumn(ir) + 1) * CW}px` }} data-testid="exec-cursor">
          <defs>
            <linearGradient id="exec-trail" x1="0" x2="1">
              <stop offset="0" stopColor="var(--color-accent)" stopOpacity={0} />
              <stop offset="1" stopColor="var(--color-accent)" stopOpacity={0.22} />
            </linearGradient>
          </defs>
          <rect x={LEFT - 28} y={TOP - 6} width={28} height={n * CH + 6} fill="url(#exec-trail)" />
          <rect x={LEFT - 1} y={TOP - 6} width={2} height={n * CH + 6} rx={1} fill="var(--color-accent)" />
        </g>
      )}
    </svg>
  );
});
