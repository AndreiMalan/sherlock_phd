import path from "node:path";
import { describe, it, expect } from "vitest";
import { loadEnv } from "@/lib/config/env";
import { isServablePdf, pdfRoots } from "./serve";

const root = path.resolve("some-root");

describe("isServablePdf", () => {
  it("allows PDFs inside a root, including subfolders", () => {
    expect(isServablePdf(path.join(root, "a.pdf"), [root])).toBe(true);
    expect(isServablePdf(path.join(root, "sub", "B.PDF"), ["elsewhere", root])).toBe(true);
  });

  it("refuses files outside the roots, escapes with .., the root itself and non-PDFs", () => {
    expect(isServablePdf(path.resolve("other", "a.pdf"), [root])).toBe(false);
    expect(isServablePdf(path.join(root, "..", "a.pdf"), [root])).toBe(false);
    expect(isServablePdf(`${root}-evil${path.sep}a.pdf`, [root])).toBe(false);
    expect(isServablePdf(path.join(root, ".env"), [root])).toBe(false);
    expect(isServablePdf(path.join(root, "a.pdf.txt"), [root])).toBe(false);
    expect(isServablePdf(root, [root])).toBe(false);
  });
});

describe("pdfRoots", () => {
  it("is the configured full-text folder and the download store", () => {
    const roots = pdfRoots(loadEnv({ SHERLOCK_ROOT: "research", FULLTEXT_DIR: "My PDFs" }));
    expect(roots).toEqual([path.resolve("research", "My PDFs"), path.resolve(".data/fulltext")]);
    expect(isServablePdf(path.resolve("research", "My PDFs", "x.pdf"), roots)).toBe(true);
  });
});
