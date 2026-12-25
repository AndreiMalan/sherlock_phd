import { and, asc, desc, eq, isNotNull, ne, sql } from "drizzle-orm";
import type { ThemeId } from "@/lib/config/themes";
import type { Db } from "@/lib/db/client";
import { gaps, ideas, runs } from "@/lib/db/schema";
import type { Vote } from "@/lib/feedback/store";
import type { GapCluster } from "./gap-schema";
import type { IdeaCard, IdeaDraft } from "./idea-schema";

/** A stored gap cluster with its id and order. */
export type StoredGap = { id: number; runId: string; theme: ThemeId; position: number; cluster: GapCluster };

/** Idea status: draft while under contrarian review. */
export type IdeaStatus = "draft" | "survived" | "rejected";

/** What an idea row keeps: the draft with refs (for revisions) and the resolved card. */
/**
 * An idea's draft and card; `batch` 0 = first generation, 1+ = top-ups or "Generate more ideas";
 * `requestId` = the ideas run that wrote it ("Generate more ideas"), absent for a run's own ideas;
 * `firstTitle` = its title as first written (a revision may change the title; both count as taken).
 */
export type IdeaData = { draft: IdeaDraft; card: IdeaCard; batch?: number; requestId?: string; firstTitle?: string };

/** A stored idea. */
export type StoredIdea = {
  id: number; runId: string; theme: ThemeId; position: number; status: IdeaStatus; round: number;
  pending: "review" | "revise" | null; score: number | null; data: IdeaData; vote: Vote; savedAt: Date | null; createdAt: Date;
};

/** Map an ideas row to the stored type. */
function toIdea(r: typeof ideas.$inferSelect): StoredIdea {
  return {
    id: r.id, runId: r.runId, theme: r.theme as ThemeId, position: r.position, status: r.status as IdeaStatus, round: r.round,
    pending: r.pending as StoredIdea["pending"], score: r.score, data: r.data as IdeaData, vote: r.vote as Vote, savedAt: r.savedAt, createdAt: r.createdAt,
  };
}

/** Store a theme's gap clusters for a run, in order (replacing any earlier ones). */
export async function saveGaps(db: Db, runId: string, theme: ThemeId, clusters: GapCluster[]): Promise<StoredGap[]> {
  await db.delete(gaps).where(and(eq(gaps.runId, runId), eq(gaps.theme, theme)));
  if (!clusters.length) return [];
  const rows = await db.insert(gaps).values(clusters.map((c, i) => ({ runId, theme, position: i + 1, data: c }))).returning();
  return rows.map((r) => ({ id: r.id, runId: r.runId, theme: r.theme as ThemeId, position: r.position, cluster: r.data as GapCluster }));
}

/** A run's gap clusters (one theme, or all), in order. */
export async function gapsFor(db: Db, runId: string, theme?: ThemeId): Promise<StoredGap[]> {
  const rows = await db
    .select()
    .from(gaps)
    .where(and(eq(gaps.runId, runId), theme ? eq(gaps.theme, theme) : undefined))
    .orderBy(asc(gaps.theme), asc(gaps.position));
  return rows.map((r) => ({ id: r.id, runId: r.runId, theme: r.theme as ThemeId, position: r.position, cluster: r.data as GapCluster }));
}

/** Insert a theme's new draft ideas (waiting for review), in order. */
export async function insertDraftIdeas(db: Db, runId: string, theme: ThemeId, items: IdeaData[], firstPosition = 1): Promise<StoredIdea[]> {
  if (!items.length) return [];
  const rows = await db
    .insert(ideas)
    .values(items.map((data, i) => ({ runId, theme, position: firstPosition + i, status: "draft", round: 0, pending: "review", data: { ...data, firstTitle: data.draft.title } })))
    .returning();
  return rows.map(toIdea);
}

/** A run's ideas for one theme, in order. */
export async function ideasFor(db: Db, runId: string, theme: ThemeId): Promise<StoredIdea[]> {
  const rows = await db.select().from(ideas).where(and(eq(ideas.runId, runId), eq(ideas.theme, theme))).orderBy(asc(ideas.position));
  return rows.map(toIdea);
}

