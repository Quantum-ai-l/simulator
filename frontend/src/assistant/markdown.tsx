// Мини-рендер ответов помощника: абзацы, списки, **жирный**, `код`.
// Без dangerouslySetInnerHTML — текст от модели никогда не попадает в DOM как HTML.

import type { ReactNode } from "react";

/** Локальные модели иногда пишут LaTeX вопреки инструкции — переводим частое в обычные символы. */
export function cleanLatex(s: string): string {
  // \frac — последней из «скобочных»: внутри неё бывают \sqrt{…}, их надо раскрыть раньше.
  return s
    .replace(/\\(?:text|mathrm|mathbf|operatorname)\{([^{}]*)\}/g, "$1")
    .replace(/\\sqrt\{([^{}]*)\}/g, "√$1")
    .replace(/\\rangle/g, "⟩")
    .replace(/\\langle/g, "⟨")
    .replace(/\\theta/g, "θ")
    .replace(/\\phi/g, "φ")
    .replace(/\\lambda/g, "λ")
    .replace(/\\pi/g, "π")
    .replace(/\\psi/g, "ψ")
    .replace(/\\cdot/g, "·")
    .replace(/\\otimes/g, "⊗")
    .replace(/\\oplus/g, "⊕")
    .replace(/\\(left|right)/g, "")
    .replace(/\\frac\{([^{}]*)\}\{([^{}]*)\}/g, "($1)/($2)")
    .replace(/\$\$?([^$\n]+?)\$\$?/g, "$1");
}

function inline(text: string, keyPrefix: string): ReactNode[] {
  const out: ReactNode[] = [];
  const re = /\*\*([^*]+)\*\*|`([^`]+)`/g;
  let last = 0;
  let m: RegExpExecArray | null;
  let i = 0;
  while ((m = re.exec(text))) {
    if (m.index > last) out.push(text.slice(last, m.index));
    if (m[1] !== undefined) out.push(<strong key={`${keyPrefix}-${i++}`}>{m[1]}</strong>);
    else out.push(
      <code key={`${keyPrefix}-${i++}`} className="rounded-[var(--radius-control)] bg-sunken px-1 font-mono text-[0.85em]">
        {m[2]}
      </code>,
    );
    last = m.index + m[0].length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

const BULLET = /^\s*(?:[-*•]|\d+[.)])\s+/;

export function Markdown({ text }: { text: string }) {
  const blocks = cleanLatex(text).trim().split(/\n\s*\n/);
  return (
    <>
      {blocks.map((block, b) => {
        const lines = block.split("\n").filter((l) => l.trim());
        if (lines.length && lines.every((l) => BULLET.test(l))) {
          const ordered = /^\s*\d/.test(lines[0]);
          const items = lines.map((l, i) => <li key={i}>{inline(l.replace(BULLET, ""), `${b}-${i}`)}</li>);
          return ordered ? (
            <ol key={b} className="my-1 list-decimal space-y-0.5 pl-5">
              {items}
            </ol>
          ) : (
            <ul key={b} className="my-1 list-disc space-y-0.5 pl-5">
              {items}
            </ul>
          );
        }
        return (
          <p key={b} className="my-1 whitespace-pre-line">
            {inline(lines.join("\n"), String(b))}
          </p>
        );
      })}
    </>
  );
}
