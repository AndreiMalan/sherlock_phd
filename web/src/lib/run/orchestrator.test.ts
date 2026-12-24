import { describe, it, expect, beforeEach } from "vitest";
import { BudgetExceededError } from "@/lib/agents/errors";
import { fixtureAnswer, sampleReaderAnswer } from "@/lib/agents/test-answers";
import type { AgentRunner, StructuredCall } from "@/lib/agents/runner";
import { createDb, type Db } from "@/lib/db/client";
import { journals, runs } from "@/lib/db/schema";
import { eq } from "drizzle-orm";
import { setVote } from "@/lib/feedback/store";
import { saveBaseProfile } from "@/lib/profile/store";
import type { ThemeProfile } from "@/lib/profile/schema";
import type { Candidate, Source, SourceId } from "@/lib/sources/types";
import { advanceRun, createRun, estimateRun, requestStop, RunInputError, type RunInput } from "./orchestrator";
import { getRun, recentRuns, runPaperList } from "./store";

const profile: ThemeProfile = {
  theme: "urbanism", summary: "Street view and housing.",
  keywordGroups: [
    { concept: "Street view", importance: "core", terms: ["street view imagery"] },
    { concept: "Housing", importance: "core", terms: ["housing prices"] },
  ],
  methods: [], datasets: [], exclusions: [], ownGaps: [],
  seedPapers: [{ title: "My own street view imagery paper on housing prices", year: 2024, doi: "10.9/own", own: true }],
};

/** A journal-article candidate; `i` makes it unique. */
function cand(i: number, over: Partial<Candidate> = {}): Candidate {
  return {
    source: "openalex", sourceId: `W${i}`, doi: `10.1/${i}`, title: `Street view imagery study number ${i} of housing prices`,
    abstract: i % 2 ? "street view imagery and housing prices" : "street view imagery", year: 2020 + (i % 6),
    publicationDate: null, venue: "Cities", venueType: "journal", issns: i % 3 ? ["0264-2751"] : [], type: "article",
    citedBy: i * 3, isRetracted: false, suspectHijacked: false, isOa: false, oaUrl: null, authors: [], ...over,
  };
}

/** 25 good papers plus one of each kind that is set aside. */
const corpus = (): Candidate[] => [
  ...Array.from({ length: 25 }, (_, i) => cand(i)),
  cand(100, { isRetracted: true }),
  cand(101, { suspectHijacked: true }),
  cand(102, { type: "preprint", venueType: "repository" }),
  cand(104, { type: "conference-paper", venueType: "conference", title: "A conference paper number 4 on street view imagery and housing prices" }),
  cand(103, { doi: "10.9/own", title: "My own street view imagery paper on housing prices" }),
];

/** A fake source that counts its calls; `fail` makes it throw. */
function source(id: SourceId, results: () => Candidate[], fail = false): Source & { calls: number } {
  const s = {
    id, calls: 0,
    async search() {
      s.calls++;
      if (fail) throw new Error(`${id} down`);
      return results().map((c) => ({ ...c, source: id }));
    },
  };
  return s;
}

/**
 * A Screener stand-in: rates "number N" as N (capped at 45); `calls` counts Screener calls and
 * `reads` Reader calls (answered with the sample analysis). `hook` runs before each Screener call.
 */
function runner(hook?: (n: number) => void): AgentRunner & { calls: number; reads: number } {
  const r = {
    mode: "live" as const, calls: 0, reads: 0,
    async run<T>(call: StructuredCall<T>): Promise<T> {
      if (!["screener", "reader"].includes(call.agent)) return fixtureAnswer<T>(call.agent);
      if (call.agent === "reader") {
        r.reads++;
        return sampleReaderAnswer() as T;
      }
      r.calls++;
      hook?.(r.calls);
      const titles = [...call.user.matchAll(/<title>(.*?)<\/title>/g)].map((m) => m[1]);
      return { ratings: titles.map((t, k) => ({ ref: `P${k + 1}`, relevance: Math.min(45, Number(/number (\d+)/.exec(t)?.[1] ?? 0)), reason: `about ${t}` })) } as T;
    },
  };
  return r;
}

const input: RunInput = { themes: ["urbanism"], fromYear: 2020, toYear: 2026, topN: 10 };
const now = () => new Date("2026-12-24T12:00:00Z");
let db: Db;

