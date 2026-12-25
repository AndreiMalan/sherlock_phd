import { AgentError } from "@/lib/agents/errors";
import { estimateCallUsd, type AgentRunner } from "@/lib/agents/runner";
import { CONTRARIAN, IDEA_LEVELS, IDEATOR, SYNTHESIZER } from "@/lib/config/run";
import type { ThemeId } from "@/lib/config/themes";
import type { Db } from "@/lib/db/client";
import { gaps, runs } from "@/lib/db/schema";
import { and, desc, eq, ne, sql } from "drizzle-orm";
import { getFulltext } from "@/lib/fulltext/store";
import type { ThemeProfile } from "@/lib/profile/schema";
import { ideationPapers, synthesisPapers, venueJournals } from "./context";
import type { ReviewRound } from "./idea-schema";
import { generateIdeas, ideaRef, outputCap, reviewIdeas, reviseIdeas, toCard, type IdeationContext } from "./ideator";
import { ideaScore } from "./score";
import { chunks, settleAll } from "@/lib/run/parallel";
import { dropRepeats } from "./repeats";
import { refLabels, type RefLabels } from "./refs";
import { allThemeTitles, gapsFor, ideaFeedback, ideasFor, insertDraftIdeas, saveGaps, themeIdeaTitles, updateIdea, type StoredGap, type StoredIdea } from "./store";
import { synthesisInputKey, synthesizeGaps, type PaperText } from "./synthesizer";

/** Records progress and honours Stop (provided by the orchestrator). */
type Checkpoint = (progress?: { done: number; total: number }) => Promise<void>;

/** The run fields these steps need. */
type RunInfo = { id: string; topN: number; profiles: unknown };

/** Counts for the run report. */
export type IdeaStats = {
  gapClusters?: number; ideasSurvived?: number; ideasRejected?: number; themesWithoutPapers?: ThemeId[];
  /** Agent failures (truncated, refused or malformed answers), per theme: the run continues (spec §9). */
  ideaProblems?: string[];
  /** Per theme, the key of the Synthesizer's input (see synthesisInputKey): lets a later run reuse the gaps. */
  gapKeys?: Partial<Record<ThemeId, string>>;
  /** Themes whose gaps were copied from an earlier run with the same input (no Claude call). */
  gapsReused?: ThemeId[];
  /** What the idea step chose not to pay for, e.g. repeats of earlier ideas dropped before review. */
  ideaNotes?: string[];
};

/** Level names ("easy", "hard") of effort codes, for notes. */
function levelNames(codes: string[]): string {
  return codes.map((c) => IDEA_LEVELS.find((l) => l.code === c)?.key ?? c).join(" / ");
}

/** A note for ideas dropped as repeats (empty when none were). */
function repeatNote(theme: ThemeId, repeats: number): string[] {
  return repeats ? [`${theme}: ${repeats} idea${repeats === 1 ? "" : "s"} repeated earlier ones and ${repeats === 1 ? "was" : "were"} dropped before review`] : [];
}

/** Gaps of the newest other search run whose Synthesizer input for `theme` had this key; [] if none. */
async function gapsWithKey(db: Db, theme: ThemeId, key: string, exceptRunId: string): Promise<StoredGap[]> {
  const [row] = await db
    .select({ id: runs.id })
    .from(runs)
    .innerJoin(gaps, and(eq(gaps.runId, runs.id), eq(gaps.theme, theme)))
    .where(and(eq(runs.kind, "run"), ne(runs.id, exceptRunId), sql`${runs.stats}->'gapKeys'->>${theme} = ${key}`))
    .orderBy(desc(runs.createdAt))
    .limit(1);
  return row ? gapsFor(db, row.id, theme) : [];
}

/** Rough prompt sizes for the pre-run estimate (characters). */
const ESTIMATE_CHARS = { system: 6_000, perPaper: 3_000, perIdea: 6_000 } as const;

/**
 * Upper-bound Claude cost of synthesis and ideation for `themes` themes and `topN` papers:
 * one synthesis per theme, one generation with `maxRounds` reviews and `maxRounds − 1` revisions,
 * and `maxTopUps` smaller top-ups priced the same way.
 */
