import { eq, inArray } from "drizzle-orm";
import type { Db } from "@/lib/db/client";
import { fulltexts, papers, unmatchedPdfs } from "@/lib/db/schema";
import type { MatchCandidate } from "./extract";

/** Where a full text came from. */
export type FulltextSource = "oa" | "folder";

/** A stored full text. */
export type Fulltext = { paperId: number; source: FulltextSource; path: string; sha256: string; pages: string[]; pageCount: number; chars: number };

/** An unmatched PDF in the tray. */
export type UnmatchedPdf = { sha256: string; path: string; firstText: string; problem: string | null; seenAt: Date };

/**
 * Store a paper's full text. A PDF the user copied (folder) is never replaced by a downloaded
 * open-access copy; otherwise the newest wins. Returns false if the existing one was kept.
 */
export async function saveFulltext(db: Db, f: Omit<Fulltext, "pageCount" | "chars">): Promise<boolean> {
  const [existing] = await db.select({ source: fulltexts.source }).from(fulltexts).where(eq(fulltexts.paperId, f.paperId));
  if (existing?.source === "folder" && f.source === "oa") return false;
  const row = { ...f, pageCount: f.pages.length, chars: f.pages.reduce((n, p) => n + p.length, 0), createdAt: new Date() };
  await db.insert(fulltexts).values(row).onConflictDoUpdate({ target: fulltexts.paperId, set: row });
  return true;
}

/** A paper's full text, or null. */
export async function getFulltext(db: Db, paperId: number): Promise<Fulltext | null> {
  const [r] = await db.select().from(fulltexts).where(eq(fulltexts.paperId, paperId));
  return r ? { paperId: r.paperId, source: r.source as FulltextSource, path: r.path, sha256: r.sha256, pages: r.pages as string[], pageCount: r.pageCount, chars: r.chars } : null;
}

/** A paper's full-text file (without the page text), or null: for the PDF link and status chips. */
export async function fulltextFile(db: Db, paperId: number): Promise<{ source: FulltextSource; path: string; pageCount: number } | null> {
  const [r] = await db
    .select({ source: fulltexts.source, path: fulltexts.path, pageCount: fulltexts.pageCount })
    .from(fulltexts)
    .where(eq(fulltexts.paperId, paperId));
  return r ? { source: r.source as FulltextSource, path: r.path, pageCount: r.pageCount } : null;
}

/** Which of these papers have full text, and from where. */
export async function fulltextSources(db: Db, paperIds: number[]): Promise<Map<number, FulltextSource>> {
  if (!paperIds.length) return new Map();
  const rows = await db.select({ id: fulltexts.paperId, source: fulltexts.source }).from(fulltexts).where(inArray(fulltexts.paperId, paperIds));
  return new Map(rows.map((r) => [r.id, r.source as FulltextSource]));
}

/** SHA-256 of every PDF already handled (matched or in the tray), so a scan skips them. */
export async function knownShas(db: Db): Promise<Set<string>> {
  const a = await db.select({ sha: fulltexts.sha256 }).from(fulltexts);
  const b = await db.select({ sha: unmatchedPdfs.sha256 }).from(unmatchedPdfs);
  return new Set([...a, ...b].map((r) => r.sha));
}

/** Every known paper, for matching PDFs. */
export async function matchCandidates(db: Db): Promise<MatchCandidate[]> {
  return (await db.select({ paperId: papers.id, doi: papers.doi, title: papers.title }).from(papers));
}

/** Put a PDF in the Unmatched tray (or refresh it). */
export async function recordUnmatched(db: Db, u: Omit<UnmatchedPdf, "seenAt">): Promise<void> {
  const row = { ...u, seenAt: new Date() };
  await db.insert(unmatchedPdfs).values(row).onConflictDoUpdate({ target: unmatchedPdfs.sha256, set: row });
}

/** The Unmatched tray, newest first. */
export async function listUnmatched(db: Db): Promise<UnmatchedPdf[]> {
  const rows = await db.select().from(unmatchedPdfs);
  return rows.sort((a, b) => b.seenAt.getTime() - a.seenAt.getTime());
}

/** Remove a PDF from the tray. */
export async function deleteUnmatched(db: Db, sha: string): Promise<void> {
  await db.delete(unmatchedPdfs).where(eq(unmatchedPdfs.sha256, sha));
}
