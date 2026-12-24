import { describe, it, expect, beforeEach } from "vitest";
import type { AgentRunner, StructuredCall } from "@/lib/agents/runner";
import { fixtureAnswer, sampleReaderAnswer } from "@/lib/agents/test-answers";
import { createDb, type Db } from "@/lib/db/client";
import { saveBaseProfile } from "@/lib/profile/store";
import type { ThemeProfile } from "@/lib/profile/schema";
import { advanceRun, createRun } from "@/lib/run/orchestrator";
import { runPaperList } from "@/lib/run/store";
import type { Candidate, Source } from "@/lib/sources/types";
import { listSavedPapers, MAX_NOTE_CHARS, savedPaperIds, savePaper, setPaperNote, unsavePaper } from "./store";

const profile: ThemeProfile = {
  theme: "urbanism", summary: "s",
  keywordGroups: [{ concept: "SV", importance: "core", terms: ["street view"] }, { concept: "H", importance: "core", terms: ["housing"] }],
  methods: [], datasets: [], exclusions: [], ownGaps: [], seedPapers: [],
};
const cand = (i: number): Candidate => ({
  source: "openalex", sourceId: `W${i}`, doi: `10.1/${i}`, title: `Street view and housing paper ${i}`, abstract: "street view housing",
  year: 2025, publicationDate: null, venue: "Cities", venueType: "journal", issns: [], type: "article", citedBy: i,
  isRetracted: false, suspectHijacked: false, isOa: false, oaUrl: null, authors: [],
});
const source: Source = { id: "openalex", search: async () => [1, 2, 3].map(cand) };
const runner: AgentRunner = {
  mode: "fixture",
  async run<T>(call: StructuredCall<T>) {
    if (call.agent !== "screener") return (call.agent === "reader" ? sampleReaderAnswer() : fixtureAnswer(call.agent)) as T;
    const n = [...call.user.matchAll(/<title>/g)].length;
    return { ratings: Array.from({ length: n }, (_, k) => ({ ref: `P${k + 1}`, relevance: 30, reason: "fits" })) } as T;
  },
};
const input = { themes: ["urbanism" as const], fromYear: 2020, toYear: 2026, topN: 2 };

let db: Db;
beforeEach(async () => {
  db = await createDb();
  await saveBaseProfile(db, profile, "fixture");
});

/** Run once and return the run id and its ranked papers. */
async function run() {
  const id = await createRun(db, input, { sources: [source], inactive: [] });
  await advanceRun(db, id, { runner, sources: [source] });
  return { id, ranked: await runPaperList(db, id) };
}

describe("Library: saved papers", () => {
  it("saves a paper with what the user saw, keeps notes, and removes it", async () => {
    const { id, ranked } = await run();
    const p = ranked[0];
    await savePaper(db, p.paperId, id);
    await setPaperNote(db, p.paperId, "  cite in chapter 2  ");
    await savePaper(db, p.paperId, id); // saving again keeps the note
    const [saved] = await listSavedPapers(db);
    expect(saved).toMatchObject({ paperId: p.paperId, note: "cite in chapter 2", runId: id, paper: { title: p.paper.title } });
    expect(saved.snapshot).toMatchObject({ theme: "urbanism", rank: 1, relevance: 30, reason: "fits", total: p.total });
    expect(await savedPaperIds(db)).toEqual(new Set([p.paperId]));

    await setPaperNote(db, p.paperId, "x".repeat(MAX_NOTE_CHARS + 50));
    expect((await listSavedPapers(db))[0].note).toHaveLength(MAX_NOTE_CHARS);
    await setPaperNote(db, p.paperId, "   ");
    expect((await listSavedPapers(db))[0].note).toBeNull();

    await unsavePaper(db, p.paperId);
    expect(await listSavedPapers(db)).toEqual([]);
  });

  it("saves without run details when the paper was not in that run", async () => {
    const { ranked } = await run();
    await savePaper(db, ranked[0].paperId, null);
    const [saved] = await listSavedPapers(db);
    expect(saved.runId).toBeNull();
    expect(saved.snapshot).toMatchObject({ rank: null, reason: null, score: null });
  });

  it("never re-shows a saved paper as new in later runs", async () => {
    const first = await run();
    const keep = first.ranked.find((p) => p.paper.doi === "10.1/2")!;
    await savePaper(db, keep.paperId, first.id);
    const second = await run();
    expect(second.ranked.map((p) => p.paper.doi).sort()).toEqual(["10.1/1", "10.1/3"]);
    const aside = await runPaperList(db, second.id, { setAside: true });
    expect(aside).toMatchObject([{ setAsideReason: "already in your collection", paper: { doi: "10.1/2" } }]);
  });
});
