/**
 * CLI: check the AI Radar feeds (Phase 6 live check).
 * Usage (from web/):
 *   npx tsx --env-file=.env.local scripts/radar.ts           # dry run: fetch + prefilter, no Claude call, no cost
 *   npx tsx --env-file=.env.local scripts/radar.ts --live    # also analyse new items (one Opus call; prints the estimate first)
 */
import { budgetSummary } from "../src/lib/budget/budget";
import { getRunner } from "../src/lib/agents/runner";
import { loadEnv } from "../src/lib/config/env";
import { THEME_IDS } from "../src/lib/config/themes";
import { closeDb, getDb } from "../src/lib/db/client";
import { getProfile } from "../src/lib/profile/store";
import { estimateRadarUsd } from "../src/lib/radar/agent";
import { fetchFeeds } from "../src/lib/radar/feeds";
import { prefilterRadar } from "../src/lib/radar/prefilter";
import { refreshRadar } from "../src/lib/radar/refresh";
import { knownUrls, listRadar, runPreprints } from "../src/lib/radar/store";

/** Fetch the feeds and show what a refresh would analyse; with --live, run the refresh. */
async function main() {
  const live = process.argv.includes("--live");
  const db = await getDb();
  const env = loadEnv();
  const profiles = (await Promise.all(THEME_IDS.map((t) => getProfile(db, t)))).flatMap((s) => (s ? [s.profile] : []));
  const feeds = await fetchFeeds(profiles);
  const bySource = new Map<string, number>();
  for (const i of feeds.items) bySource.set(i.source, (bySource.get(i.source) ?? 0) + 1);
  console.log("Items per feed:", Object.fromEntries(bySource));
  console.log("Failed:", feeds.failed, "Empty:", feeds.empty);
  const items = [...feeds.items, ...(await runPreprints(db))];
  const now = new Date();
  const { candidates, overLimit } = prefilterRadar(items, profiles, await knownUrls(db, items.map((i) => i.url)), now);
  console.log(`${candidates.length} new matching items (${overLimit} over the cap); estimate up to $${estimateRadarUsd(candidates.length).toFixed(2)}`);
  for (const c of candidates) console.log(`  [${c.kind}/${c.source}] ${c.published?.toISOString().slice(0, 10) ?? "undated"} ${c.title.slice(0, 90)} (${c.termHits} terms)`);
  if (live) {
    console.log("Budget before:", (await budgetSummary(db)).spentUsd.toFixed(2));
    const stats = await refreshRadar(db, getRunner(db, env), async () => feeds, { profiles, now });
    console.log("Refresh:", stats);
    for (const e of (await listRadar(db)).slice(0, 10)) console.log(`  ${e.score.total} ${e.title.slice(0, 80)} | ${e.analysis.whyItMatters.slice(0, 100)}`);
    console.log("Budget after:", (await budgetSummary(db)).spentUsd.toFixed(2));
  }
  await closeDb();
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