beforeEach(async () => {
  db = await createDb();
  await saveBaseProfile(db, profile, "fixture");
  await db.insert(journals).values({ name: "CITIES", issn: "0264-2751", aisQuartile: "Q1", aisRank: "5/80", ais: 1.2, fsegaCategory: "Connex" });
});

describe("a full run", () => {
  it("searches, merges sources, sets aside what should not rank, screens in batches and ranks", async () => {
    const oa = source("openalex", corpus);
    const s2 = source("semanticscholar", () => corpus().slice(0, 5));
    const id = await createRun(db, input, { sources: [oa, s2], inactive: [], now });
    const r = runner();
    expect(await advanceRun(db, id, { runner: r, sources: [oa, s2], now })).toBe("done");

    expect(oa.calls).toBe(1); // two core groups → one query
    expect(s2.calls).toBe(1);
    expect(r.calls).toBe(2); // 26 candidates (one a conference paper) → batches of 20 + 6

    const run = (await getRun(db, id))!;
    expect(run).toMatchObject({ status: "done", step: "done", message: null });
    expect(run.stats).toMatchObject({
      queries: 1, failedQueries: 0, found: 30, candidates: 26, overLimit: 0, unrated: 0,
      setAside: { retracted: 1, "suspected hijacked journal": 1, "preprint or other non-journal item": 1, "already in your collection": 1 },
    });

    const ranked = await runPaperList(db, id);
    expect(ranked).toHaveLength(26);
    expect(ranked.map((p) => p.rank)).toEqual(Array.from({ length: 26 }, (_, i) => i + 1));
    expect(ranked.some((p) => p.paper.type === "conference-paper")).toBe(true);
    // Paper 23 (relevance 23, 2025) beats paper 24 (relevance 24, but 2020) on recency.
    expect(ranked[0].paper.title).toMatch(/number 23 /);
    expect(ranked[0].score).toMatchObject({ relevance: 23, recency: 12.5 });
    expect(ranked.every((p, i) => i === 0 || ranked[i - 1].total! >= p.total!)).toBe(true);
    const withJournal = ranked.find((p) => p.paper.issns.length)!;
    expect(withJournal.journal).toMatchObject({ bestAisQuartile: "Q1" });
    expect(ranked.find((p) => !p.paper.issns.length)!.journal).toBeNull();
    expect((await runPaperList(db, id, { setAside: true })).map((p) => p.setAsideReason).sort()).toEqual(
      ["already in your collection", "preprint or other non-journal item", "retracted", "suspected hijacked journal"],
    );
  });

  it("estimates the cost before running and refuses bad input", async () => {
    const est = await estimateRun(db, input, 1);
    expect(est.queries).toBe(1);
    expect(est.openAlexUsd).toBeCloseTo(0.001, 6);
    expect(est.screenUsd).toBeGreaterThan(0);
    expect(est.screenUsd).toBeLessThan(0.5);
    expect(est.readUsd).toBeGreaterThan(est.screenUsd); // Opus reading the top 10 dominates
    expect(est.readUsd).toBeLessThan(4);
    expect(est.ideasUsd).toBeGreaterThan(0); // synthesis + ideas + up to 3 contrarian rounds
    expect(est.ideasUsd).toBeLessThan(3);
    expect(est.claudeUsd).toBeCloseTo(est.screenUsd + est.readUsd + est.ideasUsd, 10);

    const oa = source("openalex", corpus);
    const deps = { sources: [oa], inactive: [], now };
    await expect(createRun(db, { ...input, themes: ["orchestration"] }, deps)).rejects.toThrow(/no research profile/);
    await expect(createRun(db, { ...input, fromYear: 2027, toYear: 2020 }, deps)).rejects.toBeInstanceOf(RunInputError);
    await expect(createRun(db, { ...input, themes: [] }, deps)).rejects.toThrow(/at least one theme/);
    await expect(createRun(db, input, { sources: [], inactive: [], now })).rejects.toThrow(/OPENALEX_API_KEY/);
  });
});

