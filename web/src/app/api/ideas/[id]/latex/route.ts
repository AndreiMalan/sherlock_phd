import { getDb } from "@/lib/db/client";
import { latexOutlineFile } from "@/lib/ideas/latex";
import { getIdea } from "@/lib/ideas/store";
import { bibEntries, type BibPaper } from "@/lib/library/bibtex";
import { paperById } from "@/lib/run/store";

/** Download an idea's draft outline as a .tex file (elsarticle, references embedded). */
export async function GET(_request: Request, ctx: { params: Promise<{ id: string }> }) {
  const ideaId = Number((await ctx.params).id);
  if (!Number.isInteger(ideaId) || ideaId <= 0) return Response.json({ error: "Invalid idea" }, { status: 400 });
  const db = await getDb();
  const idea = await getIdea(db, ideaId);
  if (!idea) return Response.json({ error: "Idea not found" }, { status: 404 });
  const cited = (await Promise.all(idea.data.card.closestWork.map((w) => paperById(db, w.paperId)))).filter((p): p is BibPaper & NonNullable<typeof p> => p !== null);
  const { name, tex } = latexOutlineFile(idea.data.card, bibEntries(cited), ideaId);
  return new Response(tex, {
    headers: {
      "Content-Type": "application/x-tex; charset=utf-8",
      "Content-Disposition": `attachment; filename="${name}"`,
      "Cache-Control": "no-store",
    },
  });
}
