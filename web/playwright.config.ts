import { defineConfig, devices } from "@playwright/test";

// E2E tests run against the API serving the built web app, as in production
// (see the e2e job in .github/workflows/ci.yml). Override the target with PRAXIS_BASE_URL.
//
// PLAYWRIGHT_CHANNEL=chrome uses the Google Chrome already installed (GitHub
// runners ship it): no browser download and no system packages to install.
const channel = process.env.PLAYWRIGHT_CHANNEL;

export default defineConfig({
  testDir: "./e2e",
  retries: process.env.CI ? 1 : 0,
  fullyParallel: true,
  reporter: process.env.CI ? [["github"], ["html", { open: "never" }]] : "list",
  use: {
    baseURL: process.env.PRAXIS_BASE_URL ?? "http://localhost:8080",
    trace: "retain-on-failure",
  },
  projects: [
    { name: "desktop", use: { ...devices["Desktop Chrome"], channel } },
    { name: "mobile", use: { ...devices["Pixel 7"], channel } },
  ],
});
