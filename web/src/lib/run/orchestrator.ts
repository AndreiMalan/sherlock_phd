import { randomUUID } from "node:crypto";
import { and, asc, desc, eq, inArray, isNull, lt, or, sql } from "drizzle-orm";
import { BudgetExceededError } from "@/lib/agents/errors";
import type { AgentRunner } from "@/lib/agents/runner";
import { DIGEST } from "@/lib/config/radar";
import { IDEA_LEVELS, MORE_IDEAS, READER, RUN_LIMITS, SCREENER, SOURCE_DEFAULTS } from "@/lib/config/run";
import { THEME_IDS, type ThemeId } from "@/lib/config/themes";
import type { Db } from "@/lib/db/client";
import { gaps, papers, runPapers, runQueries, runs } from "@/lib/db/schema";
import { feedbackExamples, paperKey } from "@/lib/feedback/store";
import type { JournalQuality } from "@/lib/jcr/lookup";
import { savedPaperRefs } from "@/lib/library/store";
import { estimateIdeasUsd, estimateMoreIdeasUsd, stepIdeate, stepMoreIdeas, stepSynthesize, type IdeaStats, type MoreIdeasRequest } from "@/lib/ideas/steps";
import { getProfile } from "@/lib/profile/store";
import type { ThemeProfile } from "@/lib/profile/schema";
import { estimateRadarUsd } from "@/lib/radar/agent";
import { refreshRadar, type FeedLoader, type RadarStats } from "@/lib/radar/refresh";
import { buildReaderSystem, estimateReadUsd } from "@/lib/reader/reader";
import { estimateScreenUsd, screenPapers, type ScreenExamples } from "@/lib/screener/screener";
import type { InactiveSource } from "@/lib/sources/registry";
import type { Candidate, Source } from "@/lib/sources/types";
import { dedupe, hitsFor, type Hit } from "./dedupe";
import { enrichWithJournals } from "./enrich";
import { prefilter, type SetAsideReason } from "./prefilter";
import { cachedRatings, screenContextKey, screenInputKey, storeRatings } from "@/lib/screener/cache";
import { stepFetch, stepRead, type FulltextDeps, type ReadingStats } from "./reading-steps";
import { chunks, settleAll } from "./parallel";
import { planQueries } from "./queries";
import { citationsPerYear, percentiles, scorePaper } from "./scoring";
import type { FoundPaper } from "./types";

/**
 * run = started from the Home form; digest = the weekly "What's new" (only new papers, no ideas);
 * ideas = "Generate more ideas" on the Ideas tab (only the ideate step, on an earlier run's gaps).
 */
export type RunKind = "run" | "digest" | "ideas";

/** What the user chose on the Home form (or the digest's fixed settings). */
export type RunInput = { themes: ThemeId[]; focus?: string; fromYear: number; toYear: number; topN: number; kind?: RunKind };

/** Run status as stored. */
export type RunStatus = "queued" | "running" | "paused" | "stopped" | "done";
/** Steps in order; `done` means nothing is left. */
export const RUN_STEPS = ["search", "select", "screen", "rank", "fetch", "read", "synthesize", "ideate", "radar", "done"] as const;
/** A run step. */
export type RunStep = (typeof RUN_STEPS)[number];
/** Steps a digest skips (gaps and ideas cost the most; the user runs them from Home). */
const DIGEST_SKIPS: RunStep[] = ["synthesize", "ideate"];
/** The steps an ideas run does (it starts at ideate; everything before was done by the earlier run). */
const IDEAS_STEPS: RunStep[] = ["ideate", "done"];

/** Counts for the run report. */
export type RunStats = ReadingStats & IdeaStats & Partial<RadarStats> & {
  /** Why the Radar step could not analyse the new items (the run still finishes). */
  radarProblem?: string;
  inactiveSources?: InactiveSource[];
  queries?: number;
  failedQueries?: number;
  found?: number;
  setAside?: Record<string, number>;
  candidates?: number;
  overLimit?: number;
  unrated?: number;
  /** Candidates whose rating was reused from an earlier run (no Screener call). */
  screenReused?: number;
  /** Times a dead worker's step was taken over, per step (online safety limit, RUN_LIMITS.maxTakeovers). */
  takeovers?: { step: string; count: number };
};

/**
 * What a run needs from the outside world (lets tests pass fakes). Without `fulltext`, no folder
 * is scanned and nothing is downloaded: every paper is read from its abstract.
 */
export type RunDeps = {
  runner: AgentRunner;
  sources: Source[];
  fulltext?: FulltextDeps;
  radarFeeds?: FeedLoader;
  now?: () => Date;
  /** Online: stop at the next checkpoint after this long and leave the run queued for the next slice. */
  sliceMs?: number;
  /** How often the worker reports alive during long calls (default RUN_LIMITS.heartbeatEveryMs; tests use less). */
  heartbeatMs?: number;
};

