import { expect, test } from "@playwright/test";
import { cell, drag, dragGate, login, menu, qasm } from "./helpers";

const BELL_QASM = `OPENQASM 2.0;
include "qelib1.inc";
qreg q[2];
creg c[2];
h q[0];
cx q[0],q[1];
measure q -> c;`;

test("импорт OpenQASM раскладывает схему по сетке", async ({ page }) => {
  await login(page);
  await menu(page, "Файл", "Импорт OpenQASM…");
  await page.getByRole("textbox", { name: "Импорт OpenQASM 2 / 3" }).fill(BELL_QASM);
  await page.getByRole("button", { name: "Импортировать" }).click();
  await expect(qasm(page)).toContainText("cx q[0], q[1];");
  await expect(qasm(page)).toContainText("c[1] = measure q[1];");
  await expect(page.getByRole("button", { name: /^H, колонка 0$/ })).toBeVisible();
  await expect(page.getByRole("button", { name: /^CX, колонка 1$/ })).toBeVisible();

  await menu(page, "Файл", "Импорт OpenQASM…");
  await page.getByRole("textbox", { name: "Импорт OpenQASM 2 / 3" }).fill("qreg q[1];");
  await page.getByRole("button", { name: "Импортировать" }).click();
  await expect(page.getByText("Нет заголовка «OPENQASM 2.0;» или «OPENQASM 3.0;».")).toBeVisible();
});

test("сферы Блоха: суперпозиция на экваторе, Белл — запутан", async ({ page }) => {
  await login(page);
  await dragGate(page, "H", 0, 0);
  await page.getByRole("button", { name: "Запустить" }).click();
  await expect(page.getByRole("img", { name: "Сфера Блоха q[0]: x=1.00, y=0.00, z=0.00" })).toBeVisible({ timeout: 30_000 });
  await expect(page.getByRole("img", { name: "Сфера Блоха q[1]: x=0.00, y=0.00, z=1.00" })).toBeVisible();

  await dragGate(page, "CX", 0, 1);
  await page.getByRole("button", { name: "Запустить" }).click();
  await expect(page.getByText("|r| = 0.00 — запутан").first()).toBeVisible({ timeout: 30_000 });
  await page.screenshot({ path: "e2e/.results/bloch.png", fullPage: true });
});

test("Q-сфера: схема из IBM Composer — 8 состояний по 12,5 %, у |100⟩ и |111⟩ фаза π, сфера вращается", async ({ page }) => {
  await login(page);
  await menu(page, "Файл", "Импорт OpenQASM…");
  await page.getByRole("textbox", { name: "Импорт OpenQASM 2 / 3" }).fill(`OPENQASM 2.0;
include "qelib1.inc";
qreg q[3];
h q[0];
h q[1];
x q[2];
cx q[1],q[2];
cx q[0],q[2];
h q[2];`);
  await page.getByRole("button", { name: "Импортировать" }).click();
  await page.getByRole("button", { name: "Запустить" }).click();
  const sphere = page.getByTestId("panel-qsphere").getByTestId("qsphere");
  await expect(sphere).toBeVisible({ timeout: 30_000 });
  for (const s of ["000", "001", "010", "011", "101", "110"]) await expect(sphere).toHaveAttribute("aria-label", new RegExp(`\\|${s}⟩ 12\\.5% 0\\.00π`));
  for (const s of ["100", "111"]) await expect(sphere).toHaveAttribute("aria-label", new RegExp(`\\|${s}⟩ 12\\.5% 1\\.00π`));
  await sphere.scrollIntoViewIfNeeded();
  await page.screenshot({ path: "e2e/.results/qsphere.png", fullPage: true });

  const label = sphere.locator("text", { hasText: "|110⟩" });
  const before = await label.getAttribute("x");
  const box = (await sphere.boundingBox())!;
  await page.mouse.move(box.x + 100, box.y + 160);
  await page.mouse.down();
  await page.mouse.move(box.x + 200, box.y + 140, { steps: 5 });
  await page.mouse.up();
  expect(await label.getAttribute("x")).not.toBe(before);
  await sphere.screenshot({ path: "e2e/.results/qsphere-rotated.png" });

  // флажок «Фаза» добавляет фазу к подписям, ↺ возвращает исходный вид
  await page.getByTestId("panel-qsphere").getByLabel("Фаза").check();
  await expect(sphere.locator("text", { hasText: "|111⟩ π" })).toBeVisible();
  await page.getByRole("button", { name: "Исходный вид" }).click();
  await expect(page.getByTestId("panel-qsphere").getByTestId("qsphere").locator("text", { hasText: "|110⟩" })).toHaveAttribute("x", before!);

  // подсказка над столбцом вектора состояния, как в IBM
  await page.getByTestId("panel-amplitudes").locator('g[data-state="100"] rect').last().hover();
  const tip = page.getByRole("tooltip");
  await expect(tip).toContainText("Состояние 100");
  await expect(tip).toContainText("Амплитуда:0.3536");
  await expect(tip).toContainText("Фаза:π");
  await page.screenshot({ path: "e2e/.results/panels.png", fullPage: true });

  // в панели можно выбрать другой вид; выбранный вид соседней панели меняется местами
  await page.getByTestId("panel-amplitudes").getByLabel("Вид панели").selectOption("svTable");
  await expect(page.getByTestId("panel-svTable").getByRole("table")).toContainText("-0.3536");
  await page.getByTestId("panel-svTable").getByLabel("Вид панели").selectOption("amplitudes");
});

