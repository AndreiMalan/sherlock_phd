/** Online behaviour of runs: time slices, takeover limit, the poll/Cron push and the daily Cron. */
import { describe, it, expect, beforeEach } from "vitest";
import { eq } from "drizzle-orm";
import { fixtureAnswer, sampleReaderAnswer } from "@/lib/agents/test-answers";
import type { AgentRunner, StructuredCall } from "@/lib/agents/runner";
import { RUN_LIMITS } from "@/lib/config/run";
import { loadEnv } from "@/lib/config/env";
import { createDb, type Db } from "@/lib/db/client";
import { runs } from "@/lib/db/schema";
import { saveBaseProfile } from "@/lib/profile/store";
import type { ThemeProfile } from "@/lib/profile/schema";
import type { Candidate, Source } from "@/lib/sources/types";
import { cronAuthorized, cronTick } from "./cron";
import { advanceRun, createRun, needsPush, runToPush, RunInputError, type RunInput } from "./orchestrator";
import { getRun, runPaperList } from "./store";

const profile: ThemeProfile = {
  theme: "urbanism", summary: "Street view and housing.",
  keywordGroups: [{ concept: "Street view", importance: "core", terms: ["street view imagery"] }],
  methods: [], datasets: [], exclusions: [], ownGaps: [], seedPapers: [],
};

/** A journal-article candidate. */
function cand(i: number): Candidate {
  return {
    source: "openalex", sourceId: `W${i}`, doi: `10.1/${i}`, title: `Street view imagery study number ${i}`, abstract: "street view imagery",
    year: 2024, publicationDate: null, venue: "Cities", venueType: "journal", issns: [], type: "article", citedBy: i,
    isRetracted: false, suspectHijacked: false, isOa: false, oaUrl: null, authors: [],
  };
}

const oa: Source = { id: "openalex", search: async () => Array.from({ length: 45 }, (_, i) => cand(i)) };

/** A test clock that the fake runner moves forward by `stepMs` on every Claude call. */
function clock(startIso: string, stepMs: number) {
  let t = Date.parse(startIso);
  return { now: () => new Date(t), tick: () => (t += stepMs), set: (iso: string) => (t = Date.parse(iso)) };
}

/** Screener/Reader stand-in that advances the clock on each call. */
function runner(onCall: () => void): AgentRunner & { calls: number } {
  const r = {
    mode: "live" as const, calls: 0,
    async run<T>(call: StructuredCall<T>): Promise<T> {
      r.calls++;
      onCall();
      if (call.agent === "reader") return sampleReaderAnswer() as T;
      if (call.agent !== "screener") return fixtureAnswer<T>(call.agent);
      const titles = [...call.user.matchAll(/<title>(.*?)<\/title>/g)].map((m) => m[1]);
      return { ratings: titles.map((t, k) => ({ ref: `P${k + 1}`, relevance: Number(/number (\d+)/.exec(t)?.[1] ?? 0) % 40, reason: "x" })) } as T;
    },
  };
  return r;
}

const input: RunInput = { themes: ["urbanism"], fromYear: 2020, toYear: 2026, topN: 5 };
let db: Db;

beforeEach(async () => {
  db = await createDb();
  await saveBaseProfile(db, profile, "fixture");
});