/** A run cannot start (missing profile, another run in progress, no sources…). */
export class RunInputError extends Error {
  /** @param message Shown to the user. */
  constructor(message: string) {
    super(message);
    this.name = "RunInputError";
  }
}

/** Pre-run estimate shown next to the Run button (spec §8). */
export type RunEstimate = {
  queries: number;
  /** OpenAlex calls are charged to its own free daily budget, not to Claude. */
  openAlexUsd: number;
  /** Upper bound for the Claude calls: Screener, Reader, Gap Synthesizer and idea agents together. */
  claudeUsd: number;
  /** Screener on the maximum number of candidates. */
  screenUsd: number;
  /** Reader on the top N, assuming every paper has a full-length text. */
  readUsd: number;
  /** Gap Synthesizer, Idea Generator and Contrarian, assuming every idea needs all review rounds (0 for a digest). */
  ideasUsd: number;
  /** The Radar step: one call on the most new items a refresh analyses. */
  radarUsd: number;
};

/** Load the profiles for the chosen themes, or explain which one is missing. */
async function loadProfiles(db: Db, themes: ThemeId[]): Promise<ThemeProfile[]> {
  const out: ThemeProfile[] = [];
  for (const theme of themes) {
    const stored = await getProfile(db, theme);
    if (!stored) throw new RunInputError(`There is no research profile for "${theme}" yet. Build it in Settings → Research profile.`);
    out.push(stored.profile);
  }
  return out;
}

/** Feedback examples for each theme, as the Screener shows them. */
async function examplesFor(db: Db, themes: ThemeId[]): Promise<Map<ThemeId, ScreenExamples>> {
  const map = new Map<ThemeId, ScreenExamples>();
  for (const t of themes) map.set(t, await feedbackExamples(db, t, SCREENER.examplesPerSide));
  return map;
}

/** Check the input; returns a cleaned copy. */
function validateInput(input: RunInput, currentYear: number): RunInput {
  const themes = [...new Set(input.themes)];
  if (!themes.length) throw new RunInputError("Choose at least one theme.");
  if (!Number.isInteger(input.fromYear) || !Number.isInteger(input.toYear) || input.fromYear > input.toYear || input.toYear > currentYear + 1) {
    throw new RunInputError("Choose a valid year range.");
  }
  if (!Number.isInteger(input.topN) || input.topN < 1) throw new RunInputError("Choose how many papers to recommend.");
  return { ...input, themes, focus: input.focus?.trim() || undefined, kind: input.kind ?? "run" };
}

/**
 * Cost estimate for a run: OpenAlex calls (one page per query and source) and an upper bound
 * for Claude (the Screener on `maxCandidates` papers per theme; later phases add the Reader).
 */
export async function estimateRun(db: Db, input: RunInput, sourceCount: number): Promise<RunEstimate> {
  const profiles = await loadProfiles(db, input.themes);
  const examples = await examplesFor(db, input.themes);
  const queries = profiles.reduce((n, p) => n + planQueries(p, input.focus).length, 0);
  const screenUsd = profiles.reduce((sum, p) => sum + estimateScreenUsd(p, examples.get(p.theme)!, RUN_LIMITS.maxCandidates), 0);
  const readerSystem = Math.max(...profiles.map((p) => buildReaderSystem(p).length));
  const readUsd = input.topN * estimateReadUsd(readerSystem, READER.maxChars);
  const ideasUsd = input.kind === "digest" ? 0 : estimateIdeasUsd(profiles.length, input.topN);
  const radarUsd = estimateRadarUsd();
  const pages = Math.ceil(SOURCE_DEFAULTS.resultsPerQuery / SOURCE_DEFAULTS.openAlexPerPage);
  return {
    queries, openAlexUsd: queries * Math.min(sourceCount, 1) * pages * SOURCE_DEFAULTS.openAlexUsdPerCall,
    claudeUsd: screenUsd + readUsd + ideasUsd + radarUsd, screenUsd, readUsd, ideasUsd, radarUsd,
  };
}

/**
 * The weekly digest's settings (Requirement 6): every theme with a profile, this year and the
 * previous one, top `DIGEST.topN`. Throws RunInputError when no profile exists yet.
 */
export async function digestInput(db: Db, now: Date): Promise<RunInput> {
  const themes: ThemeId[] = [];
  for (const t of THEME_IDS) if (await getProfile(db, t)) themes.push(t);
  if (!themes.length) throw new RunInputError("Build a research profile in Settings first.");
  const year = now.getFullYear();
  return { themes, fromYear: year - DIGEST.years + 1, toYear: year, topN: DIGEST.topN, kind: "digest" };
}

/** Start of the most recent digest run (any status), or null before the first. */
export async function lastDigestAt(db: Db): Promise<Date | null> {
  const [row] = await db.select({ at: runs.createdAt }).from(runs).where(eq(runs.kind, "digest")).orderBy(desc(runs.createdAt)).limit(1);
  return row?.at ?? null;
}

