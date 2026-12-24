import { defineConfig } from "@playwright/test";

/** Port of the e2e server: separate from the everyday dev server on 3000. */
const PORT = 3100;

/**
 * Playwright config. Tests run against their own dev server with a fresh database
 * (.data/e2e), fixture agents (no Claude calls, no cost) and a generated research folder,
 * so they never touch the user's data. Stop `npm run dev` first: Next allows one dev server per folder.
 */
export default defineConfig({
  testDir: "./e2e",
  /** One worker: the specs share one server and database, and run in file order. */
  workers: 1,
  globalSetup: "./e2e/global-setup.ts",
  use: { baseURL: `http://localhost:${PORT}` },
  webServer: {
    command: `node -e "require('fs').rmSync('.data/e2e',{recursive:true,force:true})" && npx next dev --port ${PORT}`,
    url: `http://localhost:${PORT}`,
    reuseExistingServer: false,
    timeout: 120_000,
    env: { PGLITE_DIR: ".data/e2e", SHERLOCK_AGENT_MODE: "fixture", SHERLOCK_ROOT: ".data/e2e-root", ANTHROPIC_API_KEY: "", OPENALEX_API_KEY: "", SEMANTIC_SCHOLAR_API_KEY: "", APP_PASSWORD: "", DATABASE_URL: "", SHERLOCK_HOSTED: "0" },
  },
});
