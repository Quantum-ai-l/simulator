"""Замер: из чего складывается время задачи на реальном приборе SpinQ.

Запуск (логин и пароль от прибора спросит сам, нигде не сохраняет):
    python measure_device.py            — полный замер с запуском на приборе
    python measure_device.py --no-run   — только сеть, импорт и компиляция
"""
import argparse
import os
import socket
import tempfile
import time
from getpass import getpass

IP = os.environ.get("SPINQ_IP", "192.168.1.15")
PORT = int(os.environ.get("SPINQ_PORT", "8989"))
QASM = 'OPENQASM 2.0;\ninclude "qelib1.inc";\nqreg q[2];\nh q[0];\ncx q[0],q[1];\n'


def step(name, fn):
    t = time.perf_counter()
    out = fn()
    print(f"{name:38} {time.perf_counter() - t:8.2f} с")
    return out


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--no-run", action="store_true")
    ap.add_argument("--shots", type=int, default=1024)
    args = ap.parse_args()

    for i in range(3):
        step(f"TCP-подключение к {IP}:{PORT} #{i + 1}", lambda: socket.create_connection((IP, PORT), timeout=10).close())
    spinqit = step("импорт spinqit", lambda: __import__("spinqit"))

    def compile_():
        with tempfile.NamedTemporaryFile("w", suffix=".qasm", delete=False) as f:
            f.write(QASM)
        try:
            return spinqit.get_compiler("qasm").compile(f.name, 0)
        finally:
            os.unlink(f.name)

    exe = step("компиляция схемы Белла", compile_)
    if args.no_run:
        return
    user, pw = input("Логин на приборе: "), getpass("Пароль: ")
    cfg = spinqit.NMRConfig()
    cfg.configure_ip(IP)
    cfg.configure_port(PORT)
    cfg.configure_account(user, pw)
    cfg.configure_shots(args.shots)
    cfg.configure_task(f"measure-{int(time.time())}", "timing")
    res = step(f"execute на приборе ({args.shots} shots)", lambda: spinqit.get_nmr().execute(exe, cfg))
    print("вероятности:", res.probabilities)


if __name__ == "__main__":
    main()
