import { getTheme, type ThemeId } from "@/lib/config/themes";

/** What a run is about, as shown on its progress box. */
export type RunScope = { themes: ThemeId[]; fromYear: number; toYear: number; focus: string | null };

/**
 * One line naming what a run analyses, e.g. "AI orchestration · 2025–2026 · top 5 · focus: agent
 * evaluation". A digest says so first. Empty until the scope is known (a just-started run).
 */
export function runScopeLabel(scope: RunScope | undefined, topN: number, kind: "run" | "digest"): string {
  if (!scope) return "";
  const themes = scope.themes.map((t) => getTheme(t).label).join(" + ");
  const years = scope.fromYear === scope.toYear ? `${scope.fromYear}` : `${scope.fromYear}–${scope.toYear}`;
  const parts = [kind === "digest" ? `Weekly digest: ${themes}` : themes, years, `top ${topN}`];
  if (scope.focus) parts.push(`focus: ${scope.focus}`);
  return parts.join(" · ");
}
