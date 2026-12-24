import { describe, it, expect } from "vitest";
import type { AgentRunner, StructuredCall } from "@/lib/agents/runner";
import { fixtureAnswer } from "@/lib/agents/test-answers";
import { IDEA_LEVELS, IDEATOR, levelLabel } from "@/lib/config/run";
import type { ThemeProfile } from "@/lib/profile/schema";
import type { IdeaDraft } from "./idea-schema";
import { buildContrarianSystem, buildIdeatorSystem, defaultLevelCounts, generateIdeas, takePerLevel, type IdeationContext } from "./ideator";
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
  it("defines easy, medium and hard with 2 ideas each", () => {
    expect(IDEA_LEVELS.map((l) => [l.code, l.key])).toEqual([["S", "easy"], ["M", "medium"], ["L", "hard"]]);
    expect(IDEATOR.ideasPerTheme).toBe(6);
    expect(defaultLevelCounts()).toEqual({ S: 2, M: 2, L: 2 });
    expect(levelLabel("S")).toBe("Easy · ≈ 1–3 months");
    expect(levelLabel("L")).toBe("Hard · ≈ 7–12 months");
    expect(levelLabel("X")).toBe("X");
  });

  it("keeps the asked number per level and fills short levels with spares", () => {
    const ideas = fixtureIdeas();
    expect(takePerLevel(ideas, { S: 2, M: 2, L: 2 }).map((i) => i.effort)).toEqual(["M", "L", "S", "S", "M", "L"]);
    expect(takePerLevel(ideas, { S: 1, L: 1 }).map((i) => i.title)).toEqual([ideas[1].title, ideas[2].title]);
    // The model gave only medium ideas: the total is still met.
    const medium = ideas.filter((i) => i.effort === "M");
    expect(takePerLevel([...medium, ...medium], { S: 1, M: 1, L: 1 })).toHaveLength(3);
    expect(takePerLevel([], { S: 2 })).toEqual([]);
  });

  it("counts the survivors missing per level", () => {
    expect(missingPerLevel([])).toEqual({ S: 2, M: 2, L: 2 });
    const list = [stored("S", "survived"), stored("S", "rejected"), stored("M", "survived"), stored("M", "survived"), stored("L", "draft")];
    expect(missingPerLevel(list)).toEqual({ S: 1, L: 2 });
    expect(missingPerLevel([..."SSMMLL"].map((e) => stored(e, "survived")))).toEqual({});
  });

  it("asks for 2 ideas per level, and a top-up for specific levels avoiding existing titles", async () => {
    const r = recorder();
    expect(await generateIdeas(r, ctx)).toHaveLength(6);
    expect(r.users[0]).toMatch(/Propose exactly 2 easy \(effort "S"\), 2 medium \(effort "M"\), 2 hard \(effort "L"\) distinct article ideas/);
    expect(r.users[0]).not.toMatch(/exist already/);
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
});
