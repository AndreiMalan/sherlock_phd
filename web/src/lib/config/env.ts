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
  /** Password that locks the whole app (spec C6). Unset: no lock (local use). */
  APP_PASSWORD: z.string().optional(),
  /** Signs the unlock cookie; required (AUTH.minSecretChars or more) when APP_PASSWORD is set. */
  SESSION_SECRET: z.string().optional(),
  /** Vercel Cron sends it as "Authorization: Bearer <secret>"; the cron route refuses without it. */
  CRON_SECRET: z.string().optional(),
  /** "1": the weekly Cron also starts the digest (spends Claude credit). Default off: offered on Home only. */
  CRON_START_DIGEST: z.enum(["0", "1"]).default("0"),
  /** "1": running online (no local folders; uploads instead). Set automatically on Vercel. */
  SHERLOCK_HOSTED: z.enum(["0", "1"]).optional(),
  /** Set by Vercel on every deployment. */
  VERCEL: z.string().optional(),
});

/** Parsed, typed environment configuration. */
export type Env = z.infer<typeof EnvSchema>;

/**
 * A pasted value without surrounding whitespace or one pair of matching quotes, which dashboards
 * and .env files easily pick up (a key sent with them is rejected as invalid).
 */
export function unquote(value: string): string {
  const v = value.trim();
  const q = v[0];
  return v.length >= 2 && (q === '"' || q === "'") && v.endsWith(q) ? v.slice(1, -1).trim() : v;
}

/**
 * Parse environment variables into a typed config.
 * Values are trimmed and unquoted (see unquote); empty strings are treated as unset so blank lines in .env.local don't count as keys.
 */
export function loadEnv(source: Record<string, string | undefined> = process.env): Env {
  const cleaned = Object.fromEntries(
    Object.entries(source)
      .filter((e): e is [string, string] => e[1] !== undefined)
      .map(([k, v]) => [k, unquote(v)] as const)
      .filter(([, v]) => v !== ""),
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

/** True when Sherlock runs online (Vercel or SHERLOCK_HOSTED=1): no local folders, runs in time slices. */
export function isHosted(env: Env): boolean {
  if (env.SHERLOCK_HOSTED) return env.SHERLOCK_HOSTED === "1";
  return Boolean(env.VERCEL);
}

/** Why a local-files feature is off online (shown instead of running it). */
export const HOSTED_ONLY_LOCAL =
  "This needs the files on your computer. Do it in Sherlock on your computer, then copy the database online (README → Deploy).";