test("живая Q-сфера: вращается сама, под курсором замирает", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await login(page);
  await dragGate(page, "H", 0, 0); // |000⟩ на полюсе и |001⟩ на параллели — она и движется при вращении
  await page.getByRole("button", { name: "Запустить" }).click();
  const sphere = page.getByTestId("panel-qsphere").getByTestId("qsphere");
  await expect(sphere).toBeVisible({ timeout: 30_000 });
  const x = () => sphere.locator("text", { hasText: "|001⟩" }).getAttribute("x").then(Number);
  const a = await x();
  await page.waitForTimeout(800);
  expect(Math.abs((await x()) - a)).toBeGreaterThan(0.5); // крутится сама
  await sphere.hover();
  await page.waitForTimeout(1200); // плавно остановилась
  const b = await x();
  await page.waitForTimeout(600);
  expect(Math.abs((await x()) - b)).toBeLessThan(0.5);
});

test("предпросмотр состояния меняется сразу при постановке гейта, без запуска", async ({ page }) => {
  await login(page);
  const preview = page.getByTestId("state-preview");
  await expect(preview.getByTestId("qsphere")).toHaveAttribute("aria-label", /\|000⟩ 100\.0%/);
  await dragGate(page, "H", 0, 0);
  await expect(preview.getByTestId("qsphere")).toHaveAttribute("aria-label", /\|000⟩ 50\.0%.*\|001⟩ 50\.0%/);
  await dragGate(page, "CX", 0, 1);
  await expect(preview.getByTestId("qsphere")).toHaveAttribute("aria-label", /\|000⟩ 50\.0%.*\|011⟩ 50\.0%/);
  await expect(preview.getByRole("listitem").filter({ hasText: "|011⟩" })).toContainText("50.0%");
});

test("модель шума: у схемы Белла появляются исходы с нечётной чётностью", async ({ page }) => {
  await login(page);
  await dragGate(page, "H", 0, 0);
  await dragGate(page, "CX", 0, 1);
  await page.getByLabel("Шум", { exact: true }).selectOption("custom");
  await page.getByLabel("CX, %").fill("20");
  await page.getByLabel("Считыв., %").fill("5");
  await page.getByRole("button", { name: "Запустить" }).click();

  const result = page.locator("section").filter({ hasText: "Распределение измерений" });
  await expect(result.getByText("готово")).toBeVisible({ timeout: 30_000 });
  await expect(result.getByTestId("noise-badge")).toContainText("CX 20 %");
  // Без шума у Белла на 3 проводах только 000 и 011; ошибка CX даёт 001 и 010.
  await expect(result.getByTestId("panel-counts").locator("svg text", { hasText: /^(001|010)$/ }).first()).toBeVisible();
  await expect(result.getByText(/Показано идеальное состояние без шума/).first()).toBeVisible();
  await page.screenshot({ path: "e2e/.results/noise.png", fullPage: true });
});

test("экспорт схемы в SVG и PNG", async ({ page }) => {
  await login(page);
  await dragGate(page, "H", 0, 0);
  await page.getByRole("textbox", { name: "Название схемы" }).fill("Моя схема");
  for (const [kind, ext] of [["svg", ".svg"], ["png", ".png"]]) {
    const download = page.waitForEvent("download");
    await menu(page, "Файл", `Экспорт в ${kind.toUpperCase()}`);
    const file = await download;
    expect(file.suggestedFilename()).toBe(`Моя схема${ext}`);
  }
});

