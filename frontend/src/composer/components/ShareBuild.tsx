// Панели редактора: «Собрать по описанию» (помощник строит схему) и «Поделиться» (ссылка только для просмотра).
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Copy, Link2, FileText, X } from "lucide-react";
import { type ApiError, api } from "../../api/client";
import type { Problem } from "../../i18n/problems";
import { useProblemText } from "../../i18n/useProblemText";
import type { CircuitIR } from "../ir";

const EXAMPLES = ["bell", "ghz", "grover", "qft", "teleport", "bv"] as const;

export function BuildPanel({ onBuilt, onClose }: { onBuilt: (ir: CircuitIR, name: string) => void; onClose: () => void }) {
  const { t, i18n } = useTranslation();
  const pt = useProblemText();
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<Problem | null>(null);
  const go = async (prompt: string) => {
    setBusy(true); setError(null);
    try {
      const r = await api<{ ir: CircuitIR; name: string | null; source: string }>("/api/assistant/build", { method: "POST", json: { prompt, lang: i18n.language } });
      onBuilt(r.ir, r.name ? t(`build.names.${r.name}`, { defaultValue: prompt.slice(0, 40) }) : prompt.slice(0, 40));
    } catch (e) { setError(e as ApiError); } finally { setBusy(false); }
  };
  return (
    <section className="panel space-y-3 p-3" aria-label={t("build.title")}>
      <div className="flex items-center gap-2 text-sm font-medium text-ink"><FileText size={16} className="text-accent-ink" aria-hidden />{t("build.title")}
        <button type="button" className="btn-ghost ml-auto text-muted" onClick={onClose} aria-label={t("common.close")}><X size={16} /></button></div>
      <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); if (text.trim()) void go(text); }}>
        <input autoFocus className="input flex-1" value={text} onChange={(e) => setText(e.target.value)} placeholder={t("build.placeholder")} aria-label={t("build.title")} maxLength={1000} />
        <button type="submit" className="btn-primary" disabled={busy || !text.trim()}>{busy ? t("build.busy") : t("build.go")}</button>
      </form>
      <div className="flex flex-wrap gap-1.5">
        {EXAMPLES.map((k) => (
          <button key={k} type="button" disabled={busy} onClick={() => { const p = t(`build.ex.${k}`); setText(p); void go(p); }}
            className="rounded-[var(--radius-control)] border border-line px-2.5 py-1 text-xs text-muted hover:border-accent hover:text-accent-ink">{t(`build.ex.${k}`)}</button>
        ))}
      </div>
      <p className="text-xs text-muted">{t("build.hint")}</p>
      {error && <p role="alert" className="text-sm text-bad">{pt(error)}</p>}
    </section>
  );
}

export function SharePanel({ circuitId, onClose }: { circuitId: number | null; onClose: () => void }) {
  const { t } = useTranslation();
  const [link, setLink] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false);
  const make = async () => {
    if (!circuitId) return;
    setBusy(true);
    try {
      const r = await api<{ token: string }>(`/api/circuits/${circuitId}/share`, { method: "POST" });
      const url = `${window.location.origin}/s/${r.token}`;
      setLink(url);
      await navigator.clipboard?.writeText(url).then(() => setCopied(true), () => undefined);
    } finally { setBusy(false); }
  };
  const revoke = async () => { if (circuitId) { await api(`/api/circuits/${circuitId}/share`, { method: "DELETE" }); setLink(null); setCopied(false); } };
  return (
    <section className="panel space-y-3 p-3" aria-label={t("share.title")}>
      <div className="flex items-center gap-2 text-sm font-medium text-ink"><Link2 size={16} className="text-accent-ink" aria-hidden />{t("share.title")}
        <button type="button" className="btn-ghost ml-auto text-muted" onClick={onClose} aria-label={t("common.close")}><X size={16} /></button></div>
      {!circuitId ? <p className="text-sm text-muted">{t("share.saveFirst")}</p> : link ? (
        <>
          <div className="flex gap-2"><input readOnly className="input flex-1 font-mono text-xs" value={link} aria-label={t("share.link")} onFocus={(e) => e.currentTarget.select()} />
            <button type="button" className="btn" onClick={() => void navigator.clipboard?.writeText(link).then(() => setCopied(true))}><Copy size={14} aria-hidden />{copied ? t("share.copied") : t("share.copy")}</button></div>
          <p className="text-xs text-muted">{t("share.linkHint")}</p>
          <button type="button" className="btn-ghost text-sm text-bad" onClick={() => void revoke()}>{t("share.revoke")}</button>
        </>
      ) : (
        <>
          <p className="text-sm text-muted">{t("share.explain")}</p>
          <button type="button" className="btn-primary" disabled={busy} onClick={() => void make()}>{t("share.create")}</button>
        </>
      )}
    </section>
  );
}
