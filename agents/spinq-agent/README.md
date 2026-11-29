# spinq-agent

Агент ставится на ПК, который находится в одной сети с ЯМР-прибором SpinQ. Один агент обслуживает один прибор.

```bash
pip install spinqit            # для работы с прибором
pip install qiskit qiskit-aer  # только для режима --simulate

set QP_URL=http://адрес-платформы
set QP_AGENT_TOKEN=тот-же-что-на-сервере
set DEVICE_ID=spinq_1
set SPINQ_IP=192.168.x.x
set SPINQ_PORT=55444
set SPINQ_USER=...
set SPINQ_PASSWORD=...

python agent.py --selftest   # 1) проверить связь с прибором и порядок битов
python agent.py              # 2) рабочий режим
```

Агент только инициирует исходящие HTTP-запросы к платформе, поэтому ему не нужен белый IP,
а на сервере не нужно открывать Redis или Postgres.

## Что нужно проверить на настоящем приборе

Вызовы SpinQit в `run_on_spinq()` написаны по документации SpinQ и **ещё не запускались на приборе**:

1. `--selftest` проходит: прибор отвечает по `SPINQ_IP:SPINQ_PORT` с указанным логином.
2. Порядок битов в ответе. Selftest ставит X на q0. Если доминирует `01`, оставьте `SPINQ_BITORDER=lsb0`. Если `10`, поставьте `msb0`.
3. Какие гейты принимает компилятор `get_compiler("qasm")`. Платформа отдаёт схему уже
   транспилированной под базис `h x y z rx ry rz s sdg t tdg p u cx cy cz swap`
   (`backend/app/backends/hardware.py`, `SPINQ_BASIS`). Лишние гейты нужно убрать оттуда.

Режим `--simulate` имитирует прибор (Aer с шумом). В нём можно проверить всю цепочку
«платформа → очередь прибора → результат рядом с цифровым двойником» без железа.