export function estimateIdeasUsd(themes: number, topN: number): number {
  const context = ESTIMATE_CHARS.system + topN * ESTIMATE_CHARS.perPaper;
  const ideasChars = IDEATOR.ideasPerTheme * ESTIMATE_CHARS.perIdea;
  /** One generation and its review rounds (also what one top-up can cost). */
  const generation =
    estimateCallUsd(IDEATOR.model, context, IDEATOR.maxTokens) +
    CONTRARIAN.maxRounds * estimateCallUsd(CONTRARIAN.model, context + ideasChars, CONTRARIAN.maxTokens) +
    (CONTRARIAN.maxRounds - 1) * estimateCallUsd(IDEATOR.model, context + ideasChars, IDEATOR.maxTokens);
  // A top-up replaces rejected ideas only: at most ideasPerTheme − 1 (one survived), priced like "more ideas".
  const topUp = estimateMoreIdeasUsd(IDEATOR.ideasPerTheme - 1, topN);
  const perTheme = estimateCallUsd(SYNTHESIZER.model, context, SYNTHESIZER.maxTokens) + generation + IDEATOR.maxTopUps * topUp;
  return themes * perTheme;
}

/** The run's profiles by theme. */
function profilesOf(run: RunInfo): ThemeProfile[] {
  return run.profiles as ThemeProfile[];
}

/** The texts quotes are checked against, per paper. */
async function paperTexts(db: Db, list: { paperId: number; abstract: string | null; analysis: { keyFindings: { quote: string | null }[]; limitations: { quote: string | null }[] } }[]): Promise<Map<number, PaperText>> {
  const out = new Map<number, PaperText>();
  for (const p of list) {
    const ft = await getFulltext(db, p.paperId);
    const quotes = [...p.analysis.keyFindings, ...p.analysis.limitations].map((x) => x.quote).filter((q): q is string => Boolean(q));
    out.set(p.paperId, { paperId: p.paperId, pages: ft?.pages ?? null, abstract: p.abstract, quotes });
  }
  return out;
}

/**
 * Step 8: the Gap Synthesizer clusters each theme's gaps. A theme already synthesised for this run
 * (after a resume) is skipped; a theme with no analysed paper is skipped and reported. When an
 * earlier run synthesised exactly the same input (same papers, analyses, texts and profile: the
 * same `synthesisInputKey`), its gaps are copied instead of paying Claude for the same answer.
 */
export async function stepSynthesize(db: Db, run: RunInfo, runner: AgentRunner, checkpoint: Checkpoint): Promise<IdeaStats> {
  const profiles = profilesOf(run);
  const stats: IdeaStats = { gapClusters: 0, themesWithoutPapers: [], gapKeys: {}, gapsReused: [] };
  for (const [i, profile] of profiles.entries()) {
    await checkpoint({ done: i, total: profiles.length });
    const theme = profile.theme;
    const list = await synthesisPapers(db, run, theme);
    const done = await gapsFor(db, run.id, theme);
    if (!list.length && !done.length) {
      stats.themesWithoutPapers!.push(theme);
      continue;
    }
    const texts = await paperTexts(db, list);
    const key = synthesisInputKey(profile, list, texts);
    if (done.length) {
      stats.gapClusters! += done.length;
      stats.gapKeys![theme] = key;
      continue;
    }
    // Same papers, analyses, texts and profile as an earlier run: its gaps are what Claude would find again.
    const prior = await gapsWithKey(db, theme, key, run.id);
    if (prior.length) {
      stats.gapClusters! += (await saveGaps(db, run.id, theme, prior.map((g) => g.cluster))).length;
      stats.gapKeys![theme] = key;
      stats.gapsReused!.push(theme);
      continue;
    }
    try {
      const clusters = await synthesizeGaps(runner, profile, list, texts, { runId: run.id });
      const saved = await saveGaps(db, run.id, theme, clusters);
      stats.gapClusters! += saved.length;
      if (saved.length) stats.gapKeys![theme] = key;
    } catch (e) {
      if (!(e instanceof AgentError)) throw e; // budget stops pause the run
      stats.ideaProblems = [...(stats.ideaProblems ?? []), `${theme}: gap synthesis failed (${e.message})`];
    }
  }
  return stats;
}

