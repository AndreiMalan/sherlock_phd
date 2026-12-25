import { describe, it, expect, beforeEach } from "vitest";
import { BudgetExceededError } from "@/lib/agents/errors";
import type { AgentRunner, StructuredCall } from "@/lib/agents/runner";
import { fixtureAnswer, sampleReaderAnswer } from "@/lib/agents/test-answers";
import { createDb, type Db } from "@/lib/db/client";
import { journals, runs } from "@/lib/db/schema";
import { eq } from "drizzle-orm";
import { saveBaseProfile } from "@/lib/profile/store";
import type { ThemeProfile } from "@/lib/profile/schema";
import type { Analysis } from "@/lib/reader/schema";
import { advanceRun, createIdeasRun, createRun, latestRunWithGaps, nextStep, RunInputError } from "@/lib/run/orchestrator";
import { getRun, recentRuns, SEARCH_KINDS } from "@/lib/run/store";
import { runScopeLabel } from "@/lib/run/scope-label";
import type { Candidate, Source } from "@/lib/sources/types";
import { paperLabel, xml as xmlText, type PaperRef } from "./context";
import type { SynthesizerOutput } from "./gap-schema";
import type { IdeaDraft } from "./idea-schema";
import { toCard, type IdeationContext } from "./ideator";
import { ideaScore, ideaScoreParts } from "./score";
import { gapsFor, ideasFor, insertDraftIdeas, listIdeas, ideaFeedback, setIdeaVote, setIdeaSaved, savedIdeas, updateIdea } from "./store";
import { verifyClusters, type PaperText } from "./synthesizer";
import { ideaExportData } from "./export-data";
import { ideaMarkdown, ideaMarkdownName } from "./export-md";
import { ideaRefLabels } from "./steps";

const profile: ThemeProfile = {
  theme: "urbanism", summary: "Street view imagery for socio-economic prediction.",
  keywordGroups: [{ concept: "SV", importance: "core", terms: ["street view"] }, { concept: "H", importance: "core", terms: ["housing"] }],
  methods: ["CNN"], datasets: ["Mapillary"], exclusions: [],
  ownGaps: [{ title: "Seasonal bias", description: "Summer-only imagery.", source: "D1" }], seedPapers: [],
};

/** An analysed paper under a ref (for the pure-function tests). */
function ref(i: number, analysis: Partial<Analysis> = {}): PaperRef {
  return {
    ref: `P${i}`, paperId: 100 + i, label: `Author${i} (2025)`, title: `Paper ${i}`, year: 2025, venue: "Cities", abstract: `Abstract ${i} says the imagery was captured in summer only.`,
    analysis: { ...sampleReaderAnswer(), basis: "abstract", matchedGaps: [], droppedClaims: 0, pagesRead: null, ...analysis } as Analysis,
  };
}

describe("labels and scores", () => {
  it("labels papers author-year", () => {
    expect(paperLabel(["Ana López"], 2026)).toBe("López (2026)");
    expect(paperLabel(["Ana López", "Wei Chen"], 2026)).toBe("López & Chen (2026)");
    expect(paperLabel(["A B", "C D", "E F"], null)).toBe("B et al. (n.d.)");
    expect(paperLabel([], 2020)).toBe("Anon. (2020)");
  });

  it("weights the Contrarian's sub-scores 30/25/25/20 and clamps them to 0–10", () => {
    expect(ideaScore({ gapStrength: 10, novelty: 10, feasibility: 10, profileFit: 10 })).toBe(100);
    expect(ideaScore({ gapStrength: 9, novelty: 8, feasibility: 8, profileFit: 9 })).toBe(85);
    expect(ideaScore({ gapStrength: 14, novelty: -3, feasibility: Number.NaN, profileFit: 5 })).toBe(40);
    expect(ideaScoreParts({ gapStrength: 9, novelty: 8, feasibility: 8, profileFit: 9 })).toEqual([
      { key: "gapStrength", points: 27, max: 30 }, { key: "novelty", points: 20, max: 25 },
      { key: "feasibility", points: 20, max: 25 }, { key: "profileFit", points: 18, max: 20 },
    ]);
  });
});

