import os from "node:os";
import path from "node:path";
import fs from "node:fs";
import { describe, it, expect, beforeEach, vi } from "vitest";
import { createDb, type Db } from "@/lib/db/client";
import { getProfile } from "@/lib/profile/store";
import { saveBudgetSettings } from "@/lib/budget/budget";
import { makePdf } from "@/lib/seeds/test-pdf";

let db: Db;

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/db/client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/db/client")>();
  return { ...actual, getDb: () => Promise.resolve(db) };
});

const { addTermAction, removeTermAction, previewRebuildAction, rebuildProfilesAction } = await import("./actions");
const { revalidatePath } = await import("next/cache");

// A tiny research folder: one literature PDF; the other configured sources are missing (and skipped).
const root = fs.mkdtempSync(path.join(os.tmpdir(), "sherlock-profile-actions-"));
fs.mkdirSync(path.join(root, "Literature_review"));
fs.writeFileSync(path.join(root, "Literature_review", "Street view imagery in urban analytics and gis- A review.pdf"), makePdf(["SVI review body"]));

/** FormData for an edit form. */
function form(fields: Record<string, string>): FormData {
  const fd = new FormData();
  for (const [k, v] of Object.entries(fields)) fd.set(k, v);
  return fd;
}

beforeEach(async () => {
  db = await createDb();
  vi.mocked(revalidatePath).mockClear();
  vi.unstubAllEnvs();
  vi.stubEnv("SHERLOCK_ROOT", root);
  vi.stubEnv("SHERLOCK_AGENT_MODE", "fixture");
  vi.stubEnv("SHERLOCK_FIXTURE_DIR", path.resolve("fixtures/agents"));
  vi.stubEnv("ANTHROPIC_API_KEY", "");
});

describe("rebuild actions", () => {
  it("previews seeds and cost without building", async () => {
    const p = await previewRebuildAction();
    expect(p).toMatchObject({ ok: true, seeds: 1, ownSeeds: 0, mode: "fixture" });
    expect(p.estimateUsd).toBeGreaterThan(0);
    expect(await getProfile(db, "urbanism")).toBeNull();
  });

  it("rebuilds both profiles in fixture mode and revalidates the pages", async () => {
    const r = await rebuildProfilesAction();
    expect(r).toEqual({ ok: true, message: "Rebuilt 2 profiles from 1 paper. Your edits were kept." });
    expect((await getProfile(db, "urbanism"))?.profile.seedPapers.map((s) => s.title)).toEqual([
      "Street view imagery in urban analytics and gis- A review",
    ]);
    expect(revalidatePath).toHaveBeenCalledWith("/settings/profile");
  });

  it("refuses to preview or build when no papers are found", async () => {
    vi.stubEnv("SHERLOCK_ROOT", path.join(root, "does-not-exist"));
    expect(await previewRebuildAction()).toMatchObject({ ok: false, message: expect.stringMatching(/No papers found/) });
    expect(await rebuildProfilesAction()).toMatchObject({ ok: false, message: expect.stringMatching(/No papers found/) });
    expect(await getProfile(db, "urbanism")).toBeNull();
  });

  it("explains a missing key in live mode, for both preview and rebuild", async () => {
    vi.stubEnv("SHERLOCK_AGENT_MODE", "live");
    expect(await previewRebuildAction()).toMatchObject({ ok: false, message: expect.stringMatching(/ANTHROPIC_API_KEY/) });
    expect(await rebuildProfilesAction()).toMatchObject({ ok: false, message: expect.stringMatching(/ANTHROPIC_API_KEY/) });
  });

  it("reports a budget stop as a readable message (live mode, no network call)", async () => {
    vi.stubEnv("SHERLOCK_AGENT_MODE", "live");
    vi.stubEnv("ANTHROPIC_API_KEY", "sk-ant-test-not-real");
    await saveBudgetSettings(db, { runCapUsd: 0.01, monthlyBudgetUsd: 30, warnAtFraction: 0.8 });
    const r = await rebuildProfilesAction();
    expect(r.ok).toBe(false);
    expect(r.message).toMatch(/per-run cap/);
  });
});

describe("edit actions", () => {
  beforeEach(async () => {
    await rebuildProfilesAction();
  });

  it("adds a keyword to a group and removes it again", async () => {
    expect(await addTermAction(form({ theme: "urbanism", field: "keyword", term: " night-time lights ", group: "Overhead imagery" }))).toEqual({
      ok: true,
      message: "Added “night-time lights”.",
    });
    let p = (await getProfile(db, "urbanism"))!.profile;
    expect(p.keywordGroups.find((g) => g.concept === "Overhead imagery")?.terms).toContain("night-time lights");

    expect((await removeTermAction(form({ theme: "urbanism", field: "keyword", term: "night-time lights" }))).ok).toBe(true);
    p = (await getProfile(db, "urbanism"))!.profile;
    expect(p.keywordGroups.flatMap((g) => g.terms)).not.toContain("night-time lights");
  });

  it("edits methods on the other theme", async () => {
    await addTermAction(form({ theme: "orchestration", field: "methods", term: "Delphi study" }));
    expect((await getProfile(db, "orchestration"))!.profile.methods).toContain("Delphi study");
  });

  it.each([
    [{ theme: "urbanism", field: "keyword", term: "   " }, /Type a term first/],
    [{ theme: "nope", field: "keyword", term: "x" }, /Invalid|expected/i],
    [{ theme: "urbanism", field: "summary", term: "x" }, /Invalid|expected/i],
    [{ theme: "urbanism", field: "keyword", term: "x".repeat(121) }, /limited to 120/],
  ])("rejects invalid input %j", async (fields, message) => {
    const r = await addTermAction(form(fields));
    expect(r.ok).toBe(false);
    expect(r.message).toMatch(message);
  });

  it("explains that profiles must be built before editing", async () => {
    db = await createDb(); // empty database
    expect(await addTermAction(form({ theme: "urbanism", field: "methods", term: "x" }))).toMatchObject({ ok: false, message: expect.stringMatching(/Build profiles first/) });
  });
});