/** The ideation context of one theme (rebuilt identically when a run resumes). */
async function ideationContext(db: Db, run: RunInfo, profile: ThemeProfile): Promise<IdeationContext | null> {
  const gaps = await gapsFor(db, run.id, profile.theme);
  if (!gaps.length) return null;
  const evidence = gaps.flatMap((g) => g.cluster.evidence.map((e) => e.paperId));
  return {
    profile,
    gaps,
    papers: await ideationPapers(db, run, profile.theme, evidence),
    journals: await venueJournals(db, run.id, profile.theme, IDEATOR.maxJournals),
    feedback: await ideaFeedback(db, profile.theme, IDEATOR.feedbackExamples),
  };
}

/**
 * What the refs in each idea's texts stand for: the labels stored on its card or, for ideas
 * written before cards kept them, rebuilt once per run and theme from the run's papers, gaps,
 * profile and journals (the same lists the prompts numbered).
 */
export async function ideaRefLabels(db: Db, list: StoredIdea[]): Promise<Map<number, RefLabels>> {
  const out = new Map<number, RefLabels>();
  const rebuilt = new Map<string, RefLabels>();
  for (const idea of list) {
    if (idea.data.card.refs) {
      out.set(idea.id, idea.data.card.refs);
      continue;
    }
    const key = `${idea.runId}|${idea.theme}`;
    if (!rebuilt.has(key)) rebuilt.set(key, await rebuildRefLabels(db, idea.runId, idea.theme));
    out.set(idea.id, rebuilt.get(key)!);
  }
  return out;
}

/** Rebuild the ref labels of a run's theme ({} when the run or its profile is gone). */
async function rebuildRefLabels(db: Db, runId: string, theme: ThemeId): Promise<RefLabels> {
  const [run] = await db.select({ id: runs.id, topN: runs.topN, profiles: runs.profiles }).from(runs).where(eq(runs.id, runId));
  const profile = run ? profilesOf(run).find((p) => p.theme === theme) : undefined;
  if (!run || !profile) return {};
  const gapList = await gapsFor(db, run.id, theme);
  const evidence = gapList.flatMap((g) => g.cluster.evidence.map((e) => e.paperId));
  return refLabels({
    profile, gaps: gapList,
    papers: await ideationPapers(db, run, theme, evidence),
    journals: await venueJournals(db, run.id, theme, IDEATOR.maxJournals),
  });
}

/**
 * Step 9: per theme, the Idea Generator writes ideas, then up to `CONTRARIAN.maxRounds` rounds of
 * Contrarian review and revision. Every result is stored before the next call, so a resumed run
 * continues where it stopped; an idea still marked "revise" after the last round is rejected.
 */
export async function stepIdeate(db: Db, run: RunInfo, runner: AgentRunner, checkpoint: Checkpoint): Promise<IdeaStats> {
  const stats: IdeaStats = { ideasSurvived: 0, ideasRejected: 0 };
  for (const profile of profilesOf(run)) {
    try {
      const notes = await ideateTheme(db, run, runner, checkpoint, profile);
      if (notes.length) stats.ideaNotes = [...(stats.ideaNotes ?? []), ...notes];
    } catch (e) {
      if (!(e instanceof AgentError)) throw e; // budget stops and Stop pause the run
      stats.ideaProblems = [...(stats.ideaProblems ?? []), `${profile.theme}: idea review stopped (${e.message})`];
      for (const idea of (await ideasFor(db, run.id, profile.theme)).filter((i) => i.status === "draft")) {
        const card = { ...idea.data.card, rejectedReason: `The review could not finish: ${e.message}` };
        await updateIdea(db, idea.id, { status: "rejected", pending: null, data: { ...idea.data, card } });
      }
    }
    const list = await ideasFor(db, run.id, profile.theme);
    stats.ideasSurvived! += list.filter((i) => i.status === "survived").length;
    stats.ideasRejected! += list.filter((i) => i.status === "rejected").length;
  }
  return stats;
}

