import { defineConfig } from "@playwright/test";

/** Screen tests: `npm run testar:telas`. They start their own Harness and never open the operator's database. */
export default defineConfig({
  testDir: "tests/telas", workers: 1, timeout: 60_000, reporter: "list", outputDir: ".artifacts/telas",
  use: { headless: true, screenshot: "only-on-failure", ...(process.env.HARNESS_CHROMIUM ? { launchOptions: { executablePath: process.env.HARNESS_CHROMIUM } } : {}) },
});
