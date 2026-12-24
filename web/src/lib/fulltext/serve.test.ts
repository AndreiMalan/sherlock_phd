import path from "node:path";
import { describe, it, expect } from "vitest";
import { isServablePdf } from "./serve";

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
