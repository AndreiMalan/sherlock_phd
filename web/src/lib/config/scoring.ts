/** Score component weights (spec §6.1, "Balanced"); they sum to 100. */
export type ScoreWeights = { relevance: number; journal: number; citations: number; recency: number };

/** The default "Balanced" weights. */
export const BALANCED_WEIGHTS: ScoreWeights = { relevance: 45, journal: 25, citations: 15, recency: 15 };

/** Journal points on the spec's 0–25 scale before weighting. */
export const JOURNAL_POINTS = {
  quartileBase: { Q1: 18, Q2: 13, Q3: 8, Q4: 3 },
  /** Extra points for position within the quartile (top of the band = full points). */
  withinQuartileMax: 4,
  /** Extra points for a preferred field (FSEGA category), capped here. */
  fieldMax: 3,
  /** Scale maximum: base + within + field. */
  max: 25,
} as const;

/**
 * Points per FSEGA category (the user's faculty classification in the JCR file).
 * InfoEconomics (business informatics) is the home field; order confirmed by the user 2026-12-24.
 */
export const FSEGA_FIELD_POINTS: Record<string, number> = { InfoEconomics: 3, "Core ECO": 2, Connex: 1 };

/** Relevance comes from the Screener on a 0–45 scale. */
export const RELEVANCE_MAX = 45;

/** Idea score weights (spec §6.3): sum 100; each sub-score 0–10 from the Contrarian's last review. */
export const IDEA_WEIGHTS = { gapStrength: 30, novelty: 25, feasibility: 25, profileFit: 20 } as const;
