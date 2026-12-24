import { RADAR } from "@/lib/config/radar";
import { THEMES } from "@/lib/config/themes";
import type { ThemeProfile } from "@/lib/profile/schema";
import { termMatcher } from "@/lib/run/prefilter";
import type { FeedItem } from "./feeds";

/** Milliseconds in a day. */
const DAY_MS = 86_400_000;

/** An item that passed the prefilter, with how many profile terms it matched. */
export type Candidate = FeedItem & { termHits: number };

/** Every term the Radar matches on: the profiles' keyword terms plus each theme's baseline vocabulary. */
export function radarTerms(profiles: ThemeProfile[]): string[] {
  const all = [...profiles.flatMap((p) => p.keywordGroups.flatMap((g) => g.terms)), ...THEMES.flatMap((t) => t.baseline)];
  return [...new Set(all.map((t) => t.trim().toLowerCase()).filter(Boolean))];
}

/** Is the item inside the window? Undated items count as seen now. */
export function inWindow(published: Date | null, now: Date, windowDays: number = RADAR.windowDays): boolean {
  if (!published) return true;
  const age = (now.getTime() - published.getTime()) / DAY_MS;
  return age <= windowDays;
}

/**
 * Pick the items worth analysing (Requirement 2): new URLs only, inside the window, matching at
 * least one profile term (specification releases are always kept: their titles are version
 * numbers). Duplicates across feeds keep the first. Best keyword match first, at most `max`.
 */
export function prefilterRadar(
  items: FeedItem[], profiles: ThemeProfile[], knownUrls: Set<string>, now: Date, max: number = RADAR.maxNewPerRefresh,
): { candidates: Candidate[]; overLimit: number } {
  const matchers = radarTerms(profiles).map(termMatcher);
  const seen = new Set<string>();
  const out: Candidate[] = [];
  for (const item of items) {
    if (knownUrls.has(item.url) || seen.has(item.url) || !inWindow(item.published, now)) continue;
    seen.add(item.url);
    const text = `${item.title} ${item.snippet}`.toLowerCase();
    const termHits = matchers.filter((m) => m.test(text)).length;
    if (termHits === 0 && item.kind !== "spec") continue;
    out.push({ ...item, termHits });
  }
  // Specs first (authoritative and rare), then by matched terms, then newest.
  out.sort((a, b) =>
    Number(b.kind === "spec") - Number(a.kind === "spec") || b.termHits - a.termHits ||
    (b.published?.getTime() ?? now.getTime()) - (a.published?.getTime() ?? now.getTime()));
  return { candidates: out.slice(0, max), overLimit: Math.max(0, out.length - max) };
}
