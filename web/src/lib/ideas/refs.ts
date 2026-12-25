import type { IdeaCard, ReviewRound } from "./idea-schema";
import { clusterRef, type IdeationContext } from "./ideator";
import { ownGapRef } from "./synthesizer";

/**
 * What the agents' neutral refs stand for in one theme's idea context: P1 = a paper ("Smith et
 * al. (2025)"), C1 = a gap cluster, G1 = one of the researcher's own gaps, J1 = a journal. The
 * prompts use refs (no names, paths or URLs); the Idea Card shows the names instead.
 */
export type RefLabels = Record<string, { label: string; paperId?: number; gapId?: number }>;

/** The ref labels of an ideation context (every paper, gap, own gap and journal it listed). */
export function refLabels(ctx: Pick<IdeationContext, "papers" | "gaps" | "journals" | "profile">): RefLabels {
  const out: RefLabels = {};
  for (const p of ctx.papers) out[p.ref] = { label: p.label, paperId: p.paperId };
  for (const g of ctx.gaps) out[clusterRef(g)] = { label: `“${g.cluster.title}”`, gapId: g.id };
  ctx.profile.ownGaps.forEach((g, i) => (out[ownGapRef(i)] = { label: `your gap “${g.title}”` }));
  for (const j of ctx.journals) out[j.ref] = { label: j.name };
  return out;
}

/** A ref such as P3, C1, G2 or J10 standing alone (not part of a longer word or number). */
const REF = /\b([PCGJ]\d{1,3})\b/g;

/** Replace the refs in `text` with what they stand for; unknown refs stay as written. */
export function resolveRefs(text: string, refs: RefLabels): string {
  return text.replace(REF, (ref: string) => refs[ref]?.label ?? ref);
}

/** A piece of text: plain, or a known ref (with the paper or gap it opens, if any). */
export type RefSegment = { text: string; paperId?: number; gapId?: number };

/**
 * `text` cut into plain pieces and known refs, in order, so the page can show each paper and gap
 * ref as a link to it; unknown refs stay in the plain text as written.
 */
export function refSegments(text: string, refs: RefLabels): RefSegment[] {
  const out: RefSegment[] = [];
  let plain = "";
  let at = 0;
  for (const m of text.matchAll(REF)) {
    const known = refs[m[1]];
    plain += text.slice(at, m.index);
    at = m.index + m[0].length;
    if (!known) {
      plain += m[0];
      continue;
    }
    if (plain) out.push({ text: plain });
    plain = "";
    out.push({ text: known.label, ...(known.paperId !== undefined ? { paperId: known.paperId } : {}), ...(known.gapId !== undefined ? { gapId: known.gapId } : {}) });
  }
  plain += text.slice(at);
  if (plain) out.push({ text: plain });
  return out;
}

/** The refs of `refs` that `texts` mention, in first-mention order. */
export function mentionedRefs(texts: string[], refs: RefLabels): string[] {
  const seen = new Set<string>();
  for (const t of texts) for (const m of t.matchAll(REF)) if (refs[m[1]]) seen.add(m[1]);
  return [...seen];
}

/** Every free text of a card (where agents may write refs), for mentionedRefs. */
export function cardTexts(c: IdeaCard): string[] {
  return [
    c.effortNote, c.thesisFit, ...c.pitch, ...c.researchQuestions.flatMap((q) => [q.question, q.hypothesis ?? ""]),
    ...Object.values(c.method), ...Object.values(c.contribution), ...c.closestWork.flatMap((w) => [w.whatItDoes, w.whatItLeavesOut]),
    ...c.outline, ...c.venues.map((v) => v.reason), ...c.conferences.map((v) => v.reason),
    ...c.review.flatMap((r) => [r.reason, ...r.attacks.flatMap((a) => [a.attack, a.rebuttal ?? ""])]), c.rejectedReason ?? "",
  ];
}

/** A card with every ref in its free texts replaced by its name (what the Idea Card page shows). */
export function resolveCard(c: IdeaCard, refs: RefLabels): IdeaCard {
  const r = (t: string) => resolveRefs(t, refs);
  const review = (x: ReviewRound): ReviewRound => ({
    ...x, reason: r(x.reason), attacks: x.attacks.map((a) => ({ ...a, attack: r(a.attack), rebuttal: a.rebuttal === null ? null : r(a.rebuttal) })),
  });
  return {
    ...c,
    effortNote: r(c.effortNote), thesisFit: r(c.thesisFit), pitch: c.pitch.map(r),
    researchQuestions: c.researchQuestions.map((q) => ({ question: r(q.question), hypothesis: q.hypothesis === null ? null : r(q.hypothesis) })),
    method: { data: r(c.method.data), targets: r(c.method.targets), features: r(c.method.features), models: r(c.method.models), analysis: r(c.method.analysis) },
    contribution: { scientific: r(c.contribution.scientific), methodological: r(c.contribution.methodological), practical: r(c.contribution.practical) },
    closestWork: c.closestWork.map((w) => ({ ...w, whatItDoes: r(w.whatItDoes), whatItLeavesOut: r(w.whatItLeavesOut) })),
    outline: c.outline.map(r),
    venues: c.venues.map((v) => ({ ...v, reason: r(v.reason) })),
    conferences: c.conferences.map((v) => ({ ...v, reason: r(v.reason) })),
    review: c.review.map(review),
    rejectedReason: c.rejectedReason === null ? null : r(c.rejectedReason),
  };
}
