import { expect, test } from "@playwright/test";
import { AGENT, API, cell, drag, dragGate, login, qasm, setLanguage } from "./helpers";

test("Белл мышью и запуск на симуляторе (критерий приёмки №2)", async ({ page }) => {
  await login(page);
  await dragGate(page, "H", 0, 0);
  await dragGate(page, "CX", 0, 1);
  await expect(qasm(page)).toContainText("h q[0];");
  await expect(qasm(page)).toContainText("cx q[0], q[1];");

  await page.getByRole("button", { name: "Запустить" }).click();
  // по схеме бежит курсор выполнения и пропадает, когда задача готова
  await expect(page.getByTestId("exec-cursor")).toBeVisible();
  await expect(page.getByTestId("exec-cursor")).toHaveCount(0, { timeout: 30_000 });
  const result = page.locator("section").filter({ hasText: "Распределение измерений" });
  await expect(result.getByText("готово")).toBeVisible({ timeout: 30_000 });
  // 3 кубита, H+CX на первых двух: только 000 и 011
  await expect(result.getByTestId("panel-counts").locator("svg text", { hasText: /^000$/ })).toBeVisible();
  await expect(result.getByTestId("panel-counts").locator("svg text", { hasText: /^011$/ })).toBeVisible();
  await expect(result.getByTestId("panel-counts").locator("svg text", { hasText: /^001$/ })).toHaveCount(0);
  await page.screenshot({ path: "e2e/.results/bell.png", fullPage: true });
});

test("точка control перетаскивается, undo, удаление выносом за сетку", async ({ page }) => {
  await login(page);
  await dragGate(page, "CX", 0, 0);
  await expect(qasm(page)).toContainText("cx q[0], q[1];");

  await drag(page, await cell(page, 0, 0), await cell(page, 2, 0));
  await expect(qasm(page)).toContainText("cx q[2], q[1];");

  await page.keyboard.press("Control+z");
  await expect(qasm(page)).toContainText("cx q[0], q[1];");

  const palette = (await page.getByRole("button", { name: "H", exact: true }).boundingBox())!;
  await drag(page, await cell(page, 1, 0), { x: palette.x, y: palette.y + 200 });
  await expect(qasm(page)).not.toContainText("cx");
});

test("бросок на занятую клетку вставляет колонку", async ({ page }) => {
  await login(page);
  await dragGate(page, "H", 0, 0);
  await dragGate(page, "X", 0, 0);
  const code = await qasm(page).innerText();
  expect(code.indexOf("x q[0];")).toBeLessThan(code.indexOf("h q[0];"));
});

test("шаблон + повтор слоя: новые обучаемые параметры", async ({ page }) => {
  await login(page);
  await page.getByRole("tab", { name: "Шаблоны" }).click();
  await page.getByRole("button", { name: "RealAmplitudes" }).click(); // режим «кликни по клетке»
  const c = await cell(page, 0, 0);
  await page.mouse.click(c.x, c.y);
  await expect(qasm(page)).toContainText("ry(w_0_0) q[0];");

  const grid = page.getByTestId("circuit-grid");
  await grid.locator("text", { hasText: /^0$/ }).first().click();
  await grid.locator("text", { hasText: /^2$/ }).first().click({ modifiers: ["Shift"] });
  await page.getByRole("button", { name: "Повторить слой" }).click();
  await expect(qasm(page)).toContainText("ry(w_1_0) q[0];");
  await expect(page.getByTitle("w_1_2")).toBeVisible(); // строка в панели параметров
  await page.screenshot({ path: "e2e/.results/template.png", fullPage: true });
});

test("прибор SpinQ: задача уходит агенту, рядом цифровой двойник (критерий №3)", async ({ page, request }) => {
  await request.post(`${API}/api/agent/heartbeat`, { headers: AGENT, data: { device_id: "spinq_1", status: "online" } });
  await login(page);
  // вторая авторизация: логин SpinQ студента, подтверждённый администратором
  await page.request.put("/api/spinq/credential", { data: { login: "e2e-student", password: "e2e-spinq-pass" } });
  await request.post(`${API}/api/auth/login`, { data: { email: "admin@e2e.kz", password: "e2e-admin-pass" } });
  const creds = await (await request.get(`${API}/api/admin/spinq-credentials`)).json();
  const mine = creds.find((c: { email: string }) => c.email === "student@e2e.kz");
  await request.post(`${API}/api/admin/spinq-credentials/${mine.id}/activate`);
  await dragGate(page, "H", 0, 0);
  await dragGate(page, "CX", 0, 1);
  await page.getByRole("button", { name: "−", exact: true }).click(); // Gemini — 2 кубита: третий пустой провод убираем
  await page.getByLabel("Бэкенд").selectOption("spinq"); // общий пункт пула: задачу берёт первый свободный прибор
  await page.getByRole("button", { name: "Запустить" }).click();

  // агент: забрать задачу и вернуть «шумный» результат прибора
  let claim;
  for (let i = 0; i < 20; i++) {
    claim = await request.post(`${API}/api/agent/claim`, { headers: AGENT, data: { device_id: "spinq_1" } });
    if (claim.status() === 200) break;
    await page.waitForTimeout(300);
  }
  const job = await claim!.json();
  expect(job.qasm2).toContain("OPENQASM 2.0");
  await request.post(`${API}/api/agent/jobs/${job.job_id}/result`, {
    headers: AGENT,
    data: { counts: { "00": 470, "11": 460, "01": 40, "10": 30 } }, // схема обрезана до 2 кубитов
  });

  await expect(page.getByText("Реальный прибор", { exact: true })).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText(/Полная вариация: 0[,.]0\d\d/)).toBeVisible({ timeout: 30_000 }); // шум ~7%, не 100%
  // пустой q[2] обрезан, а не стал причиной отказа
  // сравнение с двойником: метрики в процентах, легенда и таблица расхождений
  await expect(page.getByTestId("fidelity-tile")).toContainText(/9\d([,.]\d)? %/); // двойник случаен: 92–95 %
  await expect(page.getByTestId("compare-legend")).toContainText("Идеальная симуляция");
  await expect(page.getByText("Где прибор разошёлся с идеалом сильнее всего")).toBeVisible();
  const [download] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "Скачать CSV" }).click()]);
  const csv = await (await download.createReadStream()).toArray();
  expect(Buffer.concat(csv).toString()).toContain("state,count,probability,ideal_count,ideal_probability\n00,470,");
  await page.screenshot({ path: "e2e/.results/spinq.png", fullPage: true });
});

test("ошибки валидатора переводятся на язык интерфейса (ТЗ §8.4)", async ({ page }) => {
  await login(page, "guest");
  await setLanguage(page, "English");
  for (let i = 0; i < 8; i++) await page.getByRole("button", { name: "+", exact: true }).click(); // 3 → 11 кубитов
  await dragGate(page, "H", 0, 0);
  await page.locator("summary", { hasText: "Advanced" }).click();
  await page.getByLabel("Simulation method").selectOption("density_matrix");
  await page.getByRole("button", { name: "Run", exact: true }).click();
  await expect(page.getByText("For guests, the density matrix method is limited to 10 qubits.").first()).toBeVisible();

  await setLanguage(page, "Қазақша");
  await expect(page.getByText(/«тығыздық матрицасы» әдісі 10 кубитке/).first()).toBeVisible();
});
