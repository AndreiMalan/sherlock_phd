import { eq, inArray } from "drizzle-orm";
import type { Db } from "@/lib/db/client";
import { analyses } from "@/lib/db/schema";
import type { Analysis, AnalysisBasis } from "./schema";

/** A stored analysis with what it was read from. */
export type StoredAnalysis = { analysis: Analysis; basis: AnalysisBasis; fulltextSha: string | null; model: string; createdAt: Date };

/** Store (or replace) a paper's analysis. */
export async function saveAnalysis(db: Db, paperId: number, a: Analysis, fulltextSha: string | null, model: string): Promise<void> {
  const row = { paperId, basis: a.basis, fulltextSha, analysis: a, model, createdAt: new Date() };
  await db.insert(analyses).values(row).onConflictDoUpdate({ target: analyses.paperId, set: row });
}

/** A paper's analysis, or null. */
export async function getAnalysis(db: Db, paperId: number): Promise<StoredAnalysis | null> {
  const [r] = await db.select().from(analyses).where(eq(analyses.paperId, paperId));
  return r ? { analysis: r.analysis as Analysis, basis: r.basis as AnalysisBasis, fulltextSha: r.fulltextSha, model: r.model, createdAt: r.createdAt } : null;
}

/** What each of these papers was analysed from (papers without an analysis are absent). */
export async function analysisInfo(db: Db, paperIds: number[]): Promise<Map<number, { basis: AnalysisBasis; fulltextSha: string | null }>> {
  if (!paperIds.length) return new Map();
  const rows = await db.select({ id: analyses.paperId, basis: analyses.basis, sha: analyses.fulltextSha }).from(analyses).where(inArray(analyses.paperId, paperIds));
  return new Map(rows.map((r) => [r.id, { basis: r.basis as AnalysisBasis, fulltextSha: r.sha }]));
}

/**
 * Does this paper need (re-)reading? Yes if it has no analysis, or its analysis is from the
 * abstract (or an older PDF) and a full text with a different hash is now available.
 */
export function needsReading(info: { basis: AnalysisBasis; fulltextSha: string | null } | undefined, fulltextSha: string | null): boolean {
  if (!info) return true;
  return fulltextSha !== null && info.fulltextSha !== fulltextSha;
}
