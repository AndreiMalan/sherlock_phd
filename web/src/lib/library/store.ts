import { and, desc, eq } from "drizzle-orm";
import type { ThemeId } from "@/lib/config/themes";
import { UI_DEFAULTS } from "@/lib/config/ui";
import type { Db } from "@/lib/db/client";
import { libraryItems, papers, runPapers } from "@/lib/db/schema";
import type { JournalQuality } from "@/lib/jcr/lookup";
import type { ScoreBreakdown } from "@/lib/run/scoring";
import type { RankedPaper } from "@/lib/run/store";

/** What the user saw when saving a paper. */
export type PaperSnapshot = {
  theme: ThemeId | null;
  rank: number | null;
  total: number | null;
  score: ScoreBreakdown | null;
  relevance: number | null;
  reason: string | null;
  journal: JournalQuality | null;
};

/** A saved paper as the Library shows it. */
export type SavedPaper = {
  id: number;
  paperId: number;
  paper: RankedPaper["paper"];
  snapshot: PaperSnapshot;
  note: string | null;
  runId: string | null;
  savedAt: Date;
};

/** Longest note a user can keep on a saved item. */
export const MAX_NOTE_CHARS = UI_DEFAULTS.maxNoteChars;

/**
 * Save a paper to the Library, with its score and reasons from `runId` (if it was in that run).
 * Saving again keeps the original date and note but refreshes the snapshot.
 */
export async function savePaper(db: Db, paperId: number, runId: string | null): Promise<void> {
  const [rp] = runId
    ? await db.select().from(runPapers).where(and(eq(runPapers.runId, runId), eq(runPapers.paperId, paperId)))
    : [];
  const snapshot: PaperSnapshot = {
    theme: (rp?.theme as ThemeId) ?? null, rank: rp?.rank ?? null, total: rp?.total ?? null,
    score: (rp?.score as ScoreBreakdown) ?? null, relevance: rp?.relevance ?? null, reason: rp?.reason ?? null,
    journal: (rp?.journal as JournalQuality) ?? null,
  };
  await db
    .insert(libraryItems)
    .values({ kind: "paper", refId: paperId, runId: rp ? runId : null, snapshot })
    .onConflictDoUpdate({ target: [libraryItems.kind, libraryItems.refId], set: { snapshot, runId: rp ? runId : null } });
}

/** Remove a paper from the Library. */
export async function unsavePaper(db: Db, paperId: number): Promise<void> {
  await db.delete(libraryItems).where(and(eq(libraryItems.kind, "paper"), eq(libraryItems.refId, paperId)));
}

/** Set (or clear, with an empty string) the note on a saved paper. */
export async function setPaperNote(db: Db, paperId: number, note: string): Promise<void> {
  const clean = note.trim().slice(0, MAX_NOTE_CHARS);
  await db.update(libraryItems).set({ note: clean || null }).where(and(eq(libraryItems.kind, "paper"), eq(libraryItems.refId, paperId)));
}

/** Ids of saved papers (for the ☆ / ★ state). */
export async function savedPaperIds(db: Db): Promise<Set<number>> {
  const rows = await db.select({ id: libraryItems.refId }).from(libraryItems).where(eq(libraryItems.kind, "paper"));
  return new Set(rows.map((r) => r.id));
}

/** Saved papers, newest first. */
export async function listSavedPapers(db: Db): Promise<SavedPaper[]> {
  const rows = await db
    .select({ item: libraryItems, data: papers.data })
    .from(libraryItems)
    .innerJoin(papers, eq(papers.id, libraryItems.refId))
    .where(eq(libraryItems.kind, "paper"))
    .orderBy(desc(libraryItems.savedAt), desc(libraryItems.id));
  return rows.map(({ item, data }) => ({
    id: item.id, paperId: item.refId, paper: data as SavedPaper["paper"], snapshot: item.snapshot as PaperSnapshot,
    note: item.note, runId: item.runId, savedAt: item.savedAt,
  }));
}

/** DOIs and titles of saved papers: later runs set these aside as "already in your collection". */
export async function savedPaperRefs(db: Db): Promise<{ doi: string | null; title: string }[]> {
  return db
    .select({ doi: papers.doi, title: papers.title })
    .from(libraryItems)
    .innerJoin(papers, eq(papers.id, libraryItems.refId))
    .where(eq(libraryItems.kind, "paper"));
}
