/** Which plug-in a candidate came from. */
export type SourceId = "openalex" | "semanticscholar";

/**
 * Whether a source returns results best-first. OpenAlex sorts searches by relevance; Semantic
 * Scholar's bulk search does not, so its positions carry no meaning for rank fusion.
 */
export const SOURCE_RESULTS_RANKED: Record<SourceId, boolean> = { openalex: true, semanticscholar: false };

/** A paper found by a source, normalized so all sources look the same. */
export type Candidate = {
  source: SourceId;
  /** The source's own id (OpenAlex W-id, S2 paperId). */
  sourceId: string;
  /** Lower-case DOI without resolver prefix, or null. */
  doi: string | null;
  title: string;
  abstract: string | null;
  year: number | null;
  /** ISO date (YYYY-MM-DD) when known. */
  publicationDate: string | null;
  venue: string | null;
  /** Venue kind as the source reports it: "journal", "repository", "conference", … */
  venueType: string | null;
  /** All known ISSNs of the venue (print and electronic), formatted NNNN-NNNN. */
  issns: string[];
  /** Work type as the source reports it: "article", "review", "preprint", … */
  type: string | null;
  citedBy: number;
  isRetracted: boolean;
  /** The venue is flagged as a suspected hijacked journal (OpenAlex). */
  suspectHijacked: boolean;
  isOa: boolean;
  /** Best open-access URL (PDF preferred), or null. */
  oaUrl: string | null;
  /** First authors' display names. */
  authors: string[];
};

/** Search restrictions shared by all sources. */
export type SearchFilters = { fromYear: number; toYear: number; maxResults: number };

/** One search plug-in. A source without its key is not active (see the registry). */
export interface Source {
  readonly id: SourceId;
  /** Run one boolean query; returns at most `filters.maxResults` candidates. */
  search(query: string, filters: SearchFilters): Promise<Candidate[]>;
}