describe("verifyClusters", () => {
  const list = [ref(1), ref(2)];
  const texts = new Map<number, PaperText>([
    [101, { paperId: 101, pages: ["Intro.", "We note that all imagery was captured between May and September only."], abstract: null, quotes: [] }],
    [102, { paperId: 102, pages: null, abstract: "Results transfer only partly across the three cities studied.", quotes: ["a verified finding quote from the reader"] }],
  ]);
  const out = {
    clusters: [
      {
        title: "Seasonal bias", description: "d", status: "open" as const, statusReason: "r", ownGapRef: "g1",
        evidence: [
          { paper: "P1", point: "summer only", quote: "all imagery was captured between May and September" },
          { paper: "p2", point: "from the reader's quote", quote: "A verified finding quote from the reader" },
          { paper: "P2", point: "made-up quote", quote: "nothing like this appears in the paper" },
          { paper: "P7", point: "unknown paper", quote: null },
        ],
      },
      { title: "Transfer", description: "d", status: "being_closed" as const, statusReason: "r", ownGapRef: null, evidence: [{ paper: "P2", point: "partial transfer", quote: "transfer only partly across the three cities" }] },
      { title: "Nothing behind it", description: "d", status: "open" as const, statusReason: "r", ownGapRef: "G9", evidence: [{ paper: "P8", point: "x", quote: null }] },
    ],
  } satisfies SynthesizerOutput;

  it("keeps quotes found in the full text, abstract or verified analysis quotes, and removes the rest", () => {
    const [seasonal, transfer, ...rest] = verifyClusters(out, list, texts, profile);
    expect(rest).toEqual([]); // no evidence left and no own gap: dropped
    expect(seasonal.ownGap).toBe("Seasonal bias");
    expect(seasonal.evidence.map((e) => [e.paperLabel, e.quote !== null, e.page])).toEqual([
      ["Author1 (2025)", true, 2], ["Author2 (2025)", true, null], ["Author2 (2025)", false, null],
    ]);
    expect(seasonal).toMatchObject({ droppedQuotes: 1, paperCount: 2, papersSeen: 2 });
    expect(transfer).toMatchObject({ ownGap: null, status: "being_closed", droppedQuotes: 0 });
    expect(transfer.evidence[0].quote).toBe("transfer only partly across the three cities");
  });
});

describe("toCard", () => {
  it("resolves refs to gaps, papers, journals and own gaps, dropping unknown ones", () => {
    const draft = fixtureAnswer<{ ideas: IdeaDraft[] }>("idea-generator").ideas[0];
    const ctx: IdeationContext = {
      profile,
      gaps: [{ id: 7, runId: "r", theme: "urbanism", position: 1, cluster: { title: "Seasonal bias in imagery", description: "", status: "open", statusReason: "", ownGap: null, evidence: [], paperCount: 0, papersSeen: 0, droppedQuotes: 0 } }],
      papers: [ref(1)],
      journals: [{ ref: "J1", name: "CITIES", quartile: "Q1", ais: 1.2, categories: [], count: 2 }],
      feedback: { liked: [], disliked: [] },
    };
    const card = toCard({ ...draft, venues: [...draft.venues, { journal: "J9", reason: "unknown" }] }, ctx, []);
    expect(card.gaps).toEqual([{ gapId: 7, title: "Seasonal bias in imagery", status: "open" }]);
    expect(card.ownGaps).toEqual(["Seasonal bias"]);
    expect(card.closestWork.map((c) => c.label)).toEqual(["Author1 (2025)"]); // P99 dropped
    expect(card.venues).toEqual([{ name: "CITIES", quartile: "Q1", ais: 1.2, reason: "Core venue for this work (sample)" }]);
    expect(card).not.toHaveProperty("gapRefs");
  });
});

// ---- the run steps, end to end with fixture answers ----

const cand = (i: number): Candidate => ({
  source: "openalex", sourceId: `W${i}`, doi: `10.1234/p${i}`, title: `Street view and housing paper number ${i}`, abstract: "street view housing",
  year: 2025, publicationDate: null, venue: "Cities", venueType: "journal", issns: i % 2 ? ["0264-2751"] : [], type: "article", citedBy: i,
  isRetracted: false, suspectHijacked: false, isOa: false, oaUrl: null, authors: [`Ana Author${i}`], ...{},
});
const source: Source = { id: "openalex", search: async () => [1, 2, 3, 4, 5, 6].map(cand) };
const input = { themes: ["urbanism" as const], fromYear: 2020, toYear: 2026, topN: 3 };

