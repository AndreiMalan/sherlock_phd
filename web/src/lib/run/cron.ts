import { safeEqual } from "@/lib/auth/session";
import type { Env } from "@/lib/config/env";
import type { Db } from "@/lib/db/client";
import { whatsNew } from "@/lib/radar/whats-new";
import { createRun, digestInput, runToPush, RunInputError, type RunDeps } from "./orchestrator";
import type { InactiveSource } from "@/lib/sources/registry";

/** What one Cron call did. */
export type CronResult = { pushed: string | null; digest: "off" | "not due" | "busy" | "started" | string };

/** Is this request from Vercel Cron? It sends "Authorization: Bearer <CRON_SECRET>"; without a secret nothing is allowed. */
export function cronAuthorized(header: string | null, secret: string | undefined): boolean {
  if (!secret?.trim() || !header) return false;
  return safeEqual(header, `Bearer ${secret.trim()}`);
}

/**
 * The daily Cron: continue the run that needs a worker (slices online), then, only when
 * CRON_START_DIGEST=1, start the weekly digest if it is due. Starting work is left to `start`
 * (the route runs it after the response). Spending stays under the run cap and monthly budget.
 */
export async function cronTick(
  db: Db,
  env: Env,
  deps: RunDeps & { inactive: InactiveSource[] },
  start: (runId: string) => void,
  now: Date = new Date(),
): Promise<CronResult> {
  const pushed = await runToPush(db, now);
  if (pushed) start(pushed);
  if (env.CRON_START_DIGEST !== "1") return { pushed, digest: "off" };
  if (pushed) return { pushed, digest: "busy" };
  if (!(await whatsNew(db, now)).due) return { pushed, digest: "not due" };
  try {
    const runId = await createRun(db, await digestInput(db, now), { ...deps, now: () => now });
    start(runId);
    return { pushed, digest: "started" };
  } catch (e) {
    if (e instanceof RunInputError) return { pushed, digest: e.message };
    throw e;
  }
}
