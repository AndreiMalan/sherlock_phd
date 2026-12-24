import path from "node:path";
import { describe, it, expect, beforeEach } from "vitest";
import { BudgetExceededError } from "@/lib/agents/errors";
import type { AgentRunner, StructuredCall } from "@/lib/agents/runner";
import { createFixtureRunner } from "@/lib/agents/runner";
import { RADAR, RADAR_FEEDS } from "@/lib/config/radar";
import { createDb, type Db } from "@/lib/db/client";
import { runs } from "@/lib/db/schema";
import type { GapCluster } from "@/lib/ideas/gap-schema";
import { saveGaps } from "@/lib/ideas/store";
import type { ThemeProfile } from "@/lib/profile/schema";
import { buildRadarUser, estimateRadarUsd, resolveVerdicts, type GapRef } from "./agent";
import { arxivTerms, feedUrl, fetchFeeds, type FeedItem } from "./feeds";
import { inWindow, prefilterRadar } from "./prefilter";
import { fixtureFeedLoader, refreshRadar, sourceName, FIXTURE_RADAR_FILE } from "./refresh";
import { radarScore } from "./score";
import { knownUrls, latestGapRefs, listRadar, radarCountSince } from "./store";

const NOW = new Date("2026-12-24T12:00:00Z");
const DAY = 86_400_000;

const orchestration: ThemeProfile = {
  theme: "orchestration", summary: "Multi-agent orchestration with contrarian agents.",
  keywordGroups: [
    { concept: "Critics", importance: "related", terms: ["critic agent"] },
    { concept: "MAS", importance: "core", terms: ["multi-agent systems", "orchestrator \"worker\""] },
  ],
  methods: [], datasets: [], exclusions: [], ownGaps: [], seedPapers: [],
};

/** A feed item, `ageDays` old (null = undated). */
function item(url: string, title: string, ageDays: number | null, kind: FeedItem["kind"] = "lab", snippet = ""): FeedItem {
  return { url, title, snippet, source: "openai", kind, published: ageDays === null ? null : new Date(NOW.getTime() - ageDays * DAY) };
}

describe("feeds", () => {
  it("builds the arXiv query from core terms first, quotes stripped", () => {
    expect(arxivTerms([orchestration], 2)).toEqual(["multi-agent systems", "orchestrator worker"]);
    const arxiv = RADAR_FEEDS.find((f) => f.format === "arxiv")!;
    const q = new URL(feedUrl(arxiv, [orchestration])).searchParams.get("search_query");
    expect(q).toBe('(cat:cs.MA OR cat:cs.AI OR cat:cs.SE) AND (all:"multi-agent systems" OR all:"orchestrator worker" OR all:"critic agent")');
    expect(new URL(feedUrl(arxiv, [])).searchParams.get("search_query")).toBe("cat:cs.MA OR cat:cs.AI OR cat:cs.SE");
    const urban: ThemeProfile = { ...orchestration, theme: "urbanism", keywordGroups: [{ concept: "SV", importance: "core", terms: ["street view", "SVI", "Mapillary"] }] };
    expect(arxivTerms([urban, orchestration], 4)).toEqual(["street view", "multi-agent systems", "SVI", "orchestrator worker"]);
  });

  it("reads every feed, naming the ones that fail or parse to nothing", async () => {
    const feeds = [
      { id: "a", name: "Feed A", kind: "lab" as const, format: "rss" as const, url: "https://a.example/rss" },
      { id: "b", name: "Feed B", kind: "lab" as const, format: "rss" as const, url: "https://b.example/rss" },
      { id: "c", name: "Feed C", kind: "spec" as const, format: "atom" as const, url: "https://c.example/atom" },
    ];
    const seenAgents: string[] = [];
    const fetchImpl = (async (url: string, init?: RequestInit) => {
      seenAgents.push(new Headers(init?.headers).get("User-Agent") ?? "");
      if (url.startsWith("https://a.")) return new Response("<rss><item><title>Agents</title><link>https://a.example/1</link></item></rss>");
      if (url.startsWith("https://b.")) return new Response("nope", { status: 404 });
      return new Response("<feed></feed>");
    }) as typeof fetch;
    const out = await fetchFeeds([], { fetchImpl, retries: 0 }, feeds);
    expect(out.items).toEqual([{ url: "https://a.example/1", title: "Agents", published: null, snippet: "", source: "a", kind: "lab" }]);
    expect(out.failed).toEqual(["Feed B"]);
    expect(out.empty).toEqual(["Feed C"]);
    expect(new Set(seenAgents)).toEqual(new Set(["Sherlock-research-assistant/0.1"]));
  });
});

describe("prefilter", () => {
  it("keeps new, recent, matching items; specs always; best match first", () => {
    const items = [
      item("https://x/1", "Critic agent study", 2),
      item("https://x/2", "Merch store", 1),
      item("https://x/3", "Multi-agent systems with a critic agent", 3),
      item("https://x/4", "Old multi-agent systems post", RADAR.windowDays + 1),
      item("https://x/5", "Known critic agent post", 1),
      item("https://x/1", "Critic agent study (duplicate)", 2),
      item("https://x/6", "2026-11-25", 4, "spec"),
      item("https://x/7", "Undated critic agent page", null),
    ];
    const { candidates, overLimit } = prefilterRadar(items, [orchestration], new Set(["https://x/5"]), NOW, 3);
    // x/7 and x/1 match one term each; the undated page counts as seen now, so it is newer.
    expect(candidates.map((c) => c.url)).toEqual(["https://x/6", "https://x/3", "https://x/7"]);
    expect(overLimit).toBe(1);
    expect(inWindow(null, NOW)).toBe(true);
  });
});