/** Generation calls so far in the current test (reset before each test). */
let generations = 0;
/** Distinct first words for the titles of later generations (none similar to another). */
const FRESH = ["Alpha", "Bravo", "Charlie", "Delta", "Echo", "Foxtrot", "Golf", "Hotel"];

/** Fixture answers for every agent; the Screener rates "number N" as N × 4. `failOn` throws a budget stop at that call. */
function runner(failOn?: { agent: string; nth: number }): AgentRunner & { calls: string[] } {
  const r = {
    mode: "live" as const, calls: [] as string[],
    async run<T>(call: StructuredCall<T>): Promise<T> {
      r.calls.push(call.agent);
      if (failOn && call.agent === failOn.agent && r.calls.filter((a) => a === call.agent).length === failOn.nth) {
        throw new BudgetExceededError(call.agent, { allowed: false, reason: "run_cap", spentUsd: 5, limitUsd: 5 }, call.estimateUsd);
      }
      if (call.agent === "screener") {
        const titles = [...call.user.matchAll(/<title>(.*?)<\/title>/g)].map((m) => m[1]);
        return { ratings: titles.map((t, k) => ({ ref: `P${k + 1}`, relevance: Number(/number (\d+)/.exec(t)![1]) * 4, reason: "r" })) } as T;
      }
      if (call.agent === "idea-generator") {
        // Like Claude told to avoid earlier titles: every generation call of a test after the first writes new ones.
        const n = ++generations;
        const out = fixtureAnswer(call.agent) as { ideas: { title: string }[] };
        return (n === 1 ? out : { ...out, ideas: out.ideas.map((i, k) => ({ ...i, title: `${FRESH[k]} study number ${n}` })) }) as T;
      }
      return (call.agent === "reader" ? sampleReaderAnswer() : fixtureAnswer(call.agent)) as T;
    },
  };
  return r;
}

let db: Db;
beforeEach(async () => {
  generations = 0;
  db = await createDb();
  await saveBaseProfile(db, profile, "fixture");
  await db.insert(journals).values({ name: "CITIES", issn: "0264-2751", aisQuartile: "Q1", aisRank: "5/80", ais: 1.2, fsegaCategory: "Connex" });
});

