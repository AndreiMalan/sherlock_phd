"use server";
import { revalidatePath } from "next/cache";
import { after } from "next/server";
import { z } from "zod";
import { HOSTED_ONLY_LOCAL, isHosted, loadEnv, resolveDataPath } from "@/lib/config/env";
import { getDb } from "@/lib/db/client";
import { matchManually, scanFolder } from "@/lib/fulltext/scan";
import { ingestUpload, UploadSchema, type UploadOutcome } from "@/lib/fulltext/upload";
import { readArrivedInBackground } from "@/lib/run/worker";
import { plural } from "@/lib/text";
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

/** Scan Full_text_articles for new PDFs; matched ones are (re-)read in the background. */
export async function scanFolderAction(): Promise<ActionResult> {
  const env = loadEnv();
  if (isHosted(env)) return { ok: false, message: HOSTED_ONLY_LOCAL };
  const db = await getDb();
  const r = await scanFolder(db, resolveDataPath(env, env.FULLTEXT_DIR));
  if (r.matched.length) after(() => readArrivedInBackground(db, env, r.matched));
  revalidatePath("/library");
  revalidatePath("/papers");
  const parts = [
    `${plural(r.matched.length, "PDF")} matched`,
    r.unmatched ? `${r.unmatched} need you to pick the paper` : null,
    r.problems ? `${plural(r.problems, "PDF")} without usable text` : null,
  ].filter((x): x is string => x !== null);
  const found = r.matched.length + r.unmatched + r.problems;
  return { ok: true, message: found ? `${parts.join(", ")}.` : "No new PDFs in the folder." };
}

const MatchSchema = z.object({ sha: z.string().regex(/^[0-9a-f]{64}$/), paperId: z.coerce.number().int().positive() });

/** Match a PDF from the Unmatched tray to the paper the user picked (fields: sha, paperId). */
export async function matchPdfAction(_prev: ActionResult | null, formData: FormData): Promise<ActionResult> {
  const parsed = MatchSchema.safeParse({ sha: formData.get("sha"), paperId: formData.get("paperId") });
  if (!parsed.success) return { ok: false, message: "Pick a paper for this PDF." };
  const env = loadEnv();
  const db = await getDb();
  const r = await matchManually(db, parsed.data.sha, parsed.data.paperId);
  if (r.ok) {
    after(() => readArrivedInBackground(db, env, [parsed.data.paperId]));
    revalidatePath("/library");
    revalidatePath("/papers");
  }
  return r;
}

/** Result of one "Add PDFs" file. */
export type UploadResult = { ok: boolean; outcome: UploadOutcome["status"]; message: string };

/** Message per upload outcome. */
const UPLOAD_MESSAGE: Record<Exclude<UploadOutcome["status"], "problem">, string> = {
  matched: "Matched. The paper will be read from its full text.",
  known: "Already in Sherlock.",
  unmatched: "No paper matched. Pick it below.",
};

/**
 * "Add PDFs": store one PDF's text (extracted in the browser; the file itself is never sent).
 * A matched paper is re-read in the background, as after a folder scan.
 */
export async function uploadPdfTextAction(input: unknown): Promise<UploadResult> {
  const parsed = UploadSchema.safeParse(input);
  if (!parsed.success) return { ok: false, outcome: "problem", message: "This file could not be read." };
  const env = loadEnv();
  const db = await getDb();
  const r = await ingestUpload(db, parsed.data);
  if (r.status === "problem") return { ok: false, outcome: r.status, message: `This PDF can't be used: ${r.message}.` };
  if (r.status === "matched") {
    after(() => readArrivedInBackground(db, env, [r.paperId]));
    revalidatePath("/library");
    revalidatePath("/papers");
  }
  return { ok: r.status !== "unmatched", outcome: r.status, message: UPLOAD_MESSAGE[r.status] };
}
