// Кнопка «Отменить» с одним подтверждением: первый клик спрашивает, второй — отменяет.

import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { api } from "../api/client";

export function CancelJobButton({ jobId }: { jobId: string }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);

  const cancel = async () => {
    setBusy(true);
    await api(`/api/jobs/${jobId}/cancel`, { method: "POST" }).catch(() => undefined);
    setBusy(false);
    setAsking(false);
    void qc.invalidateQueries({ queryKey: ["jobs"] });
    void qc.invalidateQueries({ queryKey: ["job", jobId] });
  };

  if (!asking)
    return (
      <button className="inline-flex h-9 items-center rounded-[var(--radius-control)] px-3 text-sm font-medium text-bad hover:bg-bad-soft" onClick={() => setAsking(true)}>
        {t("jobs.cancel")}
      </button>
    );
  return (
    <span className="inline-flex items-center gap-2 text-sm" role="group">
      <span className="text-muted">{t("jobs.cancelAsk")}</span>
      <button className="btn text-sm text-bad" disabled={busy} onClick={cancel}>
        {t("jobs.cancelYes")}
      </button>
      <button className="btn text-sm" disabled={busy} onClick={() => setAsking(false)}>
        {t("jobs.cancelNo")}
      </button>
    </span>
  );
}
