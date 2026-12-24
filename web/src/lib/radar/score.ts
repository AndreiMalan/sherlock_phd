import { RADAR, type RadarKind } from "@/lib/config/radar";

/** Milliseconds in a day. */
const DAY_MS = 86_400_000;

/** A Radar score and its parts (each in points), shown on the item. */
export type RadarScore = { total: number; relevance: number; recency: number; authority: number };

/**
 * Score 0–100 (Requirement 4, spec §6.4): relevance (0–10 scaled to its weight) + recency (full on
 * the day, falling linearly to 0 at the window's end) + authority by source kind. `date` is the
 * published date, or the first-seen date for undated items.
 */
export function radarScore(relevance: number, date: Date, kind: RadarKind, now: Date): RadarScore {
  const w = RADAR.weights;
  const age = Math.max(0, (now.getTime() - date.getTime()) / DAY_MS);
  const rel = (Math.min(10, Math.max(0, relevance)) / 10) * w.relevance;
  const rec = Math.max(0, 1 - age / RADAR.windowDays) * w.recency;
  const auth = RADAR.authority[kind];
  const round = (x: number) => Math.round(x * 10) / 10;
  return { total: round(rel + rec + auth), relevance: round(rel), recency: round(rec), authority: auth };
}
