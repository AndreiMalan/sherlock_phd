import { BALANCED_WEIGHTS, FSEGA_FIELD_POINTS, JOURNAL_POINTS, RELEVANCE_MAX, type ScoreWeights } from "@/lib/config/scoring";
import type { JournalQuality } from "@/lib/jcr/lookup";

/** Points per component (already weighted) and the 0–100 total. */
export type ScoreBreakdown = { relevance: number; journal: number; citations: number; recency: number; total: number };

/** Lower bound of the percentile band for each AIS quartile (Q1 = top 25%). */
const QUARTILE_FLOOR = { Q1: 0.75, Q2: 0.5, Q3: 0.25, Q4: 0 } as const;

/** Round to one decimal (scores are displayed that way). */
const r1 = (n: number) => Math.round(n * 10) / 10;

/**
 * Journal points on the 0–25 scale: quartile base + up to 4 for the position within the
 * quartile (from the AIS rank) + up to 3 for a preferred FSEGA field. 0 when not in the JCR.
 */
export function journalPoints(j: JournalQuality | null): number {
  if (!j?.bestAisQuartile) return 0;
  const q = j.bestAisQuartile;
  let within = 0;
  if (j.bestAisRank) {
    const percentile = 1 - (j.bestAisRank.rank - 1) / j.bestAisRank.total; // rank 1 = 1.0
    within = Math.min(1, Math.max(0, (percentile - QUARTILE_FLOOR[q]) / 0.25)) * JOURNAL_POINTS.withinQuartileMax;
  }
  const field = Math.min(JOURNAL_POINTS.fieldMax, Math.max(0, ...j.fsegaCategories.flatMap((c) => c.split("/")).map((c) => FSEGA_FIELD_POINTS[c.trim()] ?? 0)));
  return Math.min(JOURNAL_POINTS.max, JOURNAL_POINTS.quartileBase[q] + within + field);
}

/** Citations per year since publication (the publication year counts as one year). */
export function citationsPerYear(citedBy: number, year: number | null, currentYear: number): number {
  if (year === null) return 0;
  return citedBy / Math.max(1, currentYear - year + 1);
}

/** Percentile (0–1) of each value among all values; ties share the higher rank; a single value gets 1. */
export function percentiles(values: number[]): number[] {
  if (values.length <= 1) return values.map(() => 1);
  const sorted = [...values].sort((a, b) => a - b);
  return values.map((v) => {
    let below = 0;
    while (below < sorted.length && sorted[below] <= v) below++;
    return (below - 1) / (sorted.length - 1);
  });
}

/** Recency on 0–1: linear from the start of the year range (0) to its end (1). */
export function recencyFraction(year: number | null, fromYear: number, toYear: number): number {
  if (year === null) return 0;
  if (toYear <= fromYear) return 1;
  return Math.min(1, Math.max(0, (year - fromYear) / (toYear - fromYear)));
}

/**
 * The recommendation score (spec §6.1). Each component is scaled to its weight, so changing
 * the weights later only changes how much each part counts.
 */
export function scorePaper(
  input: { relevance: number; journal: JournalQuality | null; citationPercentile: number; year: number | null; fromYear: number; toYear: number },
  weights: ScoreWeights = BALANCED_WEIGHTS,
): ScoreBreakdown {
  const relevance = r1((Math.min(RELEVANCE_MAX, Math.max(0, input.relevance)) / RELEVANCE_MAX) * weights.relevance);
  const journal = r1((journalPoints(input.journal) / JOURNAL_POINTS.max) * weights.journal);
  const citations = r1(Math.min(1, Math.max(0, input.citationPercentile)) * weights.citations);
  const recency = r1(recencyFraction(input.year, input.fromYear, input.toYear) * weights.recency);
  return { relevance, journal, citations, recency, total: r1(relevance + journal + citations + recency) };
}