describe("synthesize and ideate steps", () => {
  it("clusters gaps, writes ideas and runs up to 3 contrarian rounds", async () => {
    const id = await createRun(db, input, { sources: [source], inactive: [] });
    const r = runner();
    expect(await advanceRun(db, id, { runner: r, sources: [source] })).toBe("done");
    // 1 synthesis, 1 generation (2 easy, 2 medium, 1 hard), 3 reviews, 2 revisions (I3 is "revise"
    // every round), then one top-up for the easy and hard levels left short, and its review.
    expect(r.calls.filter((a) => !["screener", "reader"].includes(a))).toEqual([
      "gap-synthesizer", "idea-generator", "contrarian", "idea-reviser", "contrarian", "idea-reviser", "contrarian",
      "idea-generator", "contrarian",
    ]);
    expect((await getRun(db, id))!.stats).toMatchObject({ gapClusters: 2, ideasSurvived: 5, ideasRejected: 2 });

    const gaps = await gapsFor(db, id, "urbanism");
    expect(gaps.map((g) => [g.position, g.cluster.title, g.cluster.ownGap])).toEqual([
      [1, "Seasonal bias in street-level imagery (sample)", "Seasonal bias"], [2, "Transfer across cities (sample)", null],
    ]);
    // These papers were read from abstracts (no quotes), so no quote can be verified: both are
    // removed and the points kept; evidence for the unknown P99 is dropped.
    expect(gaps[0].cluster.evidence.map((e) => [e.paperLabel, e.quote])).toEqual([["Author5 (2025)", null], ["Author3 (2025)", null]]); // P1, P2 = papers 5 and 3 (Q1 journal)
    expect(gaps[0].cluster.droppedQuotes).toBe(2);

    const all = await ideasFor(db, id, "urbanism");
    const [i1, i2, i3] = all;
    // 2 easy, 2 medium and 1 hard survivor; I6 and I7 are the top-up (batch 1) for the hard and easy levels.
    const survivors = all.filter((i) => i.status === "survived");
    expect(survivors.map((i) => i.data.draft.effort).sort()).toEqual(["L", "M", "M", "S", "S"]);
    expect(all.map((i) => [i.position, i.data.batch])).toEqual([[1, 0], [2, 0], [3, 0], [4, 0], [5, 0], [6, 1], [7, 1]]);
    expect(all.slice(5).map((i) => i.data.draft.effort)).toEqual(["L", "S"]); // in the model's order
    expect([i1.status, i1.round, i1.score, i1.pending]).toEqual(["survived", 1, 85, null]);
    expect(i1.data.card.venues.map((v) => v.name)).toEqual(["CITIES"]);
    expect(i1.data.card.gaps[0]).toMatchObject({ gapId: gaps[0].id, status: "open" });
    expect([i2.status, i2.data.card.rejectedReason]).toEqual(["rejected", "SAMPLE. Comparable ground truth across cities is not available."]);
    expect([i3.status, i3.round]).toEqual(["rejected", 3]);
    expect(i3.data.card.rejectedReason).toMatch(/^Still unresolved after 3 contrarian rounds/);
    expect(i3.data.card.title).toBe("Season tokens for robust street-view embeddings (sample)"); // the revision
    expect(i3.data.card.review.map((x) => x.attacks[0].rebuttal !== null)).toEqual([true, true, false]);

    expect((await listIdeas(db, "survived", 10)).map((i) => i.id)).toEqual(survivors.map((i) => i.id));
    expect((await listIdeas(db, "survived", 10, "S")).map((i) => i.position)).toEqual([4, 7]);
    expect((await listIdeas(db, "rejected", 10, "L")).map((i) => i.id)).toEqual([i2.id]);
    expect((await listIdeas(db, "rejected", 10)).map((i) => i.id)).toEqual([i3.id, i2.id]); // by score: 70 > 49
  });

  it("resumes after a budget pause without repeating finished calls", async () => {
    const id = await createRun(db, input, { sources: [source], inactive: [] });
    const first = runner({ agent: "contrarian", nth: 2 });
    expect(await advanceRun(db, id, { runner: first, sources: [source] })).toBe("paused");
    expect((await getRun(db, id))!.step).toBe("ideate");
    const second = runner();
    expect(await advanceRun(db, id, { runner: second, sources: [source] })).toBe("done");
    expect(second.calls).toEqual(["contrarian", "idea-reviser", "contrarian", "idea-generator", "contrarian"]); // round 2 review onwards, then the top-up
    expect((await ideasFor(db, id, "urbanism")).map((i) => i.status)).toEqual(["survived", "rejected", "rejected", "survived", "survived", "survived", "survived"]);
  });

  it("flags a failed idea agent and finishes the run (spec §9)", async () => {
    const id = await createRun(db, input, { sources: [source], inactive: [] });
    const base = runner();
    let reviews = 0;
    const flaky: AgentRunner = {
      mode: "live",
      async run<T>(call: StructuredCall<T>) {
        if (call.agent === "contrarian" && ++reviews === 2) {
          throw new (await import("@/lib/agents/errors")).AgentError("contrarian", "max_tokens", "The answer was cut off at 12000 tokens.");
        }
        return base.run(call);
      },
    };
    expect(await advanceRun(db, id, { runner: flaky, sources: [source] })).toBe("done");
    expect((await getRun(db, id))!.stats).toMatchObject({
      ideasSurvived: 3, ideasRejected: 2, ideaProblems: ["urbanism: idea review stopped (The answer was cut off at 12000 tokens.)"],
    });
    const i3 = (await ideasFor(db, id, "urbanism"))[2];
    expect([i3.status, i3.pending, i3.data.card.rejectedReason]).toEqual(["rejected", null, "The review could not finish: The answer was cut off at 12000 tokens."]);
    // An idea rejected without a score (no verdict) is listed after the scored ones, not first.
    const [unscored] = await insertDraftIdeas(db, id, "urbanism", [{ ...i3.data }]);
    await updateIdea(db, unscored.id, { status: "rejected", pending: null, score: null });
    expect((await listIdeas(db, "rejected", 10)).at(-1)!.id).toBe(unscored.id);
  });

  it("keeps votes and saves, and feeds liked / disliked titles back", async () => {
    const id = await createRun(db, input, { sources: [source], inactive: [] });
    await advanceRun(db, id, { runner: runner(), sources: [source] });
    const [i1, i2] = await ideasFor(db, id, "urbanism");
    await setIdeaVote(db, i1.id, 1);
    await setIdeaVote(db, i2.id, -1);
    await setIdeaSaved(db, i1.id, true);
    expect(await ideaFeedback(db, "urbanism", 5)).toEqual({ liked: [i1.data.card.title], disliked: [i2.data.card.title] });
    expect((await savedIdeas(db)).map((i) => i.id)).toEqual([i1.id]);
    await setIdeaSaved(db, i1.id, false);
    expect(await savedIdeas(db)).toEqual([]);
  });

  it("skips synthesis and ideation for a theme without analysed papers", async () => {
    const id = await createRun(db, input, { sources: [source], inactive: [] });
    const noReads: AgentRunner = {
      mode: "live",
      async run<T>(call: StructuredCall<T>) {
        if (call.agent === "reader") throw new (await import("@/lib/agents/errors")).AgentError("reader", "refusal", "Refused.");
        return runner().run(call);
      },
    };
    expect(await advanceRun(db, id, { runner: noReads, sources: [source] })).toBe("done");
    expect((await getRun(db, id))!.stats).toMatchObject({ gapClusters: 0, themesWithoutPapers: ["urbanism"], ideasSurvived: 0 });
  });
});

