import os from "node:os";
import path from "node:path";
import fs from "node:fs";
import ExcelJS from "exceljs";
import { describe, it, expect } from "vitest";
import { closingSection, extractPdfSeed } from "./pdf";
import { normalizeDoi, readArticleSelection } from "./selection";
import { makePdf } from "./test-pdf";

const META = { id: "a.pdf", path: "a.pdf", themes: ["urbanism" as const], own: false };

describe("extractPdfSeed", () => {
  it("reads only the first N pages and collapses whitespace", async () => {
    const doc = await extractPdfSeed(makePdf(["Page one   text", "Page two text", "Page three secret"]), META, { pages: 2, maxChars: 500 });
    expect(doc.excerpt).toContain("Page one text");
    expect(doc.excerpt).toContain("Page two text");
    expect(doc.excerpt).not.toContain("secret");
    expect(doc).toMatchObject({ kind: "pdf", title: null, relevant: null });
  });
  it("caps the excerpt", async () => {
    const doc = await extractPdfSeed(makePdf(["x".repeat(400)]), META, { pages: 2, maxChars: 100 });
    expect(doc.excerpt.length).toBeLessThanOrEqual(100);
  });
  it("picks up a DOI printed on the first pages", async () => {
    const doc = await extractPdfSeed(makePdf(["https://doi.org/10.1016/j.landurbplan.2021.104217 Title"]), META, { pages: 2, maxChars: 500 });
    expect(doc.doi).toBe("10.1016/j.landurbplan.2021.104217");
  });
  it("reads further when the first pages are nearly empty", async () => {
    const pdf = makePdf(["Cover", "x", "Real abstract text on page three"]);
    const doc = await extractPdfSeed(pdf, META, { pages: 2, maxChars: 500, minChars: 20, fallbackPages: 3 });
    expect(doc.excerpt).toContain("Real abstract text");
  });

  it("adds the closing section for own papers, without the references", async () => {
    const pages = ["Title and abstract", "1 Introduction " + "body ".repeat(10), "2 Methods body", "5 Conclusions We found gaps.", "References " + "Smith 2020. ".repeat(10)];
    const doc = await extractPdfSeed(makePdf(pages), META, { pages: 1, maxChars: 500, closingSection: true });
    expect(doc.excerpt).toMatch(/^Title and abstract \[…\] 5 Conclusions We found gaps\.$/);
  });

  it("throws a readable error for a non-PDF", async () => {
    await expect(extractPdfSeed(new TextEncoder().encode("not a pdf"), META, { pages: 2, maxChars: 100 })).rejects.toThrow();
  });
});

describe("closingSection", () => {
  it("prefers a numbered heading in the second half and stops at the references", () => {
    const text = "1 Introduction we discuss Conclusions of others. " + "filler ".repeat(20) + "4 Discussion Ours. 5 Conclusions Done. References " + "A. B. ".repeat(30);
    expect(closingSection(text)).toBe("4 Discussion Ours. 5 Conclusions Done.");
  });
  it("falls back to an unnumbered Conclusions heading, and returns empty when none", () => {
    expect(closingSection("filler ".repeat(20) + "Conclusions Final words. References X")).toBe("Conclusions Final words.");
    expect(closingSection("no closing here at all")).toBe("");
    // Short text: the heading sits early, but it is still the closing section.
    expect(closingSection("6 Conclusions Our gaps. References " + "A. ".repeat(40))).toBe("6 Conclusions Our gaps.");
  });
});

describe("normalizeDoi", () => {
  it("strips resolver prefixes and lower-cases", () => {
    expect(normalizeDoi("https://doi.org/10.1016/J.X.2021")).toBe("10.1016/j.x.2021");
    expect(normalizeDoi("doi:10.1234/ABC")).toBe("10.1234/abc");
    expect(normalizeDoi("10.1080/13574800802451155,")).toBe("10.1080/13574800802451155");
    expect(normalizeDoi("10.1/too-short-prefix")).toBeNull();
    expect(normalizeDoi("https://arxiv.org/abs/2404.18873")).toBeNull();
    expect(normalizeDoi(null)).toBeNull();
  });
});

describe("readArticleSelection", () => {
  it("reads rows with relevance labels, DOI and journal", async () => {
    const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "sel-")), "sel.xlsx");
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet("Sheet1");
    ws.addRow(["Article name", "DOI", "Seed paper?", "Consulted", "Relevant for my research?", "Journal name"]);
    ws.addRow(["Street view imagery review", "10.1016/j.landurbplan.2021.104217", "Yes", "Yes", "Yes", "Landscape and Urban Planning"]);
    ws.addRow(["Unrelated paper", "https://arxiv.org/abs/2404.18873", "No", "Yes", "No", null]);
    ws.addRow([null, null, null, null, null, null]);
    await wb.xlsx.writeFile(file);

    const docs = await readArticleSelection(file, { id: "sel", path: "sel.xlsx", themes: ["urbanism"], own: false });
    expect(docs).toHaveLength(2);
    expect(docs[0]).toMatchObject({
      kind: "selection", title: "Street view imagery review", doi: "10.1016/j.landurbplan.2021.104217", relevant: true,
    });
    expect(docs[0].excerpt).toContain("Landscape and Urban Planning");
    expect(docs[0].excerpt).toContain("seed paper");
    expect(docs[1]).toMatchObject({ relevant: false, doi: null });
    expect(new Set(docs.map((d) => d.id)).size).toBe(2);
  });
});
