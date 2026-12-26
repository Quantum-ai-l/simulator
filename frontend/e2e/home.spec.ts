import { expect, test } from "@playwright/test";
import { login } from "./helpers";

test("главная: живой опыт меняется и открывается в редакторе", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => m.type() === "error" && errors.push(`${m.text()} ${m.location().url}`));
  await login(page);
  await page.getByRole("link", { name: "Главная" }).click();
  const box = page.getByRole("region", { name: "Проведите квантовый опыт прямо здесь" });
  await expect(box.getByText("Разных ответов нет ни одного")).toBeVisible();
  await expect(box.getByRole("listitem")).toHaveText([/00⟩\d+/, /01⟩0/, /10⟩0/, /11⟩\d+/]);

  await box.getByRole("button", { name: "Интерференция" }).click();
  await expect(box.getByRole("listitem")).toHaveText([/0⟩0/, /1⟩400/]);
  await box.getByRole("slider").press("Home");
  await expect(box.getByRole("listitem")).toHaveText([/0⟩400/, /1⟩0/]);

  await box.getByRole("button", { name: "Поиск", exact: true }).click();
  for (const cell of ["|00⟩", "|01⟩", "|10⟩", "|11⟩"]) {
    await box.getByRole("button", { name: cell }).click();
    await expect(box.getByText(`Найдена ${cell}`)).toBeVisible();
  }
  // повторный щелчок по той же вкладке измеряет заново, а не очищает
  await box.getByRole("button", { name: "Запутанность" }).click();
  await box.getByRole("button", { name: "Запутанность" }).click();
  await expect(box.getByText(/Оба ноля выпали [1-9]/)).toBeVisible();
  const sizes = [[1440, 900, "light"], [1900, 950, "dark"], [390, 844, "dark"], [320, 700, "light"], [768, 1024, "dark"]] as const;
  for (const [width, height, theme] of sizes) {
    await page.setViewportSize({ width, height });
    await page.evaluate((x) => document.documentElement.setAttribute("data-theme", x), theme);
    await box.getByRole("button", { name: width === 768 ? "Поиск" : width === 390 ? "Интерференция" : "Запутанность" }).click();
    if (width === 390) await box.getByRole("slider").press("ArrowRight");
    await page.waitForTimeout(width === 1440 ? 900 : 2700);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth), `ширина ${width}`).toBeLessThanOrEqual(0);
    await page.screenshot({ path: `e2e/.results/home-${width}.png`, fullPage: width < 1000 });
  }

  await page.setViewportSize({ width: 1440, height: 900 });
  await box.getByRole("button", { name: "Запутанность" }).click();
  await box.getByRole("button", { name: "Открыть в редакторе" }).click();
  await expect(page).toHaveURL(/\/composer$/);
  await expect(page.getByTestId("circuit-grid")).toBeVisible();
  await page.getByRole("button", { name: "OpenQASM 3", exact: true }).click();
  await expect(page.getByText(/cx q\[0\], q\[1\]/)).toBeVisible();
  expect(errors).toEqual([]);
});