describe("stop, pause and resume", () => {
  it("stops between Screener batches and resumes without repeating searches or rated batches", async () => {
    const oa = source("openalex", corpus);
    const id = await createRun(db, input, { sources: [oa], inactive: [], now });
    const r = runner((n) => { if (n === 1) void requestStop(db, id); });
    expect(await advanceRun(db, id, { runner: r, sources: [oa], now })).toBe("stopped");
    let run = (await getRun(db, id))!;
    expect(run).toMatchObject({ status: "stopped", step: "screen", progress: { done: 20, total: 26 } });
    expect(run.message).toMatch(/Resume/);

    expect(await advanceRun(db, id, { runner: r, sources: [oa], now })).toBe("done");
    expect(oa.calls).toBe(1);
    expect(r.calls).toBe(2);
    run = (await getRun(db, id))!;
    expect(run.status).toBe("done");
  });

  it("pauses when the budget is reached, with the reason, and resumes later", async () => {
    const oa = source("openalex", corpus);
    const id = await createRun(db, input, { sources: [oa], inactive: [], now });
    const err = new BudgetExceededError("screener", { allowed: false, reason: "run_cap", spentUsd: 5, limitUsd: 5 } as never, 0.01);
    const broke = runner((n) => { if (n === 2) throw err; });
    expect(await advanceRun(db, id, { runner: broke, sources: [oa], now })).toBe("paused");
    expect((await getRun(db, id))!.message).toMatch(/per-run cap/);
    const ok = runner();
    expect(await advanceRun(db, id, { runner: ok, sources: [oa], now })).toBe("done");
    expect(ok.calls).toBe(1); // only the batch that was blocked
  });

  it("keeps going when one source fails, and pauses when all do", async () => {
    const oa = source("openalex", corpus);
    const down = source("semanticscholar", corpus, true);
    const id = await createRun(db, input, { sources: [oa, down], inactive: [], now });
    expect(await advanceRun(db, id, { runner: runner(), sources: [oa, down], now })).toBe("done");
    expect((await getRun(db, id))!.stats.failedQueries).toBe(1);

    const dead = source("openalex", corpus, true);
    const id2 = await createRun(db, input, { sources: [dead], inactive: [], now });
    expect(await advanceRun(db, id2, { runner: runner(), sources: [dead], now })).toBe("paused");
    expect((await getRun(db, id2))!.message).toMatch(/Every search failed \(openalex down\)/);
  });

  it("lets only one worker run a run, and takes over a dead one", async () => {
    const oa = source("openalex", corpus);
    const id = await createRun(db, input, { sources: [oa], inactive: [], now });
    await db.update(runs).set({ status: "running", heartbeatAt: now() }).where(eq(runs.id, id));
    expect(await advanceRun(db, id, { runner: runner(), sources: [oa], now })).toBe("running");
    expect(oa.calls).toBe(0);
    await expect(createRun(db, input, { sources: [oa], inactive: [], now })).rejects.toThrow(/already in progress/);

    const later = () => new Date(now().getTime() + 10 * 60_000);
    expect(await advanceRun(db, id, { runner: runner(), sources: [oa], now: later })).toBe("done");
    expect(await advanceRun(db, id, { runner: runner(), sources: [oa], now: later })).toBe("done"); // nothing left
    expect(oa.calls).toBe(1);
  });
});

describe("feedback in the Screener prompt", () => {
  it("shows the user's liked and disliked papers to the Screener", async () => {
    await setVote(db, "urbanism", { doi: "10.5/x", title: "A paper I loved", abstract: null }, 1);
    const oa = source("openalex", () => corpus().slice(0, 2));
    const id = await createRun(db, input, { sources: [oa], inactive: [], now });
    let system = "";
    const r: AgentRunner = {
      mode: "live",
      async run<T>(call: StructuredCall<T>) {
        if (call.agent !== "screener") return (call.agent === "reader" ? sampleReaderAnswer() : fixtureAnswer(call.agent)) as T;
        system = call.system;
        return { ratings: [] } as T;
      },
    };
    expect(await advanceRun(db, id, { runner: r, sources: [oa], now })).toBe("done");
    expect(system).toContain("A paper I loved");
    expect((await getRun(db, id))!.stats.unrated).toBe(2); // the answer rated nothing
    expect((await recentRuns(db, 5)).map((x) => x.id)).toEqual([id]);
  });
});
