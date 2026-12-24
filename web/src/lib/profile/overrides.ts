import type { KeywordGroup, ThemeProfile } from "./schema";

/** Profile list fields the user can edit term by term. */
export type OverrideField = "keyword" | "methods" | "datasets" | "exclusions";

/** One user edit: add or remove a term. `group` places an added keyword in a concept group. */
export type ProfileOverride = { op: "add" | "remove"; field: OverrideField; term: string; group?: string };

/** Group that receives added keywords when no group is named. */
export const DEFAULT_ADD_GROUP = "My additions";

/** Case- and space-insensitive comparison key. */
const norm = (s: string) => s.trim().toLowerCase().replace(/\s+/g, " ");

/** Identity of an edit: the same field and term (the group does not matter). */
const sameTarget = (a: ProfileOverride, b: ProfileOverride) => a.field === b.field && norm(a.term) === norm(b.term);

/**
 * Record an edit. The latest edit of a term replaces earlier ones, so "remove then
 * re-add" restores the term and "add then remove" removes it, whatever the base says.
 */
export function addOverride(list: ProfileOverride[], o: ProfileOverride): ProfileOverride[] {
  const term = o.term.trim();
  if (!term) return list;
  return [...list.filter((x) => !sameTarget(x, o)), { ...o, term }];
}

/** Add `term` to a string list unless present (case-insensitive). */
function addTo(list: string[], term: string): string[] {
  return list.some((t) => norm(t) === norm(term)) ? list : [...list, term];
}

/** Remove `term` from a string list (case-insensitive). */
function removeFrom(list: string[], term: string): string[] {
  return list.filter((t) => norm(t) !== norm(term));
}

/** Apply one keyword edit to the concept groups. */
function editKeywords(groups: KeywordGroup[], o: ProfileOverride): KeywordGroup[] {
  if (o.op === "remove") {
    return groups.map((g) => ({ ...g, terms: removeFrom(g.terms, o.term) })).filter((g) => g.terms.length > 0);
  }
  if (groups.some((g) => g.terms.some((t) => norm(t) === norm(o.term)))) return groups;
  const name = o.group?.trim() || DEFAULT_ADD_GROUP;
  const i = groups.findIndex((g) => norm(g.concept) === norm(name));
  if (i < 0) return [...groups, { concept: name, importance: "related", terms: [o.term] }];
  return groups.map((g, j) => (j === i ? { ...g, terms: [...g.terms, o.term] } : g));
}

/** The effective profile: the base with the user's edits applied in order. Does not mutate `base`. */
export function applyOverrides(base: ThemeProfile, overrides: ProfileOverride[]): ThemeProfile {
  let p: ThemeProfile = { ...base, keywordGroups: base.keywordGroups.map((g) => ({ ...g, terms: [...g.terms] })) };
  for (const o of overrides) {
    if (o.field === "keyword") p = { ...p, keywordGroups: editKeywords(p.keywordGroups, o) };
    else p = { ...p, [o.field]: o.op === "add" ? addTo(p[o.field], o.term) : removeFrom(p[o.field], o.term) };
  }
  return p;
}
