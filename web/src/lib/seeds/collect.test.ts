import os from "node:os";
import path from "node:path";
import fs from "node:fs";
import { describe, it, expect, beforeAll } from "vitest";
import { loadEnv } from "@/lib/config/env";
import type { SeedSource } from "@/lib/config/seeds";
import { collectSeeds, normalizeTitle, sameTitle } from "./collect";
import { makePdf } from "./test-pdf";

let root: string;

/** Write a file (creating folders) under the temp root. */
function put(rel: string, content: string | Uint8Array) {
  const full = path.join(root, rel);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, content);
}

const TEX = String.raw`\title{My Review}\begin{abstract}Own abstract about street imagery.\end{abstract}\section{Gap 1: Seasons}Seasonal bias text.`;
const BIB = String.raw`@article{a, title={Paper Alpha}, doi={10.1234/alpha}, year={2020}}
@article{b, title={Only In Bib}, year={2019}}
@article{g, title={Global streetscape dataset of ten million street-level images}, doi={10.1234/gs}, year={2024}}`;

const SOURCES: SeedSource[] = [
  { path: "own/review.tex", kind: "tex", themes: ["urbanism"], own: true },
  { path: "own/refs.bib", kind: "bib", themes: ["urbanism"], own: false },
  { path: "missing/thing.pdf", kind: "pdf", themes: ["urbanism"], own: false },
  { path: "lit", kind: "pdf", themes: ["urbanism"], own: false, recursive: true },
];

beforeAll(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "sherlock-seeds-"));
  put("own/review.tex", TEX);
  put("own/refs.bib", BIB);
  put("lit/Paper Alpha.pdf", makePdf(["Paper Alpha body https://doi.org/10.1234/alpha"]));
  put("lit/sub/Deep Learning the City.pdf", makePdf(["Deep learning city body"]));
  put("lit/sub/Deep Learning the City.docx", "docx twin");
  put("lit/Docx Only Paper.docx", "no pdf twin");
  put("lit/Urban visual intelligence_Uncovering hidden city profiles.pdf", makePdf(["Urban body"]));
  put("lit/Urban visual intelligence- Uncovering hidden city profiles with street view images.docx", "twin");
  put("lit/useless_Bad Paper.pdf", makePdf(["bad"]));
  put("lit/old_Outdated.pdf", makePdf(["old"]));
  put("lit/notes.xlsx", "ignored");
  put("lit/broken.pdf", "not really a pdf");
  // Real-world naming: "IMP " marker, plural, a cited paper's DOI printed in the text.
  put("lit/IMP Global Streetscapes dataset of ten million street-level images.pdf", makePdf(["GS body cites https://doi.org/10.9999/other"]));
});

/** Run collection against the temp root. */
function collect(sources = SOURCES, totalChars?: number) {
  return collectSeeds(loadEnv({ SHERLOCK_ROOT: root }), sources, totalChars);
}

describe("normalizeTitle", () => {
  it("ignores case, punctuation and spacing", () => {
    expect(normalizeTitle("Deep  Learning: the City!")).toBe(normalizeTitle("deep learning the city"));
  });
});

describe("sameTitle", () => {
  it("ignores plurals and refuses prefix matches on very short titles", () => {
    expect(sameTitle("Global Streetscapes", "global streetscape")).toBe(true);
    expect(sameTitle("Hqclip: Leveraging large vision-language models", "HQ-CLIP: Leveraging Large Vision-Language Models")).toBe(true);
    expect(sameTitle("Deep learning", "Deep learning the city")).toBe(false);
  });
  it("matches typos after a long shared prefix and truncated names", () => {
    expect(sameTitle("Global Streetscapes — A comprehensive dataset of 10 million street-leve images", "Global Streetscapes—A comprehensive dataset of 10 million street-level images")).toBe(true);
    expect(sameTitle("Urban visual intelligence_Uncovering hidden city profiles", "Urban visual intelligence- Uncovering hidden city profiles with street view images")).toBe(true);
  });
  it("does not match different papers that share a short start", () => {
    expect(sameTitle("Deep learning the city", "Deep learning for crops")).toBe(false);
  });
});

describe("collectSeeds", () => {
  it("reads own papers first and keeps their gap sections", async () => {
    const { seeds } = await collect();
    expect(seeds[0]).toMatchObject({ kind: "tex", own: true, title: "My Review" });
    expect(seeds[0].excerpt).toContain("Seasonal bias text.");
  });

  it("applies exclusions and reports skipped files with reasons", async () => {
    const { seeds, skipped } = await collect();
    const paths = seeds.map((s) => s.path).join("|");
    expect(paths).not.toMatch(/useless_|old_|notes\.xlsx/);
    const reasons = Object.fromEntries(skipped.map((s) => [path.basename(s.path), s.reason]));
    expect(reasons["useless_Bad Paper.pdf"]).toMatch(/excluded/);
    expect(reasons["old_Outdated.pdf"]).toMatch(/excluded/);
    expect(reasons["thing.pdf"]).toMatch(/not found/);
    expect(reasons["broken.pdf"]).toMatch(/could not read/i);
  });

  it("prefers the PDF over a same-named .docx and keeps docx-only papers by title", async () => {
    const { seeds } = await collect();
    expect(seeds.filter((s) => s.title === "Deep Learning the City")).toHaveLength(1);
    const docxOnly = seeds.find((s) => s.title === "Docx Only Paper");
    expect(docxOnly?.excerpt).toBe("Docx Only Paper");
    expect(seeds.filter((s) => s.title?.startsWith("Urban visual intelligence"))).toHaveLength(1); // twin despite a different name
  });

  it("merges the same paper found in the bib and as a PDF (by DOI)", async () => {
    const { seeds } = await collect();
    const alpha = seeds.filter((s) => s.doi === "10.1234/alpha");
    expect(alpha).toHaveLength(1);
    expect(alpha[0].excerpt).toContain("Paper Alpha body"); // the richer PDF text wins
    expect(seeds.some((s) => s.title === "Only In Bib")).toBe(true);
  });

  it("merges an IMP-marked, pluralised PDF with its bib entry: one paper, marked relevant, curated DOI kept", async () => {
    const { seeds } = await collect();
    const gs = seeds.filter((s) => /streetscape/i.test(s.title ?? ""));
    expect(gs).toHaveLength(1);
    expect(gs[0]).toMatchObject({ doi: "10.1234/gs", relevant: true });
    expect(gs[0].excerpt).toContain("GS body");
  });

  it("enforces the total size budget, keeping own papers", async () => {
    const { seeds, skipped } = await collect(SOURCES, 120);
    expect(seeds[0].own).toBe(true);
    expect(seeds.reduce((n, s) => n + s.excerpt.length, 0)).toBeLessThanOrEqual(120);
    expect(skipped.some((s) => /size limit/.test(s.reason))).toBe(true);
  });
});
