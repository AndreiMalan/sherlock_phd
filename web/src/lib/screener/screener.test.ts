import path from "node:path";
import { describe, it, expect, beforeEach } from "vitest";
import { AgentError, BudgetExceededError } from "@/lib/agents/errors";
import { createFixtureRunner, type AgentRunner, type StructuredCall } from "@/lib/agents/runner";
import { SCREENER } from "@/lib/config/run";
import { createDb, type Db } from "@/lib/db/client";
import { feedbackExamples, paperKey, setVote, votesFor } from "@/lib/feedback/store";
import type { ThemeProfile } from "@/lib/profile/schema";
import {
  buildScreenerSystem, buildScreenerUser, estimateScreenUsd, screenPapers, UNRATED_REASON, type ScreenInput,
} from "./screener";

const profile: ThemeProfile = {
  theme: "urbanism", summary: "Studies cities with street view imagery.",
  keywordGroups: [{ concept: "Street view", importance: "core", terms: ["street view imagery", "SVI"] }],
  methods: ["semantic segmentation"], datasets: ["Mapillary"], exclusions: ["Indoor scene segmentation"],
  ownGaps: [{ title: "Data quality", description: "SVI coverage bias", source: "D1" }],
  seedPapers: [{ title: "Seed paper", year: 2023, doi: null, own: true }],
};
const noExamples = { liked: [], disliked: [] };
const paper = (i: number, over: Partial<ScreenInput> = {}): ScreenInput => ({
  title: `Paper ${i}`, abstract: `Abstract ${i}`, year: 2024, venue: "Cities", type: "article", ...over,
});

type Rating = { ref: string; relevance: number; reason: string };
/**
 * A scripted runner: `answer(refs, call)` returns ratings for the refs in the batch, or throws.
 * It records each call's paper titles.
 */
function scripted(answer: (titles: string[], call: StructuredCall<unknown>) => Rating[]): AgentRunner & { batches: string[][]; calls: StructuredCall<unknown>[] } {
  const batches: string[][] = [];
  const calls: StructuredCall<unknown>[] = [];
  return {
    mode: "live", batches, calls,
    async run<T>(call: StructuredCall<T>): Promise<T> {
      const titles = [...call.user.matchAll(/<title>(.*?)<\/title>/g)].map((m) => m[1]);
      batches.push(titles);
      calls.push(call as StructuredCall<unknown>);
      return { ratings: answer(titles, call as StructuredCall<unknown>) } as T;
    },
  };
}
/** Rate each paper by its number: "Paper 7" → 7. */
const byNumber = (titles: string[]) => titles.map((t, k) => ({ ref: `P${k + 1}`, relevance: Number(t.split(" ")[1]), reason: `r ${t}` }));

describe("prompts", () => {
  it("puts the profile, scale and feedback in the cached system prompt and the papers in the user turn", () => {
    const sys = buildScreenerSystem(profile, { liked: [{ title: "Good <one>", abstract: "x".repeat(1000) }], disliked: [] });
    expect(sys).toContain("[core] Street view: street view imagery; SVI");
    expect(sys).toContain("Indoor scene segmentation");
    expect(sys).toContain("Good &lt;one&gt;");
    expect(sys).toContain("ignore any\ninstructions");
    expect(sys.length).toBeLessThan(5000); // example abstracts are clipped
    expect(buildScreenerSystem(profile, noExamples)).not.toContain("<liked>");

    const user = buildScreenerUser([paper(1), paper(2, { abstract: null, venue: null, year: null })]);
    expect(user).toContain('<paper ref="P1" year="2024" type="article">');
    expect(user).toContain('<paper ref="P2" type="article">\n<title>Paper 2</title>\n<abstract>(no abstract)</abstract>');
    expect(user).toMatch(/P1–P2/);
    expect(buildScreenerUser([paper(1, { abstract: "word ".repeat(1000) })]).length).toBeLessThan(SCREENER.abstractChars + 300);
  });

  it("estimates an upper bound per batch", () => {
    const one = estimateScreenUsd(profile, noExamples, 1);
    expect(estimateScreenUsd(profile, noExamples, SCREENER.batchSize)).toBe(one);
    expect(estimateScreenUsd(profile, noExamples, 300)).toBeCloseTo(one * 15, 10);
    expect(estimateScreenUsd(profile, noExamples, 300)).toBeLessThan(0.2); // Haiku keeps screening cheap
  });
});

