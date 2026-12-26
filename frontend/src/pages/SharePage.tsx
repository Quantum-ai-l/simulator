// Публичная страница схемы по ссылке /s/:token — без входа: схема, OpenQASM и результат последнего запуска.
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, useNavigate, useParams } from "react-router-dom";
import { Atom, Workflow } from "lucide-react";
import type { Shared } from "../api/lab";
import { toQasm3 } from "../composer/codegen";
import { useComposer } from "../composer/store";
import { btn, Card, EmptyState, Skeleton } from "../ui";
import { BarList } from "../ui/charts";

export function SharePage() {
  const { t, i18n } = useTranslation();
  const { token } = useParams();
  const nav = useNavigate();
  const [data, setData] = useState<Shared | null>(null);
  const [missing, setMissing] = useState(false);
  useEffect(() => {
    fetch(`/api/share/${token}`).then(async (r) => (r.ok ? setData(await r.json()) : setMissing(true))).catch(() => setMissing(true));
  }, [token]);
  const open = () => { if (data) { useComposer.getState().load(data.ir, { id: null, name: data.name }); nav("/composer"); } };
  const counts = data?.result?.counts;
  const total = counts ? Object.values(counts).reduce((a, b) => a + b, 0) || 1 : 1;
  return (
    <div className="min-h-screen bg-bg">
      <header className="flex h-14 items-center justify-between border-b border-line bg-panel px-4 sm:px-6">
        <Link to="/" className="flex items-center gap-2 font-semibold text-ink"><Atom size={20} className="text-accent-ink" aria-hidden />QPlatform</Link>
        <Link to="/login" className={btn.secondary}>{t("share.signIn")}</Link>
      </header>
      <main className="mx-auto max-w-4xl px-4 py-8 sm:px-6">
        {missing ? <Card><EmptyState>{t("share.missing")}</EmptyState></Card> : !data ? <Skeleton className="h-64 w-full" /> : (
          <>
            <p className="text-xs font-medium text-muted">{t("share.kicker")}</p>
            <h1 className="mb-1 mt-1 text-2xl font-semibold text-ink">{data.name}</h1>
            <p className="mb-6 text-sm text-muted">{t("share.meta", { q: data.n_qubits, d: data.depth })}{data.author ? `, ${data.author}` : ""}, {new Date(data.updated_at).toLocaleDateString(i18n.language === "en" ? "en-GB" : "ru-RU")}</p>
            <div className="grid gap-6 md:grid-cols-2">
              <Card title="OpenQASM 3"><pre className="max-h-96 overflow-auto text-xs leading-relaxed">{toQasm3(data.ir)}</pre></Card>
              <Card title={t("share.result")}>
                {counts ? (
                  <>
                    <p className="mb-3 text-xs text-muted">{data.result!.backend_id}, {t("results.shotsN", { n: data.result!.shots })}</p>
                    <BarList items={Object.entries(counts).sort((a, b) => b[1] - a[1]).slice(0, 12).map(([k, v]) => ({ label: `|${k}⟩`, value: v / total }))} format={(v) => `${(v * 100).toFixed(1)} %`} />
                  </>
                ) : <p className="text-sm text-muted">{t("share.noResult")}</p>}
              </Card>
            </div>
            <button type="button" className={`${btn.primary} mt-6`} onClick={open}><Workflow size={16} aria-hidden />{t("share.openCopy")}</button>
            <p className="mt-2 text-xs text-muted">{t("share.copyHint")}</p>
          </>
        )}
      </main>
    </div>
  );
}
