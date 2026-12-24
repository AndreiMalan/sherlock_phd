import { describe, it, expect, beforeEach } from "vitest";
import { createDb, type Db } from "@/lib/db/client";
import { addOverride, applyOverrides, DEFAULT_ADD_GROUP, type ProfileOverride } from "./overrides";
import { editProfile, getProfile, saveBaseProfile } from "./store";
import type { ThemeProfile } from "./schema";

const BASE: ThemeProfile = {
  theme: "urbanism",
  summary: "Street-level imagery for socio-economic prediction.",
  keywordGroups: [
    { concept: "Imagery", importance: "core", terms: ["street view imagery", "Mapillary"] },
    { concept: "Economics", importance: "core", terms: ["hedonic pricing"] },
  ],
  methods: ["semantic segmentation"],
  datasets: ["Place Pulse 2.0"],
  exclusions: [],
  ownGaps: [{ title: "Seasonal bias", description: "Leaf-off images.", source: "Paper_Andrei_Malan.tex" }],
  seedPapers: [{ title: "Decoding the Streetscape", year: 2025, doi: null, own: true }],
};

/** Apply a sequence of edits recorded through addOverride. */
const edit = (...ops: ProfileOverride[]) => applyOverrides(BASE, ops.reduce(addOverride, [] as ProfileOverride[]));
const terms = (p: ThemeProfile) => p.keywordGroups.flatMap((g) => g.terms);

describe("applyOverrides", () => {
  it("adds a keyword to a named group, or to a new 'related' group", () => {
    expect(edit({ op: "add", field: "keyword", term: "GSV", group: "imagery" }).keywordGroups[0].terms).toContain("GSV");
    const p = edit({ op: "add", field: "keyword", term: "night lights" });
    expect(p.keywordGroups.at(-1)).toEqual({ concept: DEFAULT_ADD_GROUP, importance: "related", terms: ["night lights"] });
  });

  it("removes case-insensitively from any group and drops emptied groups", () => {
    const p = edit({ op: "remove", field: "keyword", term: "HEDONIC  pricing" });
    expect(terms(p)).not.toContain("hedonic pricing");
    expect(p.keywordGroups.map((g) => g.concept)).toEqual(["Imagery"]);
  });

  it("ignores adding a keyword that already exists", () => {
    expect(terms(edit({ op: "add", field: "keyword", term: "mapillary" }))).toHaveLength(3);
  });

  it("edits methods, datasets and exclusions", () => {
    const p = edit(
      { op: "add", field: "methods", term: "CLIP" },
      { op: "remove", field: "datasets", term: "place pulse 2.0" },
      { op: "add", field: "exclusions", term: "indoor scenes" },
    );
    expect(p.methods).toEqual(["semantic segmentation", "CLIP"]);
    expect(p.datasets).toEqual([]);
    expect(p.exclusions).toEqual(["indoor scenes"]);
  });

  it("does not mutate the base", () => {
    edit({ op: "add", field: "keyword", term: "x", group: "Imagery" }, { op: "remove", field: "methods", term: "semantic segmentation" });
    expect(BASE.keywordGroups[0].terms).toEqual(["street view imagery", "Mapillary"]);
    expect(BASE.methods).toEqual(["semantic segmentation"]);
  });
});

describe("addOverride", () => {
  it("keeps only the latest edit per term: re-adding restores, add-then-remove removes", () => {
    const list = [
      { op: "remove", field: "keyword", term: "Mapillary" },
      { op: "add", field: "keyword", term: "mapillary " },
    ].reduce((l, o) => addOverride(l, o as ProfileOverride), [] as ProfileOverride[]);
    expect(list).toEqual([{ op: "add", field: "keyword", term: "mapillary" }]);
    expect(terms(applyOverrides(BASE, list))).toContain("Mapillary");
    expect(terms(edit({ op: "add", field: "keyword", term: "new" }, { op: "remove", field: "keyword", term: "NEW" }))).not.toContain("new");
  });

  it("ignores blank terms and treats fields separately", () => {
    expect(addOverride([], { op: "add", field: "methods", term: "  " })).toEqual([]);
    const l = addOverride(addOverride([], { op: "add", field: "methods", term: "CLIP" }), { op: "remove", field: "keyword", term: "CLIP" });
    expect(l).toHaveLength(2);
  });
});

describe("profile store", () => {
  let db: Db;
  beforeEach(async () => {
    db = await createDb();
  });

  it("returns null before a build, then round-trips a base profile", async () => {
    expect(await getProfile(db, "urbanism")).toBeNull();
    await saveBaseProfile(db, BASE, "fixture");
    const stored = await getProfile(db, "urbanism");
    expect(stored).toMatchObject({ base: BASE, profile: BASE, overrides: [], source: "fixture" });
    expect(stored!.builtAt).toBeInstanceOf(Date);
  });

  it("applies edits on read and keeps them when the profile is rebuilt", async () => {
    await saveBaseProfile(db, BASE, "fixture");
    await editProfile(db, "urbanism", { op: "remove", field: "keyword", term: "Mapillary" });
    await editProfile(db, "urbanism", { op: "add", field: "keyword", term: "GSV", group: "Imagery" });

    const rebuilt = { ...BASE, summary: "Rebuilt.", keywordGroups: [{ concept: "Imagery", importance: "core" as const, terms: ["Mapillary", "KartaView"] }] };
    await saveBaseProfile(db, rebuilt, "live");
    const after = (await getProfile(db, "urbanism"))!;
    expect(after.source).toBe("live");
    expect(after.profile.summary).toBe("Rebuilt.");
    expect(terms(after.profile)).toEqual(["KartaView", "GSV"]); // removal and addition both survived
    expect(after.overrides).toHaveLength(2);
  });

  it("loses no edit when several arrive at the same time (quick chip clicks)", async () => {
    await saveBaseProfile(db, BASE, "fixture");
    const terms6 = ["a1", "a2", "a3", "a4", "a5", "a6"];
    await Promise.all(terms6.map((term) => editProfile(db, "urbanism", { op: "add", field: "methods", term })));
    const stored = (await getProfile(db, "urbanism"))!;
    expect(stored.overrides).toHaveLength(6);
    expect(stored.profile.methods).toEqual(expect.arrayContaining(terms6));
  });

  it("refuses edits before a profile exists and rejects invalid profiles", async () => {
    await expect(editProfile(db, "orchestration", { op: "add", field: "methods", term: "x" })).rejects.toThrow(/Build profiles first/);
    await expect(saveBaseProfile(db, { ...BASE, theme: "nope" } as unknown as ThemeProfile, "fixture")).rejects.toThrow();
  });
});
