import { MODEL_ROLES, RUN_DEFAULTS } from "./models";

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
  /** Text OpenAlex searches: "title_and_abstract", or "default" (title, abstract and indexed full text). */
  openAlexSearchField: "default" as "title_and_abstract" | "default",
  /** OpenAlex API base URL. */
  openAlexBaseUrl: "https://api.openalex.org",
  /** Minimum gap between Semantic Scholar calls (keyed limit: 1 request/second). */
  semanticScholarMinIntervalMs: 1_100,
  /** OpenAlex charges searches against the key's daily budget ($1/day free); shown in the estimate. */
  openAlexUsdPerCall: 0.001,
  /** Unpaywall API base URL (open-access locations by DOI; needs a contact email). */
  unpaywallBaseUrl: "https://api.unpaywall.org/v2",
  /** User-Agent for PDF downloads: a generic client name, never the user's details. */
  userAgent: "Sherlock-research-assistant/0.1",
  /** Semantic Scholar Graph API base URL. */
  semanticScholarBaseUrl: "https://api.semanticscholar.org/graph/v1",
} as const;

/** Query planning (spec §5 step 1). */
export const QUERY_DEFAULTS = {
  /** Target number of queries per theme. */
  minQueries: 20,
  maxQueries: 40,
  /** Terms OR-ed together per concept group in one query (all of a group's terms fit; the length limit trims). */
  termsPerClause: 30,
  /** OpenAlex rejects longer search strings. */
  maxQueryChars: 1_500,
} as const;

/** Keyword prefilter before screening (spec §5 step 5). */
export const PREFILTER_DEFAULTS = {
  /** Points per matched core / related term in title or abstract. */
  coreWeight: 2,
  relatedWeight: 1,
  /** Points per query that found the paper (several queries = more central). */
  queryHitWeight: 1,
  /** Journal work types (OpenAlex/S2 names); ranked when the venue is a journal or unknown. */
  journalTypes: ["article", "review"],
  /**
   * Conference work types. Ranked too (user decision, 2026-12-24: much of the AI-orchestration
   * literature is ICLR/ACL/EMNLP papers); they score 0 journal points unless their series is in the JCR.
   * Preprints, repository postings and other items are set aside for AI Radar.
   */
  conferenceTypes: ["conference-paper", "proceedings-article", "conference"],
  /**
   * Reciprocal rank fusion constant: a paper earns 1 / (k + position) for each query that returned
   * it at that position. Standard value; validated on the user's seed papers (see the Phase 3 plan).
   */
  fusionK: 60,
} as const;

/** Run-wide limits (re-exported from the spec defaults in models.ts). */
export const RUN_LIMITS = {
  maxCandidates: RUN_DEFAULTS.maxCandidates,
  /** A "running" run whose worker has been silent this long is treated as dead and can be resumed. */
  heartbeatStaleMs: 120_000,
  /** Default year range: this many years back, including the current one. */
  defaultYears: 5,
  /** Papers written to the database per statement. */
  insertChunk: 200,
  /**
   * Online, a run works in slices: after this long it stops at the next checkpoint and waits to be
   * resumed (by the progress poll or the Cron), so each slice fits the platform's time limit
   * (maxDuration 300 s in app/layout.tsx) with room for one long Claude call.
   */
  hostedSliceMs: 120_000,
  /** A step whose worker died this many times in a row is paused instead of retried (it may not fit the time limit). */
  maxTakeovers: 2,
  /**
   * While a worker waits on a long Claude call it still reports "alive" this often, so the progress
   * poll never mistakes it for a dead worker and starts a second one (that ran calls twice, 2026-12-24).
   */
  heartbeatEveryMs: 30_000,
} as const;

/** Screener agent settings (spec §5.2: Haiku, relevance 0–45 and a one-line reason per abstract). */
export const SCREENER = {
  agent: "screener",
  model: MODEL_ROLES.screener,
  /** Low effort: rating abstracts against a rubric needs little reasoning, and it keeps cost down. */
  effort: "low",
  /** Papers per call. */
  batchSize: 20,
  /**
   * Batches screened at the same time (after the first, which writes the prompt cache the others
   * read). Same calls and answers, about this many times faster; the SDK retries rate limits.
   */
  concurrency: 3,
  /** Output budget per call, including adaptive thinking (20 ratings ≈ 1.5K tokens of JSON). */
  maxTokens: 8_000,
  /** Abstract characters sent per paper (long abstracts are cut). */
  abstractChars: 1_800,
  /** Liked and disliked examples shown, per side. */
  examplesPerSide: 6,
  /** Abstract characters per feedback example. */
  exampleAbstractChars: 300,
  /** Words allowed in a reason. */
  reasonWords: 30,
} as const;

/** Reader agent settings (spec §5.2: Opus, structured analysis with page citations). */
export const READER = {
  agent: "reader",
  model: MODEL_ROLES.reader,
  /** Medium effort: careful reading without the cost of the deepest reasoning. */
  effort: "medium",
  /** Output budget including adaptive thinking (an analysis is about 2–3K tokens of JSON). */
  maxTokens: 8_000,
  /** Full-text characters sent per paper (≈ 29K tokens); the reference list is cut first. */
  maxChars: 80_000,
  /** Abstract-only analyses get a smaller output budget. */
  abstractMaxTokens: 4_000,
  /** Papers read at the same time (each is a long Opus call; kept low for the input-token rate limit). */
  concurrency: 2,
} as const;

