import { and, countDistinct, eq, gte, isNull, sql } from "drizzle-orm";
import { DIGEST } from "@/lib/config/radar";
import type { Db } from "@/lib/db/client";
import { ideas, runPapers, runs } from "@/lib/db/schema";
import { lastDigestAt } from "@/lib/run/orchestrator";
import { radarCountSince } from "./store";

/** Milliseconds in a day. */
const DAY_MS = 86_400_000;

/** Home's "What's new" counts (Requirement 6). */
export type WhatsNew = {
  /** When the last digest started, or null before the first. */
  lastDigest: Date | null;
  /** Start of the counted period: the last digest, or the last `DIGEST.everyDays` days before one exists. */
  since: Date;
  /** Papers in a top N of runs started since then. */
  papers: number;
  /** Radar items analysed since then. */
  radarItems: number;
  /** Ideas that survived review since then. */
  ideas: number;
  /** True when Home should offer a new digest (none yet, or the last is older than `DIGEST.everyDays`). */
  due: boolean;
};

/** What is new since the last digest, and whether a new digest is due. */
export async function whatsNew(db: Db, now: Date = new Date()): Promise<WhatsNew> {
  const lastDigest = await lastDigestAt(db);
  const since = lastDigest ?? new Date(now.getTime() - DIGEST.everyDays * DAY_MS);
  const [p] = await db
    .select({ n: countDistinct(runPapers.paperId) })
    .from(runPapers)
    .innerJoin(runs, eq(runs.id, runPapers.runId))
    .where(and(gte(runs.createdAt, since), isNull(runPapers.setAsideReason), sql`${runPapers.rank} <= ${runs.topN}`));
  const [i] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(ideas)
    .where(and(eq(ideas.status, "survived"), gte(ideas.createdAt, since)));
  return {
    lastDigest, since, papers: p?.n ?? 0, radarItems: await radarCountSince(db, since), ideas: i?.n ?? 0,
    due: !lastDigest || now.getTime() - lastDigest.getTime() >= DIGEST.everyDays * DAY_MS,
  };
}
