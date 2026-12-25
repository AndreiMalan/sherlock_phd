import type { RunScope } from "./scope-label";
import type { AgentCost } from "@/lib/budget/budget";
import { and, asc, desc, eq, inArray, isNotNull, isNull } from "drizzle-orm";
import { RUN_LIMITS } from "@/lib/config/run";
import type { ThemeId } from "@/lib/config/themes";
import type { Db } from "@/lib/db/client";
import { papers, runPapers, runs } from "@/lib/db/schema";
import type { JournalQuality } from "@/lib/jcr/lookup";
import type { ThemeProfile } from "@/lib/profile/schema";
import type { RunKind, RunStats, RunStatus, RunStep } from "./orchestrator";
import type { ScoreBreakdown } from "./scoring";
import type { FoundPaper } from "./types";
import type { MoreIdeasRequest } from "@/lib/ideas/steps";

/** A run as the UI shows it. */
export type RunView = {
  id: string;
  themes: ThemeId[];
  focus: string | null;
  fromYear: number;
  toYear: number;
  topN: number;
  kind: RunKind;
  /** Digest only: papers published before this were set aside. */
  since: Date | null;
  status: RunStatus;
  step: RunStep;
  progress: { done: number; total: number };
  message: string | null;
  stats: RunStats;
  estimateUsd: number;
  createdAt: Date;
  finishedAt: Date | null;
  heartbeatAt: Date | null;
  /** The user pressed Stop and the run has not stopped yet. */
  stopRequested: boolean;
  /** Ideas runs only: what "Generate more ideas" asked for. */
  request: MoreIdeasRequest | null;
};

/** JSON-safe run state for the progress view (polled by the browser). */
export type RunSnapshot = {
  id: string;
  status: RunStatus;
  step: RunStep;
  progress: { done: number; total: number };
  message: string | null;
  stats: RunStats;
  topN: number;
  kind: RunKind;
  /** "running" but the worker went silent (e.g. the dev server restarted): offer Resume. */
  stale: boolean;
  /** Themes, years and focus, for the "what is analysed" line (absent on a just-started placeholder). */
  scope?: RunScope;
  /** Ideas runs only: what "Generate more ideas" asked for. */
  request?: MoreIdeasRequest | null;
  /** Claude spend per agent, once the run has stopped working (done, paused or stopped). */
  costs?: AgentCost[];
};

/** The progress view's state for a run, at time `now`. */
export function toSnapshot(r: RunView, now: Date = new Date()): RunSnapshot {
  const stale = r.status === "running" && (!r.heartbeatAt || now.getTime() - r.heartbeatAt.getTime() > RUN_LIMITS.heartbeatStaleMs);
  return {
    id: r.id, status: r.status, step: r.step, progress: r.progress, message: r.message, stats: r.stats, topN: r.topN, kind: r.kind, stale,
    scope: { themes: r.themes, fromYear: r.fromYear, toYear: r.toYear, focus: r.focus }, request: r.request,
  };
}

/** A ranked (or set-aside) paper in a run. */
export type RankedPaper = {
  paperId: number;
  paper: Omit<FoundPaper, "themes" | "queryHits" | "fusion">;
  theme: ThemeId;
  rank: number | null;
  total: number | null;
  score: ScoreBreakdown | null;
  relevance: number | null;
  reason: string | null;
  journal: JournalQuality | null;
  setAsideReason: string | null;
  /** Why a top paper has no full text or could not be analysed (set by the fetch and read steps). */
  note: string | null;
};

/** Map a runs row to the view type. */
function toView(r: typeof runs.$inferSelect): RunView {
  return {
    id: r.id, themes: r.themes as ThemeId[], focus: r.focus, fromYear: r.fromYear, toYear: r.toYear, topN: r.topN,
    kind: r.kind as RunKind, since: r.since,
    status: r.status as RunStatus, step: r.step as RunStep, progress: r.progress as RunView["progress"], message: r.message,
    stats: r.stats as RunStats, estimateUsd: r.estimateUsd, createdAt: r.createdAt, finishedAt: r.finishedAt,
    heartbeatAt: r.heartbeatAt, stopRequested: r.stopRequested, request: (r.request as MoreIdeasRequest | null) ?? null,
  };
}

