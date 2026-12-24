import { AgentError } from "@/lib/agents/errors";
import { estimateCallUsd, type AgentRunner } from "@/lib/agents/runner";
import { CONTRARIAN, IDEATOR, SYNTHESIZER } from "@/lib/config/run";
import type { ThemeId } from "@/lib/config/themes";
import type { Db } from "@/lib/db/client";
import { getFulltext } from "@/lib/fulltext/store";
import type { ThemeProfile } from "@/lib/profile/schema";
import { ideationPapers, synthesisPapers, venueJournals } from "./context";
import type { ReviewRound } from "./idea-schema";
import { generateIdeas, ideaRef, reviewIdeas, reviseIdeas, toCard, type IdeationContext } from "./ideator";
import { ideaScore } from "./score";
import { gapsFor, ideaFeedback, ideasFor, insertDraftIdeas, saveGaps, updateIdea } from "./store";
import { synthesizeGaps, type PaperText } from "./synthesizer";

/** Records progress and honours Stop (provided by the orchestrator). */
type Checkpoint = (progress?: { done: number; total: number }) => Promise<void>;

/** The run fields these steps need. */
type RunInfo = { id: string; topN: number; profiles: unknown };

/** Counts for the run report. */
export type IdeaStats = {
  gapClusters?: number; ideasSurvived?: number; ideasRejected?: number; themesWithoutPapers?: ThemeId[];
  /** Agent failures (truncated, refused or malformed answers), per theme: the run continues (spec §9). */
  ideaProblems?: string[];
};

/** Rough prompt sizes for the pre-run estimate (characters). */
const ESTIMATE_CHARS = { system: 6_000, perPaper: 3_000, perIdea: 6_000 } as const;

/**
 * Upper-bound Claude cost of synthesis and ideation for `themes` themes and `topN` papers:
 * one synthesis, one generation, `maxRounds` reviews and `maxRounds − 1` revisions per theme.
 */
export function estimateIdeasUsd(themes: number, topN: number): number {
  const context = ESTIMATE_CHARS.system + topN * ESTIMATE_CHARS.perPaper;
  const ideasChars = IDEATOR.ideasPerTheme * ESTIMATE_CHARS.perIdea;
  const perTheme =
    estimateCallUsd(SYNTHESIZER.model, context, SYNTHESIZER.maxTokens) +
    estimateCallUsd(IDEATOR.model, context, IDEATOR.maxTokens) +
    CONTRARIAN.maxRounds * estimateCallUsd(CONTRARIAN.model, context + ideasChars, CONTRARIAN.maxTokens) +
    (CONTRARIAN.maxRounds - 1) * estimateCallUsd(IDEATOR.model, context + ideasChars, IDEATOR.maxTokens);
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
 * (after a resume) is skipped; a theme with no analysed paper is skipped and reported.
 */
export async function stepSynthesize(db: Db, run: RunInfo, runner: AgentRunner, checkpoint: Checkpoint): Promise<IdeaStats> {
  const profiles = profilesOf(run);
  const stats: IdeaStats = { gapClusters: 0, themesWithoutPapers: [] };
  for (const [i, profile] of profiles.entries()) {
    await checkpoint({ done: i, total: profiles.length });
    const done = await gapsFor(db, run.id, profile.theme);
    if (done.length) {
      stats.gapClusters! += done.length;
      continue;
    }
    const list = await synthesisPapers(db, run, profile.theme);
    if (!list.length) {
      stats.themesWithoutPapers!.push(profile.theme);
      continue;
    }
    try {
      const clusters = await synthesizeGaps(runner, profile, list, await paperTexts(db, list), { runId: run.id });
      stats.gapClusters! += (await saveGaps(db, run.id, profile.theme, clusters)).length;
    } catch (e) {
      if (!(e instanceof AgentError)) throw e; // budget stops pause the run
      stats.ideaProblems = [...(stats.ideaProblems ?? []), `${profile.theme}: gap synthesis failed (${e.message})`];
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
 * Step 9: per theme, the Idea Generator writes ideas, then up to `CONTRARIAN.maxRounds` rounds of
 * Contrarian review and revision. Every result is stored before the next call, so a resumed run
 * continues where it stopped; an idea still marked "revise" after the last round is rejected.
 */
export async function stepIdeate(db: Db, run: RunInfo, runner: AgentRunner, checkpoint: Checkpoint): Promise<IdeaStats> {
  const stats: IdeaStats = { ideasSurvived: 0, ideasRejected: 0 };
  for (const profile of profilesOf(run)) {
    try {
      await ideateTheme(db, run, runner, checkpoint, profile);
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

/** Generate, review and revise one theme's ideas, resuming from the stored state. */
async function ideateTheme(db: Db, run: RunInfo, runner: AgentRunner, checkpoint: Checkpoint, profile: ThemeProfile): Promise<void> {
  const opts = { runId: run.id };
  const ctx = await ideationContext(db, run, profile);
  if (!ctx) return;
  let list = await ideasFor(db, run.id, profile.theme);
  if (!list.length) {
    await checkpoint();
    const drafts = await generateIdeas(runner, ctx, opts);
    list = await insertDraftIdeas(db, run.id, profile.theme, drafts.map((draft) => ({ draft, card: toCard(draft, ctx, []) })));
  }
  for (;;) {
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
      list = await ideasFor(db, run.id, profile.theme);
    }
    const toRevise = list.filter((i) => i.status === "draft" && i.pending === "revise");
    if (!toRevise.length) break;
    await checkpoint();
    const out = await reviseIdeas(runner, ctx, toRevise, opts);
    for (const idea of toRevise) {
      const r = out.revisions.find((x) => x.idea.trim().toUpperCase() === ideaRef(idea));
      if (!r) {
        await updateIdea(db, idea.id, { pending: "review" }); // reviewed again unchanged; the round cap still ends the loop
        continue;
      }
      const review = idea.data.card.review.map((round, k, all) =>
        k === all.length - 1 ? { ...round, attacks: round.attacks.map((a, j) => ({ ...a, rebuttal: r.rebuttals[j] ?? null })) } : round,
      );
      await updateIdea(db, idea.id, { pending: "review", data: { draft: r.revised, card: toCard(r.revised, ctx, review) } });
    }
    list = await ideasFor(db, run.id, profile.theme);
  }
}
