"""spinq-agent — мост между платформой и ЯМР-прибором SpinQ (ТЗ §3.5).

Ставится на ПК в одной сети с прибором. Сам ходит в платформу (только исходящие
HTTP-запросы — Redis и БД наружу не открываются):
  • каждые 30 с шлёт статус прибора (online / busy / offline);
  • забирает следующую задачу (уже транспилированную под прибор, OpenQASM 2);
  • исполняет её через SpinQit и отправляет counts обратно.
Прибор обслуживает одну задачу за раз — эксклюзивность обеспечивается тем,
что на один прибор работает ровно один агент.

Настройка — переменные окружения:
  QP_URL            адрес платформы, например https://qplatform.example.org
  QP_AGENT_TOKEN    общий секрет (тот же, что QP_AGENT_TOKEN на сервере)
  DEVICE_ID         id прибора на платформе: spinq_1 … spinq_7
  SPINQ_IP, SPINQ_PORT, SPINQ_USER, SPINQ_PASSWORD — доступ к прибору по сети
  SPINQ_BITORDER    lsb0 (как в Qiskit: q0 — крайний правый бит) или msb0

Запуск:
  python agent.py              — рабочий режим с прибором
  python agent.py --simulate   — без прибора: Aer с шумом (проверка платформы)
  python agent.py --selftest   — прогнать X на q0 на приборе и показать сырой ответ,
                                 чтобы определить SPINQ_BITORDER
"""

import argparse
import json
import logging
import os
import sys
import tempfile
import time
import urllib.error
import urllib.request

log = logging.getLogger("spinq-agent")

HEARTBEAT_EVERY = 30
POLL_EVERY = 2


class Platform:
    def __init__(self, url: str, token: str, device_id: str):
        self.url = url.rstrip("/")
        self.token = token
        self.device_id = device_id

    def _call(self, path: str, body: dict) -> tuple[int, dict | None]:
        req = urllib.request.Request(
            f"{self.url}{path}",
            data=json.dumps(body).encode(),
            method="POST",
            headers={"Content-Type": "application/json", "Authorization": f"Bearer {self.token}"},
        )
        try:
            with urllib.request.urlopen(req, timeout=30) as resp:
                raw = resp.read()
                return resp.status, (json.loads(raw) if raw else None)
        except urllib.error.HTTPError as exc:
            return exc.code, None

    def heartbeat(self, status: str, details: dict | None = None) -> None:
        self._call("/api/agent/heartbeat", {"device_id": self.device_id, "status": status, "details": details or {}})

    def claim(self) -> dict | None:
        code, body = self._call("/api/agent/claim", {"device_id": self.device_id})
        if code == 401:
            raise SystemExit("Платформа отклонила токен агента (QP_AGENT_TOKEN).")
        return body if code == 200 else None

    def report(self, job_id: str, counts: dict | None = None, error: str | None = None, meta: dict | None = None) -> None:
        self._call(f"/api/agent/jobs/{job_id}/result", {"counts": counts, "error": error, "meta": meta or {}})


# ---------- исполнители ----------

def run_on_spinq(qasm2: str, shots: int) -> tuple[dict, dict]:
    """Исполнение на приборе через SpinQit.

    ВНИМАНИЕ: вызовы SpinQit написаны по документации SpinQ и должны быть
    проверены на реальном приборе (--selftest) — модели Gemini / Triangulum
    могут отличаться параметрами подключения.
    """
    from spinqit import NMRConfig, get_compiler, get_nmr  # pip install spinqit

    with tempfile.NamedTemporaryFile("w", suffix=".qasm", delete=False, encoding="utf-8") as f:
        f.write(qasm2)
        path = f.name
    try:
        exe = get_compiler("qasm").compile(path, 0)
        config = NMRConfig()
        config.configure_shots(shots)
        config.configure_ip(os.environ["SPINQ_IP"])
        config.configure_port(int(os.environ.get("SPINQ_PORT", "55444")))
        config.configure_account(os.environ["SPINQ_USER"], os.environ["SPINQ_PASSWORD"])
        config.configure_task(f"qplatform-{int(time.time())}", "QPlatform job")
        result = get_nmr().execute(exe, config)
    finally:
        os.unlink(path)

    raw = getattr(result, "counts", None) or {}
    if not raw and getattr(result, "probabilities", None):
        raw = {k: round(p * shots) for k, p in result.probabilities.items()}
    counts = {}
    msb0 = os.environ.get("SPINQ_BITORDER", "lsb0") == "msb0"
    for key, value in raw.items():
        key = str(key).replace(" ", "")
        counts[key[::-1] if msb0 else key] = counts.get(key[::-1] if msb0 else key, 0) + int(value)
    return counts, {"raw_keys_sample": list(raw)[:4], "device": "spinq-nmr"}


