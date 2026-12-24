import type { ThemeId } from "@/lib/config/themes";
import { sameTitle } from "@/lib/seeds/titles";
import { PREFILTER_DEFAULTS, SOURCE_DEFAULTS } from "@/lib/config/run";
import { SOURCE_RESULTS_RANKED, type Candidate } from "@/lib/sources/types";
import type { FoundPaper } from "./types";

/**
 * One search hit: the candidate, the query/theme that found it, and its 1-based position in that
 * query's results (null when the source's order means nothing; see SOURCE_RESULTS_RANKED).
 */
export type Hit = { candidate: Candidate; theme: ThemeId; query: string; position?: number | null };

/** Fusion credit for a hit at `position`; unordered hits count as if last on the page. */
function fusionCredit(position: number | null | undefined): number {
  return 1 / (PREFILTER_DEFAULTS.fusionK + (position ?? SOURCE_DEFAULTS.resultsPerQuery));
}

/** Hits for one query's results, numbered when the source ranks them. */
export function hitsFor(candidates: Candidate[], theme: ThemeId, query: string): Hit[] {
  return candidates.map((candidate, i) => ({ candidate, theme, query, position: SOURCE_RESULTS_RANKED[candidate.source] ? i + 1 : null }));
}

/** Longer of two optional strings. */
const longer = (a: string | null, b: string | null) => ((b?.length ?? 0) > (a?.length ?? 0) ? b : a);

/** Fold one more hit into a paper: OpenAlex wins on bibliographic facts, the richest value elsewhere. */
function absorb(p: FoundPaper, c: Candidate): FoundPaper {
  const oa = c.source === "openalex";
  return {
    ...p,
    doi: p.doi ?? c.doi,
    title: oa ? c.title : p.title,
    abstract: longer(p.abstract, c.abstract),
    year: p.year ?? c.year,
    publicationDate: p.publicationDate ?? c.publicationDate,
    venue: oa ? (c.venue ?? p.venue) : (p.venue ?? c.venue),
    venueType: oa ? (c.venueType ?? p.venueType) : (p.venueType ?? c.venueType),
    issns: [...new Set([...p.issns, ...c.issns])],
    type: oa ? (c.type ?? p.type) : (p.type ?? c.type),
    citedBy: Math.max(p.citedBy, c.citedBy),
    isRetracted: p.isRetracted || c.isRetracted,
    suspectHijacked: p.suspectHijacked || c.suspectHijacked,
    isOa: p.isOa || c.isOa,
    oaUrl: p.oaUrl ?? c.oaUrl,
    authors: p.authors.length >= c.authors.length ? p.authors : c.authors,
    sourceIds: { ...p.sourceIds, [c.source]: c.sourceId },
  };
}

/** A paper from its first hit. */
function fromCandidate(c: Candidate, theme: ThemeId): FoundPaper {
  const { source, sourceId, ...rest } = c;
  return { ...rest, sourceIds: { [source]: sourceId }, themes: [theme], queryHits: 0, fusion: 0 };
}

/**
 * Merge hits into unique papers: same DOI, or the same title (typo- and truncation-tolerant)
 * with years at most one apart. Tracks themes, how many distinct queries found each paper, and
 * its rank fusion score (best position per query and source, summed).
 */
export function dedupe(hits: Hit[]): FoundPaper[] {
  const papers: FoundPaper[] = [];
  const queriesOf: Set<string>[] = [];
  /** Best credit per (query, source) for each paper, so a duplicate inside one result list counts once. */
  const creditOf: Map<string, number>[] = [];
  const byDoi = new Map<string, number>();
  for (const { candidate: c, theme, query, position } of hits) {
    let i = c.doi ? byDoi.get(c.doi) : undefined;
    if (i === undefined) {
      i = papers.findIndex(
        (p) => (!p.doi || !c.doi) && sameTitle(p.title, c.title) && (p.year === null || c.year === null || Math.abs(p.year - c.year) <= 1),
      );
      if (i < 0) i = undefined;
    }
    if (i === undefined) {
      i = papers.push(fromCandidate(c, theme)) - 1;
      queriesOf.push(new Set());
      creditOf.push(new Map());
    } else {
      papers[i] = absorb(papers[i], c);
      if (!papers[i].themes.includes(theme)) papers[i] = { ...papers[i], themes: [...papers[i].themes, theme] };
    }
    queriesOf[i].add(query);
    const slot = `${c.source}\u0000${query}`;
    creditOf[i].set(slot, Math.max(creditOf[i].get(slot) ?? 0, fusionCredit(position)));
    if (papers[i].doi) byDoi.set(papers[i].doi!, i);
  }
  return papers.map((p, i) => ({ ...p, queryHits: queriesOf[i].size, fusion: [...creditOf[i].values()].reduce((a, b) => a + b, 0) }));
}
