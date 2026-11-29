// Безопасный разбор параметрических выражений (ТЗ §5.4). eval() не используется.
// Грамматика и приоритеты совпадают с Python (бэкенд разбирает те же строки через ast):
//   expr  := term (('+'|'-') term)*
//   term  := unary (('*'|'/') unary)*
//   unary := ('+'|'-') unary | power
//   power := atom ('**' unary)?
//   atom  := number | name | func '(' expr ')' | '(' expr ')'

import type { Problem } from "../i18n/problems";
import { CodedError, toProblem } from "./errors";
export const CONSTANTS: Record<string, number> = { pi: Math.PI, e: Math.E };
export const FUNCTIONS: Record<string, (x: number) => number> = {
  sin: Math.sin,
  cos: Math.cos,
  tan: Math.tan,
  sqrt: Math.sqrt,
  exp: Math.exp,
  abs: Math.abs,
};
export const RESERVED = new Set([...Object.keys(CONSTANTS), ...Object.keys(FUNCTIONS)]);
export const IDENT_RE = /^[A-Za-z_][A-Za-z0-9_]{0,31}$/;
export const MAX_EXPR_LEN = 200;

type Token =
  | { kind: "num"; text: string; pos: number }
  | { kind: "ident"; text: string; pos: number }
  | { kind: "op"; text: string; pos: number };

export class ExprError extends CodedError {}

