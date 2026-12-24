import path from "node:path";
import { z } from "zod";

const EnvSchema = z.object({
  ANTHROPIC_API_KEY: z.string().optional(),
  OPENALEX_API_KEY: z.string().optional(),
  UNPAYWALL_EMAIL: z.string().optional(),
  SEMANTIC_SCHOLAR_API_KEY: z.string().optional(),
  CORE_API_KEY: z.string().optional(),
  WOS_STARTER_API_KEY: z.string().optional(),
  DATABASE_URL: z.string().optional(),
  SHERLOCK_ROOT: z.string().default(".."),
  JCR_XLSX_PATH: z.string().default("JCR_Concatenat_Editia 2024.xlsx"),
  FULLTEXT_DIR: z.string().default("Full_text_articles"),
  /**
   * The library's proxy prefix (e.g. "https://proxy.example.ro/login?url="). Used only to build the
   * "Download via BCU" link the user opens in their own browser; its host is never fetched (spec C1).
   */
  LIBRARY_PROXY_PREFIX: z.string().optional(),
  PGLITE_DIR: z.string().default(".data/pglite"),
  /** "fixture" replays saved agent outputs: no network, no cost. */
  SHERLOCK_AGENT_MODE: z.enum(["live", "fixture"]).default("live"),
  /** Folder of agent fixtures, relative to the web app. */
  SHERLOCK_FIXTURE_DIR: z.string().default("fixtures/agents"),
});

/** Parsed, typed environment configuration. */
export type Env = z.infer<typeof EnvSchema>;

/**
 * Parse environment variables into a typed config.
 * Empty strings are treated as unset so blank lines in .env.local don't count as keys.
 */
export function loadEnv(source: Record<string, string | undefined> = process.env): Env {
  const cleaned = Object.fromEntries(
    Object.entries(source).filter(([, v]) => v !== undefined && v.trim() !== ""),
  );
  return EnvSchema.parse(cleaned);
}

/**
 * Resolve a data file path. Relative paths are resolved against SHERLOCK_ROOT,
 * which itself is relative to the web app's working directory.
 */
export function resolveDataPath(env: Env, p: string): string {
  if (path.isAbsolute(p)) return p;
  // User data lives outside the app; tell the bundler not to trace (and ship) it.
  return path.resolve(/*turbopackIgnore: true*/ process.cwd(), env.SHERLOCK_ROOT, p);
}