describe("a second run on the same theme", () => {
  /** Run a full search run with a runner that records each call's agent and prompt. */
  async function runOnce() {
    const log: { agent: string; user: string }[] = [];
    const base = runner();
    const r: AgentRunner = { mode: "live", async run<T>(call: StructuredCall<T>) { log.push({ agent: call.agent, user: call.user }); return base.run(call); } };
    const id = await createRun(db, input, { sources: [source], inactive: [] });
    expect(await advanceRun(db, id, { runner: r, sources: [source] })).toBe("done");
    return { id, log };
  }

  it("copies the gaps when the papers, analyses and profile are unchanged, and avoids the earlier ideas", async () => {
    const first = await runOnce();
    expect(first.log.filter((c) => c.agent === "gap-synthesizer")).toHaveLength(1);
    const firstTitles = (await ideasFor(db, first.id, "urbanism")).map((i) => i.data.draft.title);

    const second = await runOnce();
    // No screening, reading or gap synthesis paid again; only the ideas.
    expect(second.log.map((c) => c.agent).filter((a) => !["idea-generator", "contrarian", "idea-reviser"].includes(a))).toEqual([]);
    const stats = (await getRun(db, second.id))!.stats;
    expect(stats).toMatchObject({ gapsReused: ["urbanism"], gapClusters: 2 });
    expect(stats.gapKeys!.urbanism).toBe((await getRun(db, first.id))!.stats.gapKeys!.urbanism);
    const [g1, g2] = [await gapsFor(db, first.id, "urbanism"), await gapsFor(db, second.id, "urbanism")];
    expect(g2.map((g) => g.cluster)).toEqual(g1.map((g) => g.cluster));
    expect(g2.map((g) => g.id)).not.toEqual(g1.map((g) => g.id)); // the run's own copies, linked to its ideas
    expect((await ideasFor(db, second.id, "urbanism"))[0].data.card.gaps[0].gapId).toBe(g2[0].id);

    const gen = second.log.find((c) => c.agent === "idea-generator")!;
    expect(gen.user).toContain("These ideas were proposed already (in this or earlier runs)");
    for (const t of firstTitles) expect(gen.user).toContain(xmlText(t));
  });

  it("synthesises again when the profile changed", async () => {
    await runOnce();
    await saveBaseProfile(db, { ...profile, ownGaps: [...profile.ownGaps, { title: "Night imagery", description: "No night images.", source: "D1" }] }, "fixture");
    const second = await runOnce();
    expect(second.log.filter((c) => c.agent === "gap-synthesizer")).toHaveLength(1);
    expect((await getRun(db, second.id))!.stats.gapsReused).toEqual([]);
  });
});