/**
 * Generate, review and revise one theme's ideas, resuming from the stored state. New ideas that
 * repeat an existing idea of the theme are dropped before review; when a top-up brings nothing
 * new, it stops instead of paying for repeats. Returns notes for the run report.
 */
async function ideateTheme(db: Db, run: RunInfo, runner: AgentRunner, checkpoint: Checkpoint, profile: ThemeProfile): Promise<string[]> {
  const opts = { runId: run.id };
  const theme = profile.theme;
  const notes: string[] = [];
  const ctx = await ideationContext(db, run, profile);
  if (!ctx) return notes;
  let list = await ideasFor(db, run.id, theme);
  if (!list.length) {
    await checkpoint();
    // Ideas of earlier runs on this theme (survived or rejected) are listed so they are not proposed again.
    const drafts = await generateIdeas(runner, ctx, { ...opts, avoidTitles: await themeIdeaTitles(db, theme, IDEATOR.maxAvoidTitles) });
    // Checked against the titles stored now (not before the call): a copy stored meanwhile is a repeat too.
    const { kept, repeats } = dropRepeats(drafts, await allThemeTitles(db, theme));
    notes.push(...repeatNote(theme, repeats.length));
    list = await insertDraftIdeas(db, run.id, theme, kept.map((draft) => ({ draft, card: toCard(draft, ctx, []), batch: 0 })));
  }
  for (;;) {
    await reviewUntilSettled(db, { storeRunId: run.id, budgetRunId: run.id }, runner, checkpoint, ctx, theme);
    list = await ideasFor(db, run.id, theme);
    // Top-up: replace rejected ideas for levels left with fewer survivors than their perRun.
    const batches = Math.max(0, ...list.map((i) => i.data.batch ?? 0));
    const want = missingPerLevel(list);
    if (!Object.keys(want).length || batches >= IDEATOR.maxTopUps) return notes;
    await checkpoint();
    const drafts = await generateIdeas(runner, ctx, { ...opts, want, avoidTitles: await themeIdeaTitles(db, theme, IDEATOR.maxAvoidTitles) });
    const { kept, repeats } = dropRepeats(drafts, await allThemeTitles(db, theme));
    notes.push(...repeatNote(theme, repeats.length));
    if (!kept.length) {
      notes.push(`${theme}: no new ${levelNames(Object.keys(want))} idea beyond the earlier ones, so the top-up stopped`);
      return notes;
    }
    const first = Math.max(0, ...list.map((i) => i.position)) + 1;
    await insertDraftIdeas(db, run.id, theme, kept.map((draft) => ({ draft, card: toCard(draft, ctx, []), batch: batches + 1 })), first);
  }
}

/** Levels (effort codes) with fewer survivors than their `perRun`, and how many are missing. */
export function missingPerLevel(list: StoredIdea[]): Record<string, number> {
  const out: Record<string, number> = {};
  for (const l of IDEA_LEVELS) {
    const survived = list.filter((i) => i.status === "survived" && i.data.draft.effort === l.code).length;
    if (survived < l.perRun) out[l.code] = l.perRun - survived;
  }
  return out;
}

/**
 * Contrarian review and revision rounds until no idea of the theme is pending (resumes from stored
 * state). Ideas live under `storeRunId`; calls are billed to `budgetRunId` (the same run, except
 * for "Generate more ideas", whose own run stores its ideas under the earlier run).
 */
