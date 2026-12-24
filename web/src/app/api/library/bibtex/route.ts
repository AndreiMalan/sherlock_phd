import { connection } from "next/server";
import { getDb } from "@/lib/db/client";
import { bibEntries } from "@/lib/library/bibtex";
import { listSavedPapers } from "@/lib/library/store";

/**
 * Download every saved paper's BibTeX entry as one .bib file (Library → Export BibTeX).
 * Rendered per request (`connection()`): it must never be prerendered at build time.
 */
export async function GET() {
  await connection();
  const saved = await listSavedPapers(await getDb());
  const body = bibEntries(saved.map((s) => s.paper)).map((e) => e.bibtex).join("\n\n");
  return new Response(body ? `${body}\n` : "% No saved papers yet.\n", {
    headers: {
      "Content-Type": "application/x-bibtex; charset=utf-8",
      "Content-Disposition": 'attachment; filename="sherlock-library.bib"',
      "Cache-Control": "no-store",
    },
  });
}