/** True when a run is in progress: a live worker, or a run between two slices (not a dead one). */
async function runInProgress(db: Db, now: Date): Promise<boolean> {
  const stale = new Date(now.getTime() - RUN_LIMITS.heartbeatStaleMs);
  const [row] = await db
    .select({ id: runs.id })
    .from(runs)
    .where(and(inArray(runs.status, ["running", "queued"]), sql`${runs.heartbeatAt} >= ${stale}`))
    .limit(1);
  return Boolean(row);
}

/**
 * Create a run: snapshot the profiles, plan the queries (one row per query and source) and
 * store the estimate. Nothing is searched yet; call `advanceRun` (in the background) next.
 */
export async function createRun(
  db: Db,
  input: RunInput,
  deps: { sources: Source[]; inactive: InactiveSource[]; now?: () => Date },
): Promise<string> {
  const now = deps.now?.() ?? new Date();
  const clean = validateInput(input, now.getFullYear());
  if (!deps.sources.length) throw new RunInputError("No search source is configured. Add OPENALEX_API_KEY to web/.env.local.");
  if (await runInProgress(db, now)) throw new RunInputError("A run is already in progress. Wait for it to finish or stop it.");
  const profiles = await loadProfiles(db, clean.themes);
  const estimate = await estimateRun(db, clean, deps.sources.length);
  const id = randomUUID();
  const planned = profiles.flatMap((p) => planQueries(p, clean.focus));
  // A digest keeps only papers published since the previous digest started.
  const since = clean.kind === "digest" ? await lastDigestAt(db) : null;
  await db.transaction(async (tx) => {
    await tx.insert(runs).values({
      id, themes: clean.themes, focus: clean.focus ?? null, fromYear: clean.fromYear, toYear: clean.toYear, topN: clean.topN,
      kind: clean.kind, since,
      status: "queued", step: "search", profiles, estimateUsd: estimate.claudeUsd, createdAt: now,
      progress: { done: 0, total: planned.length * deps.sources.length },
      stats: { inactiveSources: deps.inactive, queries: planned.length } satisfies RunStats,
    });
    const rows = planned.flatMap((q) => deps.sources.map((s) => ({ runId: id, theme: q.theme, source: s.id, query: q.query })));
    if (rows.length) await tx.insert(runQueries).values(rows);
  });
  return id;
}

/**
 * Create an ideas run ("Generate more ideas"): `count` ideas of one level for one theme of a
 * finished search run, from its stored gaps, analyses and journals, with the profile it ran with.
 * Throws RunInputError for a bad request or while another run is in progress.
 */
export async function createIdeasRun(db: Db, req: MoreIdeasRequest, deps: { now?: () => Date } = {}): Promise<string> {
  const now = deps.now?.() ?? new Date();
  if (!IDEA_LEVELS.some((l) => l.code === req.effort)) throw new RunInputError("Choose Easy, Medium or Hard.");
  if (!(MORE_IDEAS.countOptions as readonly number[]).includes(req.count)) throw new RunInputError(`Choose ${MORE_IDEAS.countOptions.join(", ")} ideas.`);
  const [source] = await db.select().from(runs).where(eq(runs.id, req.sourceRunId));
  if (!source || source.kind !== "run" || source.status !== "done") throw new RunInputError("Choose a finished run.");
  const profile = (source.profiles as ThemeProfile[]).find((p) => p.theme === req.theme);
  const [gap] = await db.select({ id: gaps.id }).from(gaps).where(and(eq(gaps.runId, source.id), eq(gaps.theme, req.theme))).limit(1);
  if (!profile || !gap) throw new RunInputError("That run has no gaps for this theme yet.");
  if (await runInProgress(db, now)) throw new RunInputError("A run is already in progress. Wait for it to finish or stop it.");
  const id = randomUUID();
  await db.insert(runs).values({
    id, themes: [req.theme], focus: source.focus, fromYear: source.fromYear, toYear: source.toYear, topN: source.topN,
    kind: "ideas", status: "queued", step: "ideate", profiles: [profile], request: req, createdAt: now,
    estimateUsd: estimateMoreIdeasUsd(req.count, source.topN), stats: {},
  });
  return id;
}

/** The newest finished search run with gaps for `theme`: what "Generate more ideas" writes from; null before any. */
export async function latestRunWithGaps(db: Db, theme: ThemeId): Promise<{ id: string; topN: number; createdAt: Date } | null> {
  const [row] = await db
    .selectDistinct({ id: runs.id, topN: runs.topN, createdAt: runs.createdAt })
    .from(runs)
    .innerJoin(gaps, eq(gaps.runId, runs.id))
    .where(and(eq(runs.kind, "run"), eq(runs.status, "done"), eq(gaps.theme, theme)))
    .orderBy(desc(runs.createdAt))
    .limit(1);
  return row ?? null;
}

/** Message on a run the user stopped. */
const STOPPED_MESSAGE = "Stopped. Resume to continue where it left off.";

