import { levelLabel } from "@/lib/config/run";
import { getTheme, type ThemeId } from "@/lib/config/themes";
import type { IdeaCard } from "./idea-schema";
import { ideaScoreParts } from "./score";
import type { StoredGap } from "./store";

/** A paper the export lists under "Papers cited". */
export type ExportPaper = { label: string; title: string; venue: string | null; doi: string | null };

/** What the Markdown export of an idea needs (the card with its refs already resolved). */
export type IdeaExport = {
  id: number; theme: ThemeId; status: string; round: number; score: number | null;
  card: IdeaCard; gaps: StoredGap[]; papers: ExportPaper[];
};

/** One line: collapse whitespace so a value never breaks the Markdown structure. */
const one = (t: string) => t.replace(/\s+/g, " ").trim();

/** The verdict in words: "survived 2 Contrarian rounds". */
function verdict(e: Pick<IdeaExport, "status" | "round">): string {
  const rounds = `${e.round} Contrarian round${e.round === 1 ? "" : "s"}`;
  return e.status === "survived" ? `survived ${rounds}` : e.status === "rejected" ? `rejected after ${rounds}` : "under review";
}

/**
 * The whole Idea Card as compact Markdown, made to be pasted into a chat with an AI assistant
 * (Claude Code) as context: headings and bullets only, no styling, no ids or links, refs already
 * replaced by names. Markdown costs fewer tokens than the same card as JSON and reads as well.
 */
export function ideaMarkdown(e: IdeaExport): string {
  const c = e.card;
  const last = c.review.at(-1);
  const out: string[] = [];
  const add = (...lines: string[]) => out.push(...lines);
  const section = (title: string) => add("", `## ${title}`);

  add(`# ${one(c.title)}`);
  const score = e.score === null ? "not scored" : `score ${Math.round(e.score)}/100`;
  const parts = last ? ` (${ideaScoreParts(last.scores).map((p) => `${p.key} ${p.points}/${p.max}`).join(", ")})` : "";
  add(`Sherlock idea ${e.id} · ${getTheme(e.theme).label} · ${levelLabel(c.effort)} · ${verdict(e)} · ${score}${parts}`);
  if (e.status === "rejected" && c.rejectedReason) add(`Rejected because: ${one(c.rejectedReason)}`);
  add(`Thesis fit: ${one(c.thesisFit)}`, `Effort: ${one(c.effortNote)}`);

  section("Pitch");
  c.pitch.forEach((p, i) => add(...(i ? [""] : []), one(p)));

  section("Gaps and evidence");
  for (const g of e.gaps) {
    const k = g.cluster;
    add(`### ${one(k.title)} (${k.status.replace("_", " ")}; ${k.paperCount} of ${k.papersSeen} analysed papers)`, one(k.description));
    for (const ev of k.evidence) {
      const quote = ev.quote ? ` “${one(ev.quote)}”${ev.page !== null ? ` (p. ${ev.page})` : ""}` : "";
      add(`- ${ev.paperLabel}: ${one(ev.point)}${quote}`);
    }
  }
  if (!e.gaps.length) add("No gap cluster linked.");
  if (c.ownGaps.length) add(`Own gaps it answers: ${c.ownGaps.join("; ")}`);

  section("Research questions");
  c.researchQuestions.forEach((q, i) => add(`${i + 1}. ${one(q.question)}${q.hypothesis ? ` — H${i + 1}: ${one(q.hypothesis)}` : ""}`));

  section("Method");
  add(
    `- Data: ${one(c.method.data)}`, `- Targets: ${one(c.method.targets)}`, `- Features: ${one(c.method.features)}`,
    `- Models: ${one(c.method.models)}`, `- Analysis: ${one(c.method.analysis)}`,
  );

  section("Expected contribution");
  add(`- Scientific: ${one(c.contribution.scientific)}`, `- Methodological: ${one(c.contribution.methodological)}`, `- Practical: ${one(c.contribution.practical)}`);

  section("Closest work");
  for (const w of c.closestWork) add(`- ${w.label}: does ${one(w.whatItDoes)}; leaves out ${one(w.whatItLeavesOut)}`);
  if (!c.closestWork.length) add("None listed.");

  section("Target venues");
  for (const v of c.venues) add(`- ${v.name} (journal, ${v.quartile ?? "no quartile"}${v.ais !== null ? `, AIS ${v.ais.toFixed(2)}` : ""}): ${one(v.reason)}`);
  for (const v of c.conferences) add(`- ${v.name} (conference): ${one(v.reason)}`);
  if (!c.venues.length && !c.conferences.length) add("None.");

  section("Contrarian review");
  for (const r of c.review) {
    add(`### Round ${r.round}: ${r.verdict}. ${one(r.reason)}`);
    for (const a of r.attacks) {
      add(`- [${a.severity}] ${one(a.attack)}`);
      if (a.rebuttal) add(`  - Rebuttal: ${one(a.rebuttal)}`);
    }
  }

  section("Outline");
  c.outline.forEach((s, i) => add(`${i + 1}. ${one(s)}`));

  if (e.papers.length) {
    section("Papers cited");
    for (const p of e.papers) {
      add(`- ${p.label}: ${one(p.title)}${p.venue ? `. ${one(p.venue)}` : ""}${p.doi ? `. doi:${p.doi}` : ""}`);
    }
  }
  return `${out.join("\n")}\n`;
}

/** File name of the export: "sherlock-idea-12-does-the-season-matter.md". */
export function ideaMarkdownName(id: number, title: string): string {
  const slug = title.toLowerCase().normalize("NFKD").replace(/\p{M}/gu, "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 50).replace(/-$/, "");
  return `sherlock-idea-${id}${slug ? `-${slug}` : ""}.md`;
}
