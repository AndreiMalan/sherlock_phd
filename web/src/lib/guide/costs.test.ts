import { describe, it, expect, beforeEach } from "vitest";
import { createDb, type Db } from "@/lib/db/client";
import { runs, usageEvents } from "@/lib/db/schema";
import { saveBaseProfile } from "@/lib/profile/store";
import type { ThemeProfile } from "@/lib/profile/schema";
import { averageCallUsd, averageRunUsd, guideCosts, spendRatio } from "./costs";

const profile: ThemeProfile = {
  theme: "urbanism", summary: "Street view and housing.",
  keywordGroups: [{ concept: "Street view", importance: "core", terms: ["street view imagery"] }],
  methods: [], datasets: [], exclusions: [], ownGaps: [], seedPapers: [],
};

/** Insert a finished run of `kind` on `themes`. */
async function doneRun(db: Db, id: string, kind = "run", themes = ["urbanism"], estimateUsd = 0, createdAt = new Date()) {
  await db.insert(runs).values({ id, themes, fromYear: 2020, toYear: 2026, topN: 5, kind, status: "done", step: "done", stats: {}, profiles: {}, estimateUsd, createdAt });
}

/** Insert one usage row. */
async function spend(db: Db, runId: string | null, agent: string, costUsd: number) {
  await db.insert(usageEvents).values({ runId, agent, model: "claude-opus-5-5", inputTokens: 1, outputTokens: 1, costUsd });
}

describe("guide costs", () => {
  let db: Db;
  beforeEach(async () => {
    db = await createDb();
  });

  it("has no estimates before a profile exists, but always the Radar bound and budget", async () => {
    const c = await guideCosts(db);
    expect(c.run).toEqual({ upToUsd: null, typicalUsd: null });
    expect(c.readPaper.upToUsd).toBeNull();
    expect(c.digest.upToUsd).toBeNull();
    expect(c.radar.upToUsd).toBeGreaterThan(0);
    expect(c.runCapUsd).toBeGreaterThan(0);
    expect(c.topN).toBe(5);
  });

  it("quotes the button estimates once a profile exists", async () => {
    await saveBaseProfile(db, profile, "fixture");
    const c = await guideCosts(db);
    expect(c.run.upToUsd).toBeGreaterThan(0);
    expect(c.readPaper.upToUsd! * c.topN).toBeLessThan(c.run.upToUsd!);
    expect(c.gapsAndIdeas.upToUsd).toBeGreaterThan(0);
    expect(c.digest.upToUsd).toBeGreaterThan(0);
    expect(c.digest.upToUsd!).toBeLessThan(c.run.upToUsd!);
  });

  it("averages the user's real spending per finished run, per call and per theme", async () => {
    await doneRun(db, "r1");
    await doneRun(db, "r2", "run", ["urbanism", "orchestration"]);
    await doneRun(db, "d1", "digest");
    await db.insert(runs).values({ id: "r3", themes: ["urbanism"], fromYear: 2020, toYear: 2026, topN: 5, status: "paused", step: "read", stats: {}, profiles: {}, estimateUsd: 0 });
    await spend(db, "r1", "reader", 0.1);
    await spend(db, "r1", "gap-synthesizer", 0.5);
    await spend(db, "r2", "reader", 0.3);
    await spend(db, "r2", "idea-generator", 1.2);
    await spend(db, "d1", "reader", 0.2);
    await spend(db, "r3", "reader", 9);
    await spend(db, null, "radar", 0.08);

    expect(await averageRunUsd(db, "run")).toBeCloseTo((0.6 + 1.5) / 2);
    expect(await averageRunUsd(db, "digest")).toBeCloseTo(0.2);
    expect(await averageCallUsd(db, ["reader"])).toBeCloseTo((0.1 + 0.3 + 0.2 + 9) / 4);
    const c = await guideCosts(db);
    expect(c.radar.typicalUsd).toBeCloseTo(0.08);
    // r1: 0.5 over 1 theme; r2: 1.2 over 2 themes → mean of 0.5 and 0.6
    expect(c.gapsAndIdeas.typicalUsd).toBeCloseTo(0.55);
  });

  it("gives the actual ÷ estimate ratio of the last finished runs of a kind", async () => {
    expect(await spendRatio(db, "run", 5)).toBeNull();
    await doneRun(db, "old", "run", ["urbanism"], 10, new Date("2026-01-01"));
    await spend(db, "old", "reader", 9); // outside the last 2
    await doneRun(db, "a", "run", ["urbanism"], 8, new Date("2026-06-01"));
    await spend(db, "a", "reader", 2);
    await spend(db, "a", "contrarian", 1);
    await doneRun(db, "b", "run", ["urbanism"], 2, new Date("2026-07-01")); // nothing spent (all reused)
    await doneRun(db, "d", "digest", ["urbanism"], 1);
    await spend(db, "d", "reader", 1);
    expect(await spendRatio(db, "run", 2)).toBeCloseTo(3 / 10);
    expect(await spendRatio(db, "digest", 5)).toBe(1);
    await spend(db, "b", "reader", 50); // never above the upper bound
    expect(await spendRatio(db, "run", 2)).toBe(1);
  });
});
