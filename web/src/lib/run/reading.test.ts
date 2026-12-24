import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it, expect, beforeEach } from "vitest";
import { AgentError } from "@/lib/agents/errors";
import type { AgentRunner, StructuredCall } from "@/lib/agents/runner";
import { fixtureAnswer, sampleReaderAnswer } from "@/lib/agents/test-answers";
import { createDb, type Db } from "@/lib/db/client";
import { scanFolder } from "@/lib/fulltext/scan";
import { fulltextFile, getFulltext } from "@/lib/fulltext/store";
import { saveBaseProfile } from "@/lib/profile/store";
import type { ThemeProfile } from "@/lib/profile/schema";
import { getAnalysis } from "@/lib/reader/store";
import { makePdf } from "@/lib/seeds/test-pdf";
import type { Candidate, Source } from "@/lib/sources/types";
import { advanceRun, createRun } from "./orchestrator";
import { readArrivedPdfs, type FulltextDeps } from "./reading-steps";
import { getRun, latestRanking, runPaperList } from "./store";

const profile: ThemeProfile = {
  theme: "urbanism", summary: "s",
  keywordGroups: [{ concept: "SV", importance: "core", terms: ["street view"] }, { concept: "H", importance: "core", terms: ["housing"] }],
  methods: [], datasets: [], exclusions: [], ownGaps: [{ title: "Seasonal bias", description: "d", source: "D1" }], seedPapers: [],
};
const cand = (i: number, over: Partial<Candidate> = {}): Candidate => ({
  source: "openalex", sourceId: `W${i}`, doi: `10.1234/p${i}`, title: `Street view and housing paper number ${i}`, abstract: "street view housing",
  year: 2025, publicationDate: null, venue: "Cities", venueType: "journal", issns: [], type: "article", citedBy: i,
  isRetracted: false, suspectHijacked: false, isOa: false, oaUrl: null, authors: ["A"], ...over,
});
const body = Array.from({ length: 40 }, (_, i) => `Line ${i} of the paper body on street view imagery.`).join("\n");
const PDF = makePdf([`Cities 2025. https://doi.org/10.1234/p3\n${body}`, body]);

/** Screener rates "number N" as N; Reader answers the sample (or fails for titles in `failFor`). */
function runner(failFor: string[] = []): AgentRunner & { reads: string[] } {
  const r = {
    mode: "live" as const, reads: [] as string[],
    async run<T>(call: StructuredCall<T>): Promise<T> {
      if (!["screener", "reader"].includes(call.agent)) return fixtureAnswer<T>(call.agent);
      if (call.agent === "reader") {
        const title = /<title>(.*?)<\/title>/.exec(call.user)![1];
        r.reads.push(`${title}|${call.user.includes('basis="fulltext"') ? "full" : "abstract"}`);
        if (failFor.some((f) => title.includes(f))) throw new AgentError("reader", "max_tokens", "The answer was cut off.");
        return sampleReaderAnswer() as T;
      }
      const titles = [...call.user.matchAll(/<title>(.*?)<\/title>/g)].map((m) => m[1]);
      return { ratings: titles.map((t, k) => ({ ref: `P${k + 1}`, relevance: Number(/number (\d+)/.exec(t)![1]) * 4, reason: "r" })) } as T;
    },
  };
  return r;
}

let db: Db;
let folder: string;
let store: string;
beforeEach(async () => {
  db = await createDb();
  await saveBaseProfile(db, profile, "fixture");
  folder = fs.mkdtempSync(path.join(os.tmpdir(), "sherlock-folder-"));
  store = fs.mkdtempSync(path.join(os.tmpdir(), "sherlock-store-"));
});

/** Papers 1–6; paper 5 is open access at repo.org. Top 3 = papers 6, 5, 4. */
const source: Source = { id: "openalex", search: async () => [1, 2, 3, 4, 5, 6].map((i) => cand(i, i === 5 ? { isOa: true, oaUrl: "https://repo.org/p5.pdf" } : {})) };
const fakeFetch = (async (input: string | URL) =>
  String(input).startsWith("https://repo.org/") ? new Response(PDF as BodyInit) : new Response("", { status: 404 })) as typeof fetch;
const input = { themes: ["urbanism" as const], fromYear: 2020, toYear: 2026, topN: 3 };

/** Full-text access over the temp folder and a fake network. */
const ft = (): FulltextDeps => ({ folder, download: true, fetchImpl: fakeFetch, storeDir: store, unpaywallEmail: undefined });

