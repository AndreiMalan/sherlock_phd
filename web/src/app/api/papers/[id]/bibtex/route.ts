import { getDb } from "@/lib/db/client";
import { bibKey, toBibtex } from "@/lib/library/bibtex";
import { paperById } from "@/lib/run/store";

/** Download one paper's BibTeX entry as a .bib file. */
export async function GET(_request: Request, ctx: { params: Promise<{ id: string }> }) {
  const paperId = Number((await ctx.params).id);
  if (!Number.isInteger(paperId) || paperId <= 0) return Response.json({ error: "Invalid paper" }, { status: 400 });
  const paper = await paperById(await getDb(), paperId);
  if (!paper) return Response.json({ error: "Paper not found" }, { status: 404 });
  return new Response(`${toBibtex(paper)}\n`, {
    headers: {
      "Content-Type": "application/x-bibtex; charset=utf-8",
      "Content-Disposition": `attachment; filename="${bibKey(paper)}.bib"`,
      "Cache-Control": "no-store",
    },
  });
}
