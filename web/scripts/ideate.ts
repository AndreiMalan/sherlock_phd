/**
 * CLI: run the Gap Synthesizer and the idea agents for one theme of an existing run, using the
 * papers that run already analysed (a small live check of Phase 5). Prints the estimate first.
 * Usage (from web/):
 *   npx tsx --env-file=.env.local scripts/ideate.ts [--run=<runId>] [--theme=urbanism]
 * Live mode calls Claude (Opus) and spends from the budget.
 */
import { eq } from "drizzle-orm";
import { budgetSummary, runSpendUsd } from "../src/lib/budget/budget";
import { loadEnv } from "../src/lib/config/env";
import type { ThemeId } from "../src/lib/config/themes";
import { closeDb, getDb } from "../src/lib/db/client";
import { runs } from "../src/lib/db/schema";
import { estimateIdeasUsd, stepIdeate, stepSynthesize } from "../src/lib/ideas/steps";
import { gapsFor, ideasFor } from "../src/lib/ideas/store";
import type { ThemeProfile } from "../src/lib/profile/schema";
import { recentRuns } from "../src/lib/run/store";
import { runDepsFromEnv } from "../src/lib/run/worker";

/** Synthesize and ideate one theme of the run, then print the gaps and ideas. */
async function main() {
  const arg = (name: string) => process.argv.find((a) => a.startsWith(`--${name}=`))?.split("=")[1];
  const theme = (arg("theme") ?? "urbanism") as ThemeId;
  const db = await getDb();
  const runId = arg("run") ?? (await recentRuns(db, 20)).find((r) => r.status === "done")?.id;
  if (!runId) throw new Error("No finished run. Start one first (scripts/run.ts).");
  const [run] = await db.select().from(runs).where(eq(runs.id, runId));
  const profiles = (run.profiles as ThemeProfile[]).filter((p) => p.theme === theme);
  if (!profiles.length) throw new Error(`The run has no ${theme} profile.`);
  const deps = runDepsFromEnv(db, loadEnv());
  const info = { id: runId, topN: run.topN, profiles };
  console.log(`Mode ${deps.runner.mode}; run ${runId}; theme ${theme}; Claude at most $${estimateIdeasUsd(1, run.topN).toFixed(2)}`);

  const before = await runSpendUsd(db, runId);
  const noop = async () => {};
  const started = Date.now();
  console.log("synthesize:", JSON.stringify(await stepSynthesize(db, info, deps.runner, noop)));
  console.log("ideate:", JSON.stringify(await stepIdeate(db, info, deps.runner, noop)));
  console.log(`${Math.round((Date.now() - started) / 1000)}s; Claude $${((await runSpendUsd(db, runId)) - before).toFixed(4)}; month so far $${(await budgetSummary(db)).spentUsd.toFixed(2)}`);

  for (const g of await gapsFor(db, runId, theme)) {
    const c = g.cluster;
    console.log(`\nC${g.position} [${c.status}] ${c.title}${c.ownGap ? ` (your gap: ${c.ownGap})` : ""}; evidence ${c.evidence.length}, quotes kept ${c.evidence.filter((e) => e.quote).length}, dropped ${c.droppedQuotes}`);
  }
  for (const i of await ideasFor(db, runId, theme)) {
    const c = i.data.card;
    console.log(`\nI${i.position} ${i.status} after ${i.round} round(s), score ${i.score}: ${c.title}`);
    console.log(`   venues: ${c.venues.map((v) => `${v.name} (${v.quartile})`).join("; ") || "-"}; closest work: ${c.closestWork.length}`);
    for (const r of c.review) console.log(`   round ${r.round}: ${r.verdict}; ${r.attacks.length} attacks; ${r.reason.slice(0, 160)}`);
    if (c.rejectedReason) console.log(`   rejected: ${c.rejectedReason.slice(0, 200)}`);
  }
}

main()
  .catch((e) => {
    console.error(e instanceof Error ? e.message : "failed");
    process.exitCode = 1;
  })
  .finally(() => closeDb());