export function tokenize(src: string): Token[] {
  const tokens: Token[] = [];
  let i = 0;
  while (i < src.length) {
    const ch = src[i];
    if (/\s/.test(ch)) {
      i++;
      continue;
    }
    const num = /^(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?/.exec(src.slice(i));
    if (num) {
      tokens.push({ kind: "num", text: num[0], pos: i });
      i += num[0].length;
      continue;
    }
    const ident = /^[A-Za-z_][A-Za-z0-9_]*/.exec(src.slice(i));
    if (ident) {
      tokens.push({ kind: "ident", text: ident[0], pos: i });
      i += ident[0].length;
      continue;
    }
    if (src.startsWith("**", i)) {
      tokens.push({ kind: "op", text: "**", pos: i });
      i += 2;
      continue;
    }
    if ("+-*/()".includes(ch)) {
      tokens.push({ kind: "op", text: ch, pos: i });
      i++;
      continue;
    }
    throw new ExprError("EXPR_BAD_CHAR", { ch });
  }
  return tokens;
}

type Node =
  | { t: "num"; v: number }
  | { t: "name"; name: string }
  | { t: "call"; fn: string; arg: Node }
  | { t: "neg"; arg: Node }
  | { t: "bin"; op: string; a: Node; b: Node };

function parseTokens(tokens: Token[]): Node {
  let i = 0;
  const peek = () => tokens[i];
  const isOp = (text: string) => peek()?.kind === "op" && peek()!.text === text;
  const expect = (text: string) => {
    if (!isOp(text)) throw new ExprError("EXPR_EXPECTED", { tok: text });
    i++;
  };

  const atom = (): Node => {
    const tok = peek();
    if (!tok) throw new ExprError("EXPR_TRUNCATED");
    if (tok.kind === "num") {
      i++;
      return { t: "num", v: parseFloat(tok.text) };
    }
    if (tok.kind === "ident") {
      i++;
      if (isOp("(")) {
        if (!(tok.text in FUNCTIONS)) throw new ExprError("EXPR_UNKNOWN_FUNC", { name: tok.text });
        i++;
        const arg = expr();
        expect(")");
        return { t: "call", fn: tok.text, arg };
      }
      if (tok.text in FUNCTIONS) throw new ExprError("EXPR_FUNC_PARENS", { name: tok.text });
      return { t: "name", name: tok.text };
    }
    if (isOp("(")) {
      i++;
      const inner = expr();
      expect(")");
      return inner;
    }
    throw new ExprError("EXPR_UNEXPECTED", { tok: tok.text });
  };
  const power = (): Node => {
    const base = atom();
    if (isOp("**")) {
      i++;
      return { t: "bin", op: "**", a: base, b: unary() };
    }
    return base;
  };
  const unary = (): Node => {
    if (isOp("-")) {
      i++;
      return { t: "neg", arg: unary() };
    }
    if (isOp("+")) {
      i++;
      return unary();
    }
    return power();
  };
  const term = (): Node => {
    let node = unary();
    while (isOp("*") || isOp("/")) {
      const op = peek()!.text;
      i++;
      node = { t: "bin", op, a: node, b: unary() };
    }
    return node;
  };
  const expr = (): Node => {
    let node = term();
    while (isOp("+") || isOp("-")) {
      const op = peek()!.text;
      i++;
      node = { t: "bin", op, a: node, b: term() };
    }
    return node;
  };

  const node = expr();
  if (i < tokens.length) throw new ExprError("EXPR_EXTRA", { tok: tokens[i].text });
  return node;
}

export function parse(src: string): Node {
  if (!src.trim()) throw new ExprError("EXPR_EMPTY");
  if (src.length > MAX_EXPR_LEN) throw new ExprError("EXPR_TOO_LONG", { max: MAX_EXPR_LEN });
  return parseTokens(tokenize(src));
}

function collect(node: Node, out: Set<string>) {
  if (node.t === "name") {
    if (!(node.name in CONSTANTS)) out.add(node.name);
  } else if (node.t === "call" || node.t === "neg") collect(node.arg, out);
  else if (node.t === "bin") {
    collect(node.a, out);
    collect(node.b, out);
  }
}

/** Имена параметров, на которые ссылается выражение (без pi/e). */
export function referencedNames(src: string): Set<string> {
  const out = new Set<string>();
  collect(parse(src), out);
  return out;
}

export function evaluate(src: string, env: Record<string, number>): number {
  const walk = (n: Node): number => {
    switch (n.t) {
      case "num":
        return n.v;
      case "name":
        if (n.name in CONSTANTS) return CONSTANTS[n.name];
        if (n.name in env) return env[n.name];
        throw new ExprError("EXPR_UNKNOWN_PARAM", { name: n.name });
      case "neg":
        return -walk(n.arg);
      case "call":
        return FUNCTIONS[n.fn](walk(n.arg));
      case "bin": {
        const a = walk(n.a);
        const b = walk(n.b);
        if (n.op === "+") return a + b;
        if (n.op === "-") return a - b;
        if (n.op === "*") return a * b;
        if (n.op === "/") {
          if (b === 0) throw new ExprError("EXPR_DIV_ZERO");
          return a / b;
        }
        return a ** b;
      }
    }
  };
  const v = walk(parse(src));
  if (!Number.isFinite(v)) throw new ExprError("EXPR_NOT_FINITE");
  return v;
}

/** Проверка выражения: синтаксис + все имена объявлены. Возвращает ошибку или null. */
export function checkExpr(src: string, declared: Set<string>): Problem | null {
  try {
    for (const name of referencedNames(src)) {
      if (!declared.has(name)) return { code: "EXPR_UNKNOWN_PARAM", params: { name } };
    }
    return null;
  } catch (e) {
    return toProblem(e);
  }
}

/** Переименовывает идентификаторы, сохраняя остальное форматирование строки. */
export function renameIdentifiers(src: string, mapping: Record<string, string>): string {
  const tokens = tokenize(src);
  let out = "";
  let last = 0;
  for (const tok of tokens) {
    if (tok.kind === "ident" && tok.text in mapping) {
      out += src.slice(last, tok.pos) + mapping[tok.text];
      last = tok.pos + tok.text.length;
    }
  }
  return out + src.slice(last);
}

/** Переводит выражение в синтаксис целевого языка, заменяя имена констант и функций. */
export function translateExpr(src: string, names: Record<string, string>): string {
  return renameIdentifiers(src, names);
}
