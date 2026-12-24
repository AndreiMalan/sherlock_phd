/** QA edge cases for Phase 2 seed extraction: malformed inputs and rarely-hit branches. */
import os from "node:os";
import path from "node:path";
import fs from "node:fs";
import ExcelJS from "exceljs";
import { describe, it, expect } from "vitest";
import { getTheme } from "@/lib/config/themes";
import { loadEnv } from "@/lib/config/env";
import type { SeedSource } from "@/lib/config/seeds";
import { parseBibEntries } from "./bib";
import { collectSeeds } from "./collect";
import { readArticleSelection } from "./selection";
import { readBraced } from "./tex";
import { makePdf } from "./test-pdf";

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "sherlock-qa-"));
const META = { id: "sel.xlsx", path: "sel.xlsx", themes: ["urbanism" as const], own: false };

describe("getTheme", () => {
  it("returns a known theme and throws for an unknown id", () => {
    expect(getTheme("orchestration").label).toBe("AI orchestration");
    expect(() => getTheme("nope" as never)).toThrow(/Unknown theme/);
  });
});

describe("readBraced", () => {
  it("skips escaped braces and returns null when unbalanced or not at a brace", () => {
    expect(readBraced(String.raw`{a \} b}`, 0)).toEqual({ value: String.raw`a \} b`, end: 7 });
    expect(readBraced("{never closed", 0)).toBeNull();
    expect(readBraced("x{a}", 0)).toBeNull();
  });
});

describe("parseBibEntries on malformed input", () => {
  it("reads quoted and bare values and an entry without fields", () => {
    const entries = parseBibEntries(`@article{q, title = "Quoted Title", year = 2020}
@misc{lonely}`);
    expect(entries[0]).toMatchObject({ key: "q", title: "Quoted Title", year: 2020 });
    expect(entries[1]).toMatchObject({ key: "lonely", title: null, year: null });
  });

  it("stops safely at an unterminated quote or an unbalanced entry (no hang, earlier entries kept)", () => {
    expect(parseBibEntries(`@article{ok, title={Fine}}\n@article{bad, title = "never closed}`).map((e) => e.key)).toEqual(["ok", "bad"]);
    expect(parseBibEntries(`@article{ok, title={Fine}}\n@article{broken, title={x`).map((e) => e.key)).toEqual(["ok"]);
  });
});

describe("readArticleSelection labels", () => {
  it("handles No/blank relevance, seed flags, rich-text cells and untitled rows", async () => {
    const file = path.join(tmp(), "sel.xlsx");
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet("Sheet1");
    ws.addRow(["Article name", "DOI", "Seed paper?", "Relevant for my research?", "Journal name"]);
    ws.addRow(["Not for me", "", "No", "No", ""]);
    ws.addRow([{ richText: [{ text: "Rich " }, { text: "title" }] }, "doi:10.1234/R", "Yes", "", "J"]);
    ws.addRow(["", "10.1234/x", "Yes", "Yes", "Ignored: no title"]);
    await wb.xlsx.writeFile(file);

    const docs = await readArticleSelection(file, META);
    expect(docs).toHaveLength(2);
    expect(docs[0]).toMatchObject({ title: "Not for me", relevant: false, doi: null, excerpt: "Not for me; marked NOT relevant by the user" });
    expect(docs[1]).toMatchObject({ title: "Rich title", relevant: null, doi: "10.1234/r", excerpt: "Rich title (J); unlabelled; a seed paper" });
  });

  it("returns nothing for a workbook without sheets' rows beyond the header", async () => {
    const file = path.join(tmp(), "empty.xlsx");
    const wb = new ExcelJS.Workbook();
    wb.addWorksheet("Sheet1").addRow(["Article name"]);
    await wb.xlsx.writeFile(file);
    expect(await readArticleSelection(file, META)).toEqual([]);
  });
});

describe("collectSeeds with single-file PDF sources", () => {
  it("reads an own PDF with its closing section and reports an unreadable one", async () => {
    const root = tmp();
    const body = "filler ".repeat(60);
    fs.writeFileSync(path.join(root, "own.pdf"), makePdf(["My paper title", `1 Introduction ${body}`, "6 Conclusions Our gaps are X.", "References A"]));
    fs.writeFileSync(path.join(root, "broken.pdf"), "not a pdf");
    const sources: SeedSource[] = [
      { path: "own.pdf", kind: "pdf", themes: ["urbanism", "orchestration"], own: true },
      { path: "broken.pdf", kind: "pdf", themes: ["urbanism"], own: false },
    ];
    const { seeds, skipped } = await collectSeeds(loadEnv({ SHERLOCK_ROOT: root }), sources);
    expect(seeds).toHaveLength(1);
    expect(seeds[0]).toMatchObject({ own: true, themes: ["urbanism", "orchestration"], title: "own" });
    expect(seeds[0].excerpt).toContain("6 Conclusions Our gaps are X.");
    expect(seeds[0].excerpt).not.toContain("References");
    expect(skipped).toEqual([{ path: "broken.pdf", reason: "could not read PDF text" }]);
  });

  it("returns an empty collection when every source is missing", async () => {
    const { seeds, skipped } = await collectSeeds(loadEnv({ SHERLOCK_ROOT: tmp() }));
    expect(seeds).toEqual([]);
    expect(skipped.every((s) => s.reason === "not found")).toBe(true);
  });
});
