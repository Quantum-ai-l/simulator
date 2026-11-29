import { useQuery } from "@tanstack/react-query";
import { api } from "./client";
import { type Backend, type CircuitSummary, type Job, type Me, TERMINAL } from "./types";

export const useMe = () =>
  useQuery({ queryKey: ["me"], queryFn: () => api<Me>("/api/auth/me"), retry: false, staleTime: 30_000 });

export const useBackends = () =>
  useQuery({ queryKey: ["backends"], queryFn: () => api<Backend[]>("/api/backends"), refetchInterval: 15_000 });

export const useCircuits = () => useQuery({ queryKey: ["circuits"], queryFn: () => api<CircuitSummary[]>("/api/circuits") });

export const useJobs = () =>
  useQuery({ queryKey: ["jobs"], queryFn: () => api<Job[]>("/api/jobs?limit=100"), refetchInterval: 5_000 });

/** Задача с опросом, пока она не завершилась. WebSocket-статусы — следующий шаг. */
export const useJob = (id: string | null | undefined) =>
  useQuery({
    queryKey: ["job", id],
    queryFn: () => api<Job>(`/api/jobs/${id}`),
    enabled: !!id,
    refetchInterval: (q) => (q.state.data && TERMINAL.includes(q.state.data.status) ? false : 700),
  });
