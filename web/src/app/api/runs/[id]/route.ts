import { after } from "next/server";
import { isHosted, loadEnv } from "@/lib/config/env";
import { getDb } from "@/lib/db/client";
import { needsPush, settleStop } from "@/lib/run/orchestrator";
import { getRun, toSnapshot } from "@/lib/run/store";
import { advanceInBackground, runDepsFromEnv } from "@/lib/run/worker";

/** Same limit as the pages (see app/layout.tsx): the poll may continue a run in the background. */
export const maxDuration = 300;

/**
 * Current state of a run, polled by the progress view. Never cached. Online, the poll also
 * continues a run whose time slice ended (or whose worker died), so it moves on while the page is open.
 */
export async function GET(_request: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const db = await getDb();
  const now = new Date();
  // A Stop whose worker is gone (e.g. killed by a redeploy) is finished here.
  await settleStop(db, id, now);
  const run = await getRun(db, id);
  if (!run) return Response.json({ error: "Run not found" }, { status: 404 });
  const env = loadEnv();
  if (isHosted(env) && needsPush(run, now)) {
    const deps = runDepsFromEnv(db, env);
    after(() => advanceInBackground(db, id, deps));
  }
  return Response.json(toSnapshot(run), { headers: { "Cache-Control": "no-store" } });
}
