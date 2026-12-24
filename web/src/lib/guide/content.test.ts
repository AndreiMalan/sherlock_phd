import { describe, it, expect } from "vitest";
import { TABS } from "@/components/top-tabs";
import { GUIDE_TASKS } from "./content";

describe("guide content", () => {
  it("links every task to a real tab, with unique ids and at least one step", () => {
    const hrefs = new Set<string>(TABS.map((t) => t.href));
    expect(new Set(GUIDE_TASKS.map((t) => t.id)).size).toBe(GUIDE_TASKS.length);
    for (const t of GUIDE_TASKS) {
      expect(hrefs.has(t.where.href)).toBe(true);
      expect(TABS.find((x) => x.href === t.where.href)?.label).toBe(t.where.label);
      expect(t.steps.length).toBeGreaterThan(0);
    }
  });

  it("covers the workflows the user asked about: papers, gaps, ideas, full text, Radar, digest", () => {
    const ids = GUIDE_TASKS.map((t) => t.id);
    for (const id of ["find-papers", "gaps", "ideas", "full-text", "radar", "digest"]) expect(ids).toContain(id);
  });
});
