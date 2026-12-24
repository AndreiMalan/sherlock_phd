import { getRunner } from "@/lib/agents/runner";
import type { Env } from "@/lib/config/env";
import type { Db } from "@/lib/db/client";
import { activeSources, type InactiveSource } from "@/lib/sources/registry";
import { advanceRun, type RunDeps, type RunStatus } from "./orchestrator";

/** Real dependencies for a run: the configured Claude runner and search sources. */
export function runDepsFromEnv(db: Db, env: Env): RunDeps & { inactive: InactiveSource[] } {
  const { sources, inactive } = activeSources(env);
  return { runner: getRunner(db, env), sources, inactive };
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
