import type { ThemeId } from "@/lib/config/themes";
import { sameTitle } from "@/lib/seeds/titles";
import type { Candidate } from "@/lib/sources/types";
import type { FoundPaper } from "./types";

/** One search hit: the candidate and the query/theme that found it. */
export type Hit = { candidate: Candidate; theme: ThemeId; query: string };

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
  return { ...rest, sourceIds: { [source]: sourceId }, themes: [theme], queryHits: 0 };
}

/**
 * Merge hits into unique papers: same DOI, or the same title (typo- and truncation-tolerant)
 * with years at most one apart. Tracks themes and how many distinct queries found each paper.
 */
export function dedupe(hits: Hit[]): FoundPaper[] {
  const papers: FoundPaper[] = [];
  const queriesOf: Set<string>[] = [];
  const byDoi = new Map<string, number>();
  for (const { candidate: c, theme, query } of hits) {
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
    } else {
      papers[i] = absorb(papers[i], c);
      if (!papers[i].themes.includes(theme)) papers[i] = { ...papers[i], themes: [...papers[i].themes, theme] };
    }
    queriesOf[i].add(query);
    if (papers[i].doi) byDoi.set(papers[i].doi!, i);
  }
  return papers.map((p, i) => ({ ...p, queryHits: queriesOf[i].size }));
}