/** One run, or null. */
export async function getRun(db: Db, id: string): Promise<RunView | null> {
  const [row] = await db.select().from(runs).where(eq(runs.id, id));
  return row ? toView(row) : null;
}

/** The theme profiles a run was started with (its snapshot), or [] for an unknown run. */
export async function runProfiles(db: Db, id: string): Promise<ThemeProfile[]> {
  const [row] = await db.select({ profiles: runs.profiles }).from(runs).where(eq(runs.id, id));
  return (row?.profiles as ThemeProfile[] | undefined) ?? [];
}

/**
 * The most recent runs, newest first. `kinds` limits them (Home, Papers, Gaps and Library skip
 * "ideas" runs, which have no papers of their own).
 */
export async function recentRuns(db: Db, limit: number, kinds?: RunKind[]): Promise<RunView[]> {
  const rows = await db.select().from(runs).where(kinds ? inArray(runs.kind, kinds) : undefined).orderBy(desc(runs.createdAt)).limit(limit);
  return rows.map(toView);
}

/** Run kinds that searched papers (everything but "Generate more ideas"). */
export const SEARCH_KINDS: RunKind[] = ["run", "digest"];

/** A run's papers: ranked candidates best first, or (with `setAside`) the papers set aside. */
export async function runPaperList(db: Db, runId: string, opts: { setAside?: boolean; limit?: number } = {}): Promise<RankedPaper[]> {
  const rows = await db
    .select({ rp: runPapers, data: papers.data })
    .from(runPapers)
    .innerJoin(papers, eq(papers.id, runPapers.paperId))
    .where(and(eq(runPapers.runId, runId), opts.setAside ? isNotNull(runPapers.setAsideReason) : isNull(runPapers.setAsideReason)))
    .orderBy(asc(runPapers.rank), desc(runPapers.keywordScore), asc(runPapers.paperId))
    .limit(opts.limit ?? 1000);
  return rows.map(({ rp, data }) => ({
    paperId: rp.paperId, paper: data as RankedPaper["paper"], theme: rp.theme as ThemeId, rank: rp.rank, total: rp.total,
    score: rp.score as ScoreBreakdown | null, relevance: rp.relevance, reason: rp.reason, journal: rp.journal as JournalQuality | null,
    setAsideReason: rp.setAsideReason, note: rp.note,
  }));
}

/**
 * A paper's ranking in `runId`, or (without a run) in the most recent run that ranked it; null when
 * no run ranked it. Used by the Paper detail page for the score and the theme to vote under.
 */
export async function latestRanking(db: Db, paperId: number, runId?: string): Promise<(RankedPaper & { runId: string; topN: number }) | null> {
  const [row] = await db
    .select({ rp: runPapers, data: papers.data, topN: runs.topN })
    .from(runPapers)
    .innerJoin(papers, eq(papers.id, runPapers.paperId))
    .innerJoin(runs, eq(runs.id, runPapers.runId))
    .where(and(eq(runPapers.paperId, paperId), isNull(runPapers.setAsideReason), runId ? eq(runPapers.runId, runId) : undefined))
    .orderBy(desc(runs.createdAt))
    .limit(1);
  if (!row) return null;
  const { rp, data, topN } = row;
  return {
    paperId: rp.paperId, paper: data as RankedPaper["paper"], theme: rp.theme as ThemeId, rank: rp.rank, total: rp.total,
    score: rp.score as ScoreBreakdown | null, relevance: rp.relevance, reason: rp.reason, journal: rp.journal as JournalQuality | null,
    setAsideReason: rp.setAsideReason, note: rp.note, runId: rp.runId, topN,
  };
}

/** A stored paper's metadata by id, or null. */
export async function paperById(db: Db, id: number): Promise<RankedPaper["paper"] | null> {
  const [row] = await db.select({ data: papers.data }).from(papers).where(eq(papers.id, id));
  return row ? (row.data as RankedPaper["paper"]) : null;
}
