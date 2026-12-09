import { defineConfig } from "@playwright/test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.CLASSJOURNAL_TEST_STATE ??= mkdtempSync(
  join(tmpdir(), "classjournal-e2e-"),
);

export default defineConfig({
  testDir: "./tests",
  testMatch: "**/*.spec.ts",
  workers: 1,
  timeout: 90_000,
  use: {
    baseURL: "http://localhost:5181",
    actionTimeout: 8_000,
    browserName: "chromium",
    channel: process.env.CLASSJOURNAL_TEST_BROWSER === "chrome" ? "chrome" : undefined,
    locale: "zh-CN",
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  webServer: {
    command: "node tests/run-worker.mjs",
    url: "http://localhost:5181",
    timeout: 75_000,
  },
});
