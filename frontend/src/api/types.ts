import type { CircuitIR } from "../composer/ir";
import type { Problem } from "../i18n/problems";

export interface User {
  id: number;
  email: string;
  full_name: string;
  role: "guest" | "researcher" | "admin";
  organization: string;
  is_active: boolean;
}

export interface Me {
  user: User;
  quota: Record<string, number>;
  usage: { jobs_24h: number; active_jobs: number; gpu_seconds_24h: number };
}

/** Модель шума Aer: вероятности ошибок однокубитного гейта, CX и считывания (0…0,5). */
export interface NoiseSpec {
  preset: "nisq" | "custom";
  p1: number;
  p2: number;
  readout: number;
}

export interface Backend {
  id: string;
  display_name: string;
  kind: "simulator" | "local_hw" | "remote_qpu";
  provider: string;
  device: string;
  queue: string;
  min_role: string;
  n_qubits: number;
  methods: string[];
  basis_gates: string[] | null;
  coupling_map: [number, number][] | null;
  supports_noise: boolean;
  max_shots: number;
  enabled: boolean;
  status: "online" | "busy" | "offline" | "calibrating" | "disabled";
  queue_length: number;
  allowed: boolean;
  members?: string[]; // у общего бэкенда SpinQ — id приборов
  devices_free?: number;
  devices_total?: number;
  pool?: string; // у отдельного прибора — id общего бэкенда
}

export type JobStatus =
  | "CREATED" | "VALIDATING" | "REJECTED" | "QUEUED" | "TRANSPILING" | "RUNNING" | "COMPLETED" | "FAILED" | "TIMEOUT" | "CANCELLED";

export const TERMINAL: JobStatus[] = ["REJECTED", "COMPLETED", "FAILED", "TIMEOUT", "CANCELLED"];

interface CircuitStats {
  num_qubits: number;
  depth: number;
  gates: number;
  two_qubit_gates: number;
  basis: string[];
  count_ops: Record<string, number>;
}

export interface Job {
  id: string;
  backend_id: string;
  job_type: string;
  status: JobStatus;
  shots: number;
  n_qubits: number;
  circuit_id: number | null;
  submitted_at: string;
  started_at: string | null;
  finished_at: string | null;
  runtime_ms: number | null;
  error_code: string | null;
  error_message: string | null;
  error_params: Record<string, unknown>;
  warnings: Problem[];
  options: {
    method: string;
    optimization_level: number | null;
    seed_transpiler: number;
    seed_simulator: number;
    noise?: NoiseSpec | null;
  };
  twin_job_id: string | null;
  twin_of: string | null;
  device_id?: string | null; // на каком приборе SpinQ считали
  tags?: string[];
  transpile_metrics?: { before: CircuitStats; after: CircuitStats; layout: number[] | null; estimated_fidelity: number | null } | null;
  transpiled_qasm?: string | null;
  ir?: CircuitIR;
  result?: { counts: Record<string, number> | null; statevector: [number, number][] | null; meta: Record<string, unknown> } | null;
}

export interface CircuitSummary {
  id: number;
  name: string;
  n_qubits: number;
  depth: number;
  version: number;
  updated_at: string;
}
