import { QUERY_DEFAULTS } from "@/lib/config/run";
import type { ThemeId } from "@/lib/config/themes";
import type { KeywordGroup, ThemeProfile } from "@/lib/profile/schema";

/** One planned search: a boolean query tagged with its theme and the concepts it combines. */
export type PlannedQuery = { theme: ThemeId; query: string; concepts: string[] };

/** A term as a query token: quoted if it has several words; characters that break the syntax removed. */
export function quoteTerm(term: string): string {
  const t = term.replace(/["()]/g, " ").replace(/\s+/g, " ").trim();
  if (!t) return "";
  // A bare boolean keyword would be read as an operator.
  return /\s/.test(t) || /^(AND|OR|NOT)$/.test(t) ? `"${t}"` : t;
}

/** The OR-clause for a group: its first `termsPerClause` usable terms. */
export function groupClause(group: KeywordGroup, termsPerClause: number = QUERY_DEFAULTS.termsPerClause): string {
  const terms = [...new Set(group.terms.map(quoteTerm).filter(Boolean))].slice(0, termsPerClause);
  return terms.length > 1 ? `(${terms.join(" OR ")})` : (terms[0] ?? "");
}

/**
 * Plan the searches for one theme. The first core group is the anchor (the researcher's
 * main object of study); each query is anchor AND another group, core groups first, then
 * related ones. Below the minimum, the second core group becomes a second anchor. An optional
 * focus is ANDed to every query. Queries over the length limit lose terms until they fit.
 */
export function planQueries(
  profile: ThemeProfile,
  focus?: string,
  termsPerClause: number = QUERY_DEFAULTS.termsPerClause,
): PlannedQuery[] {
  const core = profile.keywordGroups.filter((g) => g.importance === "core");
  const related = profile.keywordGroups.filter((g) => g.importance === "related");
  const ordered = [...core, ...related];
  if (ordered.length === 0) return [];
  const focusClause = focus?.trim() ? quoteTerm(focus) : "";

  /** Build one query, shrinking clauses until it fits the length limit. */
  const build = (groups: KeywordGroup[]): PlannedQuery | null => {
    for (let n = termsPerClause; n >= 1; n--) {
      const parts = [...groups.map((g) => groupClause(g, n)), focusClause].filter(Boolean);
      const query = parts.join(" AND ");
      if (query && query.length <= QUERY_DEFAULTS.maxQueryChars) return { theme: profile.theme, query, concepts: groups.map((g) => g.concept) };
    }
    return null;
  };

  const queries: PlannedQuery[] = [];
  const seen = new Set<string>();
  // A AND B and B AND A are the same search: key on the unordered set of groups.
  const add = (q: PlannedQuery | null) => {
    const key = q ? [...q.concepts].sort().join("\u0000") : "";
    if (q && !seen.has(key) && queries.length < QUERY_DEFAULTS.maxQueries) {
      seen.add(key);
      queries.push(q);
    }
  };

  if (ordered.length === 1) add(build([ordered[0]]));
  const anchors = core.length > 0 ? core : ordered;
  for (const anchor of anchors) {
    for (const other of ordered) if (other !== anchor) add(build([anchor, other]));
    if (queries.length >= QUERY_DEFAULTS.minQueries) break;
  }
  return queries;
}
