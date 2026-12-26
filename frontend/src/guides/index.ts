// Статьи руководств: Markdown-файлы этой папки с шапкой --- title / group / order ---.
// Используются страницей «Руководства» и командной палитрой (поиск по заголовкам).
export interface Article { slug: string; title: string; group: string; order: number; body: string }

const RAW = import.meta.glob("./*.md", { query: "?raw", import: "default", eager: true }) as Record<string, string>;

function parse(path: string, raw: string): Article {
  const slug = path.split("/").pop()!.replace(/\.md$/, "");
  const m = raw.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n/);
  const meta = Object.fromEntries((m?.[1] ?? "").split(/\r?\n/).map((l) => l.split(/:\s*/, 2) as [string, string]));
  return { slug, title: meta.title ?? slug, group: meta.group ?? "", order: Number(meta.order ?? 99), body: m ? raw.slice(m[0].length) : raw };
}

export const ARTICLES: Article[] = Object.entries(RAW).map(([p, r]) => parse(p, r)).sort((a, b) => a.order - b.order);
export const GROUPS = [...new Set(ARTICLES.map((a) => a.group))];
