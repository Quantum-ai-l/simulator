// Браузерные e2e-тесты: настоящий Chrome, настоящая мышь, настоящий бэкенд.
// Запуск: npm run e2e   (поднимает API на :8001 с чистой базой и Vite на :5174)

import { defineConfig } from "@playwright/test";

// Порт API можно сменить, если 8001 занят другим проектом: $env:E2E_API_PORT="8011"
const apiPort = process.env.E2E_API_PORT ?? "8001";
const python = process.platform === "win32" ? ".venv\\Scripts\\python.exe" : ".venv/bin/python";

export default defineConfig({
  testDir: "e2e",
  timeout: 60_000,
  fullyParallel: false,
  workers: 1,
  reporter: [["list"]],
  use: {
    baseURL: "http://localhost:5174",
    channel: "chrome", // системный Chrome — без скачивания браузеров Playwright
    viewport: { width: 1600, height: 1000 },
    locale: "ru-RU",
    // анимации (самовращение сфер, переходы) — выключены, чтобы проверки координат были детерминированы;
    // живое поведение проверяет отдельный тест, включая движение в нём явно
    contextOptions: { reducedMotion: "reduce" },
    screenshot: "only-on-failure",
    trace: "retain-on-failure",
  },
  outputDir: "e2e/.results",
  webServer: [
    {
      command: `${python} scripts/e2e_server.py`,
      cwd: "../backend",
      env: { E2E_API_PORT: apiPort },
      url: `http://127.0.0.1:${apiPort}/api/health`,
      reuseExistingServer: false,
      timeout: 120_000,
    },
    {
      command: "npx vite --port 5174 --strictPort",
      env: { QP_API_TARGET: `http://127.0.0.1:${apiPort}` },
      url: "http://localhost:5174",
      reuseExistingServer: false,
      timeout: 60_000,
    },
  ],
});
