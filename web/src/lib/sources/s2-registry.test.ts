import { describe, it, expect } from "vitest";
import { loadEnv } from "@/lib/config/env";
import { activeSources } from "./registry";
import { createSemanticScholarSource, s2ToCandidate, toS2Query, type S2Paper } from "./semantic-scholar";

/** A Semantic Scholar paper with defaults. */
function paper(over: Partial<S2Paper> = {}): S2Paper {
  return {
    paperId: "abc", externalIds: { DOI: "10.1145/3342240" }, title: "Take a Look Around", abstract: " Abstract. ",
    year: 2019, publicationDate: "2019-08-01", venue: "ACM TIST",
    publicationVenue: { name: "ACM Transactions on Intelligent Systems and Technology", type: "journal", issn: "2157-6904", alternate_issns: ["2157-6912"] },
    citationCount: 140, isOpenAccess: true, openAccessPdf: { url: "https://arxiv.org/pdf/1807.07155" },
    authors: [{ name: "Law" }, {}, { name: "Paige" }], publicationTypes: ["JournalArticle"], ...over,
  };
}

describe("Semantic Scholar", () => {
  it("translates boolean syntax", () => {
    expect(toS2Query('("street view" OR SVI) AND (price OR value) NOT indoor')).toBe('("street view" | SVI) + (price | value) -indoor');
  });

  it("maps papers, including missing venue and types", () => {
    expect(s2ToCandidate(paper())).toMatchObject({
      source: "semanticscholar", doi: "10.1145/3342240", abstract: "Abstract.", venue: "ACM Transactions on Intelligent Systems and Technology",
      issns: ["2157-6904", "2157-6912"], type: "article", citedBy: 140, isOa: true, authors: ["Law", "Paige"],
    });
    expect(s2ToCandidate(paper({ publicationVenue: null, venue: "", publicationTypes: ["Review", "JournalArticle"], externalIds: null, citationCount: null })))
      .toMatchObject({ venue: null, issns: [], type: "review", doi: null, citedBy: 0 });
    expect(s2ToCandidate(paper({ publicationTypes: null })).type).toBeNull();
  });

  it("pages with the token, sends the key as a header and waits between calls", async () => {
    const pages = [{ token: "t2", data: [paper(), paper({ paperId: "x", title: "" })] }, { token: null, data: [paper({ paperId: "p2" })] }];
    const calls: { url: string; key: string | null }[] = [];
    const waits: number[] = [];
    let clock = 0;
    const fetchImpl = (async (url: string, init: RequestInit) => {
      calls.push({ url, key: new Headers(init.headers).get("x-api-key") });
      return new Response(JSON.stringify(pages[calls.length - 1]));
    }) as unknown as typeof fetch;
    const src = createSemanticScholarSource("s2key", { fetchImpl, now: () => clock, sleep: async (ms) => { waits.push(ms); clock += ms; } });
    const out = await src.search("svi", { fromYear: 2018, toYear: 2026, maxResults: 10 });
    expect(out.map((c) => c.sourceId)).toEqual(["abc", "p2"]);
    expect(calls.map((c) => c.key)).toEqual(["s2key", "s2key"]);
    expect(new URL(calls[1].url).searchParams.get("token")).toBe("t2");
    expect(new URL(calls[0].url).searchParams.get("year")).toBe("2018-2026");
    expect(waits).toEqual([1100]); // second call waited for the 1 request/second limit
  });
});

describe("activeSources", () => {
  it("turns sources on by key and explains the ones that are off", () => {
    const none = activeSources(loadEnv({}));
    expect(none.sources).toEqual([]);
    expect(none.inactive.map((i) => i.id)).toEqual(["openalex", "semanticscholar"]);
    const both = activeSources(loadEnv({ OPENALEX_API_KEY: "a", SEMANTIC_SCHOLAR_API_KEY: "b" }));
    expect(both.sources.map((s) => s.id)).toEqual(["openalex", "semanticscholar"]);
    expect(both.inactive).toEqual([]);
  });

  it("uses only the sample source in fixture mode, even with real keys, and filters it by year", async () => {
    const env = loadEnv({ SHERLOCK_AGENT_MODE: "fixture", OPENALEX_API_KEY: "real", SEMANTIC_SCHOLAR_API_KEY: "real" });
    const { sources } = activeSources(env, { fetchImpl: () => { throw new Error("network must not be used"); } });
    expect(sources).toHaveLength(1);
    const hits = await sources[0].search("anything", { fromYear: 2024, toYear: 2024, maxResults: 3 });
    expect(hits.length).toBeGreaterThan(0);
    expect(hits.length).toBeLessThanOrEqual(3);
    expect(hits.every((h) => h.year === 2024 && h.title.includes("(sample)"))).toBe(true);
  });
});
