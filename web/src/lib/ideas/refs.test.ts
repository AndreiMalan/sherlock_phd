/** Refs the agents write (P1, C1, G1, J1) shown as names on the Idea Card. */
import { describe, expect, it } from "vitest";
import type { IdeaCard } from "./idea-schema";
import { cardTexts, mentionedRefs, refLabels, refSegments, resolveCard, resolveRefs, type RefLabels } from "./refs";

const refs: RefLabels = {
  P1: { label: "Smith et al. (2025)", paperId: 11 },
  P2: { label: "Lee & Kim (2024)", paperId: 12 },
  P10: { label: "Ionescu (2026)", paperId: 20 },
  C1: { label: "“Seasonal bias”", gapId: 7 },
  G1: { label: "your gap “Season effects”" },
  J3: { label: "Cities" },
};

describe("resolveRefs", () => {
  it("replaces refs standing alone, in lists and brackets", () => {
    expect(resolveRefs("Benchmarks are small (P1, P2) and C1 is open; see P10.", refs)).toBe(
      "Benchmarks are small (Smith et al. (2025), Lee & Kim (2024)) and “Seasonal bias” is open; see Ionescu (2026).",
    );
    expect(resolveRefs("Fits G1 and J3.", refs)).toBe("Fits your gap “Season effects” and Cities.");
  });

  it("leaves unknown refs and longer words alone", () => {
    expect(resolveRefs("P7 and MP3 files, P1x, C5-4", refs)).toBe("P7 and MP3 files, P1x, C5-4");
    expect(resolveRefs("", refs)).toBe("");
  });
});

describe("refLabels", () => {
  it("labels every paper, gap, own gap and journal of the context", () => {
    const labels = refLabels({
      papers: [{ ref: "P1", paperId: 5, label: "Smith (2025)" }] as never,
      gaps: [{ id: 9, position: 2, cluster: { title: "Transfer" } }] as never,
      journals: [{ ref: "J1", name: "Cities" }] as never,
      profile: { ownGaps: [{ title: "Season effects" }] } as never,
    });
    expect(labels).toEqual({
      P1: { label: "Smith (2025)", paperId: 5 }, C2: { label: "“Transfer”", gapId: 9 }, G1: { label: "your gap “Season effects”" }, J1: { label: "Cities" },
    });
  });
});

describe("resolveCard / mentionedRefs", () => {
  const card = {
    title: "T", effort: "S", effortNote: "small (P1)", thesisFit: "fits G1", pitch: ["Gap C1 (P1, P2).", "Second."],
    researchQuestions: [{ question: "Does P2 hold?", hypothesis: null }],
    method: { data: "P10 data", targets: "t", features: "f", models: "m", analysis: "a" },
    contribution: { scientific: "s", methodological: "m", practical: "p" },
    closestWork: [{ paperId: 11, label: "Smith et al. (2025)", title: "x", whatItDoes: "like P1", whatItLeavesOut: "C1" }],
    outline: ["Intro (P1)"], venues: [{ name: "Cities", quartile: "Q1", ais: 1, reason: "J3 fits" }], conferences: [],
    gaps: [], ownGaps: [], review: [{ round: 1, verdict: "revise", reason: "P2 did it", scores: {}, attacks: [{ severity: "major", attack: "P2 exists", rebuttal: "P2 differs" }] }],
    rejectedReason: null,
  } as unknown as IdeaCard;

  it("resolves the refs in every free text, the Contrarian's too", () => {
    const r = resolveCard(card, refs);
    expect(cardTexts(r).join(" ")).not.toMatch(/\b[PCGJ]\d+\b/);
    expect(r.pitch[0]).toBe("Gap “Seasonal bias” (Smith et al. (2025), Lee & Kim (2024)).");
    expect(r.review[0].attacks[0]).toMatchObject({ attack: "Lee & Kim (2024) exists", rebuttal: "Lee & Kim (2024) differs" });
    expect(r.title).toBe("T");
  });

  it("lists the refs a card mentions, first mention first", () => {
    expect(mentionedRefs(cardTexts(card), refs)).toEqual(["P1", "G1", "C1", "P2", "P10", "J3"]);
  });
});

describe("refSegments (links on the Idea Card page)", () => {
  it("cuts a text into plain pieces and refs with the paper or gap they open", () => {
    expect(refSegments("Small (P1, P2) and C1 is open for G1 in J3.", refs)).toEqual([
      { text: "Small (" }, { text: "Smith et al. (2025)", paperId: 11 }, { text: ", " }, { text: "Lee & Kim (2024)", paperId: 12 },
      { text: ") and " }, { text: "“Seasonal bias”", gapId: 7 }, { text: " is open for " }, { text: "your gap “Season effects”" },
      { text: " in " }, { text: "Cities" }, { text: "." },
    ]);
  });

  it("keeps unknown refs in the plain text, and a text without refs whole", () => {
    expect(refSegments("P7 then P10", refs)).toEqual([{ text: "P7 then " }, { text: "Ionescu (2026)", paperId: 20 }]);
    expect(refSegments("No refs here.", refs)).toEqual([{ text: "No refs here." }]);
    expect(refSegments("", refs)).toEqual([]);
  });
});