/** Update an idea's review state and/or data. */
export async function updateIdea(
  db: Db, id: number, patch: Partial<Pick<StoredIdea, "status" | "round" | "pending" | "score" | "data">>,
): Promise<void> {
  await db.update(ideas).set(patch).where(eq(ideas.id, id));
}

/** One idea by id, or null. */
export async function getIdea(db: Db, id: number): Promise<StoredIdea | null> {
  const [r] = await db.select().from(ideas).where(eq(ideas.id, id));
  return r ? toIdea(r) : null;
}

/** Finished ideas of every run (survived or rejected), optionally of one difficulty (effort code), best first, newest run first on ties. */
export async function listIdeas(db: Db, status: "survived" | "rejected", limit: number, effort?: string): Promise<(StoredIdea & { runDate: Date })[]> {
  const rows = await db
    .select({ idea: ideas, runDate: runs.createdAt })
    .from(ideas)
    .innerJoin(runs, eq(runs.id, ideas.runId))
    .where(and(eq(ideas.status, status), effort ? sql`${ideas.data}->'draft'->>'effort' = ${effort}` : undefined))
    .orderBy(sql`${ideas.score} desc nulls last`, desc(runs.createdAt), asc(ideas.position)) // unscored ideas last
    .limit(limit);
  return rows.map((r) => ({ ...toIdea(r.idea), runDate: r.runDate }));
}

/**
 * Titles of the theme's ideas from every run (survived, rejected or still in review), the newest
 * `limit`, oldest first: listed for the Idea Generator so new ideas are not repeats.
 */
export async function themeIdeaTitles(db: Db, theme: ThemeId, limit: number): Promise<string[]> {
  const rows = await db
    .select({ title: sql<string>`${ideas.data}->'draft'->>'title'` })
    .from(ideas)
    .where(eq(ideas.theme, theme))
    .orderBy(desc(ideas.createdAt), desc(ideas.id))
    .limit(limit);
  return rows.map((r) => r.title).reverse();
}

/**
 * Every idea title of the theme, from every run, for the repeat check before review: the current
 * title and, when a revision changed it, the title as first written.
 */
export async function allThemeTitles(db: Db, theme: ThemeId): Promise<string[]> {
  const rows = await db
    .select({ title: sql<string>`${ideas.data}->'draft'->>'title'`, first: sql<string | null>`${ideas.data}->>'firstTitle'` })
    .from(ideas)
    .where(eq(ideas.theme, theme));
  return [...new Set(rows.flatMap((r) => [r.title, r.first]).filter((t): t is string => Boolean(t)))];
}

/** Set the user's 👍 / 👎 on an idea (0 clears it). */
export async function setIdeaVote(db: Db, id: number, vote: Vote): Promise<void> {
  await db.update(ideas).set({ vote }).where(eq(ideas.id, id));
}

/** ☆ Save / unsave an idea in the Library. */
export async function setIdeaSaved(db: Db, id: number, saved: boolean): Promise<void> {
  await db.update(ideas).set({ savedAt: saved ? new Date() : null }).where(eq(ideas.id, id));
}

/** Saved ideas, newest save first. */
export async function savedIdeas(db: Db): Promise<StoredIdea[]> {
  const rows = await db.select().from(ideas).where(isNotNull(ideas.savedAt)).orderBy(desc(ideas.savedAt));
  return rows.map(toIdea);
}

/** Titles of the theme's most recently liked and disliked ideas (examples for the Idea Generator). */
export async function ideaFeedback(db: Db, theme: ThemeId, limit: number): Promise<{ liked: string[]; disliked: string[] }> {
  const rows = await db
    .select({ vote: ideas.vote, data: ideas.data })
    .from(ideas)
    .where(and(eq(ideas.theme, theme), ne(ideas.vote, 0)))
    .orderBy(desc(ideas.createdAt))
    .limit(limit * 2);
  const title = (d: unknown) => (d as IdeaData).card.title;
  return {
    liked: rows.filter((r) => r.vote > 0).slice(0, limit).map((r) => title(r.data)),
    disliked: rows.filter((r) => r.vote < 0).slice(0, limit).map((r) => title(r.data)),
  };
}