test("кабинет и админ-панель: квота меняется без перезапуска (критерий №11)", async ({ page, browser }) => {
  await login(page, "admin");
  await page.getByRole("link", { name: "Главная" }).click();
  await expect(page.getByText("Задачи за 24 ч")).toBeVisible();
  await page.screenshot({ path: "e2e/.results/dashboard.png" });

  await page.getByRole("link", { name: "Администрирование" }).click();
  await page.getByRole("button", { name: "Изменить student@e2e.kz" }).click();
  await expect(page.getByLabel("student@e2e.kz Кубиты")).toBeVisible();
  await page.screenshot({ path: "e2e/.results/admin.png" });
  const field = page.getByLabel("student@e2e.kz Кубиты");
  await field.fill("7");
  await page.getByRole("row", { name: /student@e2e\.kz/ }).getByRole("button", { name: "Сохранить" }).click();
  await expect(page.getByRole("row", { name: /student@e2e\.kz/ }).getByRole("button", { name: "Сохранено" })).toBeVisible();

  // пользователь в отдельной сессии сразу видит новый лимит
  const ctx = await browser.newContext();
  const student = await ctx.newPage();
  await login(student);
  await student.getByRole("link", { name: "Аккаунт" }).click();
  await expect(student.getByRole("definition").filter({ hasText: /^7$/ })).toBeVisible();
  await ctx.close();

  await field.fill("32"); // вернуть как было для остальных тестов
  await page.getByRole("row", { name: /student@e2e\.kz/ }).getByRole("button", { name: /Сохранить|Сохранено/ }).click();
});

test("Initialize: две амплитуды по 1, кнопка «Нормировать», запуск даёт Белла", async ({ page }) => {
  await login(page);
  await dragGate(page, "|ψ⟩", 0, 0);
  const editor = page.getByTestId("init-editor");
  await editor.getByRole("combobox").selectOption("2");
  const amps = editor.locator("input");
  await expect(amps).toHaveCount(4);
  await amps.nth(3).fill("1");
  await amps.nth(3).press("Enter");
  await expect(editor).toContainText("Вектор не нормирован: сумма квадратов 2");
  await expect(page.getByRole("button", { name: "Запустить" })).toBeDisabled();

  await editor.getByRole("button", { name: "Нормировать" }).click();
  await expect(editor).toContainText("Сумма квадратов амплитуд: 1");
  await expect(page.locator("pre").first()).toContainText("// initialize [0.707106781187, 0, 0, 0.707106781187] q[0], q[1]");

  await page.getByRole("button", { name: "Запустить" }).click();
  const result = page.locator("section").filter({ hasText: "Распределение измерений" });
  await expect(result.getByText("готово")).toBeVisible({ timeout: 30_000 });
  await expect(result.getByTestId("panel-counts").locator("svg text", { hasText: /^000$/ })).toBeVisible();
  await expect(result.getByTestId("panel-counts").locator("svg text", { hasText: /^011$/ })).toBeVisible();
  await expect(result.getByTestId("panel-counts").locator("svg text", { hasText: /^001$/ })).toHaveCount(0);
});

test("шаблон — свёрнутый блок: перетаскивание, развернуть двойным кликом, свернуть обратно", async ({ page }) => {
  await login(page);
  await dragGate(page, "X", 0, 0);
  await page.getByPlaceholder("Поиск гейта или шаблона").fill("QFT"); // кнопка шаблона внизу палитры, вне экрана
  await dragGate(page, "QFT", 0, 1);

  const block = page.getByTestId("template-block");
  await expect(block).toHaveCount(1);
  await expect(block).toContainText("QFT");
  await expect(qasm(page)).toContainText("cp(pi/2) q[1], q[0];"); // в коде блок развёрнут

  // блок переносится целиком в колонку 0, X сдвигается за него
  await drag(page, await cell(page, 1, 1), await cell(page, 1, 0));
  await expect(page.getByTestId("block-panel")).toContainText("QFT");
  const code = (await qasm(page).textContent())!;
  expect(code.indexOf("x q[0];")).toBeGreaterThan(code.indexOf("h q[0];"));

  await block.dblclick();
  await expect(page.getByTestId("template-block")).toHaveCount(0);
  const h = await cell(page, 0, 0); // первый гейт QFT — H на q[0]
  await page.mouse.click(h.x, h.y);
  await expect(page.getByText("Гейт из блока QFT")).toBeVisible();
  await page.getByRole("button", { name: "Свернуть в блок" }).click();
  await expect(page.getByTestId("template-block")).toHaveCount(1);
  await page.screenshot({ path: "e2e/.results/template-block.png", fullPage: true });
});
