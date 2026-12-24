import { describe, it, expect } from "vitest";
import { fetchJson, HttpError, safeWhere } from "./http";
import {
  abstractFromIndex, createOpenAlexSource, filterSafe, openAlexBudget, workToCandidate, worksUrl, type OpenAlexWork,
} from "./openalex";

const KEY = "oa-secret-key-123";

/** A fake fetch that replays `responses` in order and records requested URLs. */
function fakeFetch(...responses: (Response | Error)[]) {
  const urls: string[] = [];
  const impl = (async (url: string) => {
    urls.push(url);
    const r = responses[Math.min(urls.length - 1, responses.length - 1)];
    if (r instanceof Error) throw r;
    return r.clone();
  }) as unknown as typeof fetch;
  return { impl, urls };
}
const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } });
const noSleep = { sleep: async () => {} };

describe("fetchJson", () => {
  it("retries 429 and 5xx with backoff, honouring Retry-After (capped)", async () => {
    const waits: number[] = [];
    const { impl, urls } = fakeFetch(json({}, 429, { "retry-after": "60" }), json({}, 503), json({ ok: 1 }));
    const out = await fetchJson<{ ok: number }>("https://x.org/a?api_key=k", { fetchImpl: impl, sleep: async (ms) => { waits.push(ms); }, backoffMs: 100, maxBackoffMs: 5000 });
    expect(out).toEqual({ ok: 1 });
    expect(urls).toHaveLength(3);
    expect(waits).toEqual([5000, 200]); // Retry-After 60 s capped at 5 s; then 100·2¹
  });

  it("does not retry other 4xx, and never shows the query string or the key", async () => {
    const { impl, urls } = fakeFetch(json({ error: `bad key ${KEY}` }, 403));
    const err = await fetchJson<never>(`https://api.openalex.org/works?api_key=${KEY}`, { fetchImpl: impl, redact: [KEY], ...noSleep }).catch((e: HttpError) => e);
    expect(err).toBeInstanceOf(HttpError);
    expect(err.status).toBe(403);
    expect(urls).toHaveLength(1);
    expect(err.message).toContain("api.openalex.org/works: HTTP 403");
    expect(err.message).not.toContain(KEY);
    expect(err.message).not.toContain("api_key");
  });

  it("gives up after the retries on network errors", async () => {
    const { impl, urls } = fakeFetch(new TypeError("fetch failed"));
    const err = await fetchJson("https://x.org/a", { fetchImpl: impl, retries: 2, ...noSleep }).catch((e) => e);
    expect(err).toMatchObject({ status: 0 });
    expect(urls).toHaveLength(3);
  });

  it("safeWhere drops the query string and survives garbage", () => {
    expect(safeWhere("https://api.openalex.org/works?api_key=x")).toBe("api.openalex.org/works");
    expect(safeWhere("not a url")).toBe("request");
  });
});

/** A realistic OpenAlex work (shape as returned with `select`). */
function work(over: Partial<OpenAlexWork> = {}): OpenAlexWork {
  return {
    id: "https://openalex.org/W123",
    doi: "https://doi.org/10.1016/J.LANDURBPLAN.2021.104217",
    display_name: "Street view imagery in urban analytics and GIS: A review",
    publication_year: 2021,
    publication_date: "2021-11-01",
    type: "article",
    cited_by_count: 512,
    is_retracted: false,
    open_access: { is_oa: true, oa_url: "https://example.org/landing" },
    best_oa_location: { pdf_url: "https://example.org/paper.pdf", landing_page_url: null },
    primary_location: { source: { display_name: "Landscape and Urban Planning", type: "journal", issn_l: "0169-2046", issn: ["0169-2046", "1872-6062"] } },
    authorships: [{ author: { display_name: "Filip Biljecki" } }, { author: null }, { author: { display_name: "Koichi Ito" } }],
    abstract_inverted_index: { "Street": [0], "view": [1], "imagery": [2, 5], "is": [3], "useful": [4] },
    ...over,
  };
}

