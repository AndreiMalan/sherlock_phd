import { z } from "zod";
import { FULLTEXT_LIMITS, UPLOAD } from "@/lib/config/fulltext";
import type { Db } from "@/lib/db/client";
import { matchPdf } from "./extract";
import { eq } from "drizzle-orm";
import { fulltexts } from "@/lib/db/schema";
import { deleteUnmatched, matchCandidates, saveFulltext } from "./store";

/** What the browser sends for one PDF: its name, SHA-256 of the bytes and the text of each page. */
export const UploadSchema = z.object({
  name: z.string().trim().min(1).max(UPLOAD.maxNameChars),
  sha256: z.string().regex(/^[0-9a-f]{64}$/),
  pages: z.array(z.string()).min(1).max(UPLOAD.maxPages),
  paperId: z.number().int().positive().optional(),
});

/** One uploaded PDF. */
export type Upload = z.infer<typeof UploadSchema>;

/** What happened to an upload. "unmatched": the user must pick the paper and send it again. */
export type UploadOutcome =
  | { status: "matched"; paperId: number }
  | { status: "known" }
  | { status: "unmatched" }
  | { status: "problem"; message: string };

/** Stored "path" of an uploaded PDF: there is no server file, only its name. */
export function uploadPath(name: string): string {
  return `${UPLOAD.pathPrefix}${name}`;
}

/** True if a stored full-text path is an upload (nothing to open on the server). */
export function isUploadPath(p: string): boolean {
  return p.startsWith(UPLOAD.pathPrefix);
}

/**
 * Store an uploaded PDF's text as its paper's full text. The paper is the one the user picked
 * (`paperId`) or the one its DOI/title matches. A PDF already stored (same SHA-256) is skipped
 * unless the user picked a paper for it; the same PDF leaves the Unmatched tray once stored. Uploads count as the user's own copy, like the folder.
 */
export async function ingestUpload(db: Db, u: Upload): Promise<UploadOutcome> {
  const pages = u.pages.map((p) => p.replace(/\u0000/g, ""));
  const chars = pages.reduce((n, p) => n + p.length, 0);
  if (chars > UPLOAD.maxChars) return { status: "problem", message: "too much text (send fewer pages)" };
  if (chars < FULLTEXT_LIMITS.minTextChars) return { status: "problem", message: "no text layer (a scanned PDF?)" };
  if (u.paperId === undefined && (await db.select({ id: fulltexts.paperId }).from(fulltexts).where(eq(fulltexts.sha256, u.sha256))).length) {
    return { status: "known" };
  }

  const candidates = await matchCandidates(db);
  const paperId = u.paperId ?? matchPdf(pages.slice(0, FULLTEXT_LIMITS.matchPages).join("\n"), candidates);
  if (paperId === null) return { status: "unmatched" };
  if (!candidates.some((c) => c.paperId === paperId)) return { status: "problem", message: "that paper is not in Sherlock" };
  await saveFulltext(db, { paperId, source: "folder", path: uploadPath(u.name), sha256: u.sha256, pages });
  await deleteUnmatched(db, u.sha256);
  return { status: "matched", paperId };
}
