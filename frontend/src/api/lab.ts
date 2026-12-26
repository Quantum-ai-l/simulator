// Клиент для разделов: калибровка, бронь, API-ключи, ноутбуки, аналитика, публичные ссылки.
import { useQuery } from "@tanstack/react-query";
import { api } from "./client";
import type { CircuitIR } from "../composer/ir";

interface CalRun { id: number; slot: string; status: "QUEUED" | "COMPLETED" | "FAILED"; fidelity: number | null; tvd: number | null; counts: Record<string, number> | null; error: string | null; job_id: string | null; created_at: string; finished_at: string | null }
export interface Calibration { backend_id: string; calibrated: boolean; threshold: number; last: CalRun | null; mean_7d: number | null; warning: boolean; properties: Record<string, number | string> | null; status_updated_at: string | null; runs: CalRun[] }
export const useCalibration = (id: string | undefined, days = 30) =>
  useQuery({ queryKey: ["calibration", id, days], queryFn: () => api<Calibration>(`/api/backends/${id}/calibration?days=${days}`), enabled: !!id,
    refetchInterval: (q) => (q.state.data?.runs.some((r) => r.status === "QUEUED") ? 4000 : 60_000) });

export interface Reservation { id: number; backend_id: string; title: string; starts_at: string; ends_at: string; owner: string; mine: boolean; allowed: boolean }
export const useReservations = (start: Date, end: Date) =>
  useQuery({ queryKey: ["reservations", start.toISOString(), end.toISOString()], queryFn: () => api<Reservation[]>(`/api/reservations?start=${encodeURIComponent(start.toISOString())}&end=${encodeURIComponent(end.toISOString())}`) });
export const useActiveReservations = () =>
  useQuery({ queryKey: ["reservations", "active"], queryFn: () => api<Reservation[]>("/api/reservations/active"), refetchInterval: 60_000, retry: false });

export interface ApiKey { id: number; name: string; prefix: string; created_at: string; last_used_at: string | null; key?: string }
export const useApiKeys = () => useQuery({ queryKey: ["apikeys"], queryFn: () => api<ApiKey[]>("/api/keys") });

export interface Cell { id: string; type: "code" | "markdown"; source: string; output?: string }
export interface NotebookSummary { id: number; name: string; n_cells: number; created_at: string; updated_at: string }
export interface Notebook extends NotebookSummary { cells: Cell[] }
export const useNotebooks = () => useQuery({ queryKey: ["notebooks"], queryFn: () => api<NotebookSummary[]>("/api/notebooks") });

export interface Analytics {
  days: number; totals: { users: number; active_users: number; jobs: number; failed: number; };
  heatmap: number[][]; per_day: { day: string; jobs: number; failed: number }[];
  by_backend: { backend_id: string; jobs: number; failed: number; runtime_ms: number }[];
  by_role: { role: string; jobs: number; users: number }[];
  top_users: { email: string; role: string; jobs: number; runtime_ms: number }[];
}
export const useAnalytics = (days: number) => useQuery({ queryKey: ["analytics", days], queryFn: () => api<Analytics>(`/api/admin/analytics?days=${days}`) });

export interface Shared { name: string; ir: CircuitIR; n_qubits: number; depth: number; updated_at: string; author: string | null; result: { backend_id: string; shots: number; counts: Record<string, number> | null; finished_at: string } | null }
