import { and, desc, eq } from "drizzle-orm";
import type { ThemeId } from "@/lib/config/themes";
import type { Db } from "@/lib/db/client";
import { feedback } from "@/lib/db/schema";
import { normalizeTitle } from "@/lib/seeds/titles";

/** A 👍 (1), a 👎 (-1), or no vote (0, which clears an earlier one). */
export type Vote = 1 | -1 | 0;

/** The parts of a paper that feedback needs. */
export type FeedbackPaper = { doi: string | null; title: string; abstract: string | null };

/** A liked or disliked paper, as the Screener prompt shows it. */
export type FeedbackExample = { title: string; abstract: string | null };

/** Stable key for a paper: its DOI, or the normalized title when it has none. */
export function paperKey(p: { doi: string | null; title: string }): string {
  return p.doi ? p.doi.toLowerCase() : `title:${normalizeTitle(p.title)}`;
}

/** Record (or clear, with 0) the user's vote on a paper for one theme. The latest vote wins. */
export async function setVote(db: Db, theme: ThemeId, paper: FeedbackPaper, vote: Vote): Promise<void> {
  const key = paperKey(paper);
  if (vote === 0) {
    await db.delete(feedback).where(and(eq(feedback.theme, theme), eq(feedback.paperKey, key)));
    return;
  }
  const now = new Date();
  await db
    .insert(feedback)
    .values({ theme, paperKey: key, title: paper.title, abstract: paper.abstract, vote, createdAt: now, updatedAt: now })
    .onConflictDoUpdate({ target: [feedback.theme, feedback.paperKey], set: { vote, title: paper.title, abstract: paper.abstract, updatedAt: now } });
}

/** The user's votes for a theme, keyed by `paperKey`. */
export async function votesFor(db: Db, theme: ThemeId): Promise<Map<string, Vote>> {
  const rows = await db.select({ key: feedback.paperKey, vote: feedback.vote }).from(feedback).where(eq(feedback.theme, theme));
  return new Map(rows.map((r) => [r.key, r.vote as Vote]));
}

/** The most recent liked and disliked papers for a theme, at most `perSide` of each. */
export async function feedbackExamples(db: Db, theme: ThemeId, perSide: number): Promise<{ liked: FeedbackExample[]; disliked: FeedbackExample[] }> {
  const side = async (vote: 1 | -1) =>
    db
      .select({ title: feedback.title, abstract: feedback.abstract })
      .from(feedback)
      .where(and(eq(feedback.theme, theme), eq(feedback.vote, vote)))
      .orderBy(desc(feedback.updatedAt), desc(feedback.id))
      .limit(perSide);
  const [liked, disliked] = await Promise.all([side(1), side(-1)]);
  return { liked, disliked };
}
