/// <reference types="vitest/config" />
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    port: 5173,
    // Доступ через обратный прокси qlab-proxy (nginx) по домену.
    allowedHosts: ["qrun.digitalem.kz"],
    // В разработке API живёт на :8000; same-origin через прокси — чтобы работали httpOnly-cookie.
    // Прокси подменяет Host на адрес API, поэтому исходный хост передаём в X-Forwarded-Host:
    // по нему бэкенд сверяет заголовок Origin (защита от CSRF, backend/app/middleware.py).
    proxy: {
      "/api": {
        target: process.env.QP_API_TARGET ?? "http://127.0.0.1:8000",
        changeOrigin: true,
        configure: (proxy) => {
          proxy.on("proxyReq", (proxyReq, req) => {
            if (req.headers.host) proxyReq.setHeader("X-Forwarded-Host", req.headers.host);
          });
        },
      },
    },
  },
  test: { environment: "node", include: ["src/**/*.test.ts"] },
});
