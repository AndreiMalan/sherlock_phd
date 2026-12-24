import { describe, it, expect } from "vitest";
import { createDb } from "@/lib/db/client";
import { journals } from "@/lib/db/schema";
import { parseRank, type JournalQuality } from "@/lib/jcr/lookup";
import { enrichWithJournals } from "./enrich";
import { citationsPerYear, journalPoints, percentiles, recencyFraction, scorePaper } from "./scoring";
import type { FoundPaper } from "./types";

/** A journal with defaults. */
function j(over: Partial<JournalQuality> = {}): JournalQuality {
  return { name: "J", issns: [], bestAisQuartile: "Q1", bestAis: 1, bestAisRank: null, jif: 3, categories: [], fsegaCategories: [], abdcRating: null, publisher: null, ...over };
}

describe("journal points (0–25)", () => {
  it("uses the quartile base, position within the quartile and the FSEGA field", () => {
    expect(journalPoints(null)).toBe(0);
    expect(journalPoints(j({ bestAisQuartile: null }))).toBe(0);
    expect(journalPoints(j({ bestAisQuartile: "Q4" }))).toBe(3);
    // Rank 1/100 = top of Q1 → +4; InfoEconomics → +3 = 25
    expect(journalPoints(j({ bestAisRank: { rank: 1, total: 100 }, fsegaCategories: ["InfoEconomics"] }))).toBe(25);
    // Rank 25/100: percentile 0.76 → just inside Q1 → +0.16
    expect(journalPoints(j({ bestAisRank: { rank: 25, total: 100 } }))).toBeCloseTo(18.16, 2);
    // Combined "InfoEconomics/Core ECO" takes the best field; Connex alone = +1
    expect(journalPoints(j({ bestAisQuartile: "Q2", fsegaCategories: ["InfoEconomics/Core ECO"] }))).toBe(16);
    expect(journalPoints(j({ bestAisQuartile: "Q3", fsegaCategories: ["Connex", "Letters"] }))).toBe(9);
  });

  it("parses JCR ranks and rejects malformed ones", () => {
    expect(parseRank(" 5 / 120 ")).toEqual({ rank: 5, total: 120 });
    expect(parseRank("130/120")).toBeNull();
    expect(parseRank("N/A")).toBeNull();
    expect(parseRank(null)).toBeNull();
  });
});

describe("citations, percentiles and recency", () => {
  it("counts citations per year including the publication year", () => {
    expect(citationsPerYear(100, 2022, 2026)).toBe(20);
    expect(citationsPerYear(10, 2026, 2026)).toBe(10);
    expect(citationsPerYear(10, 2030, 2026)).toBe(10); // future-dated metadata does not divide by ≤ 0
    expect(citationsPerYear(10, null, 2026)).toBe(0);
  });

  it("gives percentiles in [0,1] with ties sharing the higher rank", () => {
    expect(percentiles([1, 5, 5, 10])).toEqual([0, 2 / 3, 2 / 3, 1]);
    expect(percentiles([7])).toEqual([1]);
    expect(percentiles([])).toEqual([]);
  });

  it("decays linearly over the year range", () => {
    expect(recencyFraction(2026, 2016, 2026)).toBe(1);
    expect(recencyFraction(2021, 2016, 2026)).toBe(0.5);
    expect(recencyFraction(2010, 2016, 2026)).toBe(0);
    expect(recencyFraction(2026, 2026, 2026)).toBe(1);
    expect(recencyFraction(null, 2016, 2026)).toBe(0);
  });
});

describe("scorePaper", () => {
  it("adds the four weighted components to a 0–100 total", () => {
    const s = scorePaper({ relevance: 45, journal: j({ bestAisRank: { rank: 1, total: 100 }, fsegaCategories: ["InfoEconomics"] }), citationPercentile: 1, year: 2026, fromYear: 2016, toYear: 2026 });
    expect(s).toEqual({ relevance: 45, journal: 25, citations: 15, recency: 15, total: 100 });
    const low = scorePaper({ relevance: 0, journal: null, citationPercentile: 0, year: 2016, fromYear: 2016, toYear: 2026 });
    expect(low.total).toBe(0);
  });

  it("scales components when weights change and clamps out-of-range inputs", () => {
    const s = scorePaper({ relevance: 90, journal: j({ bestAisQuartile: "Q4" }), citationPercentile: 2, year: 2021, fromYear: 2016, toYear: 2026 }, { relevance: 70, journal: 10, citations: 10, recency: 10 });
    expect(s).toEqual({ relevance: 70, journal: 1.2, citations: 10, recency: 5, total: 86.2 });
  });
});

describe("enrichWithJournals", () => {
  it("attaches JCR quality by ISSN and marks unknown journals as null", async () => {
    const db = await createDb();
    await db.insert(journals).values([
      { name: "LANDSCAPE AND URBAN PLANNING", issn: "0169-2046", eissn: "1872-6062", aisQuartile: "Q1", aisRank: "3/120", ais: 1.6, fsegaCategory: "Connex" },
      { name: "LANDSCAPE AND URBAN PLANNING", issn: "0169-2046", eissn: "1872-6062", aisQuartile: "Q2", aisRank: "40/90", ais: 1.6 },
    ]);
    const paper = (issns: string[]) => ({ issns } as unknown as FoundPaper);
    const [a, b, c] = await enrichWithJournals(db, [paper(["1872-6062"]), paper(["9999-9999"]), paper([])]);
    expect(a.journal).toMatchObject({ bestAisQuartile: "Q1", bestAisRank: { rank: 3, total: 120 }, fsegaCategories: ["Connex"] });
    expect(b.journal).toBeNull();
    expect(c.journal).toBeNull();
  });
});