/**
 * Ask a run to stop. A live worker stops at its next checkpoint (between queries or Screener
 * batches); a run with no live worker (between slices, or its worker died, e.g. during a
 * redeploy) is stopped at once, so a new run can start right away.
 */
export async function requestStop(db: Db, runId: string, now: Date = new Date()): Promise<void> {
  await db.update(runs).set({ stopRequested: true }).where(eq(runs.id, runId));
  await settleStop(db, runId, now);
}

/**
 * Finish a pending Stop when no worker will: a queued run, or a running one whose heartbeat is
 * stale. Returns true if the run is now stopped. Called by Stop and by the progress poll.
 */
export async function settleStop(db: Db, runId: string, now: Date): Promise<boolean> {
  const stale = new Date(now.getTime() - RUN_LIMITS.heartbeatStaleMs);
  const done = await db
    .update(runs)
    .set({ status: "stopped", stopRequested: false, message: STOPPED_MESSAGE })
    .where(
      and(
        eq(runs.id, runId),
        eq(runs.stopRequested, true),
        or(eq(runs.status, "queued"), and(eq(runs.status, "running"), or(isNull(runs.heartbeatAt), lt(runs.heartbeatAt, stale)))),
      ),
    )
    .returning({ id: runs.id });
  return done.length === 1;
}

/**
 * Take the run for this worker: it must be queued, paused, stopped, or running with a dead
 * worker. Clears a pending stop request and gives the run a new lease token (any older worker
 * still alive loses it). Returns the token, or null if another worker has the run, it is done,
 * or a repeatedly dying step was paused.
 */
async function claimRun(db: Db, runId: string, now: Date): Promise<string | null> {
  const lease = randomUUID();
  const stale = new Date(now.getTime() - RUN_LIMITS.heartbeatStaleMs);
  const [before] = await db.select({ status: runs.status, step: runs.step, stats: runs.stats }).from(runs).where(eq(runs.id, runId));
  const claimed = await db
    .update(runs)
    .set({ status: "running", heartbeatAt: now, stopRequested: false, message: null, lease })
    .where(
      and(
        eq(runs.id, runId),
        or(
          inArray(runs.status, ["queued", "paused", "stopped"]),
          and(eq(runs.status, "running"), or(isNull(runs.heartbeatAt), lt(runs.heartbeatAt, stale))),
        ),
      ),
    )
    .returning({ id: runs.id });
  if (claimed.length !== 1) return null;
  if (before?.status === "running" && !(await noteTakeover(db, runId, before.step, before.stats as RunStats))) return null;
  return lease;
}

/**
 * A dead worker's run was just taken over: count it for the step. When the same step has died
 * `RUN_LIMITS.maxTakeovers` times (online it may not fit the time limit), pause instead of paying
 * for it again. Returns whether to go on.
 */
async function noteTakeover(db: Db, runId: string, step: string, stats: RunStats): Promise<boolean> {
  const count = stats.takeovers?.step === step ? stats.takeovers.count + 1 : 1;
  await mergeStats(db, runId, { takeovers: { step, count } });
  if (count <= RUN_LIMITS.maxTakeovers) return true;
  await db
    .update(runs)
    .set({
      status: "paused",
      message: `The step "${step}" stopped ${count} times before finishing (it may take longer than the server allows). Resume to try once more, or run it in Sherlock on your computer.`,
    })
    .where(eq(runs.id, runId));
  await mergeStats(db, runId, { takeovers: { step, count: 0 } });
  return false;
}

/** Thrown inside a step when the user pressed Stop. */
class StopRequested extends Error {}

/** Thrown at a checkpoint when this slice's time is up (online); the run waits for the next slice. */
class SliceEnded extends Error {}

/** Thrown at a checkpoint when another worker took the run over: this one stops without writing. */
class LeaseLost extends Error {}

/**
 * Run the remaining steps of a run until it finishes, the user stops it, it pauses (budget
 * reached, errors) or, online, its time slice ends (status "queued": resume it again). Safe to
 * call again to resume: finished work is never repeated. Returns the status it ended in.
 */
