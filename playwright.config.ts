import { defineConfig, devices } from "@playwright/test";

/**
 * Browser tests run against the production build (vite preview), the same files the
 * installed app serves, service worker included.
 */
export default defineConfig({
  testDir: "tests/e2e",
  timeout: 60_000,
  expect: { timeout: 10_000 },
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  workers: process.env.CI ? 2 : 4,
  reporter: process.env.CI ? [["list"], ["html", { open: "never" }]] : "list",
  use: {
    baseURL: "http://localhost:4173",
    trace: "off",
    acceptDownloads: true,
    locale: "es-PE",
    // The service worker is tested on its own (pwa.spec.ts); elsewhere it would only cache stale builds.
    serviceWorkers: "block",
    // Files are saved under names with accents ("(página 1).png"): the browser needs a UTF-8 locale
    // to keep them, which a bare Linux container does not set.
    launchOptions: { env: { ...process.env, LANG: "C.UTF-8", LC_ALL: "C.UTF-8" } },
  },
  projects: [
    { name: "desktop", use: { ...devices["Desktop Chrome"], viewport: { width: 1440, height: 900 } }, grepInvert: /@mobile/ },
    { name: "mobile", use: { ...devices["Pixel 7"] }, grep: /@mobile/ },
  ],
  webServer: {
    command: "npm run build && npx vite preview --port 4173 --strictPort",
    url: "http://localhost:4173",
    reuseExistingServer: !process.env.CI,
    timeout: 180_000,
  },
});
