---
title: Python SDK и API-ключи
group: Платформы
order: 6
---
# Python SDK и API-ключи

SDK отправляет схемы из вашего кода на платформу: на симуляторы и на приборы SpinQ. Подходит для исследований, сеансов на
много схем и автоматических проверок.

## 1. Ключ
Откройте **Ключи доступа → API-ключи**, задайте название и нажмите «Создать ключ». Ключ показывается **один раз** —
скопируйте его. На платформе хранится только его хеш; ненужный ключ отзовите там же.

## 2. Установка
SDK лежит в репозитории платформы в папке `sdk/python` и использует только стандартную библиотеку Python:

```bash
pip install ./sdk/python            # или: pip install "./sdk/python[qiskit,data]"
```

## 3. Первая схема

```python
from qiskit import QuantumCircuit
from qplatform import Client

qp = Client("https://адрес-платформы", api_key="qp_…")
qc = QuantumCircuit(2)
qc.h(0); qc.cx(0, 1); qc.measure_all()

job = qp.run(qc, backend="qazsim", shots=1000)   # ждёт результат
print(job.counts, job.runtime_ms)
```

`backend` — идентификатор платформы со страницы «Платформы»: `qazsim`, `qazsim_gemini`, `spinq` (любой свободный прибор)
или конкретный прибор `spinq_3`. Вместо `QuantumCircuit` можно передать строку OpenQASM 2/3.

## 4. Полезное
- `qp.submit(qc, backend, shots)` — отправить без ожидания, `qp.wait(job.id)` — дождаться.
- `qp.tag(job.id, "лаб-3")` — метка; `qp.jobs(tag="лаб-3")` — задачи с меткой.

Ограничения те же, что в редакторе: квоты роли, бронь приборов и вход SpinQ для реального прибора.

## В браузере
Тот же модуль есть в **Ноутбуках** — там Python работает прямо в браузере и ключ не нужен:
`await qp.run(qasm, backend="qazsim")`, `qp.plot_counts(counts)`.
