import { createHash } from "node:crypto";
import { and, eq, inArray, sql } from "drizzle-orm";
import { SCREENER } from "@/lib/config/run";
import type { Db } from "@/lib/db/client";
import { screenCache } from "@/lib/db/schema";
import type { ThemeProfile } from "@/lib/profile/schema";
import { buildScreenerSystem, buildScreenerUser, type ScreenExamples, type ScreenInput, type ScreenResult } from "./screener";

/** Hex SHA-256 of a string. */
const sha = (s: string) => createHash("sha256").update(s).digest("hex");

/**
 * Key for everything that shapes a rating besides the paper: the model and the exact system
 * prompt (profile and vote examples). A profile edit or a new vote gives a new key.
 */
export function screenContextKey(profile: ThemeProfile, examples: ScreenExamples): string {
  return sha(`${SCREENER.model}\n${buildScreenerSystem(profile, examples)}`);
}

/** Key for the paper text the Screener sees (title, venue, year, type, clipped abstract). */
export function screenInputKey(paper: ScreenInput): string {
  return sha(buildScreenerUser([paper]));
}

/** A paper to look up: its id and the key of its current text. */
export type CacheProbe = { paperId: number; inputKey: string };

/** Earlier ratings for these papers under this context whose paper text is unchanged. */
export async function cachedRatings(db: Db, contextKey: string, probes: CacheProbe[]): Promise<Map<number, ScreenResult>> {
  if (!probes.length) return new Map();
  const want = new Map(probes.map((p) => [p.paperId, p.inputKey]));
  const rows = await db
    .select({ paperId: screenCache.paperId, inputHash: screenCache.inputHash, relevance: screenCache.relevance, reason: screenCache.reason })
    .from(screenCache)
    .where(and(eq(screenCache.contextHash, contextKey), inArray(screenCache.paperId, [...want.keys()])));
  return new Map(rows.filter((r) => want.get(r.paperId) === r.inputHash).map((r) => [r.paperId, { relevance: r.relevance, reason: r.reason }]));
}

/** Keep new ratings for later runs; unrated papers (relevance null) are not kept. Newer replaces older. */
export async function storeRatings(db: Db, contextKey: string, rows: (CacheProbe & ScreenResult)[]): Promise<void> {
  const keep = rows.filter((r): r is CacheProbe & { relevance: number; reason: string } => r.relevance !== null);
  if (!keep.length) return;
  const values = keep.map((r) => ({ contextHash: contextKey, paperId: r.paperId, inputHash: r.inputKey, relevance: r.relevance, reason: r.reason, createdAt: new Date() }));
  await db
    .insert(screenCache)
    .values(values)
    .onConflictDoUpdate({
      target: [screenCache.contextHash, screenCache.paperId],
      set: { inputHash: sqlExcluded("input_hash"), relevance: sqlExcluded("relevance"), reason: sqlExcluded("reason"), createdAt: sqlExcluded("created_at") },
    });
}

/** `excluded.<column>` in an upsert: the value that was being inserted. */
function sqlExcluded(column: string) {
  return sql.raw(`excluded.${column}`);
}
