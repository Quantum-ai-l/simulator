import { useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import { useTranslation } from "react-i18next";
import { Link, useParams } from "react-router-dom";
import { api } from "../api/client";
import { useJob, useJobs } from "../api/hooks";
import { AmbientBackground } from "../AmbientBackground";
import { TERMINAL } from "../api/types";
import { useAssistant } from "../assistant/store";
import { ResultView, StatusChip } from "../results/ResultView";

export function JobsPage() {
  const { t, i18n } = useTranslation();
  const qc = useQueryClient();
  const { data: jobs, isLoading } = useJobs();
  const cancel = async (id: string) => {
    await api(`/api/jobs/${id}/cancel`, { method: "POST" }).catch(() => undefined);
    void qc.invalidateQueries({ queryKey: ["jobs"] });
  };

  return (
    <>
      <AmbientBackground scene="pipeline" labels={(["QUEUED", "TRANSPILING", "RUNNING", "COMPLETED"] as const).map((k) => t(`jobs.status.${k}`))} activity={Math.min(1, (jobs ?? []).filter((j) => !TERMINAL.includes(j.status)).length / 3)} />
      <div className="relative z-10 mx-auto max-w-7xl p-4 sm:p-6">
        <h1 className="mb-4 text-2xl font-semibold">{t("jobs.title")}</h1>
        <div className="panel overflow-x-auto">
          <table className="w-full text-sm [&_td]:px-3 [&_td]:whitespace-nowrap [&_th]:px-3 [&_th]:whitespace-nowrap">
            <thead className="text-left text-xs text-muted">
              <tr className="border-b border-line">
                <th className="px-3 py-2">{t("jobs.submitted")}</th>
                <th>{t("jobs.backend")}</th>
                <th>{t("jobs.statusCol")}</th>
                <th>{t("jobs.qubits")}</th>
                <th>{t("jobs.shots")}</th>
                <th>{t("jobs.runtime")}</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {isLoading && (
                <tr>
                  <td className="px-3 py-3 text-muted" colSpan={7}>
                    {t("common.loading")}
                  </td>
                </tr>
              )}
              {jobs?.length === 0 && (
                <tr>
                  <td className="px-3 py-3 text-muted" colSpan={7}>
                    {t("jobs.empty")}
                  </td>
                </tr>
              )}
              {jobs?.map((j) => (
                <tr key={j.id} className="border-b border-line last:border-b-0 hover:bg-sunken">
                  <td className="px-3 py-2">
                    <Link className="text-accent hover:underline" to={`/jobs/${j.id}`}>
                      {new Date(j.submitted_at + (j.submitted_at.endsWith("Z") || j.submitted_at.includes("+") ? "" : "Z")).toLocaleString(i18n.language)}
                    </Link>
                    {j.job_type === "digital_twin" && <span className="ml-2 text-xs text-muted">{t("jobs.twin")}</span>}
                  </td>
                  <td className="font-mono text-xs">{j.backend_id}</td>
                  <td>
                    <StatusChip status={j.status} />
                  </td>
                  <td>{j.n_qubits}</td>
                  <td>{j.shots}</td>
                  <td>{j.runtime_ms !== null ? `${(j.runtime_ms / 1000).toFixed(2)} s` : "—"}</td>
                  <td className="pr-3 text-right">
                    {!TERMINAL.includes(j.status) && (
                      <button className="btn text-xs" onClick={() => cancel(j.id)}>
                        {t("jobs.cancel")}
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </>
  );
}

export function JobPage() {
  const { t } = useTranslation();
  const { id } = useParams();
  const { data: job } = useJob(id);
  useEffect(() => {
    if (id) useAssistant.getState().setJobId(id); // «Почему такой результат?» — про открытую задачу
  }, [id]);
  return (
    <div className="mx-auto max-w-7xl space-y-3 p-4 sm:p-6">
      <div className="flex items-center gap-3">
        <Link to="/jobs" className="text-sm text-accent hover:underline">
          ← {t("jobs.title")}
        </Link>
        <span className="font-mono text-xs text-muted">{id}</span>
        {job?.twin_of && (
          <Link to={`/jobs/${job.twin_of}`} className="text-sm text-accent hover:underline">
            {t("jobs.twinOf")}
          </Link>
        )}
      </div>
      <div className="panel p-4">{id && <ResultView jobId={id} />}</div>
      {job?.transpiled_qasm && (
        <details className="panel p-4">
          <summary className="cursor-pointer text-sm font-medium">{t("jobs.transpiledQasm")}</summary>
          <pre className="mt-2 max-h-96 overflow-auto rounded-md bg-sunken p-3 font-mono text-xs">{job.transpiled_qasm}</pre>
        </details>
      )}
    </div>
  );
}
