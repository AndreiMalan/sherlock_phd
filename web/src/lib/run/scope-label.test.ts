import { describe, it, expect } from "vitest";
import { getTheme } from "@/lib/config/themes";
import { runScopeLabel } from "./scope-label";

describe("runScopeLabel", () => {
  it("names theme, years, top N and focus", () => {
    const o = getTheme("orchestration").label;
    expect(runScopeLabel({ themes: ["orchestration"], fromYear: 2025, toYear: 2026, focus: "agent evaluation" }, 5, "run")).toBe(`${o} · 2025–2026 · top 5 · focus: agent evaluation`);
  });

  it("joins both themes, shows one year once, marks a digest, and is empty without a scope", () => {
    const both = `${getTheme("urbanism").label} + ${getTheme("orchestration").label}`;
    expect(runScopeLabel({ themes: ["urbanism", "orchestration"], fromYear: 2026, toYear: 2026, focus: null }, 10, "run")).toBe(`${both} · 2026 · top 10`);
    expect(runScopeLabel({ themes: ["urbanism"], fromYear: 2025, toYear: 2026, focus: null }, 5, "digest")).toMatch(/^Weekly digest: /);
    expect(runScopeLabel(undefined, 5, "run")).toBe("");
  });
});
