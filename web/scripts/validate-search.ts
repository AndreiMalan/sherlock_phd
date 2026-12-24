/**
 * CLI: check search recall without any Claude call. Plans the queries from the stored profiles,
 * searches the configured sources, merges and prefilters exactly as a run does, and reports how
 * many of the user's seed papers (the ground truth: papers already judged relevant) were found
 * and how many would survive the prefilter's candidate limit.
 * Usage (from web/):  npx tsx --env-file=.env.local scripts/validate-search.ts [fromYear] [toYear]
 *   [--terms=N] (terms per concept) [--field=title_and_abstract|default] [--theme=urbanism]
 *   [--cache=name] (save hits to .data/validation the first time, reuse them after: no cost)
 * Cost: one OpenAlex call per query (~$0.001 each, from its free daily budget). Prints counts and
 * titles only to this terminal.
 */
import fs from "node:fs";
import path from "node:path";
import { loadEnv } from "../src/lib/config/env";
import { RUN_LIMITS, SOURCE_DEFAULTS } from "../src/lib/config/run";
import { THEME_IDS, type ThemeId } from "../src/lib/config/themes";
import { closeDb, getDb } from "../src/lib/db/client";
import { getProfile } from "../src/lib/profile/store";
import type { ThemeProfile } from "../src/lib/profile/schema";
import { dedupe, hitsFor, type Hit } from "../src/lib/run/dedupe";
import { prefilter } from "../src/lib/run/prefilter";
import { planQueries } from "../src/lib/run/queries";
import type { FoundPaper } from "../src/lib/run/types";
import { collectSeeds } from "../src/lib/seeds/collect";
import { sameTitle } from "../src/lib/seeds/titles";
import { createOpenAlexSource, type OpenAlexSearchField } from "../src/lib/sources/openalex";
import { activeSources } from "../src/lib/sources/registry";

/** Is `seed` among `papers` (by DOI or fuzzy title)? Returns its index or -1. */
function findSeed(seed: { doi: string | null; title: string | null }, papers: FoundPaper[]): number {
  return papers.findIndex((p) => (seed.doi && p.doi === seed.doi) || (seed.title && sameTitle(seed.title, p.title)));
}

/** Search one theme and report recall of its seed papers. */
async function validateTheme(
  theme: ThemeId, profile: ThemeProfile, fromYear: number, toYear: number, terms?: number, field?: OpenAlexSearchField, cache?: string,
) {
  const env = loadEnv();
  const sources = field ? [createOpenAlexSource(env.OPENALEX_API_KEY!, {}, field)] : activeSources(env).sources;
  const queries = planQueries(profile, undefined, terms);
  const cacheFile = cache ? path.join(CACHE_DIR, `${cache}-${theme}.json`) : null;
  const cached = cacheFile && fs.existsSync(cacheFile) ? (JSON.parse(fs.readFileSync(cacheFile, "utf8")) as Hit[]) : null;
  const hits: Hit[] = cached ?? [];
  let failed = 0;
  for (const q of cached ? [] : queries) {
    for (const s of sources) {
      try {
        const found = await s.search(q.query, { fromYear, toYear, maxResults: SOURCE_DEFAULTS.resultsPerQuery });
        hits.push(...hitsFor(found, theme, q.query));
      } catch (e) {
        failed++;
        console.log(`  query failed: ${e instanceof Error ? e.message : e}`);
      }
    }
  }
  if (cacheFile && !cached) {
    fs.mkdirSync(CACHE_DIR, { recursive: true });
    fs.writeFileSync(cacheFile, JSON.stringify(hits));
  }
  const found = dedupe(hits);
  // No "known" list here: the point is to see whether the seed papers would be found and kept.
  const { toScreen, setAside, overLimit } = prefilter(found, [profile], [], RUN_LIMITS.maxCandidates);

  const seeds = (await collectSeeds(env)).seeds.filter((s) => s.themes.includes(theme) && !s.own && s.relevant !== false && s.title);
  const inRange = seeds.filter((s) => s.year === null || (s.year >= fromYear && s.year <= toYear));
  const rows = inRange.map((s) => {
    const iFound = findSeed(s, found);
    const iKept = findSeed(s, toScreen);
    const aside = iFound >= 0 && iKept < 0 ? setAside.find((a) => a.paper === found[iFound])?.reason ?? "over the limit" : null;
    return { title: s.title!, year: s.year, found: iFound >= 0, keptRank: iKept >= 0 ? iKept + 1 : null, aside };
  });
  const nFound = rows.filter((r) => r.found).length;
  const nKept = rows.filter((r) => r.keptRank !== null).length;

  console.log(`\n== ${theme}: ${queries.length} queries × ${sources.length} source(s), ${failed} failed`);
  console.log(`   ${hits.length} hits → ${found.length} unique papers → ${toScreen.length} candidates (${overLimit} over the limit, ${setAside.length} set aside)`);
  console.log(`   Seed papers in ${fromYear}–${toYear}: ${inRange.length}; found ${nFound} (${pct(nFound, inRange.length)}); kept as candidates ${nKept} (${pct(nKept, inRange.length)})`);
  const ranks = rows.flatMap((r) => (r.keptRank ? [r.keptRank] : [])).sort((a, b) => a - b);
  if (ranks.length) console.log(`   Prefilter rank of kept seeds: median ${ranks[Math.floor(ranks.length / 2)]}, worst ${ranks[ranks.length - 1]}`);
  // Where the found seeds fall without the cap: the cap a run would need to keep them all.
  const uncapped = prefilter(found, [profile], [], Number.MAX_SAFE_INTEGER).toScreen;
  const all = rows.flatMap((r) => { const i = findSeed(inRange.find((x) => x.title === r.title)!, uncapped); return i >= 0 ? [i + 1] : []; }).sort((a, b) => a - b);
  if (all.length) console.log(`   Uncapped prefilter ranks of found seeds (of ${uncapped.length}): ${all.join(", ")}`);
  for (const r of rows.filter((x) => !x.keptRank)) console.log(`   ✗ ${r.found ? `found but ${r.aside}` : "not found"}: ${r.title} (${r.year ?? "?"})`);
}

/** Where `--cache=name` keeps search hits, so a re-analysis costs nothing (gitignored). */
const CACHE_DIR = ".data/validation";

/** "12 of 20" as a percentage. */
const pct = (n: number, d: number) => (d ? `${Math.round((n / d) * 100)}%` : "n/a");

/** Run the check for every theme that has a profile. */
async function main() {
  const now = new Date().getFullYear();
  const args = process.argv.slice(2);
  const flag = (name: string) => args.find((a) => a.startsWith(`--${name}=`))?.split("=")[1];
  const years = args.filter((a) => !a.startsWith("--"));
  const fromYear = Number(years[0] ?? now - 9);
  const toYear = Number(years[1] ?? now);
  const terms = flag("terms") ? Number(flag("terms")) : undefined;
  const field = flag("field") as OpenAlexSearchField | undefined;
  const only = flag("theme") as ThemeId | undefined;
  const cache = flag("cache");
  console.log(`Terms per concept: ${terms ?? "default"}; OpenAlex field: ${field ?? "configured"}`);
  const db = await getDb();
  for (const theme of THEME_IDS) {
    if (only && theme !== only) continue;
    const stored = await getProfile(db, theme);
    if (!stored) console.log(`\n== ${theme}: no profile, skipped`);
    else await validateTheme(theme, stored.profile, fromYear, toYear, terms, field, cache);
  }
}

main()
  .catch((e) => {
    console.error(e instanceof Error ? e.message : e);
    process.exitCode = 1;
  })
  .finally(() => closeDb());