export async function advanceRun(db: Db, runId: string, deps: RunDeps): Promise<RunStatus> {
  const now = () => deps.now?.() ?? new Date();
  /** The run's current status (what another worker, or nobody, left it in). */
  const currentStatus = async () => {
    const [row] = await db.select({ status: runs.status }).from(runs).where(eq(runs.id, runId));
    return (row?.status as RunStatus) ?? "done";
  };
  const lease = await claimRun(db, runId, now());
  if (!lease) return currentStatus();
  /** Only this worker's writes: a run taken over by another worker is left alone. */
  const mine = and(eq(runs.id, runId), eq(runs.lease, lease));
  const startedMs = now().getTime();
  /** True once this slice's time is up (only online, where deps.sliceMs is set). */
  const sliceOver = () => deps.sliceMs !== undefined && now().getTime() - startedMs >= deps.sliceMs;

  /** Record progress (also the heartbeat), honour Stop, and end the slice when its time is up. */
  const checkpoint = async (progress?: { done: number; total: number }) => {
    const [row] = await db
      .update(runs)
      .set({ heartbeatAt: now(), ...(progress ? { progress } : {}) })
      .where(mine)
      .returning({ stop: runs.stopRequested });
    if (!row) throw new LeaseLost();
    if (row.stop) throw new StopRequested();
    if (sliceOver()) throw new SliceEnded();
  };
  // Between checkpoints (a long Claude call) the worker still reports alive, so nobody takes it over.
  const beat = setInterval(() => {
    db.update(runs).set({ heartbeatAt: now() }).where(mine).catch(() => {}); // a missed beat is retried by the next one
  }, deps.heartbeatMs ?? RUN_LIMITS.heartbeatEveryMs);
  beat.unref?.();

  try {
    for (;;) {
      const [run] = await db.select().from(runs).where(eq(runs.id, runId));
      const step = run.step as RunStep;
      if (step === "done") break;
      if (sliceOver()) throw new SliceEnded();
      const next = nextStep(step, run.kind as RunKind);
      if (step === "search") await stepSearch(db, run, deps, checkpoint);
      else if (step === "select") await stepSelect(db, run);
      else if (step === "screen") await stepScreen(db, run, deps, checkpoint);
      else if (step === "rank") await stepRank(db, run, now().getFullYear());
      else if (step === "fetch") await mergeStats(db, runId, deps.fulltext ? await stepFetch(db, run, deps.fulltext, checkpoint) : {});
      else if (step === "read") await mergeStats(db, runId, await stepRead(db, run, deps.runner, checkpoint));
      else if (step === "synthesize") await mergeStats(db, runId, await stepSynthesize(db, run, deps.runner, checkpoint));
      else if (step === "ideate" && run.kind === "ideas") await mergeStats(db, runId, await stepMoreIdeas(db, run, deps.runner, checkpoint));
      else if (step === "ideate") await mergeStats(db, runId, await stepIdeate(db, run, deps.runner, checkpoint));
      else if (step === "radar") await mergeStats(db, runId, await stepRadar(db, run, deps, checkpoint));
      const moved = await db.update(runs).set({ step: next, progress: { done: 0, total: 0 }, heartbeatAt: now() }).where(mine).returning({ id: runs.id });
      if (!moved.length) throw new LeaseLost();
    }
    await db.update(runs).set({ status: "done", finishedAt: now(), heartbeatAt: now() }).where(mine);
    return "done";
  } catch (e) {
    if (e instanceof LeaseLost) return currentStatus();
    if (e instanceof SliceEnded) {
      await db.update(runs).set({ status: "queued", heartbeatAt: now() }).where(mine);
      return "queued";
    }
    if (e instanceof StopRequested) {
      await db.update(runs).set({ status: "stopped", stopRequested: false, message: STOPPED_MESSAGE }).where(mine);
      return "stopped";
    }
    const message =
      e instanceof BudgetExceededError || e instanceof RunInputError
        ? e.message
        : `Paused after an error: ${e instanceof Error ? e.message : String(e)}. Resume to try again.`;
    await db.update(runs).set({ status: "paused", message }).where(mine);
    return "paused";
  } finally {
    clearInterval(beat);
  }
}

type RunRow = typeof runs.$inferSelect;
type Checkpoint = (progress?: { done: number; total: number }) => Promise<void>;

/** The step after `step` for this kind of run (a digest skips gaps and ideas; an ideas run ends after ideate). */
export function nextStep(step: RunStep, kind: RunKind): RunStep {
  let i = RUN_STEPS.indexOf(step) + 1;
  while ((kind === "digest" && DIGEST_SKIPS.includes(RUN_STEPS[i])) || (kind === "ideas" && !IDEAS_STEPS.includes(RUN_STEPS[i]))) i++;
  return RUN_STEPS[i];
}

/**
 * Last step: refresh the AI Radar with the new items (spec §5 step 10). Without a feed loader
 * (tests) it does nothing. A budget stop pauses the run like any step; any other failure is
 * noted in the report and the run still finishes (its papers and ideas are already saved).
 */
async function stepRadar(db: Db, run: RunRow, deps: RunDeps, checkpoint: Checkpoint): Promise<RunStats> {
  if (!deps.radarFeeds) return {};
  await checkpoint({ done: 0, total: 1 });
  try {
    return await refreshRadar(db, deps.runner, deps.radarFeeds, { runId: run.id, now: deps.now?.() });
  } catch (e) {
    if (e instanceof BudgetExceededError) throw e;
    return { radarProblem: e instanceof Error ? e.message : String(e) };
  }
}

/** Reasons a digest sets a paper aside. */
const DIGEST_REASONS = { old: "published before the last digest", shown: "shown in an earlier run" } as const satisfies Record<string, SetAsideReason>;