describe("time slices (online)", () => {
  it("stops at a checkpoint when the slice is over, waits queued, and finishes over several slices like one long run", async () => {
    const c = clock("2026-12-24T12:00:00Z", 50_000);
    const r = runner(c.tick);
    const id = await createRun(db, input, { sources: [oa], inactive: [], now: c.now });
    const deps = { runner: r, sources: [oa], now: c.now, sliceMs: 60_000 };

    expect(await advanceRun(db, id, deps)).toBe("queued");
    const between = (await getRun(db, id))!;
    expect(between.status).toBe("queued");
    expect(needsPush(between, c.now())).toBe(true);
    expect(await runToPush(db, c.now())).toBe(id);
    // Between slices the run still counts as in progress: no second run can start.
    await expect(createRun(db, input, { sources: [oa], inactive: [], now: c.now })).rejects.toBeInstanceOf(RunInputError);

    let slices = 1;
    while ((await advanceRun(db, id, deps)) === "queued") slices++;
    expect(slices).toBeGreaterThan(1);
    const done = (await getRun(db, id))!;
    expect(done.status).toBe("done");
    expect(needsPush(done, c.now())).toBe(false);
    expect(await runToPush(db, c.now())).toBeNull();

    // The same run without slices ranks the same papers.
    const c2 = clock("2026-12-25T12:00:00Z", 50_000);
    const id2 = await createRun(db, input, { sources: [oa], inactive: [], now: c2.now });
    expect(await advanceRun(db, id2, { runner: runner(c2.tick), sources: [oa], now: c2.now })).toBe("done");
    const titles = async (run: string) => (await runPaperList(db, run)).slice(0, 5).map((p) => p.paper.title);
    expect(await titles(id)).toEqual(await titles(id2));
  });

  it("pauses a step whose worker keeps dying instead of paying for it again and again", async () => {
    const c = clock("2026-12-24T12:00:00Z", 0);
    const id = await createRun(db, input, { sources: [oa], inactive: [], now: c.now });
    const dying = { runner: runner(() => undefined), sources: [oa], now: c.now };
    /** Pretend a worker took the run at `iso` and was killed by the platform. */
    const dieAt = async (iso: string) => db.update(runs).set({ status: "running", heartbeatAt: new Date(iso), step: "screen" }).where(eq(runs.id, id));

    for (let k = 1; k <= RUN_LIMITS.maxTakeovers; k++) {
      await dieAt("2026-12-24T12:00:00Z");
      c.set("2026-12-24T12:10:00Z");
      expect(needsPush((await getRun(db, id))!, c.now())).toBe(true);
      // Taking over is allowed; make the step "die" again by stopping right away.
      await db.update(runs).set({ stopRequested: true }).where(eq(runs.id, id));
      const status = await advanceRun(db, id, dying);
      expect(status === "stopped" || status === "done").toBe(true);
      expect(((await getRun(db, id))!.stats as { takeovers?: { count: number } }).takeovers?.count).toBe(k);
    }
    await dieAt("2026-12-24T12:00:00Z");
    expect(await advanceRun(db, id, dying)).toBe("paused");
    expect((await getRun(db, id))!.message).toMatch(/stopped 3 times before finishing/);
  });
});

describe("daily Cron", () => {
  it("accepts only the right bearer secret", () => {
    expect(cronAuthorized("Bearer s3cret", "s3cret")).toBe(true);
    expect(cronAuthorized("Bearer wrong", "s3cret")).toBe(false);
    expect(cronAuthorized(null, "s3cret")).toBe(false);
    expect(cronAuthorized("Bearer ", undefined)).toBe(false);
    expect(cronAuthorized("Bearer ", "  ")).toBe(false);
  });

  it("continues an unfinished run, and starts the digest only when switched on and due", async () => {
    const now = new Date("2026-12-24T12:00:00Z");
    const deps = { runner: runner(() => undefined), sources: [oa], inactive: [], now: () => now };
    const started: string[] = [];
    const start = (id: string) => started.push(id);

    expect(await cronTick(db, loadEnv({}), deps, start, now)).toEqual({ pushed: null, digest: "off" });
    const on = loadEnv({ CRON_START_DIGEST: "1" });
    const first = await cronTick(db, on, deps, start, now);
    expect(first).toEqual({ pushed: null, digest: "started" });
    expect(started).toHaveLength(1);
    const digest = (await getRun(db, started[0]))!;
    expect(digest.kind).toBe("digest");

    // The new digest is queued and unclaimed: the next tick pushes it rather than starting another.
    expect(await cronTick(db, on, deps, start, now)).toEqual({ pushed: started[0], digest: "busy" });
    await advanceRun(db, started[0], deps);
    expect(await cronTick(db, on, deps, start, now)).toEqual({ pushed: null, digest: "not due" });
  });
});

