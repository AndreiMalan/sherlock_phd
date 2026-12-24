import path from "node:path";
import { describe, it, expect, beforeEach } from "vitest";
import { createDb, type Db } from "@/lib/db/client";
import { saveBudgetSettings } from "@/lib/budget/budget";
import { BudgetExceededError } from "@/lib/agents/errors";
import { createClaudeRunner, createFixtureRunner, type AgentRunner, type MessagesClient } from "@/lib/agents/runner";
import type { SeedDoc } from "@/lib/seeds/types";
import { buildProfilePrompt, buildProfiles, cleanProfile, estimateProfileBuildUsd } from "./builder";
import { editProfile, getProfile } from "./store";
import type { ThemeProfile } from "./schema";

const FIXTURES = path.resolve("fixtures/agents");

/** A seed with defaults. */
function seed(over: Partial<SeedDoc>): SeedDoc {
  return {
    id: "x", path: "Literature_review/x.pdf", kind: "pdf", themes: ["urbanism"], own: false,
    title: "x", doi: null, year: null, relevant: null, excerpt: "text", ...over,
  };
}

const SEEDS: SeedDoc[] = [
  seed({ id: "own", path: "Assignment/Paper.tex", kind: "tex", own: true, title: "My <own> paper", excerpt: "Gap 1: seasons & bias" }),
  seed({ id: "both", themes: ["urbanism", "orchestration"], own: true, title: "Agentic dataset paper" }),
  seed({ id: "rel", kind: "selection", relevant: true, title: "Street view imagery in urban analytics and gis: A review", doi: "10.1016/j.landurbplan.2021.104217", year: 2021 }),
  seed({ id: "irr", relevant: false, title: "The real-time city? Big data and smart urbanism" }),
];

/** A runner returning `profiles` as if Claude had answered. */
function stubRunner(profiles: Partial<ThemeProfile>[]): AgentRunner {
  return { mode: "live", run: async () => ({ profiles }) as never };
}

/** A minimal valid profile. */
function profile(theme: ThemeProfile["theme"], seedPapers: ThemeProfile["seedPapers"] = []): ThemeProfile {
  return { theme, summary: "s", keywordGroups: [{ concept: "c", importance: "core", terms: ["t"] }], methods: [], datasets: [], exclusions: [], ownGaps: [], seedPapers };
}

let db: Db;
beforeEach(async () => {
  db = await createDb();
});

describe("buildProfilePrompt", () => {
  const prompt = buildProfilePrompt(SEEDS);

  it("lists each document once with themes, ownership, label and escaped text", () => {
    expect(prompt.match(/<document /g)).toHaveLength(4);
    expect(prompt).toContain('ref="D2" themes="urbanism,orchestration" own="true"');
    expect(prompt).not.toContain("Assignment/Paper.tex"); // no file paths (they contain personal names)
    expect(prompt).toContain('user_label="relevant"');
    expect(prompt).toContain('user_label="not-relevant"');
    expect(prompt).toContain("<title>My &lt;own&gt; paper</title>");
    expect(prompt).toContain("Gap 1: seasons &amp; bias");
    expect(prompt).toContain('doi="10.1016/j.landurbplan.2021.104217"');
  });

  it("puts documents before themes and the baseline vocabulary of both themes", () => {
    expect(prompt.indexOf("<documents>")).toBeLessThan(prompt.indexOf("<themes>"));
    expect(prompt).toContain('<theme id="urbanism"');
    expect(prompt).toContain("contrarian agents");
    expect(prompt).toContain("green view index");
  });

  it("estimates cost from prompt size plus the full output budget", () => {
    expect(estimateProfileBuildUsd(SEEDS)).toBeGreaterThan(0.32); // 16K output tokens of Opus alone = $0.32
    expect(estimateProfileBuildUsd(SEEDS)).toBeLessThan(0.4);
  });
});

describe("cleanProfile", () => {
  it("drops blank/duplicate terms and empty groups, and maps gap sources back to paths", () => {
    const messy: ThemeProfile = {
      ...profile("urbanism"),
      summary: "  s  ",
      keywordGroups: [
        { concept: "A", importance: "core", terms: [" SVI ", "svi", "", "Mapillary"] },
        { concept: "B", importance: "related", terms: ["mapillary", "  "] },
      ],
      methods: ["CLIP", "clip "],
      ownGaps: [
        { title: "Seasons", description: "d", source: "D1" },
        { title: "Other", description: "d", source: "D99" },
        { title: " ", description: "blank", source: "D1" },
      ],
    };
    const clean = cleanProfile(messy, SEEDS);
    expect(clean.summary).toBe("s");
    expect(clean.keywordGroups).toEqual([{ concept: "A", importance: "core", terms: ["SVI", "Mapillary"] }]);
    expect(clean.methods).toEqual(["CLIP"]);
    expect(clean.ownGaps.map((g) => g.source)).toEqual(["Assignment/Paper.tex", "D99"]);
  });
});

describe("buildProfiles", () => {
  it("builds both themes from the fixture and saves them as fixture-sourced", async () => {
    const out = await buildProfiles(db, createFixtureRunner(FIXTURES), SEEDS);
    expect(out.map((p) => p.theme)).toEqual(["urbanism", "orchestration"]);
    const stored = await getProfile(db, "orchestration");
    expect(stored?.source).toBe("fixture");
    expect(stored?.profile.keywordGroups.flatMap((g) => g.terms)).toContain("contrarian agents");
  });

  it("drops seed papers that are not among the seeds and takes metadata from the seed", async () => {
    const out = await buildProfiles(db, stubRunner([
      profile("urbanism", [
        { title: "Street View Imagery in Urban Analytics and GIS: a review", year: 1999, doi: "10.9/wrong", own: true },
        { title: "A paper the model invented", year: 2024, doi: null, own: false },
        { title: "street view imagery in urban analytics and gis: a review", year: null, doi: null, own: false }, // duplicate
      ]),
      profile("orchestration"),
    ]), SEEDS);
    expect(out[0].seedPapers).toEqual([
      { title: "Street view imagery in urban analytics and gis: A review", year: 2021, doi: "10.1016/j.landurbplan.2021.104217", own: false },
    ]);
  });

  it("fails without saving when a theme is missing", async () => {
    await expect(buildProfiles(db, stubRunner([profile("urbanism")]), SEEDS)).rejects.toThrow(/AI orchestration/);
    expect(await getProfile(db, "urbanism")).toBeNull();
  });

  it("keeps the user's edits when profiles are rebuilt", async () => {
    await buildProfiles(db, createFixtureRunner(FIXTURES), SEEDS);
    await editProfile(db, "urbanism", { op: "add", field: "keyword", term: "night-time lights" });
    await buildProfiles(db, stubRunner([profile("urbanism"), profile("orchestration")]), SEEDS);
    const stored = (await getProfile(db, "urbanism"))!;
    expect(stored.source).toBe("live");
    expect(stored.profile.keywordGroups.flatMap((g) => g.terms)).toEqual(["t", "night-time lights"]);
  });

  it("propagates a budget stop without calling Claude", async () => {
    await saveBudgetSettings(db, { runCapUsd: 0.1, monthlyBudgetUsd: 30, warnAtFraction: 0.8 });
    let called = false;
    const client = { beta: { messages: { create: async () => { called = true; throw new Error("should not be called"); } } } } as unknown as MessagesClient;
    await expect(buildProfiles(db, createClaudeRunner(db, client), SEEDS)).rejects.toBeInstanceOf(BudgetExceededError);
    expect(called).toBe(false);
  });
});
