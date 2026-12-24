import { and, desc, eq, gte, inArray, isNotNull } from "drizzle-orm";
import { RADAR, type RadarKind } from "@/lib/config/radar";
import type { ThemeId } from "@/lib/config/themes";
import type { Db } from "@/lib/db/client";
import { gaps, radarItems, runs } from "@/lib/db/schema";
import { runPaperList } from "@/lib/run/store";
import type { GapCluster } from "@/lib/ideas/gap-schema";
import type { GapRef, RadarAnalysis } from "./agent";
import type { FeedItem } from "./feeds";
import { radarScore, type RadarScore } from "./score";

/** Milliseconds in a day. */
const DAY_MS = 86_400_000;

/** The set-aside reason the run prefilter gives preprints (they go to the Radar instead). */
const PREPRINT_REASON = "preprint or other non-journal item";

/** A stored, analysed Radar item with its score as of now. */
export type RadarEntry = {
  id: number;
  url: string;
  source: string;
  kind: RadarKind;
  title: string;
  publishedAt: Date | null;
  firstSeenAt: Date;
  analysis: RadarAnalysis;
  score: RadarScore;
};

/** Which of these URLs are already stored (each item is analysed once). */
export async function knownUrls(db: Db, urls: string[]): Promise<Set<string>> {
  if (!urls.length) return new Set();
  const rows = await db.select({ url: radarItems.url }).from(radarItems).where(inArray(radarItems.url, urls));
  return new Set(rows.map((r) => r.url));
}

/** Store analysed items; a URL stored meanwhile (a parallel refresh) is left as it is. Returns rows added. */
export async function saveAnalysed(db: Db, rows: { item: FeedItem; analysis: RadarAnalysis }[], now: Date): Promise<number> {
  if (!rows.length) return 0;
  const added = await db
    .insert(radarItems)
    .values(rows.map(({ item, analysis }) => ({
      url: item.url, source: item.source, kind: item.kind, title: item.title, publishedAt: item.published,
      firstSeenAt: now, snippet: item.snippet, analysis, analysedAt: now,
      score: radarScore(analysis.relevance, item.published ?? now, item.kind, now).total,
    })))
    .onConflictDoNothing({ target: radarItems.url })
    .returning({ id: radarItems.id });
  return added.length;
}

/**
 * Analysed items inside the window, scored as of `now` (recency decays, so the order is computed
 * here, not stored), best first; optionally only one group of kinds.
 */
export async function listRadar(
  db: Db, opts: { kinds?: RadarKind[]; now?: Date; limit?: number } = {},
): Promise<RadarEntry[]> {
  const now = opts.now ?? new Date();
  const since = new Date(now.getTime() - RADAR.windowDays * DAY_MS);
  const rows = await db
    .select()
    .from(radarItems)
    .where(and(
      isNotNull(radarItems.analysis),
      opts.kinds?.length ? inArray(radarItems.kind, opts.kinds) : undefined,
      // An item is first seen after it is published, so this keeps every item still in the window;
      // the published date is checked below.
      gte(radarItems.firstSeenAt, since),
    ))
    .orderBy(desc(radarItems.firstSeenAt));
  return rows
    .filter((r) => (r.publishedAt ?? r.firstSeenAt) >= since)
    .map((r) => {
      const analysis = r.analysis as RadarAnalysis;
      const kind = r.kind as RadarKind;
      return {
        id: r.id, url: r.url, source: r.source, kind, title: r.title, publishedAt: r.publishedAt, firstSeenAt: r.firstSeenAt,
        analysis, score: radarScore(analysis.relevance, r.publishedAt ?? r.firstSeenAt, kind, now),
      };
    })
    .sort((a, b) => b.score.total - a.score.total)
    .slice(0, opts.limit ?? RADAR.listed);
}

/** Radar items first seen since `date` (for Home's "What's new"). */
export async function radarCountSince(db: Db, date: Date): Promise<number> {
  const rows = await db.select({ id: radarItems.id }).from(radarItems).where(and(isNotNull(radarItems.analysis), gte(radarItems.firstSeenAt, date)));
  return rows.length;
}

/** The most recent run that has gap clusters, with refs C1… for the Radar agent; [] before any. */
export async function latestGapRefs(db: Db): Promise<GapRef[]> {
  const [latest] = await db
    .select({ runId: gaps.runId })
    .from(gaps)
    .innerJoin(runs, eq(runs.id, gaps.runId))
    .orderBy(desc(runs.createdAt))
    .limit(1);
  if (!latest) return [];
  const rows = await db.select().from(gaps).where(eq(gaps.runId, latest.runId)).orderBy(gaps.theme, gaps.position);
  return rows.map((g, i) => ({ ref: `C${i + 1}`, gapId: g.id, theme: g.theme as ThemeId, title: (g.data as GapCluster).title }));
}

/**
 * Preprints the latest finished run set aside (Requirement 1), as feed items: best keyword match
 * first, linked by DOI (else their open-access URL); items with neither are skipped.
 */
export async function runPreprints(db: Db, max: number = RADAR.maxRunPreprints): Promise<FeedItem[]> {
  const [latest] = await db.select({ id: runs.id }).from(runs).where(eq(runs.status, "done")).orderBy(desc(runs.createdAt)).limit(1);
  if (!latest) return [];
  const aside = await runPaperList(db, latest.id, { setAside: true });
  return aside
    .filter((p) => p.setAsideReason === PREPRINT_REASON)
    .flatMap((p): FeedItem[] => {
      const url = p.paper.doi ? `https://doi.org/${p.paper.doi}` : p.paper.oaUrl;
      if (!url) return [];
      const published = p.paper.publicationDate ? new Date(p.paper.publicationDate) : null;
      return [{
        url, title: p.paper.title, snippet: p.paper.abstract ?? "", source: "run", kind: "preprint",
        published: published && !Number.isNaN(published.getTime()) ? published : null,
      }];
    })
    .slice(0, max);
}
