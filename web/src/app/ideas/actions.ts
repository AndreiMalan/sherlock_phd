"use server";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { getDb } from "@/lib/db/client";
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
