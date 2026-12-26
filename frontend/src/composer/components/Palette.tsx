import { useDraggable } from "@dnd-kit/core";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { HelpButton } from "../../assistant/HelpButton";
import { CATEGORY_ORDER, GATES, gateColor } from "../gates";
import { useComposer } from "../store";
import { TEMPLATES } from "../templates";

type Kind = "gate" | "template";

function Item({ kind, name, label, color, readOnly }: { kind: Kind; name: string; label: string; color: string; readOnly: boolean }) {
  // шаблон — светлая плашка с цветной полосой слева, гейт — насыщенная заливка семейства
  const { t } = useTranslation();
  const armed = useComposer((s) => s.armed);
  const arm = useComposer((s) => s.arm);
  const isArmed = armed?.kind === kind && armed.name === name;
  const { setNodeRef, listeners, attributes } = useDraggable({
    id: `pal:${kind}:${name}`,
    data: { type: "palette", kind, name },
    disabled: readOnly,
  });
  return (
    <button
      ref={setNodeRef}
      {...listeners}
      {...attributes}
      type="button"
      disabled={readOnly}
      title={t("composer.palette.itemHint")}
      onClick={() => arm(isArmed ? null : { kind, name })}
      className={`flex h-9 items-center rounded-[var(--radius-control)] text-xs font-semibold transition-transform hover:-translate-y-px ${
        kind === "template" ? "w-full justify-start border border-l-4 border-line bg-panel px-2 text-ink hover:bg-sunken" : "w-full justify-center text-(--gate-ink)"
      } ${isArmed ? "ring-2 ring-accent ring-offset-1 ring-offset-(--color-panel)" : ""}`}
      style={kind === "template" ? { borderLeftColor: color } : { background: color }}
    >
      {label}
    </button>
  );
}

const TEMPLATE_COLOR = { embedding: "var(--gate-multi)", ansatz: "var(--gate-rot)", algorithm: "var(--gate-pauli)" } as const;

export function Palette({ readOnly }: { readOnly: boolean }) {
  const { t } = useTranslation();
  const [query, setQuery] = useState("");
  const [tab, setTab] = useState<"gates" | "templates">("gates");
  const q = query.trim().toLowerCase();
  // при поиске показываем совпадения из обеих вкладок
  const showGates = !!q || tab === "gates";
  const showTemplates = !!q || tab === "templates";
  const gates = GATES.filter((g) => !q || g.name.includes(q) || g.label.toLowerCase().includes(q));
  const templates = TEMPLATES.filter((tpl) => !q || tpl.label.toLowerCase().includes(q));

  return (
    <aside className="panel flex w-full shrink-0 flex-col overflow-hidden lg:w-56">
      <div className="panel-title">
        {t("composer.palette.title")}
        <HelpButton topic="palette" />
      </div>
      <div className="space-y-2 p-2">
        <input className="input w-full" placeholder={t("composer.palette.search")} value={query} onChange={(e) => setQuery(e.target.value)} />
        {!q && (
          <div className="grid grid-cols-2 rounded-[var(--radius-control)] bg-sunken p-0.5 text-sm" role="tablist">
            {(["gates", "templates"] as const).map((k) => (
              <button
                key={k}
                role="tab"
                aria-selected={tab === k}
                onClick={() => setTab(k)}
                className={`rounded-[var(--radius-control)] px-2 py-1 ${tab === k ? "bg-panel font-medium text-ink" : "text-muted hover:text-ink"}`}
              >
                {t(`composer.palette.tab.${k}`)}
              </button>
            ))}
          </div>
        )}
      </div>
      <div className="flex-1 space-y-3 overflow-y-auto px-2 pb-3">
        {showGates &&
          CATEGORY_ORDER.map((cat) => {
            const items = gates.filter((g) => g.category === cat);
            if (!items.length) return null;
            return (
              <section key={cat}>
                <h3 className="mb-1 text-xs font-medium text-muted">{t(`composer.palette.cat.${cat}`)}</h3>
                <div className="grid grid-cols-4 gap-1">
                  {items.map((g) => (
                    <Item key={g.name} kind="gate" name={g.name} label={g.label} color={gateColor(g.name)} readOnly={readOnly} />
                  ))}
                </div>
              </section>
            );
          })}
        {showTemplates &&
          (["embedding", "ansatz", "algorithm"] as const).map((group) => {
            const items = templates.filter((tpl) => tpl.group === group);
            if (!items.length) return null;
            return (
              <section key={group}>
                <h3 className="mb-1 text-xs font-medium text-muted">{t(`composer.palette.tpl.${group}`)}</h3>
                <div className="space-y-1">
                  {items.map((tpl) => (
                    <Item key={tpl.name} kind="template" name={tpl.name} label={tpl.label} color={TEMPLATE_COLOR[group]} readOnly={readOnly} />
                  ))}
                </div>
              </section>
            );
          })}
        {showTemplates && <p className="text-xs leading-snug text-muted">{t("composer.palette.templateHint")}</p>}
        {q && !gates.length && !templates.length && <p className="text-xs text-muted">{t("composer.palette.nothing")}</p>}
      </div>
    </aside>
  );
}
