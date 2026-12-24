import fs from "node:fs";
import path from "node:path";
import type { AgentRunner } from "@/lib/agents/runner";
import { RADAR_FEEDS, type RadarKind } from "@/lib/config/radar";
import { THEME_IDS } from "@/lib/config/themes";
import type { Env } from "@/lib/config/env";
import type { Db } from "@/lib/db/client";
import type { ThemeProfile } from "@/lib/profile/schema";
import { getProfile } from "@/lib/profile/store";
import { analyseItems } from "./agent";
import { fetchFeeds, type FeedItem, type FeedsResult } from "./feeds";
import { prefilterRadar } from "./prefilter";
import { knownUrls, latestGapRefs, runPreprints, saveAnalysed } from "./store";

/** Saved feed items replayed in fixture mode (no network); dates are given as an age in days. */
export const FIXTURE_RADAR_FILE = "fixtures/sources/radar.json";

/** Reads the feeds for a refresh (live, or a fixture in tests and e2e). */
export type FeedLoader = (profiles: ThemeProfile[]) => Promise<FeedsResult>;

/** What a refresh did, for the run report and the Radar tab. */
export type RadarStats = {
  /** Items read from feeds and the latest run. */
  radarFetched: number;
  /** New items analysed and stored. */
  radarAdded: number;
  /** New matching items left for the next refresh (over the per-refresh cap). */
  radarWaiting: number;
  /** Feeds that failed or returned nothing, by name. */
  radarFeedsDown: string[];
};

/** Milliseconds in a day. */
const DAY_MS = 86_400_000;

/** Display name of a source id ("run" = preprints a run set aside). */
export function sourceName(id: string): string {
  return id === "run" ? "Preprint set aside by your last run" : (RADAR_FEEDS.find((f) => f.id === id)?.name ?? id);
}

/** Fixture loader: the saved items, dated relative to now so they fall inside the window. */
export function fixtureFeedLoader(file: string, now: () => Date = () => new Date()): FeedLoader {
  return async () => {
    type Saved = { url: string; title: string; snippet: string; source: string; kind: RadarKind; ageDays: number | null };
    const saved = JSON.parse(fs.readFileSync(file, "utf8")) as Saved[];
    const t = now().getTime();
    const items = saved.map(({ ageDays, ...rest }): FeedItem => ({ ...rest, published: ageDays === null ? null : new Date(t - ageDays * DAY_MS) }));
    return { items, failed: [], empty: [] };
  };
}

/** The feed loader for this environment: saved items in fixture mode, else the live feeds. */
export function feedLoaderFor(env: Env): FeedLoader {
  if (env.SHERLOCK_AGENT_MODE === "fixture") {
    return fixtureFeedLoader(path.resolve(/*turbopackIgnore: true*/ process.cwd(), FIXTURE_RADAR_FILE));
  }
  return (profiles) => fetchFeeds(profiles);
}

/** The current profiles of all themes that have one. */
async function currentProfiles(db: Db): Promise<ThemeProfile[]> {
  const stored = await Promise.all(THEME_IDS.map((t) => getProfile(db, t)));
  return stored.flatMap((s) => (s ? [s.profile] : []));
}

/**
 * Refresh the AI Radar (spec §5 step 10): read the feeds and the latest run's set-aside preprints,
 * keep new matching items, analyse them in one Opus call, score and store them. Items are analysed
 * once (cached by URL), so a refresh with nothing new costs nothing. Budget errors propagate.
 */
export async function refreshRadar(
  db: Db, runner: AgentRunner, loadFeeds: FeedLoader, opts: { runId?: string; profiles?: ThemeProfile[]; now?: Date } = {},
): Promise<RadarStats> {
  const now = opts.now ?? new Date();
  const profiles = opts.profiles ?? (await currentProfiles(db));
  const feeds = await loadFeeds(profiles);
  const items = [...feeds.items, ...(await runPreprints(db))];
  const known = await knownUrls(db, items.map((i) => i.url));
  const { candidates, overLimit } = prefilterRadar(items, profiles, known, now);
  const gaps = await latestGapRefs(db);
  const verdicts = await analyseItems(runner, profiles, gaps, candidates, sourceName, { runId: opts.runId });
  const rows = candidates.flatMap((item, i) => {
    const analysis = verdicts.get(i);
    return analysis ? [{ item, analysis }] : [];
  });
  const added = await saveAnalysed(db, rows, now);
  return {
    radarFetched: items.length,
    radarAdded: added,
    radarWaiting: overLimit + (candidates.length - rows.length),
    radarFeedsDown: [...feeds.failed, ...feeds.empty],
  };
}
