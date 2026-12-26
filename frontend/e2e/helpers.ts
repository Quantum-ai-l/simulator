import { expect, type Page } from "@playwright/test";

// Геометрия сетки — те же константы, что в src/composer/components/Grid.tsx.
const LEFT = 58;
const TOP = 26;
const CW = 52;
const CH = 46;

export const API = `http://127.0.0.1:${process.env.E2E_API_PORT ?? "8001"}`;
export const AGENT = { Authorization: "Bearer e2e-agent-token" };

export async function login(page: Page, who: "student" | "guest" | "admin" = "student") {
  await page.goto("/login");
  await page.getByLabel("Email").fill(`${who}@e2e.kz`);
  await page.getByLabel("Пароль").fill(`e2e-${who}-pass`);
  await page.getByRole("button", { name: "Войти" }).click();
  await expect(page).toHaveURL(/\/dashboard$/);
  await page.getByRole("link", { name: "Редактор схем" }).click();
  await expect(page.getByTestId("circuit-grid")).toBeVisible();
  // внизу по умолчанию открыта вкладка «Результат»; тестам кода нужна вкладка OpenQASM
  await page.getByRole("button", { name: "OpenQASM 3", exact: true }).click();
}

export async function cell(page: Page, wire: number, column: number) {
  // результат виден раньше, чем курсор выполнения закончит проход, а после прохода страница сама
  // прокручивается к результату — на медленной машине CI это случалось посреди перетаскивания
  await expect(page.getByTestId("exec-cursor")).toHaveCount(0, { timeout: 30_000 });
  // после запуска страница прокручена к результату — возвращаемся к сетке, как сделал бы человек
  await page.evaluate(() => window.scrollTo(0, 0));
  const box = (await page.getByTestId("circuit-grid").boundingBox())!;
  return { x: box.x + LEFT + column * CW + CW / 2, y: box.y + TOP + wire * CH + CH / 2 };
}

/** Перетаскивание настоящей мышью: dnd-kit стартует после сдвига на 4 px. */
export async function drag(page: Page, from: { x: number; y: number }, to: { x: number; y: number }) {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x + 8, from.y + 8, { steps: 4 });
  await page.mouse.move(to.x, to.y, { steps: 20 });
  await page.mouse.up();
  // dnd-kit 50 мс после броска глушит клики (чтобы бросок не «нажал» кнопку под курсором).
  // Живой человек так быстро не кликает; тест — тоже не должен.
  await page.waitForTimeout(100);
}

export async function dragGate(page: Page, label: string, wire: number, column: number) {
  const target = await cell(page, wire, column);
  const src = (await page.getByRole("button", { name: label, exact: true }).boundingBox())!;
  await drag(page, { x: src.x + src.width / 2, y: src.y + src.height / 2 }, target);
}

export function qasm(page: Page) {
  return page.locator("pre").first();
}

/** Пункт меню панели инструментов: «Файл» или «Открыть». */
export async function menu(page: Page, name: "Файл" | "Открыть", item: string) {
  await page.getByRole("button", { name, exact: true }).click();
  await page.getByRole("menuitem", { name: item, exact: true }).click();
}

/** Язык интерфейса — выпадающий список в шапке. */
export async function setLanguage(page: Page, name: "Қазақша" | "Русский" | "English", _who = "student") {
  await page.getByRole("button", { name: /^(Язык|Language|Тіл)$/ }).click();
  await page.getByRole("menuitemradio", { name }).click();
}
