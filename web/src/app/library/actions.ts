"use server";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { getDb } from "@/lib/db/client";
import { MAX_NOTE_CHARS, savePaper, setPaperNote, unsavePaper } from "@/lib/library/store";
import type { ActionResult } from "../settings/actions";

const SaveSchema = z.object({
  paperId: z.coerce.number().int().positive(),
  runId: z.string().uuid().nullable(),
  saved: z.enum(["1", "0"]),
});

/** ☆ Save / ★ unsave a paper (fields: paperId, runId?, saved = 1 | 0). */
export async function toggleSaveAction(formData: FormData): Promise<ActionResult> {
  const parsed = SaveSchema.safeParse({ paperId: formData.get("paperId"), runId: formData.get("runId") || null, saved: formData.get("saved") });
  if (!parsed.success) return { ok: false, message: "Invalid request." };
  const db = await getDb();
  if (parsed.data.saved === "1") await savePaper(db, parsed.data.paperId, parsed.data.runId);
  else await unsavePaper(db, parsed.data.paperId);
  revalidatePath("/library");
  revalidatePath("/papers");
  return { ok: true, message: parsed.data.saved === "1" ? "Saved to your Library." : "Removed from your Library." };
}

const NoteSchema = z.object({ paperId: z.coerce.number().int().positive(), note: z.string().max(MAX_NOTE_CHARS, `Notes are limited to ${MAX_NOTE_CHARS} characters.`) });

/** Save the note on a saved paper (fields: paperId, note; empty clears it). */
export async function saveNoteAction(_prev: ActionResult | null, formData: FormData): Promise<ActionResult> {
  const parsed = NoteSchema.safeParse({ paperId: formData.get("paperId"), note: formData.get("note") ?? "" });
  if (!parsed.success) return { ok: false, message: parsed.error.issues[0]?.message ?? "Invalid note." };
  await setPaperNote(await getDb(), parsed.data.paperId, parsed.data.note);
  revalidatePath("/library");
  return { ok: true, message: "Note saved." };
}
