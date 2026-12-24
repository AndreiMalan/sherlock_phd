import { and, asc, desc, eq, isNotNull, lte } from "drizzle-orm";
import { AgentError, BudgetExceededError } from "@/lib/agents/errors";
import type { AgentRunner } from "@/lib/agents/runner";
import { READER } from "@/lib/config/run";
import type { ThemeId } from "@/lib/config/themes";
import type { Db } from "@/lib/db/client";
import { papers, runPapers, runs } from "@/lib/db/schema";
import { fetchOpenAccess, type DownloadOptions } from "@/lib/fulltext/download";
import { scanFolder } from "@/lib/fulltext/scan";
import { getFulltext } from "@/lib/fulltext/store";
import type { ThemeProfile } from "@/lib/profile/schema";
import { getProfile } from "@/lib/profile/store";
import { readPaper } from "@/lib/reader/reader";
import { analysisInfo, needsReading, saveAnalysis } from "@/lib/reader/store";
import { chunks, settleAll } from "./parallel";
import type { FoundPaper } from "./types";

/** How full text is obtained (set from the environment; tests pass fakes). */
export type FulltextDeps = {
  /** Full_text_articles folder to scan, or null to skip the scan. */
  folder: string | null;
  /** Download open-access PDFs (off in fixture mode: no network). */
  download: boolean;
  unpaywallEmail?: string;
  storeDir?: string;
} & DownloadOptions;

/** Records progress and honours Stop (provided by the orchestrator). */
type Checkpoint = (progress?: { done: number; total: number }) => Promise<void>;

/** Counts for the run report. */
export type ReadingStats = { fulltext?: { folder: number; oa: number; none: number }; scan?: { matched: number; unmatched: number }; analysed?: number; readFailed?: number };

/** The run's top-N papers, best first, with their metadata. */
async function topPapers(db: Db, runId: string, topN: number) {
  return db
    .select({ paperId: runPapers.paperId, theme: runPapers.theme, data: papers.data })
    .from(runPapers)
    .innerJoin(papers, eq(papers.id, runPapers.paperId))
    .where(and(eq(runPapers.runId, runId), isNotNull(runPapers.rank), lte(runPapers.rank, topN)))
    .orderBy(asc(runPapers.rank));
}

/** Set (or clear) the note on a run paper. */
async function setNote(db: Db, runId: string, paperId: number, note: string | null): Promise<void> {
  await db.update(runPapers).set({ note }).where(and(eq(runPapers.runId, runId), eq(runPapers.paperId, paperId)));
}

/**
 * Step 5 (no Claude calls): scan Full_text_articles, then try to download an open-access PDF
 * for every top-N paper that has no full text yet. Papers left without one get a note.
 */
export async function stepFetch(db: Db, run: { id: string; topN: number }, ft: FulltextDeps, checkpoint: Checkpoint): Promise<ReadingStats> {
  const stats: ReadingStats = { fulltext: { folder: 0, oa: 0, none: 0 } };
  if (ft.folder) {
    const scan = await scanFolder(db, ft.folder);
    stats.scan = { matched: scan.matched.length, unmatched: scan.unmatched };
  }
  const top = await topPapers(db, run.id, run.topN);
  for (const [i, p] of top.entries()) {
    await checkpoint({ done: i, total: top.length });
    const d = p.data as FoundPaper;
    let have = await getFulltext(db, p.paperId);
    let note: string | null = null;
    if (!have && ft.download) {
      const got = await fetchOpenAccess(db, { paperId: p.paperId, doi: d.doi, oaUrl: d.oaUrl }, ft);
      if (got.ok) have = await getFulltext(db, p.paperId);
      else note = `No full text: ${got.reason}.`;
    } else if (!have) {
      note = "No full text yet.";
    }
    if (have) stats.fulltext![have.source]++;
    else stats.fulltext!.none++;
    await setNote(db, run.id, p.paperId, note);
  }
  return stats;
}

