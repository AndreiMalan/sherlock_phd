/** Network and run tunables for Phase 3 (spec §4, §8, §9). */
export const SOURCE_DEFAULTS = {
  /** Abort one HTTP request after this long. */
  timeoutMs: 20_000,
  /** Extra attempts after a 429/5xx/network error. */
  retries: 3,
  /** First backoff; doubles each retry. */
  backoffMs: 500,
  /** Never wait longer than this between attempts (also caps Retry-After). */
  maxBackoffMs: 8_000,
  /** OpenAlex results per page (max 100; cost is per call, not per result). */
  openAlexPerPage: 100,
  /** Results kept per query and source. */
  resultsPerQuery: 100,
  /** OpenAlex API base URL. */
  openAlexBaseUrl: "https://api.openalex.org",
  /** Minimum gap between Semantic Scholar calls (keyed limit: 1 request/second). */
  semanticScholarMinIntervalMs: 1_100,
  /** Semantic Scholar Graph API base URL. */
  semanticScholarBaseUrl: "https://api.semanticscholar.org/graph/v1",
} as const;
