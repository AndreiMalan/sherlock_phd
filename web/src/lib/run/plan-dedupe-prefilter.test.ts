import fs from "node:fs";
import path from "node:path";
import { describe, it, expect } from "vitest";
import { PREFILTER_DEFAULTS, QUERY_DEFAULTS, SOURCE_DEFAULTS } from "@/lib/config/run";
import { ProfileBuilderOutputSchema, type ThemeProfile } from "@/lib/profile/schema";
import type { Candidate } from "@/lib/sources/types";
import { dedupe, hitsFor, type Hit } from "./dedupe";
import { keywordScore, prefilter, venueKind } from "./prefilter";
import { groupClause, planQueries, quoteTerm } from "./queries";
import type { FoundPaper } from "./types";

const PROFILES = ProfileBuilderOutputSchema.parse(JSON.parse(fs.readFileSync(path.resolve("fixtures/agents/profile-builder.json"), "utf8"))).profiles;
const URBAN = PROFILES.find((p) => p.theme === "urbanism")!;

/** A candidate with defaults. */
function cand(over: Partial<Candidate> = {}): Candidate {
  return {
    source: "openalex", sourceId: "W1", doi: "10.1/a", title: "Street view imagery and housing prices", abstract: "We use street view imagery and hedonic pricing.",
    year: 2023, publicationDate: "2023-01-01", venue: "Land", venueType: "journal", issns: ["2073-445X"], type: "article", citedBy: 10,
    isRetracted: false, suspectHijacked: false, isOa: false, oaUrl: null, authors: ["A"], ...over,
  };
}
const hit = (c: Partial<Candidate>, query = "q1", theme: Hit["theme"] = "urbanism"): Hit => ({ candidate: cand(c), theme, query });

describe("query planning", () => {
  it("quotes phrases, strips syntax characters and protects bare operators", () => {
    expect(quoteTerm("street view imagery")).toBe('"street view imagery"');
    expect(quoteTerm('pairwise comparison (TrueSkill)')).toBe('"pairwise comparison TrueSkill"');
    expect(quoteTerm("SVI")).toBe("SVI");
    expect(quoteTerm("OR")).toBe('"OR"');
    expect(quoteTerm(' "" ')).toBe("");
    expect(groupClause({ concept: "x", importance: "core", terms: ["a", "a", "b c"] })).toBe('(a OR "b c")');
    expect(groupClause({ concept: "x", importance: "core", terms: ["only"] })).toBe("only");
  });

  it("pairs the anchor group with every other group, within limits", () => {
    const qs = planQueries(URBAN);
    const anchor = URBAN.keywordGroups[0].concept;
    expect(qs.length).toBeGreaterThanOrEqual(Math.min(QUERY_DEFAULTS.minQueries, URBAN.keywordGroups.length - 1));
    expect(qs.length).toBeLessThanOrEqual(QUERY_DEFAULTS.maxQueries);
    expect(qs.every((q) => q.concepts.length === 2)).toBe(true);
    expect(qs[0].concepts[0]).toBe(anchor);
    expect(qs[0].query).toMatch(/^\(.+\) AND \(.+\)$/);
    expect(new Set(qs.map((q) => q.query)).size).toBe(qs.length);
    expect(qs.every((q) => q.query.length <= QUERY_DEFAULTS.maxQueryChars)).toBe(true);
  });

  it("adds a second anchor when there are too few pairs, and ANDs the focus", () => {
    const small: ThemeProfile = { ...URBAN, keywordGroups: URBAN.keywordGroups.slice(0, 3) };
    const qs = planQueries(small, "Cluj-Napoca");
    expect(qs.map((q) => q.concepts)).toEqual([
      [small.keywordGroups[0].concept, small.keywordGroups[1].concept],
      [small.keywordGroups[0].concept, small.keywordGroups[2].concept],
      [small.keywordGroups[1].concept, small.keywordGroups[2].concept],
    ]); // reverse pairs (B AND A) are the same search and are not repeated
    expect(qs.every((q) => q.query.endsWith(' AND "Cluj-Napoca"') || q.query.endsWith(" AND Cluj-Napoca"))).toBe(true);
  });

  it("handles one group and no groups", () => {
    expect(planQueries({ ...URBAN, keywordGroups: [URBAN.keywordGroups[0]] })).toHaveLength(1);
    expect(planQueries({ ...URBAN, keywordGroups: [] })).toEqual([]);
  });

  it("shrinks clauses until a query fits the length limit", () => {
    const long = (n: number) => Array.from({ length: 6 }, (_, i) => `term${n}${i} ${"x".repeat(150)}`);
    const huge: ThemeProfile = { ...URBAN, keywordGroups: [
      { concept: "A", importance: "core", terms: long(1) }, { concept: "B", importance: "core", terms: long(2) },
    ] };
    const qs = planQueries(huge);
    expect(qs.length).toBeGreaterThan(0);
    expect(qs.every((q) => q.query.length <= QUERY_DEFAULTS.maxQueryChars)).toBe(true);
  });
});

