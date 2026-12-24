import { RADAR, RADAR_FEEDS, type RadarFeed, type RadarKind } from "@/lib/config/radar";
import { SOURCE_DEFAULTS } from "@/lib/config/run";
import type { ThemeProfile } from "@/lib/profile/schema";
import { fetchText, type FetchOptions } from "@/lib/sources/http";
import { parseAtom, parseHtmlIndex, parseRss, type RawItem } from "./parse";

/** A feed item with where it came from. */
export type FeedItem = RawItem & { source: string; kind: RadarKind };

/** Result of reading all feeds: items, plus feeds that failed or returned nothing (shown to the user). */
export type FeedsResult = { items: FeedItem[]; failed: string[]; empty: string[] };

/**
 * Profile terms for the arXiv query: core concepts' terms first, then related ones, taken in turn
 * from each profile (so one theme's long list does not crowd out the other), unique.
 */
export function arxivTerms(profiles: ThemeProfile[], max: number = RADAR.arxivTerms): string[] {
  const perProfile = profiles.map((p) => {
    const core = p.keywordGroups.filter((g) => g.importance === "core");
    const related = p.keywordGroups.filter((g) => g.importance !== "core");
    return [...core, ...related].flatMap((g) => g.terms);
  });
  const longest = Math.max(0, ...perProfile.map((t) => t.length));
  const ordered = Array.from({ length: longest }, (_, i) => perProfile.flatMap((t) => (i < t.length ? [t[i]] : []))).flat();
  const seen = new Set<string>();
  const out: string[] = [];
  for (const t of ordered) {
    const term = t.replace(/["()]/g, " ").replace(/\s+/g, " ").trim();
    const key = term.toLowerCase();
    if (term && !seen.has(key)) {
      seen.add(key);
      out.push(term);
    }
    if (out.length >= max) break;
  }
  return out;
}

/** The URL to fetch for a feed; arXiv queries the newest papers in its categories matching the terms. */
export function feedUrl(feed: RadarFeed, profiles: ThemeProfile[]): string {
  if (feed.format !== "arxiv") return feed.url;
  const cats = feed.categories.map((c) => `cat:${c}`).join(" OR ");
  const terms = arxivTerms(profiles).map((t) => `all:"${t}"`).join(" OR ");
  const params = new URLSearchParams({
    search_query: terms ? `(${cats}) AND (${terms})` : cats,
    sortBy: "submittedDate",
    sortOrder: "descending",
    max_results: String(RADAR.arxivMaxResults),
  });
  return `${RADAR.arxivUrl}?${params}`;
}

/** Parse a feed's body by its format. */
export function parseFeed(feed: RadarFeed, body: string): RawItem[] {
  switch (feed.format) {
    case "rss":
      return parseRss(body);
    case "atom":
    case "arxiv":
      return parseAtom(body);
    case "html":
      return parseHtmlIndex(body, feed.url, feed.linkPrefix, feed.exclude);
  }
}

/**
 * Read every feed once (in parallel, different hosts). A feed that fails is named in `failed`,
 * one that parses to nothing in `empty` (its page layout may have changed); neither stops the rest.
 */
export async function fetchFeeds(
  profiles: ThemeProfile[], opts: FetchOptions = {}, feeds: RadarFeed[] = RADAR_FEEDS,
): Promise<FeedsResult> {
  const headers = { "User-Agent": SOURCE_DEFAULTS.userAgent, ...opts.headers };
  const results = await Promise.allSettled(
    feeds.map(async (feed) => {
      const items = parseFeed(feed, await fetchText(feedUrl(feed, profiles), { ...opts, headers }));
      const keep = feed.format === "html" ? RADAR.maxPerIndexPage : RADAR.maxPerFeed;
      return items.slice(0, keep).map((i): FeedItem => ({ ...i, source: feed.id, kind: feed.kind }));
    }),
  );
  const out: FeedsResult = { items: [], failed: [], empty: [] };
  results.forEach((r, i) => {
    if (r.status === "rejected") out.failed.push(feeds[i].name);
    else if (!r.value.length) out.empty.push(feeds[i].name);
    else out.items.push(...r.value);
  });
  return out;
}
