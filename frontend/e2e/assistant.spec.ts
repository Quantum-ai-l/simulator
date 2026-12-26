import { expect, test } from "@playwright/test";
import { dragGate, login, setLanguage } from "./helpers";

// e2e-сервер работает с провайдером offline (встроенный справочник) — тесты не зависят от модели и сети.

const lastAnswer = (page: import("@playwright/test").Page) => page.getByTestId("assistant-answer").last();

test("помощник отвечает на термины и объясняет панели по кнопке «?»", async ({ page }) => {
  await login(page);
  await page.getByRole("button", { name: "Помощь" }).click();
  await page.getByRole("button", { name: "Что такое кубит?" }).click();
  await expect(lastAnswer(page)).toContainText("Кубит — квантовый аналог бита");
  await expect(page.getByText("справочник", { exact: true })).toBeVisible();

  await page.getByRole("button", { name: "Что делает панель «Запуск»?" }).click();
  await expect(lastAnswer(page)).toContainText("В панели «Запуск» выбирают бэкенд");

  await page.getByRole("textbox", { name: "Ваш вопрос…" }).fill("как удалить гейт?");
  await page.keyboard.press("Enter");
  await expect(lastAnswer(page)).toContainText("вынесите его за пределы сетки");
  await page.screenshot({ path: "e2e/.results/assistant.png" });
});

test("помощник разбирает схему и результат пользователя", async ({ page }) => {
  await login(page);
  await dragGate(page, "H", 0, 0);
  await dragGate(page, "CX", 0, 1);
  await page.getByRole("button", { name: "Запустить" }).click();
  await expect(page.getByText("готово").first()).toBeVisible({ timeout: 30_000 });

  await page.getByRole("button", { name: "Помощь" }).click();
  await page.getByRole("button", { name: "Объясни мою схему" }).click();
  await expect(lastAnswer(page)).toContainText("В схеме 3 кубита, операций: 2.");
  await expect(lastAnswer(page)).toContainText("состояние Белла");

  await page.getByRole("button", { name: "Почему такой результат?" }).click();
  await expect(lastAnswer(page)).toContainText("Последняя задача: бэкенд qazsim, статус «готово»");
  await expect(lastAnswer(page)).toContainText("Чаще всего выпадало");
  await page.screenshot({ path: "e2e/.results/assistant-circuit.png" });
});

test("помощник отвечает на казахском", async ({ page }) => {
  await login(page);
  await setLanguage(page, "Қазақша");
  await page.getByRole("button", { name: "Көмек", exact: true }).click();
  await page.getByRole("button", { name: "Кубит деген не?" }).click();
  await expect(lastAnswer(page)).toContainText("Кубит — биттің кванттық баламасы");
});