describe("rank fusion", () => {
  it("numbers ranked sources' hits and leaves unordered ones unnumbered", () => {
    const hs = hitsFor([cand({ doi: "10.1/a" }), cand({ doi: "10.1/b" })], "urbanism", "q");
    expect(hs.map((h) => h.position)).toEqual([1, 2]);
    expect(hitsFor([cand({ source: "semanticscholar" })], "urbanism", "q")[0].position).toBeNull();
  });

  it("sums 1/(k + best position) over distinct query and source, so early and frequent hits win", () => {
    const k = PREFILTER_DEFAULTS.fusionK;
    const papers = dedupe([
      { ...hit({ doi: "10.1/a" }, "q1"), position: 1 },
      { ...hit({ doi: "10.1/a" }, "q1"), position: 7 }, // same list again: best position counts once
      { ...hit({ doi: "10.1/a" }, "q2"), position: 3 },
      { ...hit({ doi: "10.1/a", source: "semanticscholar" }, "q2"), position: null },
      { ...hit({ doi: "10.1/b" }, "q1"), position: 2 },
    ]);
    const a = papers.find((p) => p.doi === "10.1/a")!;
    const b = papers.find((p) => p.doi === "10.1/b")!;
    expect(a.fusion).toBeCloseTo(1 / (k + 1) + 1 / (k + 3) + 1 / (k + SOURCE_DEFAULTS.resultsPerQuery), 12);
    expect(b.fusion).toBeCloseTo(1 / (k + 2), 12);
    expect(dedupe([hit({ doi: "10.1/c" })])[0].fusion).toBeCloseTo(1 / (k + SOURCE_DEFAULTS.resultsPerQuery), 12); // no position given
  });

  it("orders candidates by fusion first, then keyword score", () => {
    const strongKeywords = found({ doi: "10.1/kw", title: "Street view imagery street view imagery", fusion: 0.001 });
    const earlyHit = found({ doi: "10.1/early", title: "Curb appeal and home values", abstract: null, fusion: 0.03 });
    const { toScreen } = prefilter([strongKeywords, earlyHit], [URBAN], []);
    expect(toScreen.map((p) => p.doi)).toEqual(["10.1/early", "10.1/kw"]);
  });
});

describe("dedupe", () => {
  it("merges by DOI across sources, preferring OpenAlex facts and the richest abstract", () => {
    const [p] = dedupe([
      hit({ source: "semanticscholar", sourceId: "s2", title: "S2 title", abstract: "longer abstract from S2 with more words", citedBy: 30, venue: "S2 venue", issns: ["1111-1111"] }, "q1"),
      hit({ title: "OpenAlex title", abstract: "short", citedBy: 12, issns: ["2073-445X"], isOa: true, oaUrl: "u" }, "q2"),
    ]);
    expect(p).toMatchObject({
      title: "OpenAlex title", venue: "Land", abstract: "longer abstract from S2 with more words", citedBy: 30,
      issns: ["1111-1111", "2073-445X"], isOa: true, oaUrl: "u", queryHits: 2, sourceIds: { semanticscholar: "s2", openalex: "W1" },
    });
  });

  it("merges by fuzzy title when a DOI is missing, but not across distant years", () => {
    const out = dedupe([
      hit({ doi: null, title: "Global Streetscapes — A comprehensive dataset", year: 2024 }),
      hit({ doi: "10.1/gs", title: "Global streetscape - a comprehensive dataset", year: 2024, sourceId: "W9" }),
      hit({ doi: null, title: "Global Streetscapes — A comprehensive dataset", year: 2010, sourceId: "W10" }),
    ]);
    expect(out).toHaveLength(2);
    expect(out[0].doi).toBe("10.1/gs");
  });

  it("counts each query once, tracks themes, and keeps distinct DOIs apart", () => {
    const out = dedupe([hit({}, "q1"), hit({}, "q1"), hit({}, "q2", "orchestration"), hit({ doi: "10.1/b", title: "Other paper entirely" }, "q1")]);
    expect(out).toHaveLength(2);
    expect(out[0]).toMatchObject({ queryHits: 2, themes: ["urbanism", "orchestration"] });
  });

  it("carries retraction and hijack flags from any source", () => {
    const [p] = dedupe([hit({}), hit({ source: "semanticscholar", isRetracted: true, suspectHijacked: true })]);
    expect(p).toMatchObject({ isRetracted: true, suspectHijacked: true });
  });
});

