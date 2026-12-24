import fs from "node:fs/promises";
import { loadEnv } from "@/lib/config/env";
import { getDb } from "@/lib/db/client";
import { isServablePdf, pdfRoots } from "@/lib/fulltext/serve";
import { fulltextFile } from "@/lib/fulltext/store";

/**
 * Open a paper's stored PDF (the user's copy or the downloaded open-access one) in the browser.
 * Only files inside the full-text folder or the download store are served.
 */
export async function GET(_request: Request, ctx: { params: Promise<{ id: string }> }) {
  const paperId = Number((await ctx.params).id);
  if (!Number.isInteger(paperId) || paperId <= 0) return Response.json({ error: "Invalid paper" }, { status: 400 });
  const file = await fulltextFile(await getDb(), paperId);
  if (!file || !isServablePdf(file.path, pdfRoots(loadEnv()))) return Response.json({ error: "No PDF for this paper" }, { status: 404 });
  try {
    const bytes = await fs.readFile(file.path);
    return new Response(bytes as BodyInit, {
      headers: { "Content-Type": "application/pdf", "Content-Disposition": "inline", "Cache-Control": "private, no-store" },
    });
  } catch {
    return Response.json({ error: "The PDF was moved or deleted" }, { status: 404 });
  }
}
