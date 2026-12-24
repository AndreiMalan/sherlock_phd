import { describe, it, expect } from "vitest";
import { cleanLatex, extractTexSeed, readBraced } from "./tex";

const META = { id: "p.tex", path: "p.tex", themes: ["urbanism" as const], own: true };

const SAMPLE = String.raw`
\documentclass{elsarticle}
% a comment that must disappear
\begin{document}
\begin{frontmatter}
  \title{Decoding the {Street}scape}
  \begin{abstract}
    Street imagery enables \textbf{measurement} at scale \citep{Biljecki2021}; 86.49\% of images are summer.
  \end{abstract}
  \begin{keyword}
    Street-level Imagery \sep Urban Perception
  \end{keyword}
\end{frontmatter}
\section{Introduction}
Long intro text that should not be included in full.
\section{Gaps}
\subsection{Gap 1: Temporal Consistency and Seasonal Bias}
\subsubsection{The Problem}
Most images are captured April to October.
\subsubsection{Research Opportunities}
Build temporal-aware frameworks.
\subsection{Gap 2: Reproducibility}
Two-thirds of studies use proprietary data.
\section{Conclusion}
Five gaps constrain reliability.
\end{document}`;

describe("readBraced", () => {
  it("reads nested braces", () => {
    // "{a {b} c}": the closing brace is at index 8.
    expect(readBraced("{a {b} c} rest", 0)).toEqual({ value: "a {b} c", end: 8 });
  });
  it("returns null when unbalanced", () => {
    expect(readBraced("{a {b}", 0)).toBeNull();
  });
});

describe("cleanLatex", () => {
  it("removes citations, unwraps formatting, keeps escaped percent", () => {
    expect(cleanLatex(String.raw`a \textbf{b} \citep{x} 5\% c~d`)).toBe("a b 5% c d");
  });
});

describe("extractTexSeed", () => {
  const doc = extractTexSeed(SAMPLE, META, 9000);

  it("extracts the title", () => {
    expect(doc.title).toBe("Decoding the Streetscape");
  });
  it("includes abstract and keywords, without comments or citations", () => {
    expect(doc.excerpt).toContain("Street imagery enables measurement at scale ; 86.49% of images are summer.");
    expect(doc.excerpt).toContain("Keywords: Street-level Imagery, Urban Perception");
    expect(doc.excerpt).not.toContain("comment");
    expect(doc.excerpt).not.toContain("Biljecki2021");
  });
  it("keeps gap and conclusion sections in full but only headings of others", () => {
    expect(doc.excerpt).toContain("Gap 1: Temporal Consistency and Seasonal Bias");
    expect(doc.excerpt).toContain("Most images are captured April to October.");
    expect(doc.excerpt).toContain("Build temporal-aware frameworks.");
    expect(doc.excerpt).toContain("Two-thirds of studies use proprietary data.");
    expect(doc.excerpt).toContain("Five gaps constrain reliability.");
    expect(doc.excerpt).toContain("Introduction");
    expect(doc.excerpt).not.toContain("Long intro text");
  });
  it("respects the character cap", () => {
    expect(extractTexSeed(SAMPLE, META, 120).excerpt.length).toBeLessThanOrEqual(120);
  });
  it("marks kind and copies meta", () => {
    expect(doc).toMatchObject({ kind: "tex", own: true, themes: ["urbanism"], relevant: null });
  });
});