async function reviewUntilSettled(
  db: Db,
  ids: { storeRunId: string; budgetRunId: string },
  runner: AgentRunner,
  checkpoint: Checkpoint,
  ctx: IdeationContext,
  theme: ThemeId,
): Promise<void> {
  const opts = { runId: ids.budgetRunId };
  let list = await ideasFor(db, ids.storeRunId, theme);
  for (;;) {
    // Revisions left from a slice that ended between revision calls are finished before reviewing.
    if (list.some((i) => i.status === "draft" && i.pending === "revise")) {
      await reviseInBatches(db, runner, checkpoint, ctx, list.filter((i) => i.status === "draft" && i.pending === "revise"), opts);
      list = await ideasFor(db, ids.storeRunId, theme);
    }
    const toReview = list.filter((i) => i.status === "draft" && i.pending === "review");
    if (toReview.length) {
      await checkpoint();
      const out = await reviewIdeas(runner, ctx, toReview, opts);
      for (const idea of toReview) {
        const r = out.reviews.find((x) => x.idea.trim().toUpperCase() === ideaRef(idea));
        const round = idea.round + 1;
        if (!r) {
          const card = { ...idea.data.card, rejectedReason: "The Contrarian returned no verdict for this idea." };
          await updateIdea(db, idea.id, { status: "rejected", pending: null, round, data: { ...idea.data, card } });
          continue;
        }
        const entry: ReviewRound = { round, attacks: r.attacks.map((a) => ({ ...a, rebuttal: null })), verdict: r.verdict, reason: r.reason, scores: r.scores };
        const review = [...idea.data.card.review, entry];
        const lastRound = round >= CONTRARIAN.maxRounds;
        const status = r.verdict === "survives" ? "survived" : r.verdict === "reject" || lastRound ? "rejected" : "draft";
        const rejectedReason = status !== "rejected" ? null : r.verdict === "reject" ? r.reason : `Still unresolved after ${CONTRARIAN.maxRounds} contrarian rounds: ${r.reason}`;
        await updateIdea(db, idea.id, {
          status, round, pending: status === "draft" ? "revise" : null, score: ideaScore(r.scores),
          data: { ...idea.data, card: { ...idea.data.card, review, rejectedReason } },
        });
      }
      list = await ideasFor(db, ids.storeRunId, theme);
    }
    if (!list.some((i) => i.status === "draft" && i.pending === "revise")) break;
  }
}

/**
 * Revise ideas in small calls of `IDEATOR.reviseBatchSize` (each fits the online time limit):
 * the first alone, which writes the shared prompt cache, then the rest `reviseConcurrency` at a
 * time, reading it. Each call's revisions are stored as soon as it returns, and a checkpoint
 * between waves lets an online slice end there; the rest are revised when the run resumes.
 */
async function reviseInBatches(
  db: Db, runner: AgentRunner, checkpoint: Checkpoint, ctx: IdeationContext, toRevise: StoredIdea[], opts: { runId: string },
): Promise<void> {
  const [first, ...rest] = chunks(toRevise, IDEATOR.reviseBatchSize);
  const reviseAndStore = async (batch: StoredIdea[]) => applyRevisions(db, ctx, batch, await reviseIdeas(runner, ctx, batch, opts));
  await checkpoint();
  await reviseAndStore(first);
  for (const wave of chunks(rest, IDEATOR.reviseConcurrency)) {
    await checkpoint();
    await settleAll(wave.map((batch) => () => reviseAndStore(batch)));
  }
}

/** Store a revision call's answers: each idea's revised draft and its rebuttals, ready for review. */
async function applyRevisions(db: Db, ctx: IdeationContext, batch: StoredIdea[], out: Awaited<ReturnType<typeof reviseIdeas>>): Promise<void> {
  for (const idea of batch) {
    const r = out.revisions.find((x) => x.idea.trim().toUpperCase() === ideaRef(idea));
    if (!r) {
      await updateIdea(db, idea.id, { pending: "review" }); // reviewed again unchanged; the round cap still ends the loop
      continue;
    }
    const review = idea.data.card.review.map((round, k, all) =>
      k === all.length - 1 ? { ...round, attacks: round.attacks.map((a, j) => ({ ...a, rebuttal: r.rebuttals[j] ?? null })) } : round,
    );
    await updateIdea(db, idea.id, { pending: "review", data: { ...idea.data, draft: r.revised, card: toCard(r.revised, ctx, review) } });
  }
}

/** What "Generate more ideas" asks for: `count` ideas of one level (effort code) from a finished run's gaps. */
export type MoreIdeasRequest = { sourceRunId: string; theme: ThemeId; effort: string; count: number };

/**
 * Upper-bound Claude cost of "Generate more ideas": one generation of `count` ideas and its
 * `maxRounds` reviews and `maxRounds − 1` revisions, on a run with `topN` papers (no search,
 * screening, reading or synthesis).
 */