describe("agent refs and score", () => {
  const gaps: GapRef[] = [{ ref: "C1", gapId: 7, theme: "orchestration", title: "Critics untested" }];

  it("drops unknown item and gap refs and keeps the first verdict per item", () => {
    const out = resolveVerdicts({ items: [
      { ref: "r1", relevance: 8, summary: "S", whyItMatters: "W", theme: "orchestration", gapRefs: ["c1", "C9", "C1"] },
      { ref: "R1", relevance: 1, summary: "dup", whyItMatters: "", theme: null, gapRefs: [] },
      { ref: "R5", relevance: 5, summary: "out of range", whyItMatters: "", theme: null, gapRefs: [] },
      { ref: "X", relevance: 5, summary: "bad", whyItMatters: "", theme: null, gapRefs: [] },
    ] }, 2, gaps);
    expect([...out.keys()]).toEqual([0]);
    expect(out.get(0)).toEqual({ relevance: 8, summary: "S", whyItMatters: "W", theme: "orchestration", gaps: [{ gapId: 7, title: "Critics untested" }] });
  });

  it("sends refs and capped snippets, never URLs", () => {
    const user = buildRadarUser([{ ...item("https://secret.example/a", "T <b>", null, "lab", "x".repeat(2000)), termHits: 1 }], sourceName);
    expect(user).toContain('ref="R1"');
    expect(user).toContain('source="OpenAI News"');
    expect(user).toContain('date="unknown"');
    expect(user).not.toContain("secret.example");
    expect(user).toContain("x".repeat(RADAR.snippetChars));
    expect(user).not.toContain("x".repeat(RADAR.snippetChars + 1));
    expect(estimateRadarUsd(0)).toBe(0);
    expect(estimateRadarUsd()).toBeGreaterThan(estimateRadarUsd(1));
    expect(estimateRadarUsd()).toBeLessThan(0.5);
  });

  it("scores relevance 50, recency 30 linear over the window, authority by kind", () => {
    expect(radarScore(10, NOW, "spec", NOW)).toEqual({ total: 100, relevance: 50, recency: 30, authority: 20 });
    expect(radarScore(5, new Date(NOW.getTime() - (RADAR.windowDays / 2) * DAY), "lab", NOW)).toEqual({ total: 58, relevance: 25, recency: 15, authority: 18 });
    expect(radarScore(14, new Date(NOW.getTime() - 99 * DAY), "preprint", NOW)).toEqual({ total: 60, relevance: 50, recency: 0, authority: 10 });
  });
});

describe("refreshRadar (fixture)", () => {
  let db: Db;
  const fixtureRunner = createFixtureRunner(path.resolve(process.cwd(), "fixtures/agents"));
  const loader = fixtureFeedLoader(path.resolve(process.cwd(), FIXTURE_RADAR_FILE), () => NOW);
  const cluster: GapCluster = { title: "Critics untested", description: "D", status: "open", statusReason: "R", ownGap: null, evidence: [], paperCount: 0, papersSeen: 5, droppedQuotes: 0 };

  beforeEach(async () => {
    db = await createDb();
    await db.insert(runs).values({ id: "r1", themes: ["orchestration"], fromYear: 2025, toYear: 2026, topN: 5, status: "done", step: "done", profiles: [], estimateUsd: 0 });
    await saveGaps(db, "r1", "orchestration", [cluster]);
  });

  it("analyses new matching items once, links gaps, and lists them by score", async () => {
    expect(await latestGapRefs(db)).toEqual([{ ref: "C1", gapId: expect.any(Number), theme: "orchestration", title: "Critics untested" }]);
    const stats = await refreshRadar(db, fixtureRunner, loader, { profiles: [orchestration], now: NOW });
    expect(stats).toEqual({ radarFetched: 5, radarAdded: 3, radarWaiting: 0, radarFeedsDown: [] });
    const list = await listRadar(db, { now: NOW });
    expect(list.map((e) => [e.kind, e.score.total])).toEqual([["spec", 87], ["lab", 83], ["preprint", 80]]);
    const preprint = list.find((e) => e.kind === "preprint")!;
    expect(preprint.title).toMatch(/Critic agents/);
    expect(preprint.analysis.gaps).toEqual([{ gapId: expect.any(Number), title: "Critics untested" }]); // C99 dropped
    expect(list.find((e) => e.kind === "lab")!.publishedAt).toBeNull();
    expect(await listRadar(db, { now: NOW, kinds: ["preprint"] })).toHaveLength(1);
    expect(await radarCountSince(db, new Date(NOW.getTime() - DAY))).toBe(3);
    expect((await knownUrls(db, ["http://arxiv.org/abs/2612.01234v1", "https://no"])).size).toBe(1);

    // Second refresh: everything is known, so no agent call at all.
    const calls: string[] = [];
    const spy: AgentRunner = { mode: "fixture", run: async <T,>(c: StructuredCall<T>) => { calls.push(c.agent); return fixtureRunner.run(c); } };
    expect((await refreshRadar(db, spy, loader, { profiles: [orchestration], now: NOW })).radarAdded).toBe(0);
    expect(calls).toEqual([]);

    // Items age out of the window.
    expect(await listRadar(db, { now: new Date(NOW.getTime() + (RADAR.windowDays + 6) * DAY) })).toEqual([]);
  });

  it("stores nothing when the budget stops the call", async () => {
    const broke: AgentRunner = { mode: "live", run: async () => { throw new BudgetExceededError("radar", { allowed: false, reason: "run_cap", spentUsd: 5, limitUsd: 5 }, 0.2); } };
    await expect(refreshRadar(db, broke, loader, { profiles: [orchestration], now: NOW })).rejects.toBeInstanceOf(BudgetExceededError);
    expect(await listRadar(db, { now: NOW })).toEqual([]);
  });
});