/** Keys of papers that were in an earlier run's top N (a digest shows only new ones). */
async function shownKeys(db: Db, runId: string): Promise<Set<string>> {
  const rows = await db
    .select({ key: papers.key })
    .from(runPapers)
    .innerJoin(papers, eq(papers.id, runPapers.paperId))
    .innerJoin(runs, eq(runs.id, runPapers.runId))
    .where(and(sql`${runPapers.runId} <> ${runId}`, isNull(runPapers.setAsideReason), sql`${runPapers.rank} <= ${runs.topN}`));
  return new Set(rows.map((r) => r.key));
}

/** Was the paper published before `since`? By date when known, else by year (same year counts as new). */
export function publishedBefore(p: { publicationDate: string | null; year: number | null }, since: Date): boolean {
  if (p.publicationDate) return p.publicationDate < since.toISOString().slice(0, 10);
  return p.year !== null && p.year < since.getUTCFullYear();
}

/** Step 1: every pending (or earlier failed) query × source. Finished queries are kept. */
async function stepSearch(db: Db, run: RunRow, deps: RunDeps, checkpoint: Checkpoint): Promise<void> {
  const all = await db.select({ id: runQueries.id, status: runQueries.status }).from(runQueries).where(eq(runQueries.runId, run.id));
  const todo = await db
    .select()
    .from(runQueries)
    .where(and(eq(runQueries.runId, run.id), inArray(runQueries.status, ["pending", "failed"])))
    .orderBy(asc(runQueries.id));
  const byId = new Map(deps.sources.map((s) => [s.id, s]));
  let done = all.length - todo.length;
  const filters = { fromYear: run.fromYear, toYear: run.toYear, maxResults: SOURCE_DEFAULTS.resultsPerQuery };
  for (const q of todo) {
    await checkpoint({ done, total: all.length });
    const source = byId.get(q.source as Source["id"]);
    if (!source) {
      await db.update(runQueries).set({ status: "failed", error: "source not configured" }).where(eq(runQueries.id, q.id));
    } else {
      try {
        const hits = await source.search(q.query, filters);
        await db.update(runQueries).set({ status: "done", hits, error: null }).where(eq(runQueries.id, q.id));
      } catch (e) {
        await db.update(runQueries).set({ status: "failed", error: e instanceof Error ? e.message : String(e) }).where(eq(runQueries.id, q.id));
      }
    }
    done++;
  }
  const rows = await db.select({ status: runQueries.status, error: runQueries.error }).from(runQueries).where(eq(runQueries.runId, run.id));
  const failed = rows.filter((r) => r.status === "failed");
  if (rows.length && failed.length === rows.length) {
    throw new RunInputError(`Every search failed (${failed[0].error}). Check the keys in web/.env.local, then resume.`);
  }
  await mergeStats(db, run.id, { failedQueries: failed.length });
}

/** Merge counts into the run's stats. */
async function mergeStats(db: Db, runId: string, patch: RunStats): Promise<void> {
  const [row] = await db.select({ stats: runs.stats }).from(runs).where(eq(runs.id, runId));
  await db.update(runs).set({ stats: { ...(row.stats as RunStats), ...patch } }).where(eq(runs.id, runId));
}

/** Papers the user already has: the profiles' seed papers and the papers saved in the Library. */
async function knownPapers(db: Db, profiles: ThemeProfile[]): Promise<{ doi: string | null; title: string | null }[]> {
  return [...profiles.flatMap((p) => p.seedPapers.map((s) => ({ doi: s.doi, title: s.title }))), ...(await savedPaperRefs(db))];
}

/** The stored part of a found paper (run-specific fields are kept on run_papers). */
function paperData(p: FoundPaper): Omit<FoundPaper, "themes" | "queryHits" | "fusion"> {
  const data: Partial<FoundPaper> = { ...p };
  delete data.themes;
  delete data.queryHits;
  delete data.fusion;
  return data as Omit<FoundPaper, "themes" | "queryHits" | "fusion">;
}

/**
 * Step 2 (no paid calls): merge duplicates, set aside what should not be ranked, keep the best
 * `maxCandidates` by keyword score, attach journal quality, and store everything. Re-running it
 * replaces the previous result.
 */
