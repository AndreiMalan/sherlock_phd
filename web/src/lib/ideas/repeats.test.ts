/** The repeat check run on new ideas before the Contrarian sees them. */
import { describe, expect, it } from "vitest";
import { dropRepeats, titleSimilarity, titleWords } from "./repeats";

describe("titleWords / titleSimilarity", () => {
  it("compares lower-case words, ignoring punctuation and accents", () => {
    expect([...titleWords("Do Changes to Agent-Guideline Files Reduce Revisions?")]).toEqual(["do", "changes", "to", "agent", "guideline", "files", "reduce", "revisions"]);
    expect(titleSimilarity("Cluj-Napoca: café streets", "cluj napoca cafe streets")).toBe(1);
    expect(titleSimilarity("", "")).toBe(1);
  });

  it("scores shared words over all words (Jaccard)", () => {
    expect(titleSimilarity("street view imagery", "street view housing")).toBeCloseTo(2 / 4);
    expect(titleSimilarity("alpha beta", "gamma delta")).toBe(0);
  });
});

describe("dropRepeats", () => {
  const t = (title: string) => ({ title });
  const existing = ["What Does the Contrarian Catch? A Trace-Linked Retrospective of Design-Interrogation Logs"];

  it("drops a word-for-word copy of an existing idea (the duplicate of 2026-12-24)", () => {
    const { kept, repeats } = dropRepeats([t(existing[0]), t("A new question about agent guideline files")], existing);
    expect(kept.map((d) => d.title)).toEqual(["A new question about agent guideline files"]);
    expect(repeats.map((d) => d.title)).toEqual([existing[0]]);
  });

  it("drops a near-copy (same words, small edits) but keeps related ideas on new questions", () => {
    const near = "What does the contrarian catch? A trace linked retrospective of design interrogation logs";
    const related = "What does an independent critic catch in agent-built pipelines? A controlled comparison";
    const { kept, repeats } = dropRepeats([t(near), t(related)], existing);
    expect(repeats.map((d) => d.title)).toEqual([near]);
    expect(kept.map((d) => d.title)).toEqual([related]);
  });

  it("drops repeats inside the same batch, keeping the first", () => {
    const { kept, repeats } = dropRepeats([t("Seasonal bias in street imagery"), t("Seasonal bias in street imagery!")], []);
    expect([kept.length, repeats.length]).toEqual([1, 1]);
  });

  it("uses the given threshold", () => {
    expect(dropRepeats([t("street view housing")], ["street view imagery"], 0.5).repeats).toHaveLength(1);
    expect(dropRepeats([t("street view housing")], ["street view imagery"], 0.6).repeats).toHaveLength(0);
  });
});
