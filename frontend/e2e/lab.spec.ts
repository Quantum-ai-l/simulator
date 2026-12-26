import { expect, test } from "@playwright/test";
import { login } from "./helpers";

test("админ: аналитика, калибровка эмулятора, бронь, API-ключ", async ({ page }) => {
  test.setTimeout(180_000);
  await login(page, "admin");

  await page.goto("/admin");
  await page.getByRole("tab", { name: "Аналитика" }).click();
  await expect(page.getByRole("heading", { name: "Загрузка по часам недели" })).toBeVisible();
  await page.screenshot({ path: "e2e/.results/lab-analytics.png", fullPage: true });

  await page.goto("/platforms/qazsim_gemini");
  await page.getByRole("tab", { name: "Калибровка" }).click();
  await page.getByRole("button", { name: "Проверить сейчас" }).click();
  await expect(page.getByText("готово").first()).toBeVisible({ timeout: 90_000 });
  await page.screenshot({ path: "e2e/.results/lab-calibration.png", fullPage: true });

  await page.goto("/booking");
  await page.getByRole("button", { name: "Следующий день" }).click(); // завтра — бронь не попадёт в прошлое в любое время суток
  await page.getByLabel("Название брони").fill("Лабораторная №3");
  await page.getByLabel("Начало").fill("10:00");
  const [created] = await Promise.all([
    page.waitForResponse((r) => r.url().includes("/api/reservations") && r.request().method() === "POST"),
    page.getByRole("button", { name: "Забронировать" }).click(),
  ]);
  expect(created.status(), await created.text()).toBe(201);
  // после других наборов e2e на SQLite список иногда читается со старого снимка базы — проверяем по свежей загрузке
  // (разобрать: соединение SQLite с открытой читающей транзакцией; на PostgreSQL стенда не воспроизводится)
  await page.reload();
  await page.getByRole("button", { name: "Следующий день" }).click();
  await expect(page.getByText("Лабораторная №3").first()).toBeVisible({ timeout: 20_000 });
  await page.screenshot({ path: "e2e/.results/lab-booking.png", fullPage: true });
  await page.getByRole("button", { name: /Отменить бронь «Лабораторная №3»/ }).click();
  await expect(page.getByText("Весь день свободен")).toBeVisible();

  // курсы ведёт внешняя платформа: своей страницы нет, старый адрес уводит на главную
  await page.goto("/courses");
  await expect(page).toHaveURL(/\/dashboard$/);

  await page.goto("/keys");
  await page.getByRole("tab", { name: "API-ключи" }).click();
  await page.getByLabel("Название ключа").fill("ноутбук");
  await page.getByRole("button", { name: "Создать ключ" }).click();
  await expect(page.getByText(/^qp_/).first()).toBeVisible();
  await page.screenshot({ path: "e2e/.results/lab-apikeys.png", fullPage: true });
});

test("редактор: схема по описанию, диски фазы, метки задач", async ({ page }) => {
  await login(page);
  await page.goto("/composer");
  await page.getByRole("button", { name: "Собрать по описанию" }).click();
  await page.getByRole("button", { name: "GHZ на 4 кубита" }).click();
  await page.getByRole("radio", { name: "Диски фазы" }).click();
  await expect(page.getByRole("img", { name: /Кубит 3: вероятность единицы 50/ })).toBeVisible();
  await page.screenshot({ path: "e2e/.results/lab-composer.png", fullPage: true });

  await page.goto("/notebooks");
  await page.getByRole("button", { name: "Новый ноутбук" }).click();
  await expect(page).toHaveURL(/\/notebooks\/\d+$/);
  await expect(page.getByRole("textbox", { name: "Код Python" }).first()).toBeVisible();
  await page.screenshot({ path: "e2e/.results/lab-notebook.png", fullPage: true });

  await page.goto("/jobs");
  await expect(page.getByRole("link", { name: "CSV" })).toBeVisible();
});
