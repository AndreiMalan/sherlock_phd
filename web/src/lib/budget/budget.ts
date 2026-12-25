import { and, count, eq, gte, lt, sum } from "drizzle-orm";
import { z } from "zod";
import { BUDGET_DEFAULTS, type ModelId } from "@/lib/config/models";
import type { Db } from "@/lib/db/client";
import { usageEvents } from "@/lib/db/schema";
import { getSetting, setSetting } from "@/lib/settings/store";
import { costUsd, type TokenUsage } from "./cost";

/** Settings key for budget limits. */
export const BUDGET_SETTING_KEY = "budget";

const BudgetSettingsSchema = z
  .object({
    runCapUsd: z.number().positive(),
    monthlyBudgetUsd: z.number().positive(),
    warnAtFraction: z.number().gt(0).lt(1),
  })
  .refine((s) => s.runCapUsd <= s.monthlyBudgetUsd, { message: "Run cap cannot exceed the monthly budget" });

/** User-adjustable spending limits. */
export type BudgetSettings = z.infer<typeof BudgetSettingsSchema>;

/** Result of a pre-call budget check. */
export type BudgetCheck =
  | { allowed: true }
  | { allowed: false; reason: "run_cap" | "monthly_budget"; spentUsd: number; limitUsd: number };

/** Month-to-date budget state for the UI. */
export type BudgetSummary = {
  spentUsd: number;
  monthlyBudgetUsd: number;
  runCapUsd: number;
  fraction: number;
  level: "ok" | "warn" | "blocked";
};

/** Current budget settings, falling back to defaults. */
export async function getBudgetSettings(db: Db): Promise<BudgetSettings> {
  return getSetting<BudgetSettings>(db, BUDGET_SETTING_KEY, { ...BUDGET_DEFAULTS });
}

/** Validate and persist budget settings. Throws a ZodError on invalid input. */
export async function saveBudgetSettings(db: Db, s: BudgetSettings): Promise<void> {
  await setSetting(db, BUDGET_SETTING_KEY, BudgetSettingsSchema.parse(s));
}

/** Store one Claude call's usage and return its cost in USD. */
export async function recordUsage(
  db: Db,
  e: { runId?: string; agent: string; model: ModelId } & TokenUsage,
): Promise<number> {
  const cost = costUsd(e.model, e);
  await db.insert(usageEvents).values({
    runId: e.runId ?? null,
    agent: e.agent,
    model: e.model,
    inputTokens: e.inputTokens,
    outputTokens: e.outputTokens,
    cacheReadTokens: e.cacheReadTokens ?? 0,
    cacheWriteTokens: e.cacheWriteTokens ?? 0,
    costUsd: cost,
  });
  return cost;
}

/** UTC start of the month containing `now`, and of the next month. */
function monthBounds(now: Date): [Date, Date] {
  const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  const end = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1));
  return [start, end];
}

/** Total spend in USD for the calendar month (UTC) containing `now`. */
export async function monthSpendUsd(db: Db, now: Date = new Date()): Promise<number> {
  const [start, end] = monthBounds(now);
  const [row] = await db
    .select({ total: sum(usageEvents.costUsd) })
    .from(usageEvents)
    .where(and(gte(usageEvents.createdAt, start), lt(usageEvents.createdAt, end)));
  return Number(row?.total ?? 0);
}

/** Total spend in USD for one run. */
export async function runSpendUsd(db: Db, runId: string): Promise<number> {
  const [row] = await db
    .select({ total: sum(usageEvents.costUsd) })
    .from(usageEvents)
    .where(eq(usageEvents.runId, runId));
  return Number(row?.total ?? 0);
}

/** One line of a run's cost breakdown: an agent's calls and their total cost. */
export type AgentCost = { agent: string; calls: number; usd: number };

/** A run's Claude spend per agent (most expensive first): where the money of a run went. */
export async function runCostByAgent(db: Db, runId: string): Promise<AgentCost[]> {
  const rows = await db
    .select({ agent: usageEvents.agent, calls: count(), usd: sum(usageEvents.costUsd) })
    .from(usageEvents)
    .where(eq(usageEvents.runId, runId))
    .groupBy(usageEvents.agent);
  return rows.map((r) => ({ agent: r.agent, calls: Number(r.calls), usd: Number(r.usd ?? 0) })).sort((a, b) => b.usd - a.usd);
}

/**
 * Decide whether the next call (estimated at `nextEstimateUsd`) may proceed
 * without exceeding the run cap or the monthly budget.
 */
export async function checkBudget(
  db: Db,
  args: { runId?: string; nextEstimateUsd: number; now?: Date },
): Promise<BudgetCheck> {
  const s = await getBudgetSettings(db);
  if (args.runId) {
    const runSpent = await runSpendUsd(db, args.runId);
    if (runSpent + args.nextEstimateUsd > s.runCapUsd) {
      return { allowed: false, reason: "run_cap", spentUsd: runSpent, limitUsd: s.runCapUsd };
    }
  }
  const monthSpent = await monthSpendUsd(db, args.now);
  if (monthSpent + args.nextEstimateUsd > s.monthlyBudgetUsd) {
    return { allowed: false, reason: "monthly_budget", spentUsd: monthSpent, limitUsd: s.monthlyBudgetUsd };
  }
  return { allowed: true };
}

/** Month-to-date summary with a traffic-light level for the budget meter. */
export async function budgetSummary(db: Db, now: Date = new Date()): Promise<BudgetSummary> {
  const s = await getBudgetSettings(db);
  const spentUsd = await monthSpendUsd(db, now);
  const fraction = spentUsd / s.monthlyBudgetUsd;
  const level = fraction >= 1 ? "blocked" : fraction >= s.warnAtFraction ? "warn" : "ok";
  return { spentUsd, monthlyBudgetUsd: s.monthlyBudgetUsd, runCapUsd: s.runCapUsd, fraction, level };
}