/** A found paper with defaults. */
function found(over: Partial<FoundPaper> = {}): FoundPaper {
  const { source, sourceId, ...rest } = cand();
  void source; void sourceId;
  return { ...rest, sourceIds: { openalex: "W1" }, themes: ["urbanism"], queryHits: 1, fusion: 0, ...over };
}

describe("prefilter", () => {
  it("scores core terms double, related once, plus query hits; whole words only", () => {
    const profile: ThemeProfile = { ...URBAN, keywordGroups: [
      { concept: "c", importance: "core", terms: ["street view imagery", "SVI"] },
      { concept: "r", importance: "related", terms: ["hedonic pricing", "GIS"] },
    ] };
    // "street view imagery" (2) + "hedonic pricing" (1) + 1 query hit; "SVI" and "GIS" absent ("GISt" is not a match)
    expect(keywordScore(found({ abstract: "We use street view imagery, hedonic pricing and the GISt of it." }), [profile])).toBe(4);
    expect(keywordScore(found({ themes: ["orchestration"] }), [profile])).toBe(1); // other theme's profile not applied
  });

  it("ranks journal articles and conference papers, but not preprints or repository postings", () => {
    expect(venueKind({ type: "article", venueType: "journal" })).toBe("journal");
    expect(venueKind({ type: "review", venueType: null })).toBe("journal");
    expect(venueKind({ type: "conference-paper", venueType: "conference" })).toBe("conference");
    expect(venueKind({ type: "conference-paper", venueType: "book series" })).toBe("conference"); // e.g. LNCS
    expect(venueKind({ type: "conference", venueType: null })).toBe("conference"); // Semantic Scholar
    expect(venueKind({ type: "article", venueType: "conference" })).toBe("conference");
    expect(venueKind({ type: "preprint", venueType: "repository" })).toBeNull();
    expect(venueKind({ type: "article", venueType: "repository" })).toBeNull(); // arXiv/Zenodo posting
    expect(venueKind({ type: "dissertation", venueType: null })).toBeNull();
    expect(venueKind({ type: null, venueType: null })).toBeNull();
    expect(venueKind({ type: "article", venueType: "book series" })).toBeNull();
  });

  it("sets aside retracted, hijacked, non-journal and already-known papers, with reasons", () => {
    const papers = [
      found({ doi: "10.1/ok" }),
      found({ doi: "10.1/r", isRetracted: true }),
      found({ doi: "10.1/h", suspectHijacked: true }),
      found({ doi: "10.1/p", type: "preprint" }),
      found({ doi: "10.1/c", type: "dataset", venueType: "repository" }),
      found({ doi: "10.1/conf", type: "conference-paper", venueType: "conference" }),
      found({ doi: "10.1/k" }),
      found({ doi: null, title: "Deep Learning the City: Quantifying Urban Perception" }),
      found({ doi: "10.1/s2", venueType: null }), // S2 often has no venue type: kept
    ];
    const r = prefilter(papers, [URBAN], [{ doi: "10.1/k", title: null }, { doi: null, title: "Deep learning the city - quantifying urban perception" }]);
    expect(r.toScreen.map((p) => p.doi)).toEqual(["10.1/ok", "10.1/conf", "10.1/s2"]);
    expect(Object.fromEntries(r.setAside.map((s) => [s.paper.doi ?? s.paper.title, s.reason]))).toEqual({
      "10.1/r": "retracted", "10.1/h": "suspected hijacked journal", "10.1/p": "preprint or other non-journal item", "10.1/c": "preprint or other non-journal item",
      "10.1/k": "already in your collection", "Deep Learning the City: Quantifying Urban Perception": "already in your collection",
    });
  });

  it("keeps the best maxCandidates by keyword score, then citations", () => {
    const papers = [
      found({ doi: "a", abstract: "nothing relevant", citedBy: 5 }),
      found({ doi: "b", abstract: "street view imagery and hedonic pricing" }),
      found({ doi: "c", abstract: "nothing relevant", citedBy: 50 }),
    ];
    const r = prefilter(papers, [URBAN], [], 2);
    expect(r.toScreen.map((p) => p.doi)).toEqual(["b", "c"]);
    expect(r.overLimit).toBe(1);
  });
});
