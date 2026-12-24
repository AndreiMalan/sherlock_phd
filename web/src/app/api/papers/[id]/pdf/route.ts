import fs from "node:fs/promises";
import { loadEnv } from "@/lib/config/env";
import { getDb } from "@/lib/db/client";
import { isServablePdf, pdfRoots } from "@/lib/fulltext/serve";
import { fulltextFile } from "@/lib/fulltext/store";
import { isUploadPath } from "@/lib/fulltext/upload";
import { eq } from "drizzle-orm";
import { papers } from "@/lib/db/schema";

/**
 * Open a paper's stored PDF (the user's copy or the downloaded open-access one) in the browser.
 * Only files inside the full-text folder or the download store are served. When there is no file
 * here (an uploaded PDF stays on the user's computer; online, local files don't exist), the
 * open-access copy is opened instead, if the paper has one.
 */
export async function GET(_request: Request, ctx: { params: Promise<{ id: string }> }) {
  const paperId = Number((await ctx.params).id);
  if (!Number.isInteger(paperId) || paperId <= 0) return Response.json({ error: "Invalid paper" }, { status: 400 });
  const db = await getDb();
  const file = await fulltextFile(db, paperId);
  /** Fall back to the open-access link, else explain. */
  const elsewhere = async (error: string) => {
    const [p] = await db.select({ data: papers.data }).from(papers).where(eq(papers.id, paperId));
    const oaUrl = (p?.data as { oaUrl?: unknown } | undefined)?.oaUrl;
    return typeof oaUrl === "string" && /^https?:\/\//i.test(oaUrl) ? Response.redirect(oaUrl, 302) : Response.json({ error }, { status: 404 });
  };
  if (!file) return elsewhere("No PDF for this paper");
  if (isUploadPath(file.path)) return elsewhere("This PDF was added from your computer and stays there");
  if (!isServablePdf(file.path, pdfRoots(loadEnv()))) return elsewhere("No PDF for this paper");
  try {
    const bytes = await fs.readFile(file.path);
    return new Response(bytes as BodyInit, {
      headers: { "Content-Type": "application/pdf", "Content-Disposition": "inline", "Cache-Control": "private, no-store" },
    });
  } catch {
    return elsewhere("The PDF was moved or deleted");
  }
}
