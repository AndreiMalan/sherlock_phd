/**
 * The online database path (node-postgres, as used with Neon), tested against PGlite served over
 * the Postgres wire protocol: migrations, transactions, aggregate queries and the copy script.
 */
import { afterAll, beforeAll, describe, it, expect } from "vitest";
import { PGlite } from "@electric-sql/pglite";
import { PGLiteSocketServer } from "@electric-sql/pglite-socket";
import { getTableName } from "drizzle-orm";
import { guideCosts } from "@/lib/guide/costs";
import { getProfile, saveBaseProfile } from "@/lib/profile/store";
import type { ThemeProfile } from "@/lib/profile/schema";
import { closeClient, createDb, createPgDb } from "./client";
import { batches, copyAll, insertOrder, schemaTables } from "./copy";
import { papers, runPapers, runs, settings, usageEvents } from "./schema";

const profile: ThemeProfile = {
  theme: "urbanism", summary: "Street view and housing.",
  keywordGroups: [{ concept: "Street view", importance: "core", terms: ["street view imagery"] }],
  methods: [], datasets: [], exclusions: [], ownGaps: [], seedPapers: [],
};

let server: PGLiteSocketServer;
let served: PGlite;
let url: string;

beforeAll(async () => {
  served = await PGlite.create();
  server = new PGLiteSocketServer({ db: served, port: 0, host: "127.0.0.1", maxConnections: 8 });
  await server.start();
  url = `postgres://postgres:postgres@${server.getServerConn()}/postgres?sslmode=disable`;
});

afterAll(async () => {
  await server.stop();
  await served.close();
});

describe("Postgres (online) database", () => {
  it("migrates, runs transactions and the guide's aggregate queries, and migrates again harmlessly", async () => {
    const db = await createPgDb(url);
    try {
      await saveBaseProfile(db, profile, "fixture");
      expect((await getProfile(db, "urbanism"))?.profile.summary).toBe("Street view and housing.");
      await db.insert(runs).values({ id: "r1", themes: ["urbanism"], fromYear: 2020, toYear: 2026, topN: 5, status: "done", step: "done", stats: {}, profiles: {}, estimateUsd: 0 });
      await db.insert(usageEvents).values({ runId: "r1", agent: "reader", model: "claude-opus-5-5", inputTokens: 1, outputTokens: 1, costUsd: 0.25 });
      const c = await guideCosts(db);
      expect(c.run.typicalUsd).toBeCloseTo(0.25);
      expect(c.readPaper.typicalUsd).toBeCloseTo(0.25);
      expect(c.run.upToUsd).toBeGreaterThan(0);
    } finally {
      await closeClient(db);
    }
    const again = await createPgDb(url);
    await closeClient(again);
  });

  it("copies a local database into an empty one, keeps ids and moves sequences on, and refuses a non-empty target", async () => {
    await served.exec("drop schema public cascade; create schema public; drop schema if exists drizzle cascade;");
    const local = await createDb();
    await saveBaseProfile(local, profile, "fixture");
    await local.insert(settings).values({ key: "budget", value: { runCapUsd: 3 } });
    await local.insert(papers).values([
      { id: 7, key: "k7", doi: "10.1/7", title: "Seven", data: { pages: ["x".repeat(1000)] } },
      { id: 9, key: "k9", doi: null, title: "Nine", data: {} },
    ]);
    await local.insert(runs).values({ id: "r1", themes: ["urbanism"], fromYear: 2020, toYear: 2026, topN: 5, status: "done", step: "done", stats: {}, profiles: {}, estimateUsd: 0, createdAt: new Date("2026-01-02T03:04:05Z") });
    await local.insert(runPapers).values({ runId: "r1", paperId: 9, theme: "urbanism" });

    const online = await createPgDb(url);
    try {
      const report = await copyAll(local, online);
      expect(report.find((r) => r.table === "papers")?.rows).toBe(2);
      expect(report.find((r) => r.table === "run_papers")?.rows).toBe(1);
      expect((await online.select().from(runs))[0].createdAt.toISOString()).toBe("2026-01-02T03:04:05.000Z");
      expect((await getProfile(online, "urbanism"))?.profile.theme).toBe("urbanism");
      const [next] = await online.insert(papers).values({ key: "new", doi: null, title: "New", data: {} }).returning({ id: papers.id });
      expect(next.id).toBe(10);
      await expect(copyAll(local, online)).rejects.toThrow("not empty");
    } finally {
      await closeClient(online);
      await closeClient(local);
    }
  });
});

describe("copy helpers", () => {
  it("orders tables after the tables they reference", () => {
    const order = insertOrder(schemaTables()).map(getTableName);
    expect(order.indexOf("runs")).toBeLessThan(order.indexOf("run_papers"));
    expect(order.indexOf("papers")).toBeLessThan(order.indexOf("run_papers"));
    expect(new Set(order).size).toBe(schemaTables().length);
  });

  it("splits batches by rows and by size", () => {
    expect(batches([1, 2, 3, 4, 5], 2, 1e9)).toEqual([[1, 2], [3, 4], [5]]);
    expect(batches(["aaaa", "bbbb", "c"], 10, 10).map((b) => b.length)).toEqual([1, 2]);
    expect(batches([], 2, 10)).toEqual([]);
  });
});

