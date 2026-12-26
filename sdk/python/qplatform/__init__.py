"""Python SDK платформы QPlatform: отправка схем Qiskit/OpenQASM на симуляторы и приборы SpinQ.

    from qplatform import Client
    qp = Client("https://qplatform.example", api_key="qp_…")
    job = qp.run(qc, backend="qazsim", shots=1000)
    print(job.counts)

Только стандартная библиотека; qiskit нужен, лишь если передаёте QuantumCircuit.
"""

from __future__ import annotations

import json
import time
import urllib.error
import urllib.request
from dataclasses import dataclass, field
from typing import Any

__all__ = ["Client", "Job", "QPlatformError"]
__version__ = "0.1.0"

TERMINAL = {"COMPLETED", "FAILED", "TIMEOUT", "CANCELLED", "REJECTED"}


class QPlatformError(RuntimeError):
    def __init__(self, status: int, code: str | None, message: str):
        super().__init__(f"{status} {code or ''}: {message}".strip())
        self.status, self.code, self.message = status, code, message


@dataclass
class Job:
    id: str
    status: str
    backend_id: str
    counts: dict[str, int] | None = None
    runtime_ms: float | None = None
    device_id: str | None = None
    twin_job_id: str | None = None
    raw: dict = field(default_factory=dict, repr=False)

    @classmethod
    def from_api(cls, d: dict) -> "Job":
        res = d.get("result") or {}
        return cls(id=d["id"], status=d["status"], backend_id=d["backend_id"], counts=res.get("counts"),
                   runtime_ms=d.get("runtime_ms"), device_id=d.get("device_id"), twin_job_id=d.get("twin_job_id"), raw=d)

    @property
    def probabilities(self) -> dict[str, float]:
        total = sum((self.counts or {}).values()) or 1
        return {k: v / total for k, v in (self.counts or {}).items()}


class Client:
    def __init__(self, url: str, api_key: str, timeout: float = 30.0):
        self.url = url.rstrip("/")
        self.api_key = api_key
        self.timeout = timeout

    # ---------- HTTP ----------
    def _request(self, method: str, path: str, body: Any = None, raw: bool = False):
        data = json.dumps(body).encode() if body is not None else None
        req = urllib.request.Request(self.url + path, data=data, method=method, headers={
            "Authorization": f"Bearer {self.api_key}", "Content-Type": "application/json", "User-Agent": f"qplatform-sdk/{__version__}"})
        try:
            with urllib.request.urlopen(req, timeout=self.timeout) as r:
                payload = r.read()
        except urllib.error.HTTPError as e:
            try:
                d = json.loads(e.read() or b"{}").get("detail", {})
            except ValueError:
                d = {}
            if isinstance(d, dict):
                raise QPlatformError(e.code, d.get("code"), d.get("message") or str(e)) from None
            raise QPlatformError(e.code, None, str(d)) from None
        if raw:
            return payload
        return json.loads(payload) if payload else None

    # ---------- схемы и задачи ----------
    @staticmethod
    def to_qasm(circuit) -> str:
        if isinstance(circuit, str):
            return circuit
        from qiskit import qasm2  # QuantumCircuit → OpenQASM 2

        return qasm2.dumps(circuit)

    def backends(self) -> list[dict]:
        return self._request("GET", "/api/backends")

    def submit(self, circuit, backend: str = "auto", shots: int = 1024, seed: int | None = None) -> Job:
        """Отправить схему (QuantumCircuit или OpenQASM 2/3), не дожидаясь результата."""
        ir = self._request("POST", "/api/circuits/import", {"qasm": self.to_qasm(circuit)})["ir"]
        options = {"seed_simulator": seed, "seed_transpiler": seed} if seed is not None else {}
        return Job.from_api(self._request("POST", "/api/jobs", {"ir": ir, "backend_id": backend, "shots": shots, "options": options}))

    def job(self, job_id: str) -> Job:
        return Job.from_api(self._request("GET", f"/api/jobs/{job_id}"))

    def wait(self, job_id: str, timeout: float = 900, poll: float = 1.0) -> Job:
        t0 = time.monotonic()
        while True:
            j = self.job(job_id)
            if j.status in TERMINAL:
                if j.status != "COMPLETED":
                    raise QPlatformError(0, j.raw.get("error_code"), j.raw.get("error_message") or j.status)
                return j
            if time.monotonic() - t0 > timeout:
                raise TimeoutError(job_id)
            time.sleep(poll)

    def run(self, circuit, backend: str = "auto", shots: int = 1024, seed: int | None = None, timeout: float = 900) -> Job:
        """Отправить схему и дождаться результата. Для SpinQ ожидание включает очередь прибора."""
        return self.wait(self.submit(circuit, backend, shots, seed).id, timeout=timeout)

    def cancel(self, job_id: str) -> Job:
        return Job.from_api(self._request("POST", f"/api/jobs/{job_id}/cancel"))

    def jobs(self, limit: int = 50, tag: str | None = None) -> list[Job]:
        q = f"?limit={limit}" + (f"&tag={urllib.request.quote(tag)}" if tag else "")
        return [Job.from_api(d) for d in self._request("GET", f"/api/jobs{q}")]

    def tag(self, job_id: str, *tags: str) -> Job:
        return Job.from_api(self._request("PATCH", f"/api/jobs/{job_id}", {"tags": list(tags)}))
