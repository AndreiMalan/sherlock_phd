import { pgTable, text, real, integer, serial, smallint, timestamp, jsonb, index, uniqueIndex } from "drizzle-orm/pg-core";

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

/** Insert type for journals. */
export type NewJournal = typeof journals.$inferInsert;
/** Select type for journals. */
export type JournalRow = typeof journals.$inferSelect;
