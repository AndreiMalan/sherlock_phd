import { inArray, or } from "drizzle-orm";
import type { Db } from "@/lib/db/client";
import { journals } from "@/lib/db/schema";
import { normalizeIssn } from "./normalize";

/** Aggregated journal quality across all of a journal's WoS categories. */
export type JournalQuality = {
  name: string;
  issns: string[];
  bestAisQuartile: "Q1" | "Q2" | "Q3" | "Q4" | null;
  bestAis: number | null;
  /** Best AIS rank within a WoS category in the best quartile, e.g. { rank: 5, total: 120 }. */
  bestAisRank: { rank: number; total: number } | null;
  jif: number | null;
  categories: string[];
  fsegaCategories: string[];
  abdcRating: string | null;
  publisher: string | null;
};

const QUARTILES = ["Q1", "Q2", "Q3", "Q4"] as const;

/** Parse "5/120" into a rank and total; null if malformed. */
export function parseRank(text: string | null): { rank: number; total: number } | null {
  const m = /^\s*(\d+)\s*\/\s*(\d+)\s*$/.exec(text ?? "");
  if (!m) return null;
  const rank = Number(m[1]);
  const total = Number(m[2]);
  return rank >= 1 && total >= rank ? { rank, total } : null;
}

/** Distinct non-null values. */
function uniq(values: (string | null)[]): string[] {
  return [...new Set(values.filter((v): v is string => !!v))];
}

/**
 * Look up a journal by any of its ISSNs (print or electronic).
 * Returns the best AIS quartile across categories, or null if not in the JCR.
 */
export async function lookupJournalByIssn(db: Db, issns: string[]): Promise<JournalQuality | null> {
  const normalized = uniq(issns.map(normalizeIssn));
  if (!normalized.length) return null;
  const rows = await db
    .select()
    .from(journals)
    .where(or(inArray(journals.issn, normalized), inArray(journals.eissn, normalized)));
  if (!rows.length) return null;
  const best = QUARTILES.find((q) => rows.some((r) => r.aisQuartile === q)) ?? null;
  const aisValues = rows.map((r) => r.ais).filter((v): v is number => v != null);
  const ranks = rows
    .filter((r) => r.aisQuartile === best)
    .map((r) => parseRank(r.aisRank))
    .filter((r): r is { rank: number; total: number } => r !== null)
    .sort((a, b) => a.rank / a.total - b.rank / b.total);
  const jifValues = rows.map((r) => r.jif).filter((v): v is number => v != null);
  return {
    name: rows[0].name,
    issns: uniq(rows.flatMap((r) => [r.issn, r.eissn])),
    bestAisQuartile: best,
    bestAis: aisValues.length ? Math.max(...aisValues) : null,
    bestAisRank: ranks[0] ?? null,
    jif: jifValues.length ? Math.max(...jifValues) : null,
    categories: uniq(rows.map((r) => r.wosCategory)),
    fsegaCategories: uniq(rows.map((r) => r.fsegaCategory)),
    abdcRating: rows.find((r) => r.abdcRating)?.abdcRating ?? null,
    publisher: rows[0].publisher,
  };
}
