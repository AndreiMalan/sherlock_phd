import { SOURCE_DEFAULTS } from "@/lib/config/run";
import { normalizeDoi } from "@/lib/seeds/selection";
import { fetchJson, type FetchOptions } from "./http";
import type { Candidate, SearchFilters, Source } from "./types";

/** Fields requested from the bulk search endpoint. */
const FIELDS = [
  "paperId", "externalIds", "title", "abstract", "year", "publicationDate", "venue", "publicationVenue",
  "citationCount", "isOpenAccess", "openAccessPdf", "authors", "publicationTypes",
].join(",");

/** Authors kept per paper. */
const MAX_AUTHORS = 6;

/** The parts of a Semantic Scholar paper Sherlock uses. */
export type S2Paper = {
  paperId: string;
  externalIds: { DOI?: string } | null;
  title: string | null;
  abstract: string | null;
  year: number | null;
  publicationDate: string | null;
  venue: string | null;
  publicationVenue: { name?: string; type?: string; issn?: string; alternate_issns?: string[] } | null;
  citationCount: number | null;
  isOpenAccess: boolean | null;
  openAccessPdf: { url?: string | null } | null;
  authors: { name?: string }[] | null;
  publicationTypes: string[] | null;
};

/** One page of /paper/search/bulk. */
export type S2Page = { total?: number; token: string | null; data: S2Paper[] | null };

/**
 * Translate a Sherlock boolean query (AND / OR / NOT, quotes, parentheses) into Semantic
 * Scholar bulk syntax (+ / | / -). Unquoted words next to each other are ANDed by both.
 */
export function toS2Query(query: string): string {
  return query
    .replace(/\s+AND\s+/g, " + ")
    .replace(/\s+OR\s+/g, " | ")
    .replace(/\bNOT\s+/g, "-")
    .replace(/\s+/g, " ")
    .trim();
}

/** Map S2's publication types to Sherlock's type names ("JournalArticle" → "article"). */
function mapType(types: string[] | null): string | null {
  if (!types?.length) return null;
  if (types.includes("Review")) return "review";
  if (types.includes("JournalArticle")) return "article";
  if (types.includes("Conference")) return "conference";
  return types[0].toLowerCase();
}

/** Map one S2 paper to a Candidate. */
export function s2ToCandidate(p: S2Paper): Candidate {
  const v = p.publicationVenue;
  const issns = [...new Set([...(v?.issn ? [v.issn] : []), ...(v?.alternate_issns ?? [])])];
  return {
    source: "semanticscholar",
    sourceId: p.paperId,
    doi: normalizeDoi(p.externalIds?.DOI ?? null),
    title: (p.title ?? "").trim(),
    abstract: p.abstract?.trim() || null,
    year: p.year,
    publicationDate: p.publicationDate,
    venue: v?.name ?? (p.venue || null),
    venueType: v?.type ?? null,
    issns,
    type: mapType(p.publicationTypes),
    citedBy: p.citationCount ?? 0,
    isRetracted: false, // S2 does not report retractions or hijacked journals; OpenAlex data wins on merge
    suspectHijacked: false,
    isOa: p.isOpenAccess === true,
    oaUrl: p.openAccessPdf?.url ?? null,
    authors: (p.authors ?? []).flatMap((a) => (a.name ? [a.name] : [])).slice(0, MAX_AUTHORS),
  };
}

/** The Semantic Scholar bulk-search source, throttled to its per-second limit. */
export function createSemanticScholarSource(apiKey: string, http: FetchOptions & { now?: () => number } = {}): Source {
  const now = http.now ?? Date.now;
  const sleep = http.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  let lastCall = -Infinity;
  /** Wait until the minimum interval since the previous call has passed. */
  const throttle = async () => {
    const wait = lastCall + SOURCE_DEFAULTS.semanticScholarMinIntervalMs - now();
    if (wait > 0) await sleep(wait);
    lastCall = now();
  };
  return {
    id: "semanticscholar",
    async search(query, filters: SearchFilters) {
      const out: Candidate[] = [];
      let token: string | null = null;
      do {
        const params = new URLSearchParams({ query: toS2Query(query), fields: FIELDS, year: `${filters.fromYear}-${filters.toYear}` });
        if (token) params.set("token", token);
        await throttle();
        const page: S2Page = await fetchJson<S2Page>(`${SOURCE_DEFAULTS.semanticScholarBaseUrl}/paper/search/bulk?${params}`, {
          ...http,
          headers: { "x-api-key": apiKey },
          redact: [apiKey],
        });
        for (const p of page.data ?? []) {
          const c = s2ToCandidate(p);
          if (c.title) out.push(c);
        }
        token = (page.data?.length ?? 0) > 0 ? page.token : null;
      } while (token && out.length < filters.maxResults);
      return out.slice(0, filters.maxResults);
    },
  };
}
