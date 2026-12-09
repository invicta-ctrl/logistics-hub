import { defineConfig } from "@playwright/test";

const port = process.env.PLAYWRIGHT_PORT || "4173";

export default defineConfig({
  testDir: "./tests/browser",
  ...(process.env.LH_GOVERNANCE_VISUAL === "1" ? { testMatch: "**/governance-visual.spec.ts" } : { testIgnore: "**/governance-visual.spec.ts" }),
  // Each suite owns its own output folder: Playwright empties it at start, so running the two suites at once cannot delete the other's traces.
  outputDir: "test-results/browser",
  use: { launchOptions: { executablePath: process.env.PLAYWRIGHT_CHROMIUM_PATH }, baseURL: `http://127.0.0.1:${port}`, trace: "retain-on-failure" },
  webServer: {
    command: process.env.PLAYWRIGHT_PORT ? `npx vite --host 127.0.0.1 --port ${port} --strictPort` : "npm run dev",
    url: `http://127.0.0.1:${port}`,
    reuseExistingServer: false,
    timeout: 30_000
  }
});