async function stepSelect(db: Db, run: RunRow): Promise<void> {
  const profiles = run.profiles as ThemeProfile[];
  const themes = run.themes as ThemeId[];
  const rows = await db.select().from(runQueries).where(and(eq(runQueries.runId, run.id), eq(runQueries.status, "done")));
  const hits: Hit[] = rows.flatMap((r) => hitsFor((r.hits ?? []) as Candidate[], r.theme as ThemeId, r.query));
  const all = dedupe(hits);
  // A digest sets aside what is not new before choosing candidates, so old papers don't take their places.
  const digestAside: { paper: FoundPaper; reason: SetAsideReason }[] = [];
  let found = all;
  if (run.kind === "digest") {
    const shown = await shownKeys(db, run.id);
    found = all.filter((p) => {
      const reason = shown.has(paperKey(p)) ? DIGEST_REASONS.shown : run.since && publishedBefore(p, run.since) ? DIGEST_REASONS.old : null;
      if (reason) digestAside.push({ paper: p, reason });
      return !reason;
    });
  }
  const pre = prefilter(found, profiles, await knownPapers(db, profiles), RUN_LIMITS.maxCandidates);
  const { toScreen, overLimit } = pre;
  const setAside = [...pre.setAside, ...digestAside];
  const enriched = await enrichWithJournals(db, toScreen);

  const entries = [
    ...enriched.map((p) => ({ paper: p as FoundPaper, keywordScore: p.keywordScore, journal: p.journal as JournalQuality | null, reason: null as string | null })),
    ...setAside.map((s) => ({ paper: s.paper, keywordScore: 0, journal: null, reason: s.reason as string })),
  ];
  await db.transaction(async (tx) => {
    await tx.delete(runPapers).where(eq(runPapers.runId, run.id));
    for (let i = 0; i < entries.length; i += RUN_LIMITS.insertChunk) {
      const chunk = entries.slice(i, i + RUN_LIMITS.insertChunk);
      const now = new Date();
      const ids = await tx
        .insert(papers)
        .values(chunk.map((e) => ({ key: paperKey(e.paper), doi: e.paper.doi, title: e.paper.title, data: paperData(e.paper), updatedAt: now })))
        .onConflictDoUpdate({ target: papers.key, set: { doi: sql`excluded.doi`, title: sql`excluded.title`, data: sql`excluded.data`, updatedAt: now } })
        .returning({ id: papers.id, key: papers.key });
      const idByKey = new Map(ids.map((r) => [r.key, r.id]));
      // Two found papers can share a key (same DOI after merging failed on title); keep the first.
      const seen = new Set<number>();
      const values = chunk.flatMap((e) => {
        const paperId = idByKey.get(paperKey(e.paper))!;
        if (seen.has(paperId)) return [];
        seen.add(paperId);
        return [{
          runId: run.id, paperId, theme: e.paper.themes.find((t) => themes.includes(t)) ?? themes[0],
          setAsideReason: e.reason, keywordScore: e.keywordScore, queryHits: e.paper.queryHits, journal: e.journal,
        }];
      });
      await tx.insert(runPapers).values(values).onConflictDoNothing();
    }
  });
  const reasons: Record<string, number> = {};
  for (const s of setAside) reasons[s.reason] = (reasons[s.reason] ?? 0) + 1;
  await mergeStats(db, run.id, { found: all.length, setAside: reasons, candidates: enriched.length, overLimit });
}

/**
 * Mark this run's unrated candidates that an earlier run already rated under the same profile,
 * votes and paper text (see screener/cache.ts), so only new papers go to the Screener.
 * Returns how many were reused.
 */
async function reuseRatings(db: Db, runId: string, contextKeys: Map<ThemeId, string>): Promise<number> {
  const todo = await db
    .select({ paperId: runPapers.paperId, theme: runPapers.theme, data: papers.data })
    .from(runPapers)
    .innerJoin(papers, eq(papers.id, runPapers.paperId))
    .where(and(eq(runPapers.runId, runId), isNull(runPapers.setAsideReason), eq(runPapers.screened, false)));
  let reused = 0;
  for (const [theme, key] of contextKeys) {
    const mine = todo.filter((t) => t.theme === theme);
    const hits = await cachedRatings(db, key, mine.map((t) => ({ paperId: t.paperId, inputKey: screenInputKey(t.data as FoundPaper) })));
    if (!hits.size) continue;
    await db.transaction(async (tx) => {
      for (const [paperId, r] of hits) {
        await tx.update(runPapers).set({ screened: true, relevance: r.relevance, reason: r.reason }).where(and(eq(runPapers.runId, runId), eq(runPapers.paperId, paperId)));
      }
    });
    reused += hits.size;
  }
  return reused;
}

/**
 * Step 3: rate candidates with the Screener, one batch at a time, saving after each batch so a
 * paused or stopped run resumes with the papers not yet rated.
 */
