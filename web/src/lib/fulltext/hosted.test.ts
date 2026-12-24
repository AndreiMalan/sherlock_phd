import os from "node:os";
import { describe, it, expect } from "vitest";
import { isHosted, loadEnv } from "@/lib/config/env";
import { FULLTEXT_LIMITS, UPLOAD } from "@/lib/config/fulltext";
import { fulltextDepsFromEnv } from "@/lib/run/worker";
import { makePdf } from "@/lib/seeds/test-pdf";
import { capPages, looksLikePdf, preparePdf, sha256Hex } from "./browser-extract";
import { sha256 } from "./extract";
import { fulltextStoreDir, pdfRoots } from "./serve";

describe("online mode", () => {
  it("is on with VERCEL or SHERLOCK_HOSTED=1, and SHERLOCK_HOSTED=0 overrides", () => {
    expect(isHosted(loadEnv({}))).toBe(false);
    expect(isHosted(loadEnv({ VERCEL: "1" }))).toBe(true);
    expect(isHosted(loadEnv({ SHERLOCK_HOSTED: "1" }))).toBe(true);
    expect(isHosted(loadEnv({ VERCEL: "1", SHERLOCK_HOSTED: "0" }))).toBe(false);
  });

  it("skips the folder and keeps downloads in the temp folder online", () => {
    const local = fulltextDepsFromEnv(loadEnv({}));
    expect(local.folder).toMatch(/Full_text_articles$/);
    const online = fulltextDepsFromEnv(loadEnv({ VERCEL: "1" }));
    expect(online.folder).toBeNull();
    expect(online.storeDir!.startsWith(os.tmpdir())).toBe(true);
    expect(pdfRoots(loadEnv({ VERCEL: "1" }))).toContain(fulltextStoreDir(loadEnv({ VERCEL: "1" })));
  });
});

describe("browser extraction", () => {
  const body = Array.from({ length: 40 }, (_, i) => `Line ${i} about street view imagery and housing prices.`).join("\n");

  it("hashes like the server, so a PDF from the folder is recognised", async () => {
    const pdf = makePdf([body]);
    expect(await sha256Hex(pdf.slice().buffer)).toBe(sha256(pdf));
    expect(looksLikePdf(pdf)).toBe(true);
    expect(looksLikePdf(new TextEncoder().encode("hello"))).toBe(false);
  });

  it("caps pages and characters", () => {
    expect(capPages(["ab\u0000c", "def", "ghi"], 2, 100)).toEqual(["abc", "def"]);
    expect(capPages(["abcd", "efgh"], 10, 6)).toEqual(["abcd", "ef"]);
    expect(capPages(Array.from({ length: UPLOAD.maxPages + 5 }, () => "x")).length).toBe(UPLOAD.maxPages);
  });

  it("extracts the pages of a picked PDF, and explains unusable files", async () => {
    const ok = await preparePdf(new File([new Uint8Array(makePdf([body, body]))], "paper.pdf"));
    expect(ok).toMatchObject({ name: "paper.pdf", sha256: expect.stringMatching(/^[0-9a-f]{64}$/) });
    expect("pages" in ok && ok.pages.length).toBe(2);
    expect(await preparePdf(new File(["not a pdf"], "x.pdf"))).toEqual({ name: "x.pdf", problem: "not a PDF file" });
    expect(await preparePdf(new File([new Uint8Array(makePdf(["short"]))], "scan.pdf"))).toMatchObject({ problem: expect.stringContaining("no text layer") });
    const big = { name: "big.pdf", size: FULLTEXT_LIMITS.maxBytes + 1 } as File;
    expect(await preparePdf(big)).toMatchObject({ problem: expect.stringContaining("larger than") });
  });
});
