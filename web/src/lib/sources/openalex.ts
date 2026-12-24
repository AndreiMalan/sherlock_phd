import { SOURCE_DEFAULTS } from "@/lib/config/run";
import { normalizeDoi } from "@/lib/seeds/selection";
import { fetchJson, type FetchOptions } from "./http";
import type { Candidate, SearchFilters, Source } from "./types";

/** The work fields Sherlock reads (root-level names for `select`). */
const SELECT = [
  "id", "doi", "display_name", "publication_year", "publication_date", "type", "cited_by_count", "is_retracted",
  "open_access", "best_oa_location", "primary_location", "authorships", "abstract_inverted_index",
].join(",");

/** Authors kept per paper. */
const MAX_AUTHORS = 6;

/** The parts of an OpenAlex work Sherlock uses. */
export type OpenAlexWork = {
  id: string;
  doi: string | null;
  display_name: string | null;
  publication_year: number | null;
  publication_date: string | null;
  type: string | null;
  cited_by_count: number | null;
  is_retracted: boolean | null;
  open_access: { is_oa: boolean | null; oa_url: string | null } | null;
  best_oa_location: { pdf_url: string | null; landing_page_url: string | null } | null;
  primary_location: {
    source: {
      display_name: string | null;
      type: string | null;
      issn_l: string | null;
      issn: string[] | null;
      is_suspected_hijacked?: boolean | null;
    } | null;
  } | null;
  authorships: { author: { display_name: string | null } | null }[] | null;
  abstract_inverted_index: Record<string, number[]> | null;
};

/** One page of a /works list response. */
export type OpenAlexPage = { meta: { next_cursor: string | null; count?: number }; results: OpenAlexWork[] };

/** Rebuild an abstract from OpenAlex's inverted index ({word: [positions]}). */
export function abstractFromIndex(index: Record<string, number[]> | null): string | null {
  if (!index) return null;
  const words: string[] = [];
  for (const [word, positions] of Object.entries(index)) for (const p of positions) words[p] = word;
  const text = words.filter((w) => w !== undefined).join(" ").trim();
  return text || null;
}

/** Map one OpenAlex work to a Candidate. */
export function workToCandidate(w: OpenAlexWork): Candidate {
  const src = w.primary_location?.source ?? null;
  const issns = [...new Set([...(src?.issn ?? []), ...(src?.issn_l ? [src.issn_l] : [])])];
  return {
    source: "openalex",
    sourceId: w.id.replace(/^https?:\/\/openalex\.org\//, ""),
    doi: normalizeDoi(w.doi),
    title: (w.display_name ?? "").trim(),
    abstract: abstractFromIndex(w.abstract_inverted_index),
    year: w.publication_year,
    publicationDate: w.publication_date,
    venue: src?.display_name ?? null,
    venueType: src?.type ?? null,
    issns,
    type: w.type,
    citedBy: w.cited_by_count ?? 0,
    isRetracted: w.is_retracted === true,
    suspectHijacked: src?.is_suspected_hijacked === true,
    isOa: w.open_access?.is_oa === true,
    oaUrl: w.best_oa_location?.pdf_url ?? w.open_access?.oa_url ?? null,
    authors: (w.authorships ?? []).flatMap((a) => (a.author?.display_name ? [a.author.display_name] : [])).slice(0, MAX_AUTHORS),
  };
}

/**
 * A boolean query made safe for OpenAlex's `filter=` syntax, where commas separate
 * filters and `|` means OR between values: both are replaced by spaces.
 */
export function filterSafe(query: string): string {
  return query.replace(/[,|]/g, " ").replace(/\s+/g, " ").trim();
}

/** Build the /works URL for one page. */
export function worksUrl(
  query: string, filters: SearchFilters, cursor: string, apiKey: string, perPage: number,
  searchField: OpenAlexSearchField = SOURCE_DEFAULTS.openAlexSearchField,
): string {
  const filter = [
    `${searchField}.search:${filterSafe(query)}`,
    `from_publication_date:${filters.fromYear}-01-01`,
    `to_publication_date:${filters.toYear}-12-31`,
  ].join(",");
  const params = new URLSearchParams({ filter, select: SELECT, per_page: String(perPage), cursor, api_key: apiKey });
  return `${SOURCE_DEFAULTS.openAlexBaseUrl}/works?${params}`;
}

/** OpenAlex daily budget, from the free /rate-limit endpoint. */
export type OpenAlexBudget = { dailyBudgetUsd: number; dailyRemainingUsd: number; resetsAt: string | null };

/** Read the remaining OpenAlex budget for today (no cost). */
export async function openAlexBudget(apiKey: string, http: FetchOptions = {}): Promise<OpenAlexBudget> {
  const r = await fetchJson<{ rate_limit: { daily_budget_usd: number; daily_remaining_usd: number; resets_at?: string } }>(
    `${SOURCE_DEFAULTS.openAlexBaseUrl}/rate-limit?${new URLSearchParams({ api_key: apiKey })}`,
    { ...http, redact: [apiKey] },
  );
  return {
    dailyBudgetUsd: r.rate_limit.daily_budget_usd,
    dailyRemainingUsd: r.rate_limit.daily_remaining_usd,
    resetsAt: r.rate_limit.resets_at ?? null,
  };
}

/** The OpenAlex search source: cursor-paged title+abstract search, retracted works dropped. */
/** Which OpenAlex text the query searches: title + abstract, or "default" (title, abstract and indexed full text). */
export type OpenAlexSearchField = "title_and_abstract" | "default";

/** OpenAlex search; `searchField` overrides the configured default (used by the validation script). */
export function createOpenAlexSource(apiKey: string, http: FetchOptions = {}, searchField?: OpenAlexSearchField): Source {
  return {
    id: "openalex",
    async search(query, filters) {
      const out: Candidate[] = [];
      let cursor: string | null = "*";
      while (cursor && out.length < filters.maxResults) {
        const perPage = Math.min(SOURCE_DEFAULTS.openAlexPerPage, filters.maxResults - out.length);
        const page: OpenAlexPage = await fetchJson<OpenAlexPage>(worksUrl(query, filters, cursor, apiKey, perPage, searchField), { ...http, redact: [apiKey] });
        for (const w of page.results) {
          const c = workToCandidate(w);
          if (c.title && !c.isRetracted) out.push(c);
        }
        cursor = page.results.length > 0 ? page.meta.next_cursor : null;
      }
      return out.slice(0, filters.maxResults);
    },
  };
}
