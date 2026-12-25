import { describe, it, expect, beforeEach } from "vitest";
import { createDb, type Db } from "@/lib/db/client";
import { BUDGET_DEFAULTS } from "@/lib/config/models";
import {
  budgetSummary, checkBudget, getBudgetSettings, monthSpendUsd, recordUsage, runCostByAgent, runSpendUsd, saveBudgetSettings,
} from "./budget";

let db: Db;
beforeEach(async () => {
  db = await createDb();
});

describe("budget settings", () => {
  it("defaults then saves", async () => {
    expect(await getBudgetSettings(db)).toEqual(BUDGET_DEFAULTS);
    await saveBudgetSettings(db, { runCapUsd: 3, monthlyBudgetUsd: 20, warnAtFraction: 0.8 });
    expect((await getBudgetSettings(db)).runCapUsd).toBe(3);
  });
  it("rejects invalid values", async () => {
    await expect(saveBudgetSettings(db, { runCapUsd: 0, monthlyBudgetUsd: 20, warnAtFraction: 0.8 })).rejects.toThrow();
    await expect(saveBudgetSettings(db, { runCapUsd: 50, monthlyBudgetUsd: 20, warnAtFraction: 0.8 })).rejects.toThrow(/exceed/);
  });
});

describe("usage and checks", () => {
  it("records usage and sums by run and month", async () => {
    const c = await recordUsage(db, { runId: "r1", agent: "reader", model: "claude-opus-5-5", inputTokens: 1_000_000, outputTokens: 0 });
    expect(c).toBeCloseTo(4, 6);
    await recordUsage(db, { runId: "r2", agent: "screener", model: "claude-haiku-5-5", inputTokens: 1_000_000, outputTokens: 0 });
    expect(await runSpendUsd(db, "r1")).toBeCloseTo(4, 6);
    expect(await monthSpendUsd(db)).toBeCloseTo(4.5, 6);
  });
  it("blocks when the run cap would be exceeded", async () => {
    await recordUsage(db, { runId: "r1", agent: "reader", model: "claude-opus-5-5", inputTokens: 1_000_000, outputTokens: 0 });
    expect(await checkBudget(db, { runId: "r1", nextEstimateUsd: 0.5 })).toEqual({ allowed: true });
    expect(await checkBudget(db, { runId: "r1", nextEstimateUsd: 1.5 })).toMatchObject({ allowed: false, reason: "run_cap" });
  });
  it("blocks when the monthly budget would be exceeded", async () => {
    await saveBudgetSettings(db, { runCapUsd: 5, monthlyBudgetUsd: 5, warnAtFraction: 0.8 });
    await recordUsage(db, { runId: "a", agent: "reader", model: "claude-opus-5-5", inputTokens: 1_000_000, outputTokens: 0 });
    expect(await checkBudget(db, { runId: "b", nextEstimateUsd: 2 })).toMatchObject({ allowed: false, reason: "monthly_budget" });
  });
  it("summarizes levels", async () => {
    await saveBudgetSettings(db, { runCapUsd: 5, monthlyBudgetUsd: 5, warnAtFraction: 0.8 });
    expect((await budgetSummary(db)).level).toBe("ok");
    await recordUsage(db, { agent: "reader", model: "claude-opus-5-5", inputTokens: 1_000_000, outputTokens: 0 });
    expect((await budgetSummary(db)).level).toBe("warn");
    await recordUsage(db, { agent: "reader", model: "claude-opus-5-5", inputTokens: 250_000, outputTokens: 0 });
    expect((await budgetSummary(db)).level).toBe("blocked");
  });
  it("ignores usage from other months", async () => {
    await recordUsage(db, { agent: "reader", model: "claude-opus-5-5", inputTokens: 1_000_000, outputTokens: 0 });
    expect(await monthSpendUsd(db, new Date(Date.UTC(2099, 0, 15)))).toBe(0);
  });
});

describe("runCostByAgent", () => {
  it("sums one run's calls per agent, most expensive first, ignoring other runs", async () => {
    const opus = { model: "claude-opus-5-5" as const, inputTokens: 1_000_000, outputTokens: 0 };
    await recordUsage(db, { runId: "r1", agent: "reader", ...opus });
    await recordUsage(db, { runId: "r1", agent: "idea-reviser", ...opus });
    await recordUsage(db, { runId: "r1", agent: "idea-reviser", ...opus });
    await recordUsage(db, { runId: "r2", agent: "reader", ...opus });
    const rows = await runCostByAgent(db, "r1");
    expect(rows.map((r) => [r.agent, r.calls])).toEqual([["idea-reviser", 2], ["reader", 1]]);
    expect(rows[0].usd).toBeCloseTo(2 * rows[1].usd, 6);
    expect(await runCostByAgent(db, "none")).toEqual([]);
  });
});