describe("Generate more ideas (an ideas run on an earlier run's gaps)", () => {
  /** Like runner(), also recording each call's billed run id and prompt. */
  function recording(failOn?: { agent: string; nth: number }) {
    const base = runner(failOn);
    const log: { agent: string; runId?: string; user: string }[] = [];
    const r: AgentRunner & { log: typeof log } = {
      mode: "live", log,
      async run<T>(call: StructuredCall<T>) {
        log.push({ agent: call.agent, runId: call.runId, user: call.user });
        return base.run(call);
      },
    };
    return r;
  }

  /** A finished search run with gaps and ideas (fixture answers). */
  async function finishedRun(): Promise<string> {
    const id = await createRun(db, input, { sources: [source], inactive: [] });
    expect(await advanceRun(db, id, { runner: runner(), sources: [source] })).toBe("done");
    return id;
  }

  it("writes N ideas of one level from the earlier run's gaps, reviews them, and stores them under that run", async () => {
    const sourceId = await finishedRun();
    const before = await ideasFor(db, sourceId, "urbanism");
    expect((await latestRunWithGaps(db, "urbanism"))!.id).toBe(sourceId);

    const id = await createIdeasRun(db, { sourceRunId: sourceId, theme: "urbanism", effort: "S", count: 3 });
    const run = (await getRun(db, id))!;
    expect([run.kind, run.step, run.status, run.topN, run.request]).toEqual(["ideas", "ideate", "queued", 3, { sourceRunId: sourceId, theme: "urbanism", effort: "S", count: 3 }]);
    expect(run.estimateUsd).toBeGreaterThan(0);

    const r = recording();
    expect(await advanceRun(db, id, { runner: r, sources: [source] })).toBe("done");
    // Only the idea writer and the Contrarian: no search, screening, reading, synthesis or Radar.
    expect(r.log.map((c) => c.agent)).toEqual(["idea-generator", "contrarian"]);
    expect(r.log.every((c) => c.runId === id)).toBe(true); // billed to the ideas run (its own cap)
    expect(r.log[0].user).toMatch(/Propose exactly 3 easy \(effort "S"\) distinct article ideas/);
    expect(r.log[0].user).toContain("These ideas were proposed already");
    expect(r.log[0].user).toContain(before[0].data.draft.title);

    const after = await ideasFor(db, sourceId, "urbanism");
    const mine = after.filter((i) => i.data.requestId === id);
    // The fixture has only 2 easy ideas (other levels are not used as fillers), at positions after the run's own.
    expect(mine.map((i) => [i.position, i.data.draft.effort, i.data.batch])).toEqual([[8, "S", 2], [9, "S", 2]]);
    expect(mine.map((i) => i.status)).toEqual(["survived", "rejected"]); // the fixture Contrarian has no verdict for I9
    expect(mine[0].data.card.gaps.length).toBeGreaterThan(0); // linked to the earlier run's gaps
    expect((await getRun(db, id))!.stats).toMatchObject({ ideasSurvived: 1, ideasRejected: 1 });
    expect(after.length).toBe(before.length + 2);

    // Home, Papers, Gaps and Library skip ideas runs; the label says what it wrote.
    expect((await recentRuns(db, 5, SEARCH_KINDS)).map((x) => x.id)).toEqual([sourceId]);
    expect((await recentRuns(db, 5)).map((x) => x.id)).toEqual([id, sourceId]);
    expect(runScopeLabel({ themes: ["urbanism"], fromYear: 2020, toYear: 2026, focus: null }, 3, "ideas", run.request)).toBe(
      "3 more easy ideas · Computational urbanism · from the gaps of a top 3 run",
    );
  });

  it("resumes after a budget pause without writing the ideas twice", async () => {
    const sourceId = await finishedRun();
    const id = await createIdeasRun(db, { sourceRunId: sourceId, theme: "urbanism", effort: "M", count: 2 });
    expect(await advanceRun(db, id, { runner: recording({ agent: "contrarian", nth: 1 }), sources: [source] })).toBe("paused");
    const r = recording();
    expect(await advanceRun(db, id, { runner: r, sources: [source] })).toBe("done");
    expect(r.log.map((c) => c.agent)).toEqual(["contrarian"]);
    expect((await ideasFor(db, sourceId, "urbanism")).filter((i) => i.data.requestId === id).map((i) => i.data.draft.effort)).toEqual(["M", "M"]);
  });

  it("refuses bad requests and a second run while one is in progress", async () => {
    const sourceId = await finishedRun();
    const bad = (req: Partial<Parameters<typeof createIdeasRun>[1]>) =>
      createIdeasRun(db, { sourceRunId: sourceId, theme: "urbanism", effort: "S", count: 3, ...req });
    await expect(bad({ effort: "X" })).rejects.toThrow(RunInputError);
    await expect(bad({ count: 0 })).rejects.toThrow(/Choose 1, 2, 3, 4, 5 ideas/);
    await expect(bad({ count: 99 })).rejects.toThrow(RunInputError);
    await expect(bad({ sourceRunId: "nope" })).rejects.toThrow(/finished run/);
    await expect(bad({ theme: "orchestration" })).rejects.toThrow(/no gaps for this theme/);
    const id = await bad({});
    await db.update(runs).set({ status: "running", heartbeatAt: new Date() }).where(eq(runs.id, id));
    await expect(bad({})).rejects.toThrow(/already in progress/);
    // An ideas run is not a source for another one.
    await db.update(runs).set({ status: "done" }).where(eq(runs.id, id));
    await expect(bad({ sourceRunId: id })).rejects.toThrow(/finished run/);
  });

  it("goes from ideate straight to done", () => {
    expect(nextStep("ideate", "ideas")).toBe("done");
    expect(nextStep("ideate", "run")).toBe("radar");
  });
});

