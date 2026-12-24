import { getRunner } from "@/lib/agents/runner";
import { RUN_LIMITS } from "@/lib/config/run";
import { isHosted, resolveDataPath, type Env } from "@/lib/config/env";
import type { Db } from "@/lib/db/client";
import { feedLoaderFor } from "@/lib/radar/refresh";
import { fulltextStoreDir } from "@/lib/fulltext/serve";
import { activeSources, type InactiveSource } from "@/lib/sources/registry";
import { advanceRun, type RunDeps, type RunStatus } from "./orchestrator";
import { readArrivedPdfs, type FulltextDeps } from "./reading-steps";

/** Host of the library proxy prefix, which must never be fetched automatically (spec C1). */
export function proxyHost(prefix: string | undefined): string | null {
  if (!prefix) return null;
  try {
    return new URL(prefix).hostname;
  } catch {
    return null;
  }
}

/** How full text is obtained in this environment: the folder scan (on the computer only); downloads only in live mode. */
export function fulltextDepsFromEnv(env: Env): FulltextDeps {
  const blocked = proxyHost(env.LIBRARY_PROXY_PREFIX);
  return {
    // Online there is no local folder: PDFs arrive through "Add PDFs".
    folder: isHosted(env) ? null : resolveDataPath(env, env.FULLTEXT_DIR),
    download: env.SHERLOCK_AGENT_MODE === "live",
    unpaywallEmail: env.UNPAYWALL_EMAIL,
    blockedHosts: blocked ? [blocked] : [],
    storeDir: fulltextStoreDir(env),
  };
}

/** Real dependencies for a run: the configured Claude runner, search sources, full-text access, Radar feeds and (online) the slice length. */
export function runDepsFromEnv(db: Db, env: Env): RunDeps & { inactive: InactiveSource[] } {
  const { sources, inactive } = activeSources(env);
  return {
    runner: getRunner(db, env), sources, inactive, fulltext: fulltextDepsFromEnv(env), radarFeeds: feedLoaderFor(env),
    // Online, runs work in time slices that fit the function time limit.
    sliceMs: isHosted(env) ? RUN_LIMITS.hostedSliceMs : undefined,
  };
}

/**
 * Re-read papers whose PDF just arrived (Scan folder, manual match), in the background; never
 * throws. A budget stop or Claude error is logged without secrets and the papers keep their
 * current analysis until the next scan or run.
 */
export async function readArrivedInBackground(db: Db, env: Env, paperIds: number[]): Promise<void> {
  try {
    const r = await readArrivedPdfs(db, getRunner(db, env), paperIds);
    if (r.failed.length) console.error(`[read] ${r.failed.length} paper(s) could not be analysed`);
  } catch (e) {
    console.error("[read] stopped:", e instanceof Error ? e.message : "unknown error");
  }
}

/**
 * Advance a run in the background and never throw: errors are already stored on the run
 * (paused with a message) by `advanceRun`; anything else is logged without secrets.
 */
export async function advanceInBackground(db: Db, runId: string, deps: RunDeps): Promise<RunStatus | null> {
  try {
    return await advanceRun(db, runId, deps);
  } catch (e) {
    console.error(`[run ${runId}] worker failed:`, e instanceof Error ? e.message : "unknown error");
    return null;
  }
}
