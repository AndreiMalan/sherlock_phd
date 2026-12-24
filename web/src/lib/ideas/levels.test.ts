import { describe, it, expect } from "vitest";
import type { AgentRunner, StructuredCall } from "@/lib/agents/runner";
import { fixtureAnswer } from "@/lib/agents/test-answers";
import { CONTRARIAN, IDEA_LEVELS, IDEATOR, levelLabel } from "@/lib/config/run";
import type { ThemeProfile } from "@/lib/profile/schema";
import type { IdeaDraft } from "./idea-schema";
import { buildContrarianSystem, buildIdeatorSystem, defaultLevelCounts, generateIdeas, outputCap, takePerLevel, type IdeationContext } from "./ideator";
import { estimateIdeasUsd, estimateMoreIdeasUsd } from "./steps";
import { missingPerLevel } from "./steps";
import type { StoredIdea } from "./store";

const profile: ThemeProfile = {
  theme: "urbanism", summary: "Street view imagery.", keywordGroups: [{ concept: "SV", importance: "core", terms: ["street view"] }],
  methods: [], datasets: [], exclusions: [], ownGaps: [], seedPapers: [],
};
const ctx: IdeationContext = { profile, gaps: [], papers: [], journals: [], feedback: { liked: [], disliked: [] } };

/** The fixture's ideas: 2 per level, in the order M, L, S, S, M, L. */
const fixtureIdeas = (): IdeaDraft[] => (fixtureAnswer("idea-generator") as { ideas: IdeaDraft[] }).ideas;

/** A stored idea of one effort code and status (only the fields the level helpers read). */
function stored(effort: string, status: StoredIdea["status"]): StoredIdea {
  return { status, data: { draft: { effort } } } as unknown as StoredIdea;
}

/** A runner that records the user prompt and answers with the fixture. */
function recorder(): AgentRunner & { users: string[] } {
  const users: string[] = [];
  return {
    mode: "live",
    users,
    async run<T>(call: StructuredCall<T>) {
      users.push(call.user);
      return call.schema.parse(fixtureAnswer(call.agent)) as T;
    },
  };
}

describe("idea difficulty levels", () => {
  it("defines easy, medium and hard: 2, 2 and 1 idea per run", () => {
    expect(IDEA_LEVELS.map((l) => [l.code, l.key])).toEqual([["S", "easy"], ["M", "medium"], ["L", "hard"]]);
    expect(IDEATOR.ideasPerTheme).toBe(5);
    expect(defaultLevelCounts()).toEqual({ S: 2, M: 2, L: 1 });
    expect(levelLabel("S")).toBe("Easy · ≈ 1–3 months");
    expect(levelLabel("L")).toBe("Hard · ≈ 7–12 months");
    expect(levelLabel("X")).toBe("X");
  });

  it("keeps the asked number per level and fills short levels with spares", () => {
    const ideas = fixtureIdeas();
    expect(takePerLevel(ideas, { S: 2, M: 2, L: 2 }).map((i) => i.effort)).toEqual(["M", "L", "S", "S", "M", "L"]);
    expect(takePerLevel(ideas, { S: 2, M: 2, L: 1 }).map((i) => i.effort)).toEqual(["M", "L", "S", "S", "M"]);
    // strict ("Generate more ideas" of one level): other levels are dropped, never used as fillers.
    expect(takePerLevel(ideas, { S: 3 }, { strict: true }).map((i) => i.effort)).toEqual(["S", "S"]);
    expect(takePerLevel(ideas, { S: 1, L: 1 }).map((i) => i.title)).toEqual([ideas[1].title, ideas[2].title]);
    // The model gave only medium ideas: the total is still met.
    const medium = ideas.filter((i) => i.effort === "M");
    expect(takePerLevel([...medium, ...medium], { S: 1, M: 1, L: 1 })).toHaveLength(3);
    expect(takePerLevel([], { S: 2 })).toEqual([]);
  });

  it("counts the survivors missing per level", () => {
    expect(missingPerLevel([])).toEqual({ S: 2, M: 2, L: 1 });
    const list = [stored("S", "survived"), stored("S", "rejected"), stored("M", "survived"), stored("M", "survived"), stored("L", "draft")];
    expect(missingPerLevel(list)).toEqual({ S: 1, L: 1 });
    expect(missingPerLevel([..."SSMML"].map((e) => stored(e, "survived")))).toEqual({});
    expect(missingPerLevel([..."SSMMLL"].map((e) => stored(e, "survived")))).toEqual({}); // a second hard idea is fine
  });

  it("asks for 2 easy, 2 medium and 1 hard idea, and a top-up for specific levels avoiding existing titles", async () => {
    const r = recorder();
    expect(await generateIdeas(r, ctx)).toHaveLength(5);
    expect(r.users[0]).toMatch(/Propose exactly 2 easy \(effort "S"\), 2 medium \(effort "M"\), 1 hard \(effort "L"\) distinct article ideas/);
    expect(r.users[0]).not.toMatch(/proposed already/);
    const top = await generateIdeas(r, ctx, { want: { L: 1 }, avoidTitles: ["Old <idea>"] });
    expect(top.map((i) => i.effort)).toEqual(["L"]);
    expect(r.users[1]).toMatch(/Propose exactly 1 hard \(effort "L"\) distinct/);
    expect(r.users[1]).toContain("- Old &lt;idea&gt;");
  });

  it("tells the generator and the Contrarian what each level aims at", () => {
    for (const system of [buildIdeatorSystem(ctx), buildContrarianSystem(ctx)]) {
      for (const l of IDEA_LEVELS) expect(system).toContain(`- ${l.label} (effort "${l.code}", about ${l.months} months): aimed at ${l.aim}.`);
    }
    expect(buildContrarianSystem(ctx)).toContain("Do not reject an easy idea for being small");
  });

  it("sizes output ceilings to the number of ideas in a call, within the full run's", () => {
    expect(outputCap(1, CONTRARIAN)).toBe(CONTRARIAN.minMaxTokens);
    expect(outputCap(4, CONTRARIAN)).toBe(4 * CONTRARIAN.maxTokensPerIdea);
    expect(outputCap(50, CONTRARIAN)).toBe(CONTRARIAN.maxTokens);
    expect(outputCap(IDEATOR.ideasPerTheme, IDEATOR)).toBeLessThanOrEqual(IDEATOR.maxTokens);
    // More ideas cost more, and a few ideas cost less than a full run's ideas.
    expect(estimateMoreIdeasUsd(3, 5)).toBeGreaterThan(estimateMoreIdeasUsd(1, 5));
    expect(estimateMoreIdeasUsd(3, 5)).toBeLessThan(estimateIdeasUsd(1, 5));
  });
});
