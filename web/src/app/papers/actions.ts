"use server";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { THEME_IDS } from "@/lib/config/themes";
import { getDb } from "@/lib/db/client";
import { setVote } from "@/lib/feedback/store";
import { paperById } from "@/lib/run/store";
import type { ActionResult } from "../settings/actions";

const VoteSchema = z.object({
  theme: z.enum(THEME_IDS),
  paperId: z.coerce.number().int().positive(),
  vote: z.coerce.number().int().refine((v) => v === 1 || v === -1 || v === 0),
});

/** 👍 / 👎 / clear on a paper (fields: theme, paperId, vote = 1 | -1 | 0). Feeds the next run's Screener. */
export async function voteAction(formData: FormData): Promise<ActionResult> {
  const parsed = VoteSchema.safeParse({ theme: formData.get("theme"), paperId: formData.get("paperId"), vote: formData.get("vote") });
  if (!parsed.success) return { ok: false, message: "Invalid vote." };
  const db = await getDb();
  const paper = await paperById(db, parsed.data.paperId);
  if (!paper) return { ok: false, message: "Paper not found." };
  await setVote(db, parsed.data.theme, paper, parsed.data.vote as 1 | -1 | 0);
  revalidatePath("/papers");
  return { ok: true, message: parsed.data.vote === 0 ? "Vote cleared." : "Thanks, the next run will use this." };
}
