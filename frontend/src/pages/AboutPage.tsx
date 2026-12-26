// «О нас»: лаборатория.

import { ExternalLink } from "lucide-react";
import { useTranslation } from "react-i18next";
import { btn, PageHeader } from "../ui";

const SITE = import.meta.env.VITE_SITE_URL;

export function AboutPage() {
  const { t } = useTranslation();
  return (
    <>
      <PageHeader
        title={t("about.title")}
        subtitle={t("about.subtitle")}
        actions={SITE && <a href={SITE} target="_blank" rel="noreferrer" className={btn.secondary}>{t("about.site")} <ExternalLink size={14} aria-hidden /></a>}
      />
      <section className="mb-8 rounded-[var(--radius-card)] border border-line bg-night p-6 text-white">
        <p className="max-w-3xl text-[15px] leading-relaxed text-white/90">{t("about.intro")}</p>
      </section>
    </>
  );
}