/**
 * Step 6: the Reader analyses each top-N paper that has no analysis yet, or whose analysis came
 * from the abstract (or an older PDF) when a full text is now available. A paper the Reader
 * cannot analyse is flagged and the run continues; budget errors pause the run.
 */
export async function stepRead(db: Db, run: { id: string; topN: number; profiles: unknown }, runner: AgentRunner, checkpoint: Checkpoint): Promise<ReadingStats> {
  const profiles = new Map((run.profiles as ThemeProfile[]).map((p) => [p.theme, p]));
  const top = await topPapers(db, run.id, run.topN);
  const info = await analysisInfo(db, top.map((p) => p.paperId));
  let analysed = 0;
  let readFailed = 0;
  let seen = 0;
  // READER.concurrency papers at a time; each one is stored as soon as it is read.
  for (const group of chunks(top, READER.concurrency)) {
    await checkpoint({ done: seen, total: top.length });
    seen += group.length;
    await settleAll(
      group.map((p) => async () => {
        const ft = await getFulltext(db, p.paperId);
        if (!needsReading(info.get(p.paperId), ft?.sha256 ?? null)) return;
        const outcome = await readOne(db, runner, profiles.get(p.theme as ThemeId)!, p.paperId, p.data as FoundPaper, ft, run.id);
        if (outcome === "ok") analysed++;
        else {
          readFailed++;
          await setNote(db, run.id, p.paperId, outcome);
        }
      }),
    );
  }
  return { analysed, readFailed };
}

/** Read and store one paper. Returns "ok" or a note explaining the failure. Budget errors propagate. */
async function readOne(
  db: Db, runner: AgentRunner, profile: ThemeProfile, paperId: number, d: FoundPaper,
  ft: Awaited<ReturnType<typeof getFulltext>>, runId?: string,
): Promise<"ok" | string> {
  try {
    const analysis = await readPaper(runner, profile, { title: d.title, year: d.year, venue: d.venue, authors: d.authors, abstract: d.abstract, pages: ft?.pages ?? null }, { runId });
    await saveAnalysis(db, paperId, analysis, ft?.sha256 ?? null, READER.model);
    return "ok";
  } catch (e) {
    if (e instanceof BudgetExceededError || !(e instanceof AgentError)) throw e;
    return `Could not be analysed: ${e.message}`;
  }
}

/**
 * Re-read papers whose PDF just arrived (from a folder scan or a manual match), outside a run.
 * Only papers that were already analysed from their abstract, or are in some run's top N, are
 * read; each uses the profile of the theme it was ranked under. Returns how many were read.
 */
export async function readArrivedPdfs(db: Db, runner: AgentRunner, paperIds: number[]): Promise<{ read: number; failed: string[] }> {
  const info = await analysisInfo(db, paperIds);
  const out = { read: 0, failed: [] as string[] };
  for (const paperId of [...new Set(paperIds)]) {
    const ft = await getFulltext(db, paperId);
    if (!ft || !needsReading(info.get(paperId), ft.sha256)) continue;
    const [rp] = await db
      .select({ theme: runPapers.theme, rank: runPapers.rank, topN: runs.topN })
      .from(runPapers)
      .innerJoin(runs, eq(runs.id, runPapers.runId))
      .where(eq(runPapers.paperId, paperId))
      .orderBy(desc(runs.createdAt))
      .limit(1);
    const inTop = rp?.rank != null && rp.rank <= rp.topN;
    if (!info.has(paperId) && !inTop) continue;
    const profile = rp ? (await getProfile(db, rp.theme as ThemeId))?.profile : null;
    const [row] = await db.select({ data: papers.data }).from(papers).where(eq(papers.id, paperId));
    if (!profile || !row) continue;
    const outcome = await readOne(db, runner, profile, paperId, row.data as FoundPaper, ft);
    if (outcome === "ok") out.read++;
    else out.failed.push(outcome);
  }
  return out;
}