describe("OpenAlex mapping", () => {
  it("rebuilds abstracts from the inverted index", () => {
    expect(abstractFromIndex({ b: [1], a: [0], c: [3] })).toBe("a b c");
    expect(abstractFromIndex(null)).toBeNull();
    expect(abstractFromIndex({})).toBeNull();
  });

  it("maps a work to a Candidate", () => {
    expect(workToCandidate(work())).toEqual({
      source: "openalex", sourceId: "W123", doi: "10.1016/j.landurbplan.2021.104217",
      title: "Street view imagery in urban analytics and GIS: A review", abstract: "Street view imagery is useful imagery",
      year: 2021, publicationDate: "2021-11-01", venue: "Landscape and Urban Planning", venueType: "journal",
      issns: ["0169-2046", "1872-6062"], type: "article", citedBy: 512, isRetracted: false, suspectHijacked: false, isOa: true,
      oaUrl: "https://example.org/paper.pdf", authors: ["Filip Biljecki", "Koichi Ito"],
    });
  });

  it("flags suspected hijacked journals", () => {
    const w = work();
    w.primary_location!.source!.is_suspected_hijacked = true;
    expect(workToCandidate(w).suspectHijacked).toBe(true);
  });

  it("handles missing source, DOI, abstract and OA", () => {
    const c = workToCandidate(work({ doi: null, primary_location: null, abstract_inverted_index: null, open_access: null, best_oa_location: null, cited_by_count: null, authorships: null }));
    expect(c).toMatchObject({ doi: null, venue: null, issns: [], abstract: null, isOa: false, oaUrl: null, citedBy: 0, authors: [] });
  });

  it("builds a filter URL with commas removed from the query and the date range", () => {
    expect(filterSafe('("street view", SVI) AND hedonic | price')).toBe('("street view" SVI) AND hedonic price');
    const url = new URL(worksUrl('"street view" AND price', { fromYear: 2015, toYear: 2026, maxResults: 50 }, "*", KEY, 50));
    // Default field: title, abstract and indexed full text (finds papers whose abstract OpenAlex lacks).
    expect(url.searchParams.get("filter")).toBe('default.search:"street view" AND price,from_publication_date:2015-01-01,to_publication_date:2026-12-31');
    const narrow = new URL(worksUrl("x", { fromYear: 2015, toYear: 2026, maxResults: 50 }, "*", KEY, 50, "title_and_abstract"));
    expect(narrow.searchParams.get("filter")).toMatch(/^title_and_abstract\.search:x,/);
    expect(url.searchParams.get("per_page")).toBe("50");
    expect(url.searchParams.get("cursor")).toBe("*");
    expect(url.searchParams.get("select")).toContain("abstract_inverted_index");
  });
});

describe("createOpenAlexSource", () => {
  it("follows the cursor until maxResults, dropping retracted and untitled works", async () => {
    const page1 = { meta: { next_cursor: "c2" }, results: [work(), work({ id: "W2", is_retracted: true }), work({ id: "W3", display_name: "" })] };
    const page2 = { meta: { next_cursor: "c3" }, results: [work({ id: "https://openalex.org/W4" }), work({ id: "https://openalex.org/W5" })] };
    const { impl, urls } = fakeFetch(json(page1), json(page2));
    const out = await createOpenAlexSource(KEY, { fetchImpl: impl, ...noSleep }).search("svi", { fromYear: 2020, toYear: 2026, maxResults: 2 });
    expect(out.map((c) => c.sourceId)).toEqual(["W123", "W4"]);
    expect(urls).toHaveLength(2);
    expect(new URL(urls[1]).searchParams.get("cursor")).toBe("c2");
  });

  it("stops when a page is empty or there is no next cursor", async () => {
    const { impl, urls } = fakeFetch(json({ meta: { next_cursor: "c2" }, results: [] }));
    expect(await createOpenAlexSource(KEY, { fetchImpl: impl }).search("x", { fromYear: 2020, toYear: 2026, maxResults: 100 })).toEqual([]);
    expect(urls).toHaveLength(1);
  });

  it("reads the daily budget from /rate-limit", async () => {
    const { impl, urls } = fakeFetch(json({ rate_limit: { daily_budget_usd: 1, daily_remaining_usd: 0.97, resets_at: "2026-12-25T00:00:00Z" } }));
    expect(await openAlexBudget(KEY, { fetchImpl: impl })).toEqual({ dailyBudgetUsd: 1, dailyRemainingUsd: 0.97, resetsAt: "2026-12-25T00:00:00Z" });
    expect(urls[0]).toContain("/rate-limit?api_key=");
  });
});
