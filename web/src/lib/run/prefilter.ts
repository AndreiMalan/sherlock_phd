import { PREFILTER_DEFAULTS, RUN_LIMITS } from "@/lib/config/run";
import type { ThemeProfile } from "@/lib/profile/schema";
import { sameTitle } from "@/lib/seeds/titles";
import type { FoundPaper } from "./types";

/** Why a paper was set aside before screening. */
export type SetAsideReason =
  | "retracted" | "suspected hijacked journal" | "preprint or other non-journal item" | "already in your collection"
  // Digest runs only (weekly "What's new"):
  | "published before the last digest" | "shown in an earlier run";

/** Where a paper was published, for ranking: a journal, a conference, or neither (not ranked). */
export type VenueKind = "journal" | "conference" | null;

/**
 * Journal articles (journal or unknown venue) and conference papers are ranked; preprints and
 * repository postings (arXiv, Zenodo, SSRN), datasets, theses and the like are not.
 */
export function venueKind(p: { type: string | null; venueType: string | null }): VenueKind {
  const type = p.type ?? "";
  if (p.venueType === "repository") return null;
  if ((PREFILTER_DEFAULTS.conferenceTypes as readonly string[]).includes(type)) return "conference";
  if (!(PREFILTER_DEFAULTS.journalTypes as readonly string[]).includes(type)) return null;
  if (p.venueType === null || p.venueType === "journal") return "journal";
  return p.venueType === "conference" ? "conference" : null;
}

/** Prefilter result: papers to screen (best first) and papers set aside, with reasons. */
export type PrefilterResult = {
  toScreen: (FoundPaper & { keywordScore: number })[];
  setAside: { paper: FoundPaper; reason: SetAsideReason }[];
  /** Papers dropped because only the best `maxCandidates` are screened. */
  overLimit: number;
};

/** Escape a string for use inside a RegExp. */
const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** A matcher for a term as a whole word or phrase, case-insensitive. */
export function termMatcher(term: string): RegExp {
  return new RegExp(`(^|[^\\p{L}\\p{N}])${escape(term.trim().toLowerCase())}($|[^\\p{L}\\p{N}])`, "u");
}

/** Keyword score of one paper against the profiles of its themes. */
export function keywordScore(paper: FoundPaper, profiles: ThemeProfile[]): number {
  const text = `${paper.title} ${paper.abstract ?? ""}`.toLowerCase();
  let score = paper.queryHits * PREFILTER_DEFAULTS.queryHitWeight;
  const counted = new Set<string>();
  for (const profile of profiles.filter((p) => paper.themes.includes(p.theme))) {
    for (const g of profile.keywordGroups) {
      const weight = g.importance === "core" ? PREFILTER_DEFAULTS.coreWeight : PREFILTER_DEFAULTS.relatedWeight;
      for (const t of g.terms) {
        const key = t.trim().toLowerCase();
        if (key && !counted.has(key) && termMatcher(key).test(text)) {
          counted.add(key);
          score += weight;
        }
      }
    }
  }
  return score;
}

/**
 * Keep journal articles worth screening: drop retracted papers, suspected hijacked
 * journals, non-journal items (kept aside for AI Radar) and papers already in the user's
 * collection; rank the rest by keyword score and keep the best `maxCandidates`.
 */
export function prefilter(
  papers: FoundPaper[],
  profiles: ThemeProfile[],
  known: { doi: string | null; title: string | null }[],
  maxCandidates: number = RUN_LIMITS.maxCandidates,
): PrefilterResult {
  const knownDois = new Set(known.flatMap((k) => (k.doi ? [k.doi] : [])));
  const knownTitles = known.flatMap((k) => (k.title ? [k.title] : []));
  const setAside: PrefilterResult["setAside"] = [];
  const keep: PrefilterResult["toScreen"] = [];
  for (const paper of papers) {
    const reason: SetAsideReason | null = paper.isRetracted
      ? "retracted"
      : paper.suspectHijacked
        ? "suspected hijacked journal"
        : venueKind(paper) === null
          ? "preprint or other non-journal item"
          : (paper.doi && knownDois.has(paper.doi)) || knownTitles.some((t) => sameTitle(t, paper.title))
            ? "already in your collection"
            : null;
    if (reason) setAside.push({ paper, reason });
    else keep.push({ ...paper, keywordScore: keywordScore(paper, profiles) });
  }
  // Rank fusion first (it uses each search engine's own relevance order, and works for papers
  // whose abstract is missing); keyword score and citations break ties.
  keep.sort((a, b) => b.fusion - a.fusion || b.keywordScore - a.keywordScore || b.citedBy - a.citedBy);
  return { toScreen: keep.slice(0, maxCandidates), setAside, overLimit: Math.max(0, keep.length - maxCandidates) };
}
