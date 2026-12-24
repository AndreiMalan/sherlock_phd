import { and, avg, desc, eq, inArray, sql } from "drizzle-orm";
import { budgetSummary } from "@/lib/budget/budget";
import { RADAR } from "@/lib/config/radar";
import { RUN_DEFAULTS } from "@/lib/config/models";
import { CONTRARIAN, IDEATOR, READER, RUN_LIMITS, SYNTHESIZER } from "@/lib/config/run";
import { THEME_IDS, type ThemeId } from "@/lib/config/themes";
import type { Db } from "@/lib/db/client";
import { runs, usageEvents } from "@/lib/db/schema";
import { getProfile } from "@/lib/profile/store";
import { estimateRadarUsd } from "@/lib/radar/agent";
import { digestInput, estimateRun, RunInputError } from "@/lib/run/orchestrator";

/** Upper bound (what the app reserves before a call) and the user's real average so far. */
export type CostLine = { upToUsd: number | null; typicalUsd: number | null };

/** Every cost the guide quotes, keyed by the workflow it belongs to. */
export type GuideCosts = {
  run: CostLine;
  digest: CostLine;
  readPaper: CostLine;
  gapsAndIdeas: CostLine;
  radar: CostLine;
  topN: number;
  runCapUsd: number;
  monthlyBudgetUsd: number;
  spentUsd: number;
};

/** Agents whose calls make up "gaps and ideas" (per theme). */
const IDEA_AGENTS: string[] = [SYNTHESIZER.agent, IDEATOR.agent, CONTRARIAN.agent];

/** Themes that already have a research profile (estimates need one). */
async function profiledThemes(db: Db): Promise<ThemeId[]> {
  const out: ThemeId[] = [];
  for (const t of THEME_IDS) if (await getProfile(db, t)) out.push(t);
  return out;
}

/** Average total spend of finished runs of one kind, or null before the first one. */
export async function averageRunUsd(db: Db, kind: "run" | "digest"): Promise<number | null> {
  const perRun = db
    .select({ total: sql<number>`sum(${usageEvents.costUsd})`.as("total") })
    .from(usageEvents)
    .innerJoin(runs, eq(runs.id, usageEvents.runId))
    .where(and(eq(runs.status, "done"), eq(runs.kind, kind)))
    .groupBy(usageEvents.runId)
    .as("per_run");
  const [row] = await db.select({ mean: avg(perRun.total) }).from(perRun);
  return row?.mean == null ? null : Number(row.mean);
}

/**
 * Actual spend ÷ upper-bound estimate over the last `limit` finished runs of `kind` (capped at 1),
 * or null before the first. Multiplied with a new estimate it gives what a run usually costs,
 * including what earlier runs let it reuse (screening, reading, gaps).
 */
export async function spendRatio(db: Db, kind: "run" | "digest" | "ideas", limit: number): Promise<number | null> {
  const last = db
    .select({ id: runs.id, estimate: runs.estimateUsd })
    .from(runs)
    .where(and(eq(runs.status, "done"), eq(runs.kind, kind), sql`${runs.estimateUsd} > 0`))
    .orderBy(desc(runs.createdAt))
    .limit(limit)
    .as("last");
  const spent = db
    .select({ runId: usageEvents.runId, usd: sql<number>`sum(${usageEvents.costUsd})`.as("usd") })
    .from(usageEvents)
    .groupBy(usageEvents.runId)
    .as("spent");
  const [row] = await db
    .select({ estimate: sql<number>`sum(${last.estimate})`, actual: sql<number>`coalesce(sum(${spent.usd}), 0)`, n: sql<number>`count(*)::int` })
    .from(last)
    .leftJoin(spent, eq(spent.runId, last.id));
  if (!row?.n || !Number(row.estimate)) return null;
  return Math.min(1, Number(row.actual) / Number(row.estimate));
}

/** Average cost of one call by these agents, or null when none has run yet. */
export async function averageCallUsd(db: Db, agents: string[]): Promise<number | null> {
  const [row] = await db.select({ mean: avg(usageEvents.costUsd) }).from(usageEvents).where(inArray(usageEvents.agent, agents));
  return row?.mean == null ? null : Number(row.mean);
}

/** Average spend per run *and theme* on gaps + ideas + contrarian, or null before the first. */
async function averageIdeasPerThemeUsd(db: Db): Promise<number | null> {
  const perRun = db
    .select({
      total: sql<number>`sum(${usageEvents.costUsd})`.as("total"),
      themes: sql<number>`max(jsonb_array_length(${runs.themes}))`.as("themes"),
    })
    .from(usageEvents)
    .innerJoin(runs, eq(runs.id, usageEvents.runId))
    .where(and(eq(runs.status, "done"), inArray(usageEvents.agent, IDEA_AGENTS)))
    .groupBy(usageEvents.runId)
    .as("per_run");
  const [row] = await db.select({ mean: avg(sql`${perRun.total} / greatest(${perRun.themes}, 1)`) }).from(perRun);
  return row?.mean == null ? null : Number(row.mean);
}

/**
 * The guide's numbers: upper bounds come from the same estimate functions the buttons use
 * (default run settings, every theme with a profile); "typical" values are averages of the
 * user's own past spending, so they appear once something has run.
 */
export async function guideCosts(db: Db, now: Date = new Date()): Promise<GuideCosts> {
  const year = now.getFullYear();
  const themes = await profiledThemes(db);
  const topN = RUN_DEFAULTS.papersPerRun;
  let run: number | null = null;
  let readPaper: number | null = null;
  let ideas: number | null = null;
  let digest: number | null = null;
  if (themes.length) {
    const e = await estimateRun(db, { themes, fromYear: year - RUN_LIMITS.defaultYears + 1, toYear: year, topN }, 1);
    run = e.claudeUsd + e.openAlexUsd;
    readPaper = e.readUsd / topN;
    ideas = e.ideasUsd / themes.length;
    try {
      const d = await estimateRun(db, await digestInput(db, now), 1);
      digest = d.claudeUsd + d.openAlexUsd;
    } catch (err) {
      if (!(err instanceof RunInputError)) throw err;
    }
  }
  const budget = await budgetSummary(db, now);
  return {
    run: { upToUsd: run, typicalUsd: await averageRunUsd(db, "run") },
    digest: { upToUsd: digest, typicalUsd: await averageRunUsd(db, "digest") },
    readPaper: { upToUsd: readPaper, typicalUsd: await averageCallUsd(db, [READER.agent]) },
    gapsAndIdeas: { upToUsd: ideas, typicalUsd: await averageIdeasPerThemeUsd(db) },
    radar: { upToUsd: estimateRadarUsd(RADAR.maxNewPerRefresh), typicalUsd: await averageCallUsd(db, [RADAR.agent]) },
    topN,
    runCapUsd: budget.runCapUsd,
    monthlyBudgetUsd: budget.monthlyBudgetUsd,
    spentUsd: budget.spentUsd,
  };
}
