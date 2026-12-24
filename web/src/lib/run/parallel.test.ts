import { describe, it, expect, beforeEach } from "vitest";
import { BudgetExceededError } from "@/lib/agents/errors";
import { fixtureAnswer, sampleReaderAnswer } from "@/lib/agents/test-answers";
import type { AgentRunner, StructuredCall } from "@/lib/agents/runner";
import { SCREENER } from "@/lib/config/run";
import { createDb, type Db } from "@/lib/db/client";
import { runPapers } from "@/lib/db/schema";
import { and, eq } from "drizzle-orm";
import { saveBaseProfile } from "@/lib/profile/store";
import type { ThemeProfile } from "@/lib/profile/schema";
import type { Candidate, Source } from "@/lib/sources/types";
import { advanceRun, createRun } from "./orchestrator";
import { chunks, settleAll } from "./parallel";

describe("settleAll and chunks", () => {
  it("waits for every task, keeps their results, then throws the first error", async () => {
    const done: number[] = [];
    const task = (n: number, fail = false) => async () => {
      await new Promise((r) => setTimeout(r, 5 * (3 - n)));
      if (fail) throw new Error(`task ${n}`);
      done.push(n);
      return n;
    };
    expect(await settleAll([task(0), task(1), task(2)])).toEqual([0, 1, 2]);
    done.length = 0;
    await expect(settleAll([task(0, true), task(1), task(2, true)])).rejects.toThrow("task 0");
    expect(done).toEqual([1]); // the task that succeeded still finished (its paid result is kept)
    expect(await settleAll([])).toEqual([]);
  });

  it("splits a list into chunks", () => {
    expect(chunks([1, 2, 3, 4, 5], 2)).toEqual([[1, 2], [3, 4], [5]]);
    expect(chunks([], 3)).toEqual([]);
    expect(chunks([1, 2], 0)).toEqual([[1], [2]]);
  });
});

const profile: ThemeProfile = {
  theme: "urbanism", summary: "Street view and housing.",
  keywordGroups: [{ concept: "Street view", importance: "core", terms: ["street view imagery"] }],
  methods: [], datasets: [], exclusions: [], ownGaps: [], seedPapers: [],
};
const cand = (i: number): Candidate => ({
  source: "openalex", sourceId: `W${i}`, doi: `10.1/${i}`, title: `Street view imagery paper number ${i}`, abstract: "street view imagery",
  year: 2025, publicationDate: null, venue: "Cities", venueType: "journal", issns: [], type: "article", citedBy: i,
  isRetracted: false, suspectHijacked: false, isOa: false, oaUrl: null, authors: [],
});
const PAPERS = SCREENER.batchSize * 3 + 5; // 1 batch, then a wave of 3 (the last one short)
const source: Source = { id: "openalex", search: async () => Array.from({ length: PAPERS }, (_, i) => cand(i)) };

/** A runner that tracks how many Screener calls are in flight; `failOn` = budget stop at that call. */
function tracking(failOn?: number) {
  const r = {
    mode: "live" as const, calls: 0, inFlight: 0, maxInFlight: 0, waves: [] as number[],
    async run<T>(call: StructuredCall<T>): Promise<T> {
      if (call.agent !== "screener") return (call.agent === "reader" ? sampleReaderAnswer() : fixtureAnswer(call.agent)) as T;
      const n = ++r.calls;
      r.inFlight++;
      r.maxInFlight = Math.max(r.maxInFlight, r.inFlight);
      r.waves.push(r.inFlight);
      await new Promise((res) => setTimeout(res, 10));
      r.inFlight--;
      if (n === failOn) throw new BudgetExceededError("screener", { allowed: false, reason: "run_cap", spentUsd: 5, limitUsd: 5 }, call.estimateUsd);
      const titles = [...call.user.matchAll(/<title>(.*?)<\/title>/g)].map((m) => m[1]);
      return { ratings: titles.map((_, k) => ({ ref: `P${k + 1}`, relevance: 50, reason: "r" })) } as T;
    },
  };
  return r satisfies AgentRunner;
}

describe("parallel screening", () => {
  let db: Db;
  beforeEach(async () => {
    db = await createDb();
    await saveBaseProfile(db, profile, "fixture");
  });
  const input = { themes: ["urbanism" as const], fromYear: 2020, toYear: 2026, topN: 3 };

  it("screens the first batch alone, then up to SCREENER.concurrency batches at once", async () => {
    const id = await createRun(db, input, { sources: [source], inactive: [] });
    const r = tracking();
    expect(await advanceRun(db, id, { runner: r, sources: [source] })).toBe("done");
    expect(r.calls).toBe(4);
    expect(r.waves[0]).toBe(1);
    expect(r.maxInFlight).toBe(SCREENER.concurrency);
    const unrated = await db.select().from(runPapers).where(and(eq(runPapers.runId, id), eq(runPapers.screened, false)));
    expect(unrated).toHaveLength(0);
  });

  it("keeps the batches that finished when one in the wave hits the budget, and resumes with the rest", async () => {
    const id = await createRun(db, input, { sources: [source], inactive: [] });
    expect(await advanceRun(db, id, { runner: tracking(3), sources: [source] })).toBe("paused");
    const rated = await db.select().from(runPapers).where(and(eq(runPapers.runId, id), eq(runPapers.screened, true)));
    expect(rated).toHaveLength(PAPERS - SCREENER.batchSize); // batches 1, 2 and 4 stored; batch 3 not
    const again = tracking();
    expect(await advanceRun(db, id, { runner: again, sources: [source] })).toBe("done");
    expect(again.calls).toBe(1);
  });
});