describe("no money for repeated ideas, and revisions in small calls", () => {
  /** Fixture answers, recording each call, with `adjust` able to change an answer (or the generation count) per call. */
  function adjusted(adjust: (agent: string, nth: number, answer: unknown) => unknown) {
    const base = runner();
    const log: { agent: string; user: string }[] = [];
    const r: AgentRunner & { log: typeof log } = {
      mode: "live", log,
      async run<T>(call: StructuredCall<T>) {
        log.push({ agent: call.agent, user: call.user });
        const nth = log.filter((c) => c.agent === call.agent).length;
        if (call.agent === "idea-generator") adjust(call.agent, nth, null); // may reset the generation count first
        return adjust(call.agent, nth, await base.run(call)) as T;
      },
    };
    return r;
  }

  it("drops a generation that only repeats the stored ideas, pays no review for it, and says so", async () => {
    const sourceId = await (async () => {
      const id = await createRun(db, input, { sources: [source], inactive: [] });
      expect(await advanceRun(db, id, { runner: runner(), sources: [source] })).toBe("done");
      return id;
    })();
    const before = await ideasFor(db, sourceId, "urbanism");
    const id = await createIdeasRun(db, { sourceRunId: sourceId, theme: "urbanism", effort: "S", count: 2 });
    // The Idea Generator answers with exactly the ideas already stored (as the second worker did on 2026-12-24).
    const r = adjusted((agent, _nth, answer) => {
      if (agent === "idea-generator" && answer === null) generations = 0;
      return answer;
    });
    expect(await advanceRun(db, id, { runner: r, sources: [source] })).toBe("done");
    expect(r.log.map((c) => c.agent)).toEqual(["idea-generator"]); // no Contrarian call
    expect(await ideasFor(db, sourceId, "urbanism")).toHaveLength(before.length);
    expect((await getRun(db, id))!.stats.ideaNotes).toEqual([expect.stringMatching(/no new easy idea beyond the earlier ones/)]);
  });

  it("stops a top-up that brings no new idea instead of reviewing repeats", async () => {
    const id = await createRun(db, input, { sources: [source], inactive: [] });
    // The top-up (second generation) repeats the first generation's ideas.
    const r = adjusted((agent, nth, answer) => {
      if (agent === "idea-generator" && answer === null && nth === 2) generations = 0;
      return answer;
    });
    expect(await advanceRun(db, id, { runner: r, sources: [source] })).toBe("done");
    const agents = r.log.map((c) => c.agent).filter((a) => !["screener", "reader"].includes(a));
    expect(agents.at(-1)).toBe("idea-generator"); // nothing reviewed after the top-up
    expect(agents.filter((a) => a === "idea-generator")).toHaveLength(2);
    expect((await ideasFor(db, id, "urbanism")).every((i) => (i.data.batch ?? 0) === 0)).toBe(true);
    expect((await getRun(db, id))!.stats.ideaNotes).toEqual([
      expect.stringMatching(/repeated earlier ones and were dropped before review/),
      expect.stringMatching(/no new (easy|hard)( \/ (easy|hard))? idea beyond the earlier ones, so the top-up stopped/),
    ]);
  });

  it("revises ideas in calls of at most 2, each stored, together covering every idea", async () => {
    const id = await createRun(db, input, { sources: [source], inactive: [] });
    // Round 1: the Contrarian asks to revise every idea.
    const r = adjusted((agent, nth, answer) => {
      if (agent !== "contrarian" || nth !== 1) return answer;
      const out = answer as { reviews: { verdict: string }[] };
      return { ...out, reviews: out.reviews.map((x) => ({ ...x, verdict: "revise" })) };
    });
    expect(await advanceRun(db, id, { runner: r, sources: [source] })).toBe("done");
    const firstWave = [];
    for (const c of r.log.slice(r.log.findIndex((c) => c.agent === "idea-reviser"))) {
      if (c.agent !== "idea-reviser") break;
      firstWave.push([...c.user.matchAll(/<idea ref="(I\d+)">/g)].map((m) => m[1]));
    }
    expect(firstWave.map((refs) => refs.length)).toEqual([2, 2, 1]); // 5 ideas: 2 + 2 + 1, not one long call
    expect(new Set(firstWave.flat()).size).toBe(5);
    // Every idea came back to the Contrarian after its revision (round 2 reviews all five).
    const round2 = r.log.filter((c) => c.agent === "contrarian")[1];
    expect([...round2.user.matchAll(/<idea ref="(I\d+)">/g)]).toHaveLength(5);
  });
});