describe("fetch and read steps", () => {
  it("reads the top N from the user's PDF, an open-access PDF, or the abstract, and notes what is missing", async () => {
    // The user copied paper 6's PDF (it prints paper 6's DOI) into the folder.
    fs.writeFileSync(path.join(folder, "mine.pdf"), makePdf([`https://doi.org/10.1234/p6\n${body}`, body]));
    const id = await createRun(db, input, { sources: [source], inactive: [] });
    const r = runner();
    expect(await advanceRun(db, id, { runner: r, sources: [source], fulltext: ft() })).toBe("done");

    const run = (await getRun(db, id))!;
    expect(run.stats).toMatchObject({ fulltext: { folder: 1, oa: 1, none: 1 }, scan: { matched: 1, unmatched: 0 }, analysed: 3, readFailed: 0 });
    expect(r.reads.sort()).toEqual([
      "Street view and housing paper number 4|abstract", "Street view and housing paper number 5|full", "Street view and housing paper number 6|full",
    ]);
    const top = (await runPaperList(db, id)).slice(0, 3);
    expect(top.map((p) => p.note)).toEqual([null, null, "No full text: no open-access PDF."]);
    expect((await getFulltext(db, top[1].paperId))!.source).toBe("oa");
    expect(await fulltextFile(db, top[0].paperId)).toEqual({ source: "folder", path: path.join(folder, "mine.pdf"), pageCount: 2 });
    expect(await fulltextFile(db, top[2].paperId)).toBeNull();
    // The detail page finds each paper's ranking in its latest run, or in a given run.
    expect(await latestRanking(db, top[0].paperId)).toMatchObject({ rank: 1, runId: id, topN: 3, theme: "urbanism" });
    expect(await latestRanking(db, top[0].paperId, "00000000-0000-0000-0000-000000000000")).toBeNull();
    const a = (await getAnalysis(db, top[0].paperId))!;
    expect(a.basis).toBe("fulltext");
    expect(a.analysis.matchedGaps).toEqual(["Seasonal bias"]);
    // The sample's quotes are not in this PDF: every quoted claim is dropped, Sherlock's own gap stays.
    expect(a.analysis.keyFindings).toEqual([]);
    expect(a.analysis.limitations.map((l) => l.kind)).toEqual(["sherlock"]);
    expect(a.analysis.droppedClaims).toBe(3);
    expect((await getAnalysis(db, top[2].paperId))!.basis).toBe("abstract");

    // A second run with the same top papers reads nothing again: analyses are cached.
    const id2 = await createRun(db, input, { sources: [source], inactive: [] });
    const r2 = runner();
    await advanceRun(db, id2, { runner: r2, sources: [source], fulltext: ft() });
    expect(r2.reads).toEqual([]);
  });

  it("flags a paper the Reader cannot analyse and finishes the run", async () => {
    const id = await createRun(db, input, { sources: [source], inactive: [] });
    expect(await advanceRun(db, id, { runner: runner(["number 4"]), sources: [source] })).toBe("done");
    const run = (await getRun(db, id))!;
    expect(run.stats).toMatchObject({ analysed: 2, readFailed: 1 });
    const p4 = (await runPaperList(db, id)).find((p) => p.paper.title.endsWith("number 4"))!;
    expect(p4.note).toBe("Could not be analysed: The answer was cut off.");
  });

  it("re-reads a paper from its PDF when the user copies it in later", async () => {
    const id = await createRun(db, input, { sources: [source], inactive: [] });
    await advanceRun(db, id, { runner: runner(), sources: [source] }); // no full-text access: all from abstracts
    const p4 = (await runPaperList(db, id)).find((p) => p.paper.title.endsWith("number 4"))!;
    expect((await getAnalysis(db, p4.paperId))!.basis).toBe("abstract");

    fs.writeFileSync(path.join(folder, "p4.pdf"), makePdf([`doi 10.1234/p4\n${body}`, body]));
    // Paper 1 is not in the top 3 and was never analysed: its PDF is stored but not read.
    fs.writeFileSync(path.join(folder, "p1.pdf"), makePdf([`doi 10.1234/p1\n${body}`, body]));
    const scan = await scanFolder(db, folder);
    expect(scan.matched).toHaveLength(2);
    const r = runner();
    expect(await readArrivedPdfs(db, r, scan.matched)).toEqual({ read: 1, failed: [] });
    expect(r.reads).toEqual(["Street view and housing paper number 4|full"]);
    expect((await getAnalysis(db, p4.paperId))!.basis).toBe("fulltext");
  });
});