def run_simulated(qasm2: str, shots: int) -> tuple[dict, dict]:
    """Имитация ЯМР-прибора: Aer с деполяризующим шумом, чтобы гистограмма
    отличалась от идеальной, как на настоящем приборе."""
    from qiskit import qasm2 as q2
    from qiskit_aer import AerSimulator
    from qiskit_aer.noise import NoiseModel, depolarizing_error

    circuit = q2.loads(qasm2)
    noise = NoiseModel()
    noise.add_all_qubit_quantum_error(depolarizing_error(0.02, 1), ["h", "x", "y", "z", "rx", "ry", "rz", "s", "sdg", "t", "tdg", "p", "u"])
    noise.add_all_qubit_quantum_error(depolarizing_error(0.06, 2), ["cx", "cy", "cz", "swap"])
    time.sleep(2)  # прибор не мгновенный
    result = AerSimulator(noise_model=noise).run(circuit, shots=shots).result()
    return {str(k): int(v) for k, v in result.get_counts().items()}, {"device": "simulated-nmr"}


def main() -> None:
    parser = argparse.ArgumentParser(description="QPlatform spinq-agent")
    parser.add_argument("--simulate", action="store_true", help="без прибора: Aer с шумом")
    parser.add_argument("--selftest", action="store_true", help="X на q0 на приборе, показать сырой ответ")
    args = parser.parse_args()
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")

    execute = run_simulated if args.simulate else run_on_spinq
    if args.selftest:
        qasm = 'OPENQASM 2.0;\ninclude "qelib1.inc";\nqreg q[2];\ncreg c[2];\nx q[0];\nmeasure q -> c;\n'
        counts, meta = execute(qasm, 1000)
        print("Ответ прибора:", counts, meta)
        print("Если доминирует '01' — порядок как в Qiskit (SPINQ_BITORDER=lsb0); если '10' — поставьте msb0.")
        return

    try:
        platform = Platform(os.environ["QP_URL"], os.environ["QP_AGENT_TOKEN"], os.environ.get("DEVICE_ID", "spinq_1"))
    except KeyError as exc:
        sys.exit(f"Не задана переменная окружения {exc}")

    log.info("агент %s запущен (%s), платформа %s", platform.device_id, "имитация" if args.simulate else "прибор", platform.url)
    last_beat = 0.0
    while True:
        try:
            if time.time() - last_beat > HEARTBEAT_EVERY:
                platform.heartbeat("online")
                last_beat = time.time()
            job = platform.claim()
            if job is None:
                time.sleep(POLL_EVERY)
                continue
            log.info("задача %s: %s кубита, %s shots", job["job_id"], job["n_qubits"], job["shots"])
            platform.heartbeat("busy")
            try:
                counts, meta = execute(job["qasm2"], job["shots"])
                platform.report(job["job_id"], counts=counts, meta=meta)
                log.info("задача %s выполнена", job["job_id"])
            except Exception as exc:  # noqa: BLE001 — любая ошибка прибора уходит пользователю
                log.exception("задача %s: ошибка", job["job_id"])
                platform.report(job["job_id"], error=f"Ошибка прибора: {exc}")
            platform.heartbeat("online")
            last_beat = time.time()
        except (urllib.error.URLError, ConnectionError, TimeoutError) as exc:
            log.warning("платформа недоступна: %s — повтор через 10 с", exc)
            time.sleep(10)


if __name__ == "__main__":
    main()
