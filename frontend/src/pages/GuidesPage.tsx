// Руководства: слева — второй сайдбар со сворачиваемыми группами статей, в центре — статья из Markdown
// (src/guides/*.md), справа — «На этой странице» (оглавление по заголовкам ## и ###, якоря).
import { ChevronDown } from "lucide-react";
import DOMPurify from "dompurify";
import { marked, type Tokens } from "marked";
import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, NavLink, useParams } from "react-router-dom";
import { ARTICLES, GROUPS } from "../guides";
import { Card, EmptyState } from "../ui";

const slugify = (s: string) => s.toLowerCase().replace(/<[^>]+>/g, "").replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-|-$/g, "");

function render(body: string) {
  const toc: { id: string; text: string; depth: number }[] = [];
  const renderer = new marked.Renderer();
  renderer.heading = ({ tokens, depth }: Tokens.Heading) => {
    const text = renderer.parser.parseInline(tokens);
    const id = slugify(text);
    if (depth === 2 || depth === 3) toc.push({ id, text: text.replace(/<[^>]+>/g, ""), depth });
    return `<h${depth} id="${id}">${text}</h${depth}>`;
  };
  const html = DOMPurify.sanitize(marked.parse(body, { renderer, async: false }) as string);
  return { html, toc };
}

export function GuidesPage() {
  const { slug = ARTICLES[0]?.slug } = useParams();
  const { t } = useTranslation();
  const [closed, setClosed] = useState<Record<string, boolean>>({});
  const article = ARTICLES.find((a) => a.slug === slug);
  const { html, toc } = useMemo(() => (article ? render(article.body) : { html: "", toc: [] }), [article]);

  return (
    <div className="grid gap-6 lg:grid-cols-[220px_minmax(0,1fr)] xl:grid-cols-[220px_minmax(0,1fr)_200px]">
      <nav aria-label={t("shell.nav.guides")} className="lg:sticky lg:top-20 lg:self-start">
        {GROUPS.map((g) => (
          <div key={g} className="mb-3">
            <button type="button" aria-expanded={!closed[g]} onClick={() => setClosed((c) => ({ ...c, [g]: !c[g] }))}
              className="flex w-full items-center justify-between px-2 py-1.5 text-xs font-semibold text-muted hover:text-ink">
              {g}
              <ChevronDown size={14} className={closed[g] ? "-rotate-90 transition-transform" : "transition-transform"} aria-hidden />
            </button>
            {!closed[g] && (
              <ul className="mt-1 space-y-0.5">
                {ARTICLES.filter((a) => a.group === g).map((a) => (
                  <li key={a.slug}>
                    <NavLink to={`/guides/${a.slug}`} className={({ isActive }) => `block rounded-[var(--radius-control)] px-2 py-1.5 text-sm ${isActive || a.slug === slug ? "bg-accent-soft font-medium text-accent-ink" : "text-ink hover:bg-sunken"}`}>
                      {a.title}
                    </NavLink>
                  </li>
                ))}
              </ul>
            )}
          </div>
        ))}
      </nav>
      {article ? (
        <Card className="min-w-0">
          <article className="guide max-w-none px-1 sm:px-3" dangerouslySetInnerHTML={{ __html: html }} />
        </Card>
      ) : (
        <Card><EmptyState>{t("guides.notFound")} <Link to="/guides" className="text-accent-ink">{t("shell.nav.guides")}</Link></EmptyState></Card>
      )}
      {toc.length > 0 && (
        <aside className="hidden xl:block xl:sticky xl:top-20 xl:self-start" aria-label={t("guides.onThisPage")}>
          <p className="mb-2 text-xs font-semibold text-muted">{t("guides.onThisPage")}</p>
          <ul className="space-y-1 border-l border-line">
            {toc.map((h) => (
              <li key={h.id}><a href={`#${h.id}`} className={`-ml-px block border-l-2 border-transparent py-0.5 text-sm text-muted hover:border-accent hover:text-ink ${h.depth === 3 ? "pl-6" : "pl-3"}`}>{h.text}</a></li>
            ))}
          </ul>
        </aside>
      )}
    </div>
  );
}
