import { describe, it, expect } from "vitest";
import { latexEscape, ideaOutlineTex } from "./latex";

describe("LaTeX outline", () => {
  it("escapes LaTeX specials", () => {
    expect(latexEscape("R² of 50% & $5 #1 a_b {x} ~ ^ \\")).toBe(
      "R\\textsuperscript{2} of 50\\% \\& \\$5 \\#1 a\\_b \\{x\\} \\textasciitilde{} \\textasciicircum{} \\textbackslash{}",
    );
  });

  it("builds an elsarticle skeleton with the outline, RQs and cited closest work", () => {
    const tex = ideaOutlineTex(
      {
        title: "Does the season matter? 100% sure", pitch: ["First paragraph.", "Second."],
        researchQuestions: [{ question: "RQ one?", hypothesis: "H one." }, { question: "RQ two?", hypothesis: null }],
        outline: ["Introduction", "Data & study areas", "Methods", "Conclusion"],
        method: { data: "Mapillary", targets: "Income", features: "CLIP", models: "LightGBM", analysis: "SHAP" },
      },
      [{ key: "lopez2025street", bibtex: "@article{lopez2025street,\n  title = {{X}},\n}" }],
    );
    expect(tex).toContain("\\documentclass[review]{elsarticle}");
    expect(tex).toContain("\\title{Does the season matter? 100\\% sure}");
    expect(tex).toContain("\\section{Data \\& study areas}");
    expect(tex).toContain("\\item RQ one? \\emph{Hypothesis:} H one.");
    expect(tex).toContain("\\item RQ two?\n");
    expect(tex).toContain("\\section{Methods}\n\\paragraph{Data} Mapillary");
    expect(tex).toContain("\\cite{lopez2025street}");
    expect(tex).toContain("\\begin{filecontents*}{\\jobname.bib}\n@article{lopez2025street,");
    expect(tex.trim().endsWith("\\end{document}")).toBe(true);
  });

  it("leaves out the bibliography when there is no reference", () => {
    const tex = ideaOutlineTex({ title: "T", pitch: ["P"], researchQuestions: [], outline: ["Intro"], method: { data: "", targets: "", features: "", models: "", analysis: "" } }, []);
    expect(tex).not.toContain("filecontents");
    expect(tex).not.toContain("\\bibliography");
    expect(tex).toContain("(none listed)");
  });
});

describe("latexOutlineFile", () => {
  it("names the file from the idea's id and title in ASCII", async () => {
    const { latexOutlineFile } = await import("./latex");
    const f = latexOutlineFile({ title: "Does the season matter? Éte & hiver", pitch: [], researchQuestions: [], outline: [], method: { data: "", targets: "", features: "", models: "", analysis: "" } }, [], 12);
    expect(f.name).toBe("idea-12-does-the-season-matter-ete-hiver.tex");
  });
});