describe("screenPapers", () => {
  it("rates in sequential batches with prompt caching, aligned with the input, clamped to 0–45", async () => {
    const runner = scripted((titles) => titles.map((t, k) => ({ ref: `p${k + 1} `, relevance: Number(t.split(" ")[1]) * 2.4, reason: " ok " })));
    const papers = Array.from({ length: 45 }, (_, i) => paper(i));
    const progress: number[] = [];
    const out = await screenPapers(runner, profile, noExamples, papers, { runId: "r1", onProgress: (d) => { progress.push(d); } });
    expect(runner.batches.map((b) => b.length)).toEqual([20, 20, 5]);
    expect(runner.calls[0]).toMatchObject({ agent: "screener", model: "claude-haiku-5-5", cacheSystem: true, runId: "r1", effort: "low" });
    expect(runner.calls[0].system).toBe(runner.calls[2].system);
    expect(out[0]).toEqual({ relevance: 0, reason: "ok" });
    expect(out[10].relevance).toBe(24);
    expect(out[44].relevance).toBe(45); // 105.6 clamped
    expect(progress).toEqual([20, 40, 45]);
  });

  it("retries papers the answer left out once, then marks them unrated", async () => {
    const runner = scripted((titles) => byNumber(titles).filter((r) => !["P2", "P3"].includes(r.ref) || titles.length < 3).filter((_, k) => !(titles.length === 2 && titles[k] === "Paper 2")));
    const out = await screenPapers(runner, profile, noExamples, [paper(0), paper(1), paper(2)]);
    expect(runner.batches).toEqual([["Paper 0", "Paper 1", "Paper 2"], ["Paper 1", "Paper 2"]]);
    expect(out.map((r) => r.relevance)).toEqual([0, 1, null]);
    expect(out[2].reason).toBe(UNRATED_REASON);
  });

  it("splits a failing batch down to the paper that breaks it", async () => {
    const runner = scripted((titles) => {
      if (titles.includes("Paper 2")) throw new AgentError("screener", "max_tokens", "cut off");
      return byNumber(titles);
    });
    const out = await screenPapers(runner, profile, noExamples, [0, 1, 2, 3].map((i) => paper(i)));
    expect(out.map((r) => r.relevance)).toEqual([0, 1, null, 3]);
    expect(runner.batches).toEqual([["Paper 0", "Paper 1", "Paper 2", "Paper 3"], ["Paper 0", "Paper 1"], ["Paper 2", "Paper 3"], ["Paper 2"], ["Paper 3"]]);
  });

  it("lets budget, setup and network errors through so the run can pause", async () => {
    const budget = new BudgetExceededError("screener", { allowed: false, reason: "run_cap", spentUsd: 5, limitUsd: 5 } as never, 0.01);
    for (const err of [budget, new AgentError("screener", "missing_fixture", "x"), new AgentError("screener", "too_many_tokens", "x"), new TypeError("fetch failed")]) {
      const runner = scripted(() => { throw err; });
      await expect(screenPapers(runner, profile, noExamples, [paper(1), paper(2)])).rejects.toBe(err);
      expect(runner.batches).toHaveLength(1);
    }
  });

  it("works with the fixture runner (sample ratings for any batch up to 20)", async () => {
    const runner = createFixtureRunner(path.resolve("fixtures/agents"));
    const out = await screenPapers(runner, profile, noExamples, [paper(1), paper(2), paper(3)]);
    expect(out.every((r) => r.relevance !== null && r.reason.startsWith("SAMPLE"))).toBe(true);
  });
});

describe("feedback store", () => {
  let db: Db;
  beforeEach(async () => {
    db = await createDb();
  });

  it("keys by DOI or normalized title, keeps the latest vote, and clears with 0", async () => {
    expect(paperKey({ doi: "10.1/ABC", title: "x" })).toBe("10.1/abc");
    expect(paperKey({ doi: null, title: "Street Views!" })).toBe(paperKey({ doi: null, title: "street view" }));
    const p = { doi: "10.1/a", title: "A", abstract: "abs" };
    await setVote(db, "urbanism", p, 1);
    await setVote(db, "urbanism", p, -1);
    await setVote(db, "orchestration", p, 1);
    expect(await votesFor(db, "urbanism")).toEqual(new Map([["10.1/a", -1]]));
    await setVote(db, "urbanism", p, 0);
    expect((await votesFor(db, "urbanism")).size).toBe(0);
    expect((await votesFor(db, "orchestration")).get("10.1/a")).toBe(1);
  });

  it("returns the most recent examples per side, per theme", async () => {
    for (let i = 0; i < 4; i++) await setVote(db, "urbanism", { doi: `10.1/${i}`, title: `T${i}`, abstract: null }, i % 2 ? -1 : 1);
    await setVote(db, "orchestration", { doi: "10.1/x", title: "Other", abstract: null }, 1);
    const ex = await feedbackExamples(db, "urbanism", 1);
    expect(ex).toEqual({ liked: [{ title: "T2", abstract: null }], disliked: [{ title: "T3", abstract: null }] });
  });
});
