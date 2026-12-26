"""spinq-agent — мост между платформой и ЯМР-прибором SpinQ (ТЗ §3.5).

Ставится на ПК в одной сети с прибором. Сам ходит в платформу (только исходящие
HTTP-запросы — Redis и БД наружу не открываются):
  • каждые 30 с шлёт статус прибора (online / busy / offline);
  • забирает следующую задачу (уже транспилированную под прибор, OpenQASM 2);
  • исполняет её через SpinQit и отправляет counts обратно.
Прибор обслуживает одну задачу за раз — эксклюзивность обеспечивается тем,
что на один прибор работает ровно один агент.

Настройка — переменные окружения:
  QP_URL            адрес платформы, например https://quantum.example.com
  QP_AGENT_TOKEN    общий секрет (тот же, что QP_AGENT_TOKEN на сервере)
  DEVICE_ID         id прибора на платформе: spinq_1 … spinq_7
  SPINQ_IP, SPINQ_PORT — адрес прибора. Логин и пароль приходят с платформы вместе
                    с задачей (их вводит пользователь); SPINQ_USER/SPINQ_PASSWORD — запасной вариант
  SPINQ_BITORDER    lsb0 (как в Qiskit: q0 — крайний правый бит) или msb0

Запуск:
  python agent.py              — рабочий режим с прибором
  python agent.py --simulate   — без прибора: эмулятор Gemini из qazsim (или Aer с шумом)
  python agent.py --devices spinq_1=192.168.1.15,spinq_2=192.168.1.18
                               — все приборы одной командой в одном окне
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
# Запасной предел, сколько секунд ждать прибор. Обычная задача на 1024 shots идёт ~30 с.
# Предел взят с большим запасом, чтобы не обрывать честно долгие задачи;
# раньше задачу может остановить сам пользователь кнопкой «Отменить».
JOB_TIMEOUT = int(os.environ.get("SPINQ_TIMEOUT", "900"))
CHECK_EVERY = 5  # как часто во время задачи спрашивать платформу, не отменена ли она


class DeviceTimeout(Exception):
    pass


class JobCancelled(Exception):
    pass


def run_watched(fn, args: tuple, is_cancelled, still_busy) -> tuple[dict, dict]:
    """Запускает fn в отдельном потоке. Пока она идёт, каждые CHECK_EVERY секунд
    проверяет отмену и сообщает платформе, что прибор занят.
    Ждёт не дольше JOB_TIMEOUT секунд."""
    import threading

    box: dict = {}

    def target() -> None:
        try:
            box["value"] = fn(*args)
        except BaseException as exc:  # noqa: BLE001
            box["error"] = exc

    thread = threading.Thread(target=target, daemon=True)
    thread.start()
    started = last_beat = time.time()
    while True:
        thread.join(CHECK_EVERY)
        if not thread.is_alive():
            break
        if time.time() - started > JOB_TIMEOUT:
            raise DeviceTimeout()
        try:
            if is_cancelled():
                raise JobCancelled()
            if time.time() - last_beat > HEARTBEAT_EVERY:
                still_busy()
                last_beat = time.time()
        except (urllib.error.URLError, ConnectionError, TimeoutError):
            pass  # платформа на миг недоступна — просто ждём прибор дальше
    if "error" in box:
        raise box["error"]
    return box["value"]


def run_with_timeout(fn, *args):
    """То же без проверки отмены — для --selftest и тестов."""
    return run_watched(fn, args, lambda: False, lambda: None)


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

    def is_cancelled(self, job_id: str) -> bool:
        req = urllib.request.Request(f"{self.url}/api/agent/jobs/{job_id}/status",
                                     headers={"Authorization": f"Bearer {self.token}"})
        try:
            with urllib.request.urlopen(req, timeout=10) as resp:
                return json.loads(resp.read()).get("status") == "CANCELLED"
        except urllib.error.HTTPError:
            return False

    def report(self, job_id: str, counts: dict | None = None, error: str | None = None, meta: dict | None = None) -> None:
        self._call(f"/api/agent/jobs/{job_id}/result", {"counts": counts, "error": error, "meta": meta or {}})


# ---------- исполнители ----------

def measure_map(qasm2: str) -> tuple[int, dict[int, int]]:
    """Какой физический кубит записан в какой классический бит: (ширина регистра, {бит: кубит}).

    Транспилятор может переставить кубиты (layout) и записать перестановку только в строки
    measure: «measure q[0] -> c[1]». Прибор же отдаёт вероятности по физическим кубитам,
    поэтому без этой карты X на q1 выглядел бы как X на q0 (найдено в E2, 26.12.2026).
    """
    import re

    cregs = re.findall(r"\bcreg\s+\w+\s*\[\s*(\d+)\s*\]\s*;", qasm2)
    if len(cregs) != 1:
        raise ValueError("прибор SpinQ поддерживает схемы только с одним классическим регистром")
    width = int(cregs[0])
    mapping: dict[int, int] = {}
    for qi, ci in re.findall(r"\bmeasure\s+\w+\s*(?:\[\s*(\d+)\s*\])?\s*->\s*\w+\s*(?:\[\s*(\d+)\s*\])?\s*;", qasm2):
        if qi == "" and ci == "":  # measure q -> c;
            mapping.update({i: i for i in range(width)})
        elif qi != "" and ci != "":
            mapping[int(ci)] = int(qi)
        else:
            raise ValueError("не удалось разобрать строку measure в схеме")
    return width, mapping


def to_clbits(counts: dict, measures: tuple[int, dict[int, int]]) -> dict:
    """Ключи по физическим кубитам (как в Qiskit: q0 справа) → ключи по классическим битам.
    Бит, в который ничего не измеряли, остаётся 0, как в Qiskit."""
    width, mapping = measures
    out: dict[str, int] = {}
    for key, value in counts.items():
        def qubit(q: int) -> str:
            return key[len(key) - 1 - q] if q < len(key) else "0"

        new = "".join(qubit(mapping[j]) if j in mapping else "0" for j in reversed(range(width)))
        out[new] = out.get(new, 0) + value
    return out


def run_on_spinq(qasm2: str, shots: int, user: str | None = None, password: str | None = None) -> tuple[dict, dict]:
    """Исполнение на приборе через SpinQit — так же, как в рабочем quantum-lab (app/device.py).

    Прибор сам измеряет все кубиты и отдаёт вероятности, поэтому measure/creg
    из схемы убираем, а вероятности переводим в counts.
    """
    import re

    from spinqit import NMRConfig, get_compiler, get_nmr  # spinqit 0.3.x, Python 3.10

    measures = measure_map(qasm2)  # до удаления measure: в них записана перестановка кубитов
    qasm2 = re.sub(r"\b(measure|creg|barrier)\b[^;]*;", "", qasm2)
    with tempfile.NamedTemporaryFile("w", suffix=".qasm", delete=False, encoding="utf-8") as f:
        f.write(qasm2)
        path = f.name
    try:
        exe = get_compiler("qasm").compile(path, 0)
        if exe is None:
            raise RuntimeError("SpinQit не смог скомпилировать схему")
        config = NMRConfig()
        config.configure_shots(shots)
        config.configure_ip(os.environ["SPINQ_IP"])
        config.configure_port(int(os.environ.get("SPINQ_PORT", "8989")))
        # Логин владельца задачи приходит с платформы; переменные окружения — запасной вариант.
        user = user or os.environ.get("SPINQ_USER")
        password = password or os.environ.get("SPINQ_PASSWORD")
        if not user or not password:
            raise RuntimeError("нет логина и пароля SpinQ: пользователь не ввёл их на платформе")
        config.configure_account(user, password)
        config.configure_task(f"qplatform-{int(time.time())}", "QPlatform job")
        result = get_nmr().execute(exe, config)
    finally:
        os.unlink(path)

    raw = getattr(result, "counts", None) or {}
    if not raw and getattr(result, "probabilities", None):
        raw = {k: round(float(p) * shots) for k, p in result.probabilities.items()}
        raw = {k: v for k, v in raw.items() if v > 0}
    counts = {}
    msb0 = os.environ.get("SPINQ_BITORDER", "lsb0") == "msb0"
    for key, value in raw.items():
        key = str(key).replace(" ", "")
        counts[key[::-1] if msb0 else key] = counts.get(key[::-1] if msb0 else key, 0) + int(value)
    return to_clbits(counts, measures), {"raw_keys_sample": list(raw)[:4], "device": "spinq-nmr",
                                         "measure_map": {str(c): q for c, q in sorted(measures[1].items())}}


def run_simulated(qasm2: str, shots: int, user: str | None = None, password: str | None = None) -> tuple[dict, dict]:
    """Имитация ЯМР-прибора. Сначала пробуем цифровой двойник Gemini Mini Pro из qazsim,
    если его нет — Aer с деполяризующим шумом."""
    try:
        from qazsim import GeminiMiniPro
        from qazsim import qasm2 as qz_qasm2
    except ImportError:
        pass
    else:
        time.sleep(2)  # прибор не мгновенный
        result = GeminiMiniPro().run(qz_qasm2.loads(qasm2), shots=shots).result()
        return {str(k): int(v) for k, v in result.get_counts().items()}, {"device": "qazsim-gemini-mini-pro"}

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


def run_many(spec: str, simulate: bool) -> None:
    """Несколько приборов в одном окне: на каждый прибор — свой дочерний процесс агента.

    Процессы отдельные, чтобы зависший или упавший прибор не мешал остальным.
    Упавший процесс перезапускается через 10 с. Ctrl+C останавливает все.
    """
    import subprocess
    import threading

    devices: list[tuple[str, str]] = []
    for part in spec.split(","):
        dev, _, ip = part.strip().partition("=")
        if dev:
            devices.append((dev.strip(), ip.strip()))
    if not simulate and any(not ip for _, ip in devices):
        sys.exit("Для реальных приборов укажите адрес: --devices spinq_1=192.168.1.15,spinq_2=192.168.1.18")

    def start(dev: str, ip: str) -> subprocess.Popen:
        env = dict(os.environ, DEVICE_ID=dev, PYTHONIOENCODING="utf-8", PYTHONUNBUFFERED="1")
        if ip:
            env["SPINQ_IP"] = ip
        cmd = [sys.executable, os.path.abspath(__file__)] + (["--simulate"] if simulate else [])
        proc = subprocess.Popen(cmd, env=env, stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
                                text=True, encoding="utf-8", errors="replace")

        def pump() -> None:
            for line in proc.stdout:
                print(f"[{dev}] {line}", end="", flush=True)

        threading.Thread(target=pump, daemon=True).start()
        return proc

    procs = {dev: (ip, start(dev, ip)) for dev, ip in devices}
    print(f"Запущено агентов: {len(procs)} — {', '.join(procs)}. Остановить все: Ctrl+C", flush=True)
    try:
        while True:
            time.sleep(10)
            for dev, (ip, proc) in list(procs.items()):
                if proc.poll() is not None:
                    print(f"[{dev}] агент остановился (код {proc.returncode}) — перезапуск", flush=True)
                    procs[dev] = (ip, start(dev, ip))
    except KeyboardInterrupt:
        for _, proc in procs.values():
            proc.terminate()
        print("Все агенты остановлены.")


def main() -> None:
    parser = argparse.ArgumentParser(description="QPlatform spinq-agent")
    parser.add_argument("--simulate", action="store_true", help="без прибора: эмулятор Gemini из qazsim")
    parser.add_argument("--selftest", action="store_true", help="X на q0 на приборе, показать сырой ответ")
    parser.add_argument("--devices", help="несколько приборов в одном окне: spinq_1=192.168.1.15,spinq_2=192.168.1.18")
    args = parser.parse_args()
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")

    if args.devices:
        run_many(args.devices, args.simulate)
        return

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
    if not args.simulate:
        # spinqit грузится 6–19 с. Делаем это один раз при старте, а не при первой задаче.
        t0 = time.perf_counter()
        import spinqit  # noqa: F401

        log.info("spinqit загружен за %.1f с", time.perf_counter() - t0)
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
                t0 = time.perf_counter()
                counts, meta = run_watched(
                    execute, (job["qasm2"], job["shots"], job.get("spinq_user"), job.get("spinq_password")),
                    lambda: platform.is_cancelled(job["job_id"]),
                    lambda: platform.heartbeat("busy"))
                meta["device_seconds"] = round(time.perf_counter() - t0, 2)  # замер: сколько занял сам прибор
                platform.report(job["job_id"], counts=counts, meta=meta)
                log.info("задача %s выполнена", job["job_id"])
            except DeviceTimeout:
                # SpinQit при неверном логине не выдаёт ошибку, а ждёт бесконечно.
                # Остановить зависший вызов нельзя, поэтому сообщаем об ошибке и перезапускаем агент.
                log.error("задача %s: прибор не ответил за %s с — перезапуск агента", job["job_id"], JOB_TIMEOUT)
                platform.report(job["job_id"], error=(
                    f"Прибор не ответил за {JOB_TIMEOUT // 60} мин. Возможные причины: ваш логин SpinQ "
                    "не заведён на этом приборе, пароль не совпадает или прибор завис. Обратитесь к администратору."))
                platform.heartbeat("offline", {"reason": "перезапуск после зависания"})
                os._exit(3)
            except JobCancelled:
                # Пользователь отменил задачу. Вызов SpinQit остановить нельзя,
                # поэтому перезапускаем агент: так прибор сразу освобождается для следующих задач.
                log.warning("задача %s отменена пользователем — перезапуск агента", job["job_id"])
                platform.heartbeat("offline", {"reason": "перезапуск после отмены задачи"})
                os._exit(4)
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