/** Gap Synthesizer settings (spec §5.2: Opus, gap clusters with status vs. the user's gaps). */
export const SYNTHESIZER = {
  agent: "gap-synthesizer",
  model: MODEL_ROLES.gapSynthesizer,
  effort: "medium",
  /** Output budget including adaptive thinking (clusters with evidence ≈ 3–4K tokens of JSON). */
  maxTokens: 8_000,
  /** Library papers (with an analysis, same theme) added to the run's top papers. */
  maxLibraryPapers: 10,
  /** Findings and limitations per paper passed to the Synthesizer. */
  itemsPerPaper: 8,
} as const;

/**
 * Difficulty levels of article ideas (user request 2026-12-24): easy ones for workshops and smaller
 * conferences, hard ones for Q1 journals. `code` is the Idea Card's `effort` field; `perRun` is
 * how many surviving ideas of the level a run aims for per theme (2 / 2 / 2 at first, then at most
 * 1 hard idea to save cost, user request 2026-12-24).
 */
export const IDEA_LEVELS = [
  { code: "S", key: "easy", label: "Easy", months: "1–3", aim: "a workshop, a smaller or regional conference, or a modest journal paper (Q3–Q4)", perRun: 2 },
  { code: "M", key: "medium", label: "Medium", months: "4–6", aim: "a good international conference or a Q2–Q3 journal", perRun: 2 },
  { code: "L", key: "hard", label: "Hard", months: "7–12", aim: "a Q1 journal", perRun: 1 },
] as const;

/** One difficulty level. */
export type IdeaLevel = (typeof IDEA_LEVELS)[number];

/** "Easy · ≈ 1–3 months" for an Idea Card's effort code (the code itself if unknown). */
export function levelLabel(code: string): string {
  const l = IDEA_LEVELS.find((x) => x.code === code);
  return l ? `${l.label} · ≈ ${l.months} months` : code;
}

/** Idea Generator settings (spec §5.2, §6.3). */
export const IDEATOR = {
  agent: "idea-generator",
  /** Fixture name of the revision call (same model and prompt family). */
  reviseAgent: "idea-reviser",
  model: MODEL_ROLES.ideaGenerator,
  effort: "high",
  /** Ideas per theme per run: the sum of every level's perRun (3 before 2026-12-24, then 6, now 5). */
  ideasPerTheme: IDEA_LEVELS.reduce((n, l) => n + l.perRun, 0),
  /**
   * Output ceiling for 5–6 full Idea Cards (≈ 14K tokens of JSON) plus high-effort thinking. Only
   * tokens produced are billed; 24K was right for 3 cards (14K was cut off in the first live check).
   */
  maxTokens: 40_000,
  /** Output tokens per idea for smaller calls (a top-up, a revision, "Generate more ideas"), with a floor. */
  maxTokensPerIdea: 7_000,
  minMaxTokens: 16_000,
  /**
   * Extra generation rounds that replace rejected ideas, for levels left with fewer than
   * perRun survivors. Each one is reviewed like the first ideas.
   */
  maxTopUps: 1,
  /** JCR journals offered as target venues (most frequent in the run, best quartile first). */
  maxJournals: 15,
  /** Recent liked / disliked ideas shown as examples. */
  feedbackExamples: 6,
  /** Existing idea titles listed so a top-up or "Generate more ideas" proposes different ones. */
  maxAvoidTitles: 40,
  /**
   * A new idea whose title shares at least this fraction of its words with an existing idea of the
   * theme (Jaccard similarity of the word sets) is a repeat: dropped before review, so no
   * Contrarian round is paid for it.
   */
  repeatSimilarity: 0.8,
  /**
   * Ideas per revision call. Small calls finish in about a minute each, well inside the online
   * time limit (one call revising 8 ideas wrote 27K tokens and ran past it); each idea gets the same
   * instructions and context as before.
   */
  reviseBatchSize: 2,
  /** Revision calls at the same time (after the first, which writes the prompt cache the others read). */
  reviseConcurrency: 3,
} as const;

/** "Generate more ideas" on the Ideas tab: N extra ideas of one level from a finished run's gaps. */
export const MORE_IDEAS = {
  /** Choices for N. */
  countOptions: [1, 2, 3, 4, 5],
  defaultCount: 3,
} as const;

/** Contrarian settings (spec §5.2: attacks and verdict per idea, up to 3 rounds). */
export const CONTRARIAN = {
  agent: "contrarian",
  model: MODEL_ROLES.contrarian,
  effort: "high",
  /** Output ceiling: attacks, verdicts and scores for 6 ideas plus high-effort thinking (12K was for 3). */
  maxTokens: 20_000,
  /** Per reviewed idea for smaller calls (a top-up, a revision round, "Generate more ideas"), with a floor. */
  maxTokensPerIdea: 4_000,
  minMaxTokens: 12_000,
  /** Review rounds; an idea still marked "revise" after the last round is rejected. */
  maxRounds: 3,
} as const;

