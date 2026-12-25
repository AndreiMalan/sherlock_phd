import type { Db } from "@/lib/db/client";
import { paperById } from "@/lib/run/store";
import { paperLabel } from "./context";
import type { ExportPaper, IdeaExport } from "./export-md";
import { cardTexts, mentionedRefs, resolveCard, type RefLabels } from "./refs";
import { ideaRefLabels } from "./steps";
import { gapsFor, type StoredIdea } from "./store";

/** The idea's card with refs replaced by names, and the labels used (see ideaRefLabels). */
export async function resolvedIdea(db: Db, idea: StoredIdea): Promise<{ card: StoredIdea["data"]["card"]; refs: RefLabels }> {
  const refs = (await ideaRefLabels(db, [idea])).get(idea.id) ?? {};
  return { card: resolveCard(idea.data.card, refs), refs };
}

/**
 * Everything the Markdown export shows: the resolved card, its linked gap clusters, and every
 * paper it cites (closest work, gap evidence and papers named in its texts), by label.
 */
export async function ideaExportData(db: Db, idea: StoredIdea): Promise<IdeaExport> {
  const { card, refs } = await resolvedIdea(db, idea);
  const linked = new Set(card.gaps.map((g) => g.gapId));
  const gaps = (await gapsFor(db, idea.runId, idea.theme)).filter((g) => linked.has(g.id));
  const ids = new Set<number>([
    ...card.closestWork.map((w) => w.paperId),
    ...gaps.flatMap((g) => g.cluster.evidence.map((e) => e.paperId)),
    ...mentionedRefs(cardTexts(idea.data.card), refs).flatMap((r) => (refs[r].paperId !== undefined ? [refs[r].paperId!] : [])),
  ]);
  const papers: ExportPaper[] = [];
  for (const id of ids) {
    const p = await paperById(db, id);
    if (p) papers.push({ label: paperLabel(p.authors, p.year), title: p.title, venue: p.venue, doi: p.doi });
  }
  papers.sort((a, b) => a.label.localeCompare(b.label));
  return { id: idea.id, theme: idea.theme, status: idea.status, round: idea.round, score: idea.score, card, gaps, papers };
}
