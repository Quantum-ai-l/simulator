// Снимки интерфейса для документации и статьи. В обычный прогон не входят:
//   $env:QP_FIGURES="1"; npx playwright test figures
// Картинки — в e2e/.results/figures/.
import { expect, type Page, test } from "@playwright/test";
import { login, menu } from "./helpers";

test.skip(!process.env.QP_FIGURES, "только по запросу: QP_FIGURES=1");

const OUT = "e2e/.results/figures";

async function example(page: Page, name: string) {
  await menu(page, "Открыть", name);
  await expect(page.getByTestId("circuit-grid")).toBeVisible();
}

async function runAndWait(page: Page) {
  await page.getByRole("button", { name: "Запустить" }).click();
  await expect(page.getByTestId("panel-counts")).toBeVisible({ timeout: 30_000 });
  await page.waitForTimeout(500); // дорисовка графиков
}

test("редактор, светлая тема", async ({ page }) => {
  await login(page);
  await example(page, "QAOA: MaxCut на кольце из 4 вершин");
  await page.mouse.move(0, 0);
  await page.screenshot({ path: `${OUT}/editor-light.png` });
});

test("результат панелями: гистограмма, вектор состояния, Q-сфера", async ({ page }) => {
  await login(page);
  await example(page, "Состояние GHZ (3 кубита)");
  await runAndWait(page);
  const panels = page.getByTestId("panel-counts").locator("xpath=ancestor::div[contains(@class,'grid')][1]");
  await panels.scrollIntoViewIfNeeded();
  await panels.screenshot({ path: `${OUT}/results-panels.png` });
});

test("меню «Открыть»: примеры и мои схемы", async ({ page }) => {
  await login(page);
  await page.getByRole("button", { name: "Открыть", exact: true }).click();
  await expect(page.getByRole("menu")).toBeVisible();
  await page.screenshot({ path: `${OUT}/open-menu.png`, clip: { x: 0, y: 0, width: 900, height: 620 } });
});

test("курсор выполнения и живой предпросмотр", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await login(page);
  await example(page, "Состояние GHZ (3 кубита)");
  await page.getByRole("button", { name: "Запустить" }).click();
  await page.waitForTimeout(550);
  await page.screenshot({ path: `${OUT}/exec-cursor.png`, clip: { x: 0, y: 60, width: 1600, height: 560 } });
});

test("кабинет: активность за сутки", async ({ page }) => {
  await login(page);
  for (const name of ["Состояние Белла", "Состояние GHZ (3 кубита)", "Квантовая телепортация"]) {
    await example(page, name);
    await page.getByRole("button", { name: "Запустить" }).click();
    await expect(page.getByTestId("exec-cursor")).toHaveCount(0, { timeout: 30_000 });
  }
  await page.getByRole("link", { name: "Кабинет" }).click();
  await expect(page.getByTestId("activity-chart")).toBeVisible();
  await page.waitForTimeout(400);
  await page.screenshot({ path: `${OUT}/dashboard.png`, fullPage: true });
});

for (const [name, link, scene] of [
  ["кабинет", "Кабинет", "interference"],
  ["задачи", "Задачи", "pipeline"],
  ["бэкенды", "Бэкенды", "chip"],
] as const) {
  test(`живой фон по бокам: ${name}`, async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await page.setViewportSize({ width: 1920, height: 1000 });
    await login(page);
    await page.getByRole("link", { name: link }).click();
    await expect(page.getByTestId(`ambient-${scene}`)).toBeVisible();
    await page.waitForTimeout(2500);
    await page.screenshot({ path: `${OUT}/ambient-${scene}.png` });
  });
}

test("живой фон: кабинет в тёмной теме", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("qp.theme", "dark"));
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.setViewportSize({ width: 1920, height: 1000 });
  await login(page);
  await page.getByRole("link", { name: "Бэкенды" }).click();
  await page.waitForTimeout(2500);
  await page.screenshot({ path: `${OUT}/ambient-chip-dark.png` });
});

test("тёмная тема", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("qp.theme", "dark"));
  await login(page);
  await example(page, "Квантовая телепортация");
  await page.mouse.move(0, 0);
  await page.screenshot({ path: `${OUT}/editor-dark.png` });
});

test("экран входа: компьютер и телефон", async ({ page }) => {
  await page.goto("/login");
  await page.screenshot({ path: `${OUT}/login-desktop.png` });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({ path: `${OUT}/login-phone.png`, fullPage: true });
});
