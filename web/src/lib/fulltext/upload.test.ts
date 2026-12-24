import { describe, it, expect, beforeEach } from "vitest";
import { createDb, type Db } from "@/lib/db/client";
import { papers } from "@/lib/db/schema";
import { FULLTEXT_LIMITS, UPLOAD } from "@/lib/config/fulltext";
import { getFulltext, listUnmatched, recordUnmatched, saveFulltext } from "./store";
import { ingestUpload, isUploadPath, uploadPath, UploadSchema, type Upload } from "./upload";

const body = "word ".repeat(FULLTEXT_LIMITS.minTextChars);
const sha = (c: string) => c.repeat(64);

/** An upload whose first page prints `first`. */
function up(first: string, over: Partial<Upload> = {}): Upload {
  return { name: "paper.pdf", sha256: sha("a"), pages: [first, body], ...over };
}

describe("ingestUpload", () => {
  let db: Db;
  beforeEach(async () => {
    db = await createDb();
    await db.insert(papers).values([
      { id: 1, key: "10.1234/aaa", doi: "10.1234/aaa", title: "Street view imagery and housing prices in Cluj", data: {} },
      { id: 2, key: "10.1234/bbb", doi: "10.1234/bbb", title: "Seasonal bias in street-level imagery", data: {} },
    ]);
  });

  it("matches by DOI and stores the text as the user's own copy, with no server file", async () => {
    expect(await ingestUpload(db, up("Journal https://doi.org/10.1234/bbb"))).toEqual({ status: "matched", paperId: 2 });
    const f = (await getFulltext(db, 2))!;
    expect(f.source).toBe("folder");
    expect(isUploadPath(f.path)).toBe(true);
    expect(f.path).toBe(uploadPath("paper.pdf"));
    expect(f.pageCount).toBe(2);
  });

  it("skips a PDF already stored, but stores it again for a paper the user picked", async () => {
    await ingestUpload(db, up("doi 10.1234/aaa"));
    expect(await ingestUpload(db, up("doi 10.1234/aaa"))).toEqual({ status: "known" });
    expect(await ingestUpload(db, up("no match here", { paperId: 2 }))).toEqual({ status: "matched", paperId: 2 });
  });

  it("asks the user when nothing matches, and refuses unknown papers", async () => {
    expect(await ingestUpload(db, up("An unrelated preface"))).toEqual({ status: "unmatched" });
    expect(await ingestUpload(db, up("x", { paperId: 99 }))).toEqual({ status: "problem", message: "that paper is not in Sherlock" });
  });

  it("refuses scans and oversized text", async () => {
    expect(await ingestUpload(db, { name: "s.pdf", sha256: sha("b"), pages: ["tiny"] })).toMatchObject({ status: "problem", message: expect.stringContaining("no text layer") });
    const huge = Array.from({ length: 10 }, () => "y".repeat(UPLOAD.maxChars / 5));
    expect(await ingestUpload(db, { name: "h.pdf", sha256: sha("c"), pages: huge })).toMatchObject({ status: "problem" });
  });

  it("takes a folder PDF out of the Unmatched tray once uploaded and matched, and keeps a folder copy over open access", async () => {
    await recordUnmatched(db, { sha256: sha("d"), path: "x/old.pdf", firstText: "", problem: null });
    await ingestUpload(db, up("unrelated", { sha256: sha("d"), paperId: 1 }));
    expect(await listUnmatched(db)).toHaveLength(0);
    expect(await saveFulltext(db, { paperId: 1, source: "oa", path: "oa.pdf", sha256: sha("e"), pages: [body] })).toBe(false);
  });

  it("validates what the browser sends", () => {
    expect(UploadSchema.safeParse({ name: "a.pdf", sha256: "nothex", pages: ["x"] }).success).toBe(false);
    expect(UploadSchema.safeParse({ name: "", sha256: sha("a"), pages: ["x"] }).success).toBe(false);
    expect(UploadSchema.safeParse({ name: "a.pdf", sha256: sha("a"), pages: [] }).success).toBe(false);
    expect(UploadSchema.safeParse({ name: "a.pdf", sha256: sha("a"), pages: ["x"], paperId: 3 }).success).toBe(true);
  });
});
