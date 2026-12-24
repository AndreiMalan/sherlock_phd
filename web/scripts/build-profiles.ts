/**
 * CLI: build the research profiles from the user's papers (same as Settings → Research profile → Rebuild).
 * Usage (from web/):
 *   npx tsx scripts/build-profiles.ts         dry run in live mode: shows seeds and the cost estimate
 *   npx tsx scripts/build-profiles.ts --yes   actually calls Claude (live mode)
 * In fixture mode (SHERLOCK_AGENT_MODE=fixture) it always runs, at no cost.
 */
import { getRunner } from "../src/lib/agents/runner";
import { budgetSummary } from "../src/lib/budget/budget";
import { loadEnv } from "../src/lib/config/env";
import { closeDb, getDb } from "../src/lib/db/client";
import { buildProfiles, estimateProfileBuildUsd } from "../src/lib/profile/builder";
import { collectSeeds } from "../src/lib/seeds/collect";

/** Collect seeds, show what will be sent and what it may cost, then build if allowed. */
async function main() {
  const env = loadEnv();
  const db = await getDb();
  const { seeds, skipped } = await collectSeeds(env);
  const chars = seeds.reduce((n, s) => n + s.excerpt.length, 0);
  console.log(`Seeds: ${seeds.length} papers (${seeds.filter((s) => s.own).length} of yours), ${chars.toLocaleString()} characters.`);
  for (const s of skipped) console.log(`  skipped ${s.path}: ${s.reason}`);

  const runner = getRunner(db, env);
  const estimate = estimateProfileBuildUsd(seeds);
  const budget = await budgetSummary(db);
  console.log(`Mode: ${runner.mode}. Estimated cost: at most $${estimate.toFixed(2)} (month so far $${budget.spentUsd.toFixed(2)} of $${budget.monthlyBudgetUsd}).`);
  if (runner.mode === "live" && !process.argv.includes("--yes")) {
    console.log("Dry run: nothing was sent. Re-run with --yes to build the profiles.");
    return;
  }

  const started = Date.now();
  const profiles = await buildProfiles(db, runner, seeds);
  const after = await budgetSummary(db);
  for (const p of profiles) {
    const terms = p.keywordGroups.reduce((n, g) => n + g.terms.length, 0);
    console.log(`${p.theme}: ${p.keywordGroups.length} keyword groups, ${terms} terms, ${p.ownGaps.length} own gaps, ${p.seedPapers.length} seed papers.`);
  }
  console.log(`Done in ${((Date.now() - started) / 1000).toFixed(0)} s. Actual cost: $${(after.spentUsd - budget.spentUsd).toFixed(4)}.`);
}

main()
  .catch((e) => {
    console.error(e instanceof Error ? e.message : e);
    process.exitCode = 1;
  })
  .finally(closeDb);
