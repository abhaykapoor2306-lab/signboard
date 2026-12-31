import { defineConfig } from "@playwright/test";
export default defineConfig({
  testDir: "e2e", timeout: 180_000, workers: 1, reporter: "list",
  use: { baseURL: "http://localhost:3000", viewport: { width: 1440, height: 900 }, launchOptions: process.env.CHROMIUM ? { executablePath: process.env.CHROMIUM } : {}, screenshot: "only-on-failure" },
  webServer: [
    { command: "npm start", url: "http://localhost:3000/api/health", timeout: 120_000, reuseExistingServer: !process.env.CI, env: { SANDBOX: "true", PGLITE_DIR: ".data/e2e" } },
    // A bare Vercel deployment: its system variables and nothing else.
    ...(process.env.DEMO_URL ? [] : [{ command: "npm start -- -p 3100", url: "http://localhost:3100/api/health", timeout: 120_000, reuseExistingServer: !process.env.CI, env: { VERCEL: "1", VERCEL_ENV: "production", VERCEL_PROJECT_PRODUCTION_URL: "signboard-demo.vercel.app" } }]),
  ],
});