describe("Stop without a live worker", () => {
  it("stops a run at once when its worker is gone, and never continues it automatically", async () => {
    const t0 = new Date("2026-12-24T12:00:00Z");
    const id = await createRun(db, input, { sources: [oa], inactive: [], now: () => t0 });
    // A worker took it and was killed (e.g. by a redeploy): heartbeat 5 minutes old.
    await db.update(runs).set({ status: "running", heartbeatAt: t0 }).where(eq(runs.id, id));
    const later = new Date(t0.getTime() + 5 * 60_000);
    const { requestStop } = await import("./orchestrator");
    await requestStop(db, id, later);
    const r = (await getRun(db, id))!;
    expect(r).toMatchObject({ status: "stopped", stopRequested: false });
    expect(needsPush(r, later)).toBe(false);
    // A new run can start right away.
    await expect(createRun(db, input, { sources: [oa], inactive: [], now: () => later })).resolves.toBeTruthy();
  });

  it("leaves a live worker to stop at its next checkpoint, and is not pushed meanwhile", async () => {
    const t0 = new Date("2026-12-24T12:00:00Z");
    const id = await createRun(db, input, { sources: [oa], inactive: [], now: () => t0 });
    await db.update(runs).set({ status: "running", heartbeatAt: t0 }).where(eq(runs.id, id));
    const { requestStop } = await import("./orchestrator");
    await requestStop(db, id, new Date(t0.getTime() + 10_000));
    const r = (await getRun(db, id))!;
    expect(r).toMatchObject({ status: "running", stopRequested: true });
    expect(needsPush(r, new Date(t0.getTime() + 10 * 60_000))).toBe(false);
  });
});

describe("one worker per run", () => {
  /** Screener stand-in that runs `during` inside its first call (while the worker waits on Claude). */
  function screenerWith(during: () => Promise<void>): AgentRunner & { calls: number } {
    const base = runner(() => {});
    const r = {
      mode: "live" as const, calls: 0,
      async run<T>(call: StructuredCall<T>): Promise<T> {
        if (++r.calls === 1) await during();
        return base.run(call);
      },
    };
    return r;
  }

  it("a worker whose run was taken over stops at its next checkpoint without writing", async () => {
    const id = await createRun(db, input, { sources: [oa], inactive: [] });
    // While the first screening call runs, another worker takes the run over (new lease).
    const r = screenerWith(async () => {
      await db.update(runs).set({ lease: "other-worker" }).where(eq(runs.id, id));
    });
    expect(await advanceRun(db, id, { runner: r, sources: [oa] })).toBe("running"); // left to the other worker
    expect(r.calls).toBe(1); // no further (paid) screening by this worker
    const after = (await getRun(db, id))!;
    expect([after.status, after.step]).toEqual(["running", "screen"]); // neither advanced nor paused by it
    const [row] = await db.select({ lease: runs.lease }).from(runs).where(eq(runs.id, id));
    expect(row.lease).toBe("other-worker");
  });

  it("reports alive during a long Claude call, so the poll never starts a second worker", async () => {
    const id = await createRun(db, input, { sources: [oa], inactive: [] });
    const beats: number[] = [];
    const heartbeat = async () => (await getRun(db, id))!.heartbeatAt!.getTime();
    const r = screenerWith(async () => {
      beats.push(await heartbeat());
      await new Promise((done) => setTimeout(done, 150)); // a "long" call
      beats.push(await heartbeat());
    });
    expect(await advanceRun(db, id, { runner: r, sources: [oa], heartbeatMs: 20 })).toBe("done");
    expect(beats[1]).toBeGreaterThan(beats[0]); // refreshed while the call was still running
  });

  it("gives each claim a new lease, so an earlier worker cannot finish the run", async () => {
    const id = await createRun(db, input, { sources: [oa], inactive: [] });
    expect(await advanceRun(db, id, { runner: runner(() => {}), sources: [oa] })).toBe("done");
    const [row] = await db.select({ lease: runs.lease }).from(runs).where(eq(runs.id, id));
    expect(row.lease).toMatch(/^[0-9a-f-]{36}$/);
  });
});
