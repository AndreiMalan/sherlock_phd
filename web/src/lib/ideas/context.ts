import { and, asc, eq, inArray, isNotNull, lte } from "drizzle-orm";
import { SYNTHESIZER } from "@/lib/config/run";
import type { ThemeId } from "@/lib/config/themes";
import type { Db } from "@/lib/db/client";
import { analyses, papers, runPapers } from "@/lib/db/schema";
import type { JournalQuality } from "@/lib/jcr/lookup";
import { listSavedPapers } from "@/lib/library/store";
import type { Analysis } from "@/lib/reader/schema";
import type { FoundPaper } from "@/lib/run/types";

/** An analysed paper given to the Synthesizer or Idea Generator under a neutral ref ("P1", …). */
export type PaperRef = { ref: string; paperId: number; label: string; title: string; year: number | null; venue: string | null; abstract: string | null; analysis: Analysis };

/** Escape text for an XML-like prompt element. */
export function xml(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

/** Short author-year label: "Smith (2026)", "Smith & Chen (2026)", "Smith et al. (2026)". */
export function paperLabel(authors: string[], year: number | null): string {
  const surname = (a: string) => a.trim().split(/\s+/).pop() ?? a;
  const who = !authors.length ? "Anon." : authors.length === 1 ? surname(authors[0]) : authors.length === 2 ? `${surname(authors[0])} & ${surname(authors[1])}` : `${surname(authors[0])} et al.`;
  return `${who} (${year ?? "n.d."})`;
}

/** Load analysed papers by id, keeping the given order and refs P1, P2, … */
async function analysed(db: Db, ids: number[]): Promise<PaperRef[]> {
  if (!ids.length) return [];
  const rows = await db
    .select({ id: papers.id, data: papers.data, analysis: analyses.analysis })
    .from(papers)
    .innerJoin(analyses, eq(analyses.paperId, papers.id))
    .where(inArray(papers.id, ids));
  const byId = new Map(rows.map((r) => [r.id, r]));
  return ids
    .map((id) => byId.get(id))
    .filter((r): r is NonNullable<typeof r> => Boolean(r))
    .map((r, i) => {
      const d = r.data as FoundPaper;
      return { ref: `P${i + 1}`, paperId: r.id, label: paperLabel(d.authors, d.year), title: d.title, year: d.year, venue: d.venue, abstract: d.abstract, analysis: r.analysis as Analysis };
    });
}

/** The run's top-N paper ids ranked under `theme`, best first. */
async function topIds(db: Db, run: { id: string; topN: number }, theme: ThemeId): Promise<number[]> {
  const rows = await db
    .select({ id: runPapers.paperId })
    .from(runPapers)
    .where(and(eq(runPapers.runId, run.id), eq(runPapers.theme, theme), isNotNull(runPapers.rank), lte(runPapers.rank, run.topN)))
    .orderBy(asc(runPapers.rank));
  return rows.map((r) => r.id);
}

/**
 * Papers the Gap Synthesizer sees for a theme: the run's analysed top papers of that theme, then
 * analysed Library papers saved under that theme (up to `SYNTHESIZER.maxLibraryPapers`).
 */
export async function synthesisPapers(db: Db, run: { id: string; topN: number }, theme: ThemeId): Promise<PaperRef[]> {
  const top = await topIds(db, run, theme);
  const library = (await listSavedPapers(db))
    .filter((s) => s.snapshot.theme === theme && !top.includes(s.paperId))
    .map((s) => s.paperId);
  const withAnalysis = new Set(
    library.length ? (await db.select({ id: analyses.paperId }).from(analyses).where(inArray(analyses.paperId, library))).map((r) => r.id) : [],
  );
  return analysed(db, [...top, ...library.filter((id) => withAnalysis.has(id)).slice(0, SYNTHESIZER.maxLibraryPapers)]);
}

/**
 * Papers the Idea Generator and Contrarian see: the run's analysed top papers of the theme, then
 * papers cited as gap evidence (by id). Built only from data fixed after the run's synthesis, so
 * the refs are the same when an interrupted ideation resumes.
 */
export async function ideationPapers(db: Db, run: { id: string; topN: number }, theme: ThemeId, evidenceIds: number[]): Promise<PaperRef[]> {
  const top = await topIds(db, run, theme);
  const extra = [...new Set(evidenceIds)].filter((id) => !top.includes(id)).sort((a, b) => a - b);
  return analysed(db, [...top, ...extra]);
}

/** A JCR journal offered as a target venue under a ref ("J1", …). */
export type JournalRef = { ref: string; name: string; quartile: string | null; ais: number | null; categories: string[]; count: number };

/**
 * JCR journals seen among the run's ranked papers of a theme, as target venues: best quartile first,
 * then how often they appear, then AIS. Deterministic for a finished run.
 */
export async function venueJournals(db: Db, runId: string, theme: ThemeId, max: number): Promise<JournalRef[]> {
  const rows = await db
    .select({ journal: runPapers.journal })
    .from(runPapers)
    .where(and(eq(runPapers.runId, runId), eq(runPapers.theme, theme), isNotNull(runPapers.rank)));
  const byName = new Map<string, JournalRef>();
  for (const { journal } of rows) {
    const j = journal as JournalQuality | null;
    if (!j?.bestAisQuartile) continue;
    const seen = byName.get(j.name);
    if (seen) seen.count++;
    else byName.set(j.name, { ref: "", name: j.name, quartile: j.bestAisQuartile, ais: j.bestAis, categories: j.categories, count: 1 });
  }
  return [...byName.values()]
    .sort((a, b) => (a.quartile ?? "Q9").localeCompare(b.quartile ?? "Q9") || b.count - a.count || (b.ais ?? 0) - (a.ais ?? 0) || a.name.localeCompare(b.name))
    .slice(0, max)
    .map((j, i) => ({ ...j, ref: `J${i + 1}` }));
}