async function stepScreen(db: Db, run: RunRow, deps: RunDeps, checkpoint: Checkpoint): Promise<void> {
  const profiles = new Map((run.profiles as ThemeProfile[]).map((p) => [p.theme, p]));
  const examples = await examplesFor(db, run.themes as ThemeId[]);
  const candidates = and(eq(runPapers.runId, run.id), isNull(runPapers.setAsideReason));
  const [{ total }] = await db.select({ total: sql<number>`count(*)::int` }).from(runPapers).where(candidates);
  const contextKeys = new Map([...profiles].map(([theme, p]) => [theme, screenContextKey(p, examples.get(theme)!)]));
  const reused = await reuseRatings(db, run.id, contextKeys);
  if (reused) await mergeStats(db, run.id, { screenReused: ((run.stats as RunStats).screenReused ?? 0) + reused });
  let wave = 1; // the first batch alone writes the prompt cache; later waves run `concurrency` batches at once
  for (;;) {
    const [{ done }] = await db.select({ done: sql<number>`count(*)::int` }).from(runPapers).where(and(candidates, eq(runPapers.screened, true)));
    await checkpoint({ done, total });
    // Next papers: unrated ones of one theme, best keyword score first, split into batches.
    const [first] = await db.select({ theme: runPapers.theme }).from(runPapers).where(and(candidates, eq(runPapers.screened, false))).orderBy(desc(runPapers.keywordScore), asc(runPapers.paperId)).limit(1);
    if (!first) break;
    const next = await db
      .select({ paperId: runPapers.paperId, data: papers.data })
      .from(runPapers)
      .innerJoin(papers, eq(papers.id, runPapers.paperId))
      .where(and(candidates, eq(runPapers.screened, false), eq(runPapers.theme, first.theme)))
      .orderBy(desc(runPapers.keywordScore), asc(runPapers.paperId))
      .limit(SCREENER.batchSize * wave);
    const theme = first.theme as ThemeId;
    await settleAll(chunks(next, SCREENER.batchSize).map((batch) => () => screenBatch(db, run.id, deps, theme, batch, profiles.get(theme)!, examples.get(theme)!, contextKeys.get(theme)!)));
    wave = SCREENER.concurrency;
  }
}

/** Screen one batch and store its ratings (in the cache and on the run). */
async function screenBatch(
  db: Db, runId: string, deps: RunDeps, theme: ThemeId, batch: { paperId: number; data: unknown }[],
  profile: ThemeProfile, examples: ScreenExamples, contextKey: string,
): Promise<void> {
  const inputs = batch.map((b) => b.data as FoundPaper);
  const results = await screenPapers(deps.runner, profile, examples, inputs, { runId });
  await storeRatings(db, contextKey, batch.map((b, i) => ({ paperId: b.paperId, inputKey: screenInputKey(inputs[i]), ...results[i] })));
  await db.transaction(async (tx) => {
    for (let i = 0; i < batch.length; i++) {
      await tx
        .update(runPapers)
        .set({ screened: true, relevance: results[i].relevance, reason: results[i].reason })
        .where(and(eq(runPapers.runId, runId), eq(runPapers.paperId, batch[i].paperId)));
    }
  });
}

/**
 * Step 4 (no paid calls): score every candidate (spec §6.1) and rank them. Citation
 * percentiles are computed among this run's candidates. Unrated papers count as relevance 0.
 */
async function stepRank(db: Db, run: RunRow, currentYear: number): Promise<void> {
  const rows = await db
    .select({ paperId: runPapers.paperId, relevance: runPapers.relevance, journal: runPapers.journal, data: papers.data })
    .from(runPapers)
    .innerJoin(papers, eq(papers.id, runPapers.paperId))
    .where(and(eq(runPapers.runId, run.id), isNull(runPapers.setAsideReason)));
  const perYear = rows.map((r) => {
    const d = r.data as FoundPaper;
    return citationsPerYear(d.citedBy, d.year, currentYear);
  });
  const pct = percentiles(perYear);
  const scored = rows.map((r, i) => ({
    paperId: r.paperId,
    relevance: r.relevance ?? 0,
    score: scorePaper({
      relevance: r.relevance ?? 0, journal: r.journal as JournalQuality | null, citationPercentile: pct[i],
      year: (r.data as FoundPaper).year, fromYear: run.fromYear, toYear: run.toYear,
    }),
  }));
  scored.sort((a, b) => b.score.total - a.score.total || b.relevance - a.relevance || a.paperId - b.paperId);
  await db.transaction(async (tx) => {
    for (let i = 0; i < scored.length; i++) {
      const s = scored[i];
      await tx.update(runPapers).set({ score: s.score, total: s.score.total, rank: i + 1 }).where(and(eq(runPapers.runId, run.id), eq(runPapers.paperId, s.paperId)));
    }
  });
  await mergeStats(db, run.id, { unrated: rows.filter((r) => r.relevance === null).length });
}

/**
 * Does this run need a worker to continue it? A run between slices (queued after having started)
 * or one whose worker died. Online, the progress poll and the Cron push such runs on.
 */
export function needsPush(run: { status: string; heartbeatAt: Date | null; stopRequested?: boolean }, now: Date): boolean {
  // A run the user asked to stop is never continued automatically (settleStop finishes the stop).
  if (run.stopRequested) return false;
  if (run.status === "queued") return true;
  return run.status === "running" && (!run.heartbeatAt || now.getTime() - run.heartbeatAt.getTime() > RUN_LIMITS.heartbeatStaleMs);
}

/** The most recent run that needs a worker (see needsPush), or null. */
export async function runToPush(db: Db, now: Date): Promise<string | null> {
  const rows = await db
    .select({ id: runs.id, status: runs.status, heartbeatAt: runs.heartbeatAt, stopRequested: runs.stopRequested })
    .from(runs)
    .where(inArray(runs.status, ["queued", "running"]))
    .orderBy(desc(runs.createdAt))
    .limit(5);
  return rows.find((r) => needsPush(r, now))?.id ?? null;
}
