// Импорт OpenQASM 2/3: разбор и раскладка по колонкам делаются на сервере (Qiskit),
// чтобы не дублировать парсер QASM на фронтенде.

import { useState } from "react";
import { useTranslation } from "react-i18next";
import { type ApiError, api } from "../../api/client";
import type { Problem } from "../../i18n/problems";
import { useProblemText } from "../../i18n/useProblemText";
import type { CircuitIR } from "../ir";

export function ImportPanel({ onImported, onClose }: { onImported: (ir: CircuitIR) => void; onClose: () => void }) {
  const { t } = useTranslation();
  const pt = useProblemText();
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<Problem | null>(null);

  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      const { ir } = await api<{ ir: CircuitIR }>("/api/circuits/import", { method: "POST", json: { qasm: text } });
      onImported(ir);
    } catch (e) {
      setError(e as ApiError);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="panel space-y-2 p-3">
      <div className="flex items-center justify-between">
        <span className="text-sm font-medium">{t("composer.import.title")}</span>
        <button className="text-sm text-muted hover:text-ink" onClick={onClose} aria-label={t("common.close")}>
          ✕
        </button>
      </div>
      <textarea
        className="input h-40 w-full font-mono text-xs"
        placeholder={t("composer.import.placeholder")}
        value={text}
        onChange={(e) => setText(e.target.value)}
        aria-label={t("composer.import.title")}
      />
      <div className="flex flex-wrap items-center gap-2">
        <label className="btn cursor-pointer">
          {t("composer.import.file")}
          <input
            type="file"
            accept=".qasm,.txt"
            className="hidden"
            onChange={async (e) => {
              const file = e.target.files?.[0];
              if (file) setText(await file.text());
            }}
          />
        </label>
        <button className="btn-primary" disabled={busy || !text.trim()} onClick={submit}>
          {t("composer.import.submit")}
        </button>
        <span className="text-xs text-muted">{t("composer.import.hint")}</span>
      </div>
      {error && <p className="rounded-[var(--radius-control)] bg-bad-soft p-2 text-sm text-bad">{pt(error)}</p>}
    </div>
  );
}
