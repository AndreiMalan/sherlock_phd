import { IDEA_WEIGHTS } from "@/lib/config/scoring";
import type { IdeaScores } from "./idea-schema";

/** One part of the idea score: its points and the maximum. */
export type IdeaScorePart = { key: keyof IdeaScores; points: number; max: number };

/** Sub-scores (0–10, clamped) weighted into points per part (spec §6.3). */
export function ideaScoreParts(s: IdeaScores): IdeaScorePart[] {
  return (Object.keys(IDEA_WEIGHTS) as (keyof IdeaScores)[]).map((key) => {
    const v = Math.min(10, Math.max(0, Number.isFinite(s[key]) ? s[key] : 0));
    return { key, points: Math.round(v * IDEA_WEIGHTS[key]) / 10, max: IDEA_WEIGHTS[key] };
  });
}

/** Idea score 0–100: gap strength 30 + novelty 25 + feasibility 25 + profile fit 20. */
export function ideaScore(s: IdeaScores): number {
  return Math.round(ideaScoreParts(s).reduce((n, p) => n + p.points, 0) * 10) / 10;
}
