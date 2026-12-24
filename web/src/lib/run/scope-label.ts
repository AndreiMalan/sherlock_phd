import { IDEA_LEVELS } from "@/lib/config/run";
import { getTheme, type ThemeId } from "@/lib/config/themes";

/** What a run is about, as shown on its progress box. */
export type RunScope = { themes: ThemeId[]; fromYear: number; toYear: number; focus: string | null };

/**
 * One line naming what a run analyses, e.g. "AI orchestration · 2025–2026 · top 5 · focus: agent
 * evaluation". A digest says so first; an ideas run says what it writes ("3 more easy ideas · …").
 * Empty until the scope is known (a just-started run).
 */
export function runScopeLabel(
  scope: RunScope | undefined,
  topN: number,
  kind: "run" | "digest" | "ideas",
  request?: { effort: string; count: number } | null,
): string {
  if (!scope) return "";
  const themes = scope.themes.map((t) => getTheme(t).label).join(" + ");
  if (kind === "ideas" && request) {
    const level = IDEA_LEVELS.find((l) => l.code === request.effort)?.label.toLowerCase() ?? request.effort;
    return `${request.count} more ${level} ${request.count === 1 ? "idea" : "ideas"} · ${themes} · from the gaps of a top ${topN} run`;
  }
  const years = scope.fromYear === scope.toYear ? `${scope.fromYear}` : `${scope.fromYear}–${scope.toYear}`;
  const parts = [kind === "digest" ? `Weekly digest: ${themes}` : themes, years, `top ${topN}`];
  if (scope.focus) parts.push(`focus: ${scope.focus}`);
  return parts.join(" · ");
}
