import { MODEL_ROLES } from "./models";

/** Kind of Radar source, which sets its authority (spec §6.4: official lab and spec sources rank highest). */
export type RadarKind = "spec" | "lab" | "preprint";

/** A feed the Radar reads. `html` = an index page whose article links start with `linkPrefix`. */
export type RadarFeed =
  | { id: string; name: string; kind: RadarKind; format: "rss" | "atom"; url: string }
  | { id: string; name: string; kind: RadarKind; format: "html"; url: string; linkPrefix: string; exclude?: string[] }
  | { id: string; name: string; kind: RadarKind; format: "arxiv"; categories: string[] };

/** AI Radar feeds (spec §4). All public, no key; checked reachable on 2026-12-24 (Anthropic has no RSS). */
export const RADAR_FEEDS: RadarFeed[] = [
  { id: "anthropic-news", name: "Anthropic News", kind: "lab", format: "html", url: "https://www.anthropic.com/news", linkPrefix: "/news/" },
  { id: "anthropic-engineering", name: "Anthropic Engineering", kind: "lab", format: "html", url: "https://www.anthropic.com/engineering", linkPrefix: "/research/", exclude: ["/research/team/"] },
  { id: "openai", name: "OpenAI News", kind: "lab", format: "rss", url: "https://openai.com/news/rss.xml" },
  { id: "deepmind", name: "Google DeepMind blog", kind: "lab", format: "rss", url: "https://deepmind.google/blog/rss.xml" },
  { id: "msr", name: "Microsoft Research blog", kind: "lab", format: "rss", url: "https://www.microsoft.com/en-us/research/feed/" },
  { id: "mcp-spec", name: "MCP specification releases", kind: "spec", format: "atom", url: "https://github.com/modelcontextprotocol/modelcontextprotocol/releases.atom" },
  { id: "arxiv", name: "arXiv (cs.MA, cs.AI, cs.SE)", kind: "preprint", format: "arxiv", categories: ["cs.MA", "cs.AI", "cs.SE"] },
];

/** Radar settings (spec §5.2: Opus; §6.4 scoring). */
export const RADAR = {
  agent: "radar",
  model: MODEL_ROLES.radar,
  effort: "medium",
  /** Output ceiling for one batch (≈ 150 tokens per item plus thinking); billed only as used. */
  maxTokens: 12_000,
  /** Items older than this are not shown or analysed; recency falls linearly over the window. */
  windowDays: 30,
  /** New items analysed per refresh (best keyword match first); the rest wait for the next refresh. */
  maxNewPerRefresh: 30,
  /** Items kept per feed from one fetch. */
  maxPerFeed: 40,
  /** Items kept from an index page (newest first, undated): older articles there would look new. */
  maxPerIndexPage: 6,
  /** Snippet characters sent to the agent per item. */
  snippetChars: 600,
  /** arXiv API endpoint and how many recent results to request. */
  arxivUrl: "https://export.arxiv.org/api/query",
  arxivMaxResults: 100,
  /** Profile terms used in the arXiv query (most important concepts first). */
  arxivTerms: 12,
  /** Preprints set aside by the latest run that are offered to the Radar. */
  maxRunPreprints: 15,
  /** Score weights (sum 100). */
  weights: { relevance: 50, recency: 30, authority: 20 },
  /** Authority points per kind (out of weights.authority). */
  authority: { spec: 20, lab: 18, preprint: 10 } satisfies Record<RadarKind, number>,
  /** Items listed on the Radar tab. */
  listed: 60,
} as const;

/** Weekly "What's new" digest (spec §5.1 scheduler, §7 Home). */
export const DIGEST = {
  /** Home offers a digest when the last one is older than this. */
  everyDays: 7,
  /** Papers read per digest. */
  topN: 5,
  /** Years searched (this year and the previous one). */
  years: 2,
} as const;
