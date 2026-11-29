// Внутреннее представление схемы (IR) — единственный источник истины (ТЗ §5.2).
// Формат совпадает с backend/app/ir/schema.py.

export type ParamRole = "trainable" | "input" | "fixed";

export interface ParamDef {
  name: string;
  role: ParamRole;
  value: number | null;
  bounds?: [number, number] | null;
}

export interface ParamValue {
  expr: string;
}

export interface Op {
  id: string;
  gate: string;
  targets: number[];
  controls: number[];
  params: ParamValue[];
  clbits: number[];
  column: number;
  group?: string | null; // id блока-шаблона (CircuitIR.templates)
}

/** Шаблон на сетке (ТЗ v2.0 E1): операции хранятся развёрнутыми с полем group, блок только объединяет их. */
export interface TemplateBlock {
  id: string;
  name: string;
  label: string;
  collapsed: boolean;
}

export interface Register {
  name: string;
  size: number;
}

export interface CircuitIR {
  version: "1.0";
  qregs: [Register];
  cregs: [Register];
  parameters: ParamDef[];
  ops: Op[];
  templates: TemplateBlock[];
}

export const COMPOSER_MAX_QUBITS = 16;
export const COMPOSER_MAX_OPS = 200;

export function emptyCircuit(qubits = 3): CircuitIR {
  return {
    version: "1.0",
    qregs: [{ name: "q", size: qubits }],
    cregs: [{ name: "c", size: qubits }],
    parameters: [],
    ops: [],
    templates: [],
  };
}

export function nQubits(ir: CircuitIR): number {
  return ir.qregs[0].size;
}

let counter = 0;
export function newBlockId(): string {
  counter += 1;
  return `blk_${Date.now().toString(36)}_${counter.toString(36)}`;
}

export function newOpId(): string {
  counter += 1;
  return `op_${Date.now().toString(36)}_${counter.toString(36)}`;
}
