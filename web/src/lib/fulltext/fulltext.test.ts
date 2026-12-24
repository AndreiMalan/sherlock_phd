import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it, expect, beforeEach } from "vitest";
import { createDb, type Db } from "@/lib/db/client";
import { papers } from "@/lib/db/schema";
import { makePdf } from "@/lib/seeds/test-pdf";
import { doisIn, extractPages, isPdf, matchPdf, sha256 } from "./extract";
import { listPdfs, matchManually, scanFolder } from "./scan";
import { fulltextSources, getFulltext, listUnmatched, saveFulltext } from "./store";

/** Enough body text to pass the "has a text layer" check. */
const body = Array.from({ length: 40 }, (_, i) => `Line ${i} of body text about street view imagery.`).join("\n");

describe("extract and match", () => {
  it("reads pages, finds DOIs and recognizes PDFs", async () => {
    const pdf = makePdf(["Page one doi: https://doi.org/10.1016/J.CITIES.2024.1.", "Page two"]);
    expect(isPdf(pdf)).toBe(true);
    expect(isPdf(new TextEncoder().encode("<html>"))).toBe(false);
    const pages = await extractPages(pdf);
    expect(pages).toHaveLength(2);
    expect(pages[1]).toContain("Page two");
    expect(doisIn(pages.join(" "))).toEqual(["10.1016/j.cities.2024.1"]);
    expect(sha256(pdf)).toMatch(/^[0-9a-f]{64}$/);
  });

  it("matches by the first printed known DOI, else by a unique full title", () => {
    const c = [
      { paperId: 1, doi: "10.1234/aaa", title: "Street view imagery and housing prices in Cluj" },
      { paperId: 2, doi: "10.1234/bbb", title: "Seasonal bias in street-level imagery" },
      { paperId: 3, doi: null, title: "Short" },
    ];
    expect(matchPdf("cites 10.1234/zzz then this is doi 10.1234/BBB and 10.1234/aaa", c)).toBe(2);
    expect(matchPdf("STREET VIEW IMAGERY AND HOUSING PRICES IN CLUJ\nAbstract", c)).toBe(1);
    expect(matchPdf("Seasonal  bias in street level imagery — a study", c)).toBe(2); // punctuation/spacing tolerant
    expect(matchPdf("Short", c)).toBeNull(); // too generic
    expect(matchPdf("Street view imagery and housing prices in Cluj. Seasonal bias in street-level imagery", c)).toBeNull(); // ambiguous
  });
});

describe("folder scan", () => {
  let db: Db;
  let dir: string;
  beforeEach(async () => {
    db = await createDb();
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "sherlock-ft-"));
    await db.insert(papers).values([
      { id: 1, key: "10.1234/aaa", doi: "10.1234/aaa", title: "Street view imagery and housing prices in Cluj", data: {} },
      { id: 2, key: "10.1234/bbb", doi: "10.1234/bbb", title: "Seasonal bias in street-level imagery", data: {} },
    ]);
  });

  it("matches new PDFs, trays the rest, skips known files, and re-matches the tray later", async () => {
    fs.mkdirSync(path.join(dir, "sub"));
    fs.writeFileSync(path.join(dir, "a.pdf"), makePdf([`Journal x. https://doi.org/10.1234/aaa ${body}`, body]));
    fs.writeFileSync(path.join(dir, "sub", "copy-of-a.PDF"), makePdf([`Journal x. https://doi.org/10.1234/aaa ${body}`, body]));
    fs.writeFileSync(path.join(dir, "unknown.pdf"), makePdf([`A paper about tree canopy from aerial images ${body}`]));
    fs.writeFileSync(path.join(dir, "scan.pdf"), makePdf(["tiny"]));
    fs.writeFileSync(path.join(dir, "fake.pdf"), "<html>not a pdf</html>");
    fs.writeFileSync(path.join(dir, "notes.txt"), "ignored");
    expect(listPdfs(dir)).toHaveLength(5);

    const r = await scanFolder(db, dir);
    expect(r.matched).toEqual([1]);
    expect(r).toMatchObject({ unmatched: 1, problems: 2 });
    expect(r.skipped).toBe(1); // the copy in sub/ has the same bytes as a.pdf
    const ft = (await getFulltext(db, 1))!;
    expect(ft).toMatchObject({ source: "folder", pageCount: 2 });
    expect(ft.pages[0]).toContain("10.1234/aaa");
    const tray = await listUnmatched(db);
    expect(tray.map((u) => u.problem).sort()).toEqual(["no text layer (a scanned PDF?)", "not a PDF file", null]);

    // Second scan: everything known is skipped.
    const again = await scanFolder(db, dir);
    expect(again.matched).toEqual([]);
    expect(again.skipped).toBe(5);

    // A later run finds the unknown paper: the tray PDF is matched on the next scan.
    await db.insert(papers).values({ id: 3, key: "t", doi: null, title: "A paper about tree canopy from aerial images", data: {} });
    expect((await scanFolder(db, dir)).matched).toEqual([3]);
    expect(await listUnmatched(db)).toHaveLength(2);
  });

  it("lets the user match a tray PDF by hand, and keeps a folder PDF over a downloaded copy", async () => {
    fs.writeFileSync(path.join(dir, "x.pdf"), makePdf([`An untitled manuscript ${body}`]));
    await scanFolder(db, dir);
    const [u] = await listUnmatched(db);
    expect(await matchManually(db, u.sha256, 2)).toMatchObject({ ok: true });
    expect(await listUnmatched(db)).toEqual([]);
    expect(await matchManually(db, u.sha256, 2)).toMatchObject({ ok: false });
    expect(await saveFulltext(db, { paperId: 2, source: "oa", path: "dl.pdf", sha256: "x", pages: ["p"] })).toBe(false);
    expect((await fulltextSources(db, [1, 2])).get(2)).toBe("folder");
    expect(await saveFulltext(db, { paperId: 1, source: "oa", path: "dl.pdf", sha256: "y", pages: ["p"] })).toBe(true);
  });

  it("returns nothing for a missing folder", async () => {
    expect(listPdfs(path.join(dir, "nope"))).toEqual([]);
    expect(await scanFolder(db, path.join(dir, "nope"))).toEqual({ matched: [], unmatched: 0, problems: 0, skipped: 0 });
  });
});
