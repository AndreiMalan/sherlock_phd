/** QA edge-case tests across Phase 1 modules (boundaries and odd inputs). */
import { describe, it, expect } from "vitest";
import { createDb } from "@/lib/db/client";
import { loadEnv } from "@/lib/config/env";
import { costUsd } from "@/lib/budget/cost";
import { budgetSummary, checkBudget, recordUsage, saveBudgetSettings } from "@/lib/budget/budget";
import { normalizeIssn, toNumber } from "@/lib/jcr/normalize";
import { lookupJournalByIssn } from "@/lib/jcr/lookup";
import { getKeyStatuses } from "@/lib/settings/key-status";

describe("cost boundaries", () => {
  it("uses the base tier at exactly the long-context threshold", () => {
    expect(costUsd("claude-haiku-5-5", { inputTokens: 100_000, outputTokens: 0 })).toBeCloseTo(0.01, 9);
  });
  it("counts cached tokens toward the long-context threshold", () => {
    // 60k fresh + 60k cache read = 120k prompt > 100k: long-context prices apply to both.
    const c = costUsd("claude-haiku-5-5", { inputTokens: 60_000, outputTokens: 0, cacheReadTokens: 60_000 });
    expect(c).toBeCloseTo((60_000 * 0.5 + 60_000 * 0.05) / 1e6, 9);
  });
  it("zero usage costs nothing", () => {
    expect(costUsd("claude-opus-5-5", { inputTokens: 0, outputTokens: 0 })).toBe(0);
  });
});

describe("budget boundaries", () => {
  it("allows a call that lands exactly on the run cap", async () => {
    const db = await createDb();
    await recordUsage(db, { runId: "r", agent: "reader", model: "claude-opus-5-5", inputTokens: 1_000_000, outputTokens: 0 });
    expect(await checkBudget(db, { runId: "r", nextEstimateUsd: 1 })).toEqual({ allowed: true }); // 4 + 1 = 5 = cap
  });
  it("without a runId only the monthly budget applies", async () => {
    const db = await createDb();
    expect(await checkBudget(db, { nextEstimateUsd: 10 })).toEqual({ allowed: true }); // > run cap 5, < month 30
  });
  it("warns at exactly the warning fraction", async () => {
    const db = await createDb();
    await saveBudgetSettings(db, { runCapUsd: 5, monthlyBudgetUsd: 10, warnAtFraction: 0.8 });
    await recordUsage(db, { agent: "reader", model: "claude-opus-5-5", inputTokens: 2_000_000, outputTokens: 0 }); // $8
    expect((await budgetSummary(db)).level).toBe("warn");
  });
});

describe("parsing odd inputs", () => {
  it("normalizes ISSNs with spaces and en-dashes", () => {
    expect(normalizeIssn(" 0264 2751 ")).toBe("0264-2751");
    expect(normalizeIssn("0264–2751")).toBe("0264-2751");
  });
  it("rejects non-finite numbers", () => {
    expect(toNumber(Number.NaN)).toBeNull();
    expect(toNumber(Number.POSITIVE_INFINITY)).toBeNull();
    expect(toNumber("  ")).toBeNull();
  });
  it("lookup with no usable ISSNs returns null without querying", async () => {
    const db = await createDb();
    expect(await lookupJournalByIssn(db, [])).toBeNull();
  });
});

describe("key status odd inputs", () => {
  it("whitespace-only values count as missing", () => {
    const s = getKeyStatuses(loadEnv({ ANTHROPIC_API_KEY: "   " }));
    expect(s.find((k) => k.envVar === "ANTHROPIC_API_KEY")!.present).toBe(false);
  });
  it("masks email addresses", () => {
    const s = getKeyStatuses(loadEnv({ UNPAYWALL_EMAIL: "researcher@example.org" }));
    expect(s.find((k) => k.envVar === "UNPAYWALL_EMAIL")!.masked).toBe("r•••@example.org");
  });
});
