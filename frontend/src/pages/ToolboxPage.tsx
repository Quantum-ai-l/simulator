// Quantum Toolbox: каталог готовых алгоритмов (примеры редактора) и блоков-шаблонов QML.
// Примеры открываются в редакторе по ссылке /composer?example=<id>; шаблоны вставляются из палитры редактора.
import { Boxes } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { EXAMPLES } from "../composer/examples";
import { TEMPLATES } from "../composer/templates";
import { btn, Card, PageHeader, StatusPill } from "../ui";

export function ToolboxPage() {
  const { t } = useTranslation();
  const groups = ["embedding", "ansatz", "algorithm"] as const;
  return (
    <>
      <PageHeader title={t("shell.nav.toolbox")} subtitle={t("tool.subtitle")} />
      <h2 className="mb-3 text-[15px] font-semibold text-ink">{t("tool.algorithms")}</h2>
      <div className="mb-8 grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
        {EXAMPLES.map((ex) => {
          const ir = ex.build();
          const qubits = ir.qregs.reduce((s, r) => s + r.size, 0);
          return (
            <Card key={ex.id} className="flex flex-col">
              <div className="mb-2 flex items-center justify-between gap-2">
                <h3 className="font-semibold text-ink">{t(`examples.${ex.id}`)}</h3>
                <StatusPill tone="accent">{t("tool.qubits", { count: qubits })}</StatusPill>
              </div>
              <p className="mb-4 text-sm text-muted">{t(`tool.ex.${ex.id}`, { defaultValue: t("tool.exDefault") })}</p>
              <Link to={`/composer?example=${ex.id}`} className={`${btn.secondary} mt-auto self-start`}>
                {t("tool.open")}
              </Link>
            </Card>
          );
        })}
      </div>
      <h2 className="mb-3 text-[15px] font-semibold text-ink">{t("tool.templates")}</h2>
      <div className="grid gap-4 md:grid-cols-3">
        {groups.map((g) => (
          <Card key={g} title={t(`tool.group.${g}`)}>
            <ul className="space-y-2">
              {TEMPLATES.filter((tp) => tp.group === g).map((tp) => (
                <li key={tp.name} className="flex items-center justify-between gap-2 text-sm">
                  <span className="flex items-center gap-2 font-mono text-ink"><Boxes size={14} className="text-accent-ink" aria-hidden />{tp.label}</span>
                  <span className="text-xs text-muted">{t("tool.minQ", { count: tp.minQubits })}</span>
                </li>
              ))}
            </ul>
          </Card>
        ))}
      </div>
      <p className="mt-4 text-sm text-muted">{t("tool.templatesHint")}</p>
    </>
  );
}
