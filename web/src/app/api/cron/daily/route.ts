import { after } from "next/server";
import { loadEnv } from "@/lib/config/env";
import { getDb } from "@/lib/db/client";
import { cronAuthorized, cronTick } from "@/lib/run/cron";
import { advanceInBackground, runDepsFromEnv } from "@/lib/run/worker";

/** Same limit as the pages (see app/layout.tsx); a literal because Next reads it at build time. */
export const maxDuration = 300;

/**
 * Vercel Cron (vercel.json, once a day): continue an unfinished run and, if CRON_START_DIGEST=1,
 * start the weekly digest when due. Refuses any caller without the CRON_SECRET bearer token.
 */
export async function GET(request: Request) {
  const env = loadEnv();
  if (!cronAuthorized(request.headers.get("authorization"), env.CRON_SECRET)) return Response.json({ error: "Unauthorized" }, { status: 401 });
  const db = await getDb();
  const deps = runDepsFromEnv(db, env);
  const result = await cronTick(db, env, deps, (runId) => after(() => advanceInBackground(db, runId, deps)));
  return Response.json(result, { headers: { "Cache-Control": "no-store" } });
}