describe("refs as names, and the idea exported for Claude", () => {
  it("stores what P1, C1, G1 and J1 stand for, rebuilds it for older ideas, and exports the whole idea as Markdown", async () => {
    const id = await createRun(db, input, { sources: [source], inactive: [] });
    expect(await advanceRun(db, id, { runner: runner(), sources: [source] })).toBe("done");
    const [first] = await ideasFor(db, id, "urbanism");
    const stored = first.data.card.refs!;
    expect(Object.keys(stored)).toEqual(expect.arrayContaining(["P1", "C1", "C2", "G1", "J1"]));
    expect(stored.C1.label).toBe("“Seasonal bias in street-level imagery (sample)”");

    // An idea written before cards kept the labels, with refs in its pitch.
    const { refs: _dropped, ...card } = first.data.card;
    void _dropped;
    await updateIdea(db, first.id, { data: { ...first.data, card: { ...card, pitch: ["Small benchmarks (P1) leave C1 open for G1."] } } });
    const old = (await ideasFor(db, id, "urbanism"))[0];
    expect(old.data.card.refs).toBeUndefined();
    expect((await ideaRefLabels(db, [old])).get(old.id)).toEqual(stored); // rebuilt from the run, identically

    const md = ideaMarkdown(await ideaExportData(db, old));
    expect(md).toContain(`# ${old.data.card.title}`);
    expect(md).toContain(`Small benchmarks (${stored.P1.label}) leave ${stored.C1.label} open for ${stored.G1.label}.`);
    for (const h of ["## Pitch", "## Gaps and evidence", "## Research questions", "## Method", "## Target venues", "## Contrarian review", "## Papers cited"]) {
      expect(md).toContain(h);
    }
    expect(md).not.toMatch(/[PCGJ]\d+/); // no ref left unexplained
    expect(md).not.toMatch(/https?:|paperId|gapId/); // no links or internal ids
    expect(ideaMarkdownName(old.id, "Does the season matter? Éte & hiver")).toBe(`sherlock-idea-${old.id}-does-the-season-matter-ete-hiver.md`);
  });
});
