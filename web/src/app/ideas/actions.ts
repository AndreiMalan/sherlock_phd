"use server";
import { revalidatePath } from "next/cache";
import { after } from "next/server";
import { z } from "zod";
import { loadEnv } from "@/lib/config/env";
import { IDEA_LEVELS } from "@/lib/config/run";
import { THEME_IDS } from "@/lib/config/themes";
import { getDb } from "@/lib/db/client";
import { createIdeasRun, latestRunWithGaps, RunInputError } from "@/lib/run/orchestrator";
import { advanceInBackground, runDepsFromEnv } from "@/lib/run/worker";
import { getIdea, setIdeaSaved, setIdeaVote } from "@/lib/ideas/store";
import type { ActionResult } from "../settings/actions";

const IdeaVoteSchema = z.object({
  ideaId: z.coerce.number().int().positive(),
  vote: z.coerce.number().int().refine((v) => v === 1 || v === -1 || v === 0),
});

/** 👍 / 👎 / clear on an idea (fields: ideaId, vote = 1 | -1 | 0). Feeds the next run's Idea Generator. */
export async function ideaVoteAction(formData: FormData): Promise<ActionResult> {
  const parsed = IdeaVoteSchema.safeParse({ ideaId: formData.get("ideaId"), vote: formData.get("vote") });
  if (!parsed.success) return { ok: false, message: "Invalid vote." };
  const db = await getDb();
  if (!(await getIdea(db, parsed.data.ideaId))) return { ok: false, message: "Idea not found." };
  await setIdeaVote(db, parsed.data.ideaId, parsed.data.vote as 1 | -1 | 0);
  revalidatePath("/ideas");
  return { ok: true, message: parsed.data.vote === 0 ? "Vote cleared." : "Thanks, the next run will use this." };
}

const IdeaSaveSchema = z.object({ ideaId: z.coerce.number().int().positive(), saved: z.enum(["1", "0"]) });

/** ☆ Save / ★ unsave an idea in the Library (fields: ideaId, saved = 1 | 0). */
export async function ideaSaveAction(formData: FormData): Promise<ActionResult> {
  const parsed = IdeaSaveSchema.safeParse({ ideaId: formData.get("ideaId"), saved: formData.get("saved") });
  if (!parsed.success) return { ok: false, message: "Invalid request." };
  const db = await getDb();
  if (!(await getIdea(db, parsed.data.ideaId))) return { ok: false, message: "Idea not found." };
  await setIdeaSaved(db, parsed.data.ideaId, parsed.data.saved === "1");
  revalidatePath("/ideas");
  revalidatePath("/library");
  return { ok: true, message: parsed.data.saved === "1" ? "Saved to your Library." : "Removed from your Library." };
}

/** Result of starting "Generate more ideas". */
export type MoreIdeasResult = ActionResult & { runId?: string };

const MoreIdeasSchema = z.object({
  theme: z.enum(THEME_IDS, "Choose a theme."),
  effort: z.enum(IDEA_LEVELS.map((l) => l.code) as [string, ...string[]], "Choose Easy, Medium or Hard."),
  count: z.coerce.number().int(),
});

/**
 * "Generate more ideas" (fields: theme, effort = S | M | L, count): `count` ideas of that level
 * from the newest finished run with gaps for the theme, reviewed by the Contrarian like any idea.
 * Runs in the background as an "ideas" run; no search, screening or reading.
 */
export async function startMoreIdeasAction(_prev: MoreIdeasResult | null, formData: FormData): Promise<MoreIdeasResult> {
  const parsed = MoreIdeasSchema.safeParse({ theme: formData.get("theme"), effort: formData.get("effort"), count: formData.get("count") });
  if (!parsed.success) return { ok: false, message: parsed.error.issues[0]?.message ?? "Check the form." };
  try {
    const db = await getDb();
    const source = await latestRunWithGaps(db, parsed.data.theme);
    if (!source) return { ok: false, message: "No finished run has gaps for this theme yet. Start a run on Home first." };
    const deps = runDepsFromEnv(db, loadEnv());
    const runId = await createIdeasRun(db, { sourceRunId: source.id, ...parsed.data });
    after(() => advanceInBackground(db, runId, deps));
    return { ok: true, message: "Writing ideas…", runId };
  } catch (e) {
    return { ok: false, message: e instanceof RunInputError || e instanceof Error ? e.message : "Could not start." };
  }
}
