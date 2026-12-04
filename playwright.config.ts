import { defineConfig } from "@playwright/test";

// Set E2E_PORT when another checkout is running the specs at the same time.
const port = Number(process.env.E2E_PORT ?? 4173);

export default defineConfig({
  testDir: "e2e",
  workers: 1, // the specs share one fixture Workspace and one scripted model
  use: { baseURL: `http://127.0.0.1:${port}` },
  webServer: {
    command: "npx vite build && npx tsx e2e/server.ts",
    url: `http://127.0.0.1:${port}`,
    reuseExistingServer: false,
    timeout: 120_000,
    env: { PORT: String(port) },
  },
});
