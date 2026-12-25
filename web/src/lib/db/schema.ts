import { pgTable, text, real, integer, serial, smallint, boolean, timestamp, jsonb, index, uniqueIndex, primaryKey } from "drizzle-orm/pg-core";

/** One row per journal per WoS category, as in the JCR export. */
export const journals = pgTable(
  "journals",
  {
    id: serial("id").primaryKey(),
    name: text("name").notNull(),
    issn: text("issn"),
    eissn: text("eissn"),
    edition: text("edition"),
    wosCategory: text("wos_category"),
    fsegaCategory: text("fsega_category"),
    ais: real("ais"),
    aisQuartile: text("ais_quartile"),
    aisRank: text("ais_rank"),
    jif: real("jif"),
    jifQuartile: text("jif_quartile"),
    publisher: text("publisher"),
    abdcRating: text("abdc_rating"),
    cabGrade: text("cab_grade"),
  },
  (t) => [index("journals_issn_idx").on(t.issn), index("journals_eissn_idx").on(t.eissn)],
);

/** Key-value app settings (budget, import metadata, later: weights, models). */
export const settings = pgTable("settings", {
  key: text("key").primaryKey(),
  value: jsonb("value").notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

/** Every Claude call's token usage and cost, for the budget meter. */
export const usageEvents = pgTable(
  "usage_events",
  {
    id: serial("id").primaryKey(),
    runId: text("run_id"),
    agent: text("agent").notNull(),
    model: text("model").notNull(),
    inputTokens: integer("input_tokens").notNull(),
    outputTokens: integer("output_tokens").notNull(),
    cacheReadTokens: integer("cache_read_tokens").notNull().default(0),
    cacheWriteTokens: integer("cache_write_tokens").notNull().default(0),
    costUsd: real("cost_usd").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("usage_created_idx").on(t.createdAt), index("usage_run_idx").on(t.runId)],
);

/**
 * One research profile per theme. `base` is what the Profile Builder produced;
 * `overrides` are the user's edits, kept across rebuilds and applied on read.
 */
export const themeProfiles = pgTable("theme_profiles", {
  theme: text("theme").primaryKey(),
  base: jsonb("base").notNull(),
  overrides: jsonb("overrides").notNull().default([]),
  /** "live" (built by Claude) or "fixture" (sample data). */
  source: text("source").notNull(),
  builtAt: timestamp("built_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

/**
 * The user's 👍/👎 on papers, per theme. Liked and disliked papers become examples in the
 * Screener prompt (spec §5.3). `paperKey` is the DOI, or "title:" + normalized title without one.
 */
export const feedback = pgTable(
  "feedback",
  {
    id: serial("id").primaryKey(),
    theme: text("theme").notNull(),
    paperKey: text("paper_key").notNull(),
    title: text("title").notNull(),
    abstract: text("abstract"),
    /** 1 = 👍, -1 = 👎. Clearing a vote deletes the row. */
    vote: smallint("vote").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("feedback_theme_paper_idx").on(t.theme, t.paperKey)],
);

/**
 * One search-and-rank run (spec §5.1). It is a step machine: `step` is the next step to run,
 * and every step's output is stored, so a resumed run never repeats paid work.
 */
export const runs = pgTable(
  "runs",
  {
    id: text("id").primaryKey(),
    themes: jsonb("themes").notNull(),
    focus: text("focus"),
    fromYear: integer("from_year").notNull(),
    toYear: integer("to_year").notNull(),
    topN: integer("top_n").notNull(),
    /**
     * run (started by the user) | digest (weekly "What's new": only new papers, no ideas) |
     * ideas ("Generate more ideas": only the ideate step, on an earlier run's gaps; see `request`)
     */
    kind: text("kind").notNull().default("run"),
    /** Digest only: papers published before this are set aside (the previous digest's start). */
    since: timestamp("since", { withTimezone: true }),
    /** queued | running | paused | stopped | done */
    status: text("status").notNull(),
    /** search | select | screen | rank | done */
    step: text("step").notNull(),
    /** { done, total } within the current step. */
    progress: jsonb("progress").notNull().default({ done: 0, total: 0 }),
    /** Why the run paused (budget, errors), shown to the user. */
    message: text("message"),
    stopRequested: boolean("stop_requested").notNull().default(false),
    /** Profiles as they were when the run started (edits during a run don't change it). */
    profiles: jsonb("profiles").notNull(),
    /** Counts for the run report (found, set aside by reason, screened, sources off). */
    stats: jsonb("stats").notNull().default({}),
    estimateUsd: real("estimate_usd").notNull(),
    /** Ideas runs only: { sourceRunId, theme, effort, count } (MoreIdeasRequest). */
    request: jsonb("request"),
    /** Last sign of life from the worker; a running run with an old heartbeat can be taken over. */
    heartbeatAt: timestamp("heartbeat_at", { withTimezone: true }),
    /**
     * Random token of the worker that holds the run (set when it claims the run). A worker whose
     * token was replaced (taken over) stops at its next checkpoint without writing anything.
     */
    lease: text("lease"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
  },
  (t) => [index("runs_created_idx").on(t.createdAt)],
);

/** One query against one source in a run, with its results once done. */
export const runQueries = pgTable(
  "run_queries",
  {
    id: serial("id").primaryKey(),
    runId: text("run_id").notNull().references(() => runs.id, { onDelete: "cascade" }),
    theme: text("theme").notNull(),
    source: text("source").notNull(),
    query: text("query").notNull(),
    /** pending | done | failed */
    status: text("status").notNull().default("pending"),
    hits: jsonb("hits"),
    error: text("error"),
  },
  (t) => [index("run_queries_run_idx").on(t.runId)],
);

/** Paper metadata, shared across runs. `key` is the DOI, or "title:" + normalized title. */
export const papers = pgTable("papers", {
  id: serial("id").primaryKey(),
  key: text("key").notNull().unique(),
  doi: text("doi"),
  title: text("title").notNull(),
  /** The merged record (FoundPaper without run-specific fields). */
  data: jsonb("data").notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

/** A paper's place in a run: set aside (with a reason) or a candidate with its screening and score. */
export const runPapers = pgTable(
  "run_papers",
  {
    runId: text("run_id").notNull().references(() => runs.id, { onDelete: "cascade" }),
    paperId: integer("paper_id").notNull().references(() => papers.id),
    /** Theme whose profile the paper is screened against. */
    theme: text("theme").notNull(),
    setAsideReason: text("set_aside_reason"),
    keywordScore: integer("keyword_score").notNull().default(0),
    queryHits: integer("query_hits").notNull().default(0),
    screened: boolean("screened").notNull().default(false),
    relevance: integer("relevance"),
    reason: text("reason"),
    /** JCR quality at the time of the run (null = not in JCR). */
    journal: jsonb("journal"),
    /** Score breakdown and total (null until ranked). */
    score: jsonb("score"),
    total: real("total"),
    rank: integer("rank"),
    /** Why a top-N paper has no full text, or why it could not be analysed (shown to the user). */
    note: text("note"),
  },
  (t) => [primaryKey({ columns: [t.runId, t.paperId] }), index("run_papers_rank_idx").on(t.runId, t.rank)],
);

/**
 * The user's Library (spec: "one Library with two sections"): saved papers now, saved ideas
 * from Phase 5. `refId` is papers.id for a paper. `snapshot` keeps what the user saw when saving
 * (score, journal quality, the Screener's reason), so it survives later runs.
 */
export const libraryItems = pgTable(
  "library_items",
  {
    id: serial("id").primaryKey(),
    /** paper | idea */
    kind: text("kind").notNull(),
    refId: integer("ref_id").notNull(),
    /** The run it was saved from (null if that run was deleted). */
    runId: text("run_id").references(() => runs.id, { onDelete: "set null" }),
    snapshot: jsonb("snapshot").notNull().default({}),
    note: text("note"),
    savedAt: timestamp("saved_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("library_kind_ref_idx").on(t.kind, t.refId)],
);

/** A paper's full text: where the PDF is and its text per page (page n = pages[n - 1]). */
export const fulltexts = pgTable("fulltexts", {
  paperId: integer("paper_id").primaryKey().references(() => papers.id, { onDelete: "cascade" }),
  /** oa = downloaded open-access PDF; folder = a PDF the user copied into Full_text_articles. */
  source: text("source").notNull(),
  path: text("path").notNull(),
  sha256: text("sha256").notNull(),
  pageCount: integer("page_count").notNull(),
  chars: integer("chars").notNull(),
  pages: jsonb("pages").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

/** PDFs in Full_text_articles that could not be matched to a paper (the "Unmatched PDFs" tray). */
export const unmatchedPdfs = pgTable("unmatched_pdfs", {
  sha256: text("sha256").primaryKey(),
  path: text("path").notNull(),
  /** The first pages' text, for re-matching later and for the user's manual match. */
  firstText: text("first_text").notNull(),
  /** null = readable but unmatched; otherwise why it can't be used (e.g. no text layer). */
  problem: text("problem"),
  seenAt: timestamp("seen_at", { withTimezone: true }).notNull().defaultNow(),
});

/** The Reader's verified analysis of a paper, read once and cached (re-read when a PDF replaces an abstract). */
export const analyses = pgTable("analyses", {
  paperId: integer("paper_id").primaryKey().references(() => papers.id, { onDelete: "cascade" }),
  /** fulltext | abstract */
  basis: text("basis").notNull(),
  /** The full text it was read from (null for abstract-only). */
  fulltextSha: text("fulltext_sha"),
  analysis: jsonb("analysis").notNull(),
  model: text("model").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

/** Gap clusters a run's Gap Synthesizer found for one theme (spec §5 step 8). */
export const gaps = pgTable(
  "gaps",
  {
    id: serial("id").primaryKey(),
    runId: text("run_id").notNull().references(() => runs.id, { onDelete: "cascade" }),
    theme: text("theme").notNull(),
    /** Order the Synthesizer gave (its C1, C2, … refs). */
    position: integer("position").notNull(),
    data: jsonb("data").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("gaps_run_idx").on(t.runId, t.theme)],
);

/** Idea Cards and their contrarian review state (spec §5 step 9, §6.3). */
export const ideas = pgTable(
  "ideas",
  {
    id: serial("id").primaryKey(),
    runId: text("run_id").notNull().references(() => runs.id, { onDelete: "cascade" }),
    theme: text("theme").notNull(),
    /** Order the Idea Generator gave (its I1, I2, … refs). */
    position: integer("position").notNull(),
    /** draft (under review) | survived | rejected */
    status: text("status").notNull(),
    /** Contrarian rounds done so far. */
    round: integer("round").notNull().default(0),
    /** What a draft waits for: review (Contrarian) or revise (Idea Generator); null when final. */
    pending: text("pending"),
    /** 0–100 from the last review's sub-scores; null until reviewed. */
    score: real("score"),
    data: jsonb("data").notNull(),
    /** 1 = 👍, -1 = 👎, 0 = none. */
    vote: smallint("vote").notNull().default(0),
    savedAt: timestamp("saved_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("ideas_run_idx").on(t.runId, t.theme), index("ideas_score_idx").on(t.status, t.score)],
);

/** AI Radar items (spec §4, §6.4): one per article URL, analysed once. */
export const radarItems = pgTable(
  "radar_items",
  {
    id: serial("id").primaryKey(),
    url: text("url").notNull().unique(),
    /** RADAR_FEEDS id, or "run" for a preprint the latest run set aside. */
    source: text("source").notNull(),
    /** spec | lab | preprint */
    kind: text("kind").notNull(),
    title: text("title").notNull(),
    /** From the feed; null when the source gives none (then first_seen_at stands in). */
    publishedAt: timestamp("published_at", { withTimezone: true }),
    firstSeenAt: timestamp("first_seen_at", { withTimezone: true }).notNull().defaultNow(),
    snippet: text("snippet").notNull().default(""),
    /** RadarAnalysis once analysed; null while waiting or when the prefilter skipped it. */
    analysis: jsonb("analysis"),
    /** 0–100 once analysed. */
    score: real("score"),
    analysedAt: timestamp("analysed_at", { withTimezone: true }),
  },
  (t) => [index("radar_score_idx").on(t.score), index("radar_seen_idx").on(t.firstSeenAt)],
);

/** Insert type for journals. */
export type NewJournal = typeof journals.$inferInsert;
/** Select type for journals. */
export type JournalRow = typeof journals.$inferSelect;

/**
 * Screener ratings kept across runs. A rating is reused only for the same instructions (model +
 * system prompt: profile and vote examples, `contextHash`) and the same paper text (`inputHash`),
 * so editing the profile or voting makes Sherlock rate papers afresh.
 */
export const screenCache = pgTable(
  "screen_cache",
  {
    contextHash: text("context_hash").notNull(),
    paperId: integer("paper_id").notNull().references(() => papers.id, { onDelete: "cascade" }),
    inputHash: text("input_hash").notNull(),
    relevance: smallint("relevance").notNull(),
    reason: text("reason").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.contextHash, t.paperId] })],
);
