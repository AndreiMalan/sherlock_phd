import { getDb } from "@/lib/db/client";
import { ideaExportData } from "@/lib/ideas/export-data";
import { ideaMarkdown, ideaMarkdownName } from "@/lib/ideas/export-md";
import { getIdea } from "@/lib/ideas/store";

/**
 * The whole idea as compact Markdown, to paste into a chat with Claude Code as context.
 * `?download=1` saves it as a .md file; without it the text is returned for "Copy for Claude".
 */
export async function GET(request: Request, ctx: { params: Promise<{ id: string }> }) {
  const ideaId = Number((await ctx.params).id);
  if (!Number.isInteger(ideaId) || ideaId <= 0) return Response.json({ error: "Invalid idea" }, { status: 400 });
  const db = await getDb();
  const idea = await getIdea(db, ideaId);
  if (!idea) return Response.json({ error: "Idea not found" }, { status: 404 });
  const md = ideaMarkdown(await ideaExportData(db, idea));
  const download = new URL(request.url).searchParams.get("download") === "1";
  return new Response(md, {
    headers: {
      "Content-Type": "text/markdown; charset=utf-8",
      ...(download ? { "Content-Disposition": `attachment; filename="${ideaMarkdownName(ideaId, idea.data.card.title)}"` } : {}),
      "Cache-Control": "no-store",
    },
  });
}