export function estimateMoreIdeasUsd(count: number, topN: number): number {
  const context = ESTIMATE_CHARS.system + topN * ESTIMATE_CHARS.perPaper;
  const ideasChars = count * ESTIMATE_CHARS.perIdea;
  const tokens = moreIdeasMaxTokens(count);
  return (
    estimateCallUsd(IDEATOR.model, context, tokens) +
    CONTRARIAN.maxRounds * estimateCallUsd(CONTRARIAN.model, context + ideasChars, outputCap(count, CONTRARIAN)) +
    (CONTRARIAN.maxRounds - 1) * estimateCallUsd(IDEATOR.model, context + ideasChars, tokens)
  );
}

/** Output ceiling for writing `count` ideas (see outputCap). */
export function moreIdeasMaxTokens(count: number): number {
  return outputCap(count, IDEATOR);
}

/**
 * The only step of an "ideas" run: write `count` more ideas of one level from the earlier run's
 * gaps, analyses and journals, avoiding the theme's existing ideas, then review and revise them
 * like any idea. They are stored under the earlier run (so the Gaps tab links them), tagged with
 * this run's id; calls are billed to this run. Resumes without writing them twice.
 */
export async function stepMoreIdeas(db: Db, run: RunInfo & { request: unknown }, runner: AgentRunner, checkpoint: Checkpoint): Promise<IdeaStats> {
  const req = run.request as MoreIdeasRequest;
  const profile = profilesOf(run).find((p) => p.theme === req.theme);
  const source = { id: req.sourceRunId, topN: run.topN, profiles: run.profiles };
  const ctx = profile ? await ideationContext(db, source, profile) : null;
  if (!ctx) return { ideasSurvived: 0, ideasRejected: 0, ideaProblems: [`${req.theme}: the earlier run has no gaps to write ideas from`] };
  const mine = async () => (await ideasFor(db, source.id, req.theme)).filter((i) => i.data.requestId === run.id);
  const stats: IdeaStats = { ideasSurvived: 0, ideasRejected: 0 };
  try {
    if (!(await mine()).length) {
      await checkpoint();
      const existing = await ideasFor(db, source.id, req.theme);
      const drafts = await generateIdeas(runner, ctx, {
        runId: run.id, want: { [req.effort]: req.count }, strict: true, maxTokens: moreIdeasMaxTokens(req.count),
        avoidTitles: await themeIdeaTitles(db, req.theme, IDEATOR.maxAvoidTitles),
      });
      if (!drafts.length) return { ...stats, ideaProblems: [`${req.theme}: no idea of this level came back; try again`] };
      const { kept, repeats } = dropRepeats(drafts, await allThemeTitles(db, req.theme));
      if (!kept.length) {
        return { ...stats, ideaNotes: [`${req.theme}: no new ${levelNames([req.effort])} idea beyond the earlier ones (all ${repeats.length} repeated them), so none was reviewed`] };
      }
      stats.ideaNotes = repeatNote(req.theme, repeats.length);
      const batch = Math.max(0, ...existing.map((i) => i.data.batch ?? 0)) + 1;
      const first = Math.max(0, ...existing.map((i) => i.position)) + 1;
      await insertDraftIdeas(db, source.id, req.theme, kept.map((draft) => ({ draft, card: toCard(draft, ctx, []), batch, requestId: run.id })), first);
    }
    await reviewUntilSettled(db, { storeRunId: source.id, budgetRunId: run.id }, runner, checkpoint, ctx, req.theme);
  } catch (e) {
    if (!(e instanceof AgentError)) throw e; // budget stops and Stop pause the run
    stats.ideaProblems = [`${req.theme}: idea review stopped (${e.message})`];
    for (const idea of (await mine()).filter((i) => i.status === "draft")) {
      const card = { ...idea.data.card, rejectedReason: `The review could not finish: ${e.message}` };
      await updateIdea(db, idea.id, { status: "rejected", pending: null, data: { ...idea.data, card } });
    }
  }
  const list = await mine();
  stats.ideasSurvived = list.filter((i) => i.status === "survived").length;
  stats.ideasRejected = list.filter((i) => i.status === "rejected").length;
  return stats;
}
