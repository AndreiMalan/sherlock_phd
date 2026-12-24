import type { IdeaCard } from "./idea-schema";

/** LaTeX replacements for characters that are special or unsafe in body text. */
const LATEX_SPECIAL: Record<string, string> = {
  "\\": "\\textbackslash{}", "&": "\\&", "%": "\\%", $: "\\$", "#": "\\#", _: "\\_", "{": "\\{", "}": "\\}",
  "~": "\\textasciitilde{}", "^": "\\textasciicircum{}", "²": "\\textsuperscript{2}", "³": "\\textsuperscript{3}",
};

/** Escape text for LaTeX body text (one pass, so replacements are never escaped twice). */
export function latexEscape(s: string): string {
  return s.replace(/[\\&%$#_{}~^²³]/g, (c) => LATEX_SPECIAL[c]);
}

/** The card fields the outline uses. */
export type OutlineIdea = Pick<IdeaCard, "title" | "pitch" | "researchQuestions" | "outline" | "method">;

/**
 * A compilable elsarticle skeleton for an idea (spec §6.3 "Draft outline"): title, abstract draft
 * from the pitch, one section per outline heading (the RQs go in the first, the method in the one
 * named like "Method"), the closest work cited, and the references embedded with filecontents.
 */
export function ideaOutlineTex(idea: OutlineIdea, refs: { key: string; bibtex: string }[]): string {
  const cites = refs.length ? `\\cite{${refs.map((r) => r.key).join(",")}}` : "";
  const rqs = idea.researchQuestions
    .map((q) => `  \\item ${latexEscape(q.question)}${q.hypothesis ? ` \\emph{Hypothesis:} ${latexEscape(q.hypothesis)}` : ""}`)
    .join("\n");
  const method = (["data", "targets", "features", "models", "analysis"] as const)
    .map((k) => `\\paragraph{${k[0].toUpperCase()}${k.slice(1)}} ${latexEscape(idea.method[k])}`)
    .join("\n");
  const methodIndex = idea.outline.findIndex((h) => /method/i.test(h));
  const sections = idea.outline
    .map((heading, i) => {
      const body =
        i === 0
          ? `% Motivation and gap. Closest work: ${cites || "(none listed)"}\n\\begin{enumerate}\n${rqs}\n\\end{enumerate}`
          : i === methodIndex
            ? method
            : "% TODO";
      return `\\section{${latexEscape(heading)}}\n${body}\n`;
    })
    .join("\n");
  const bib = refs.map((r) => r.bibtex).join("\n\n");
  return `${bib ? `\\begin{filecontents*}{\\jobname.bib}\n${bib}\n\\end{filecontents*}\n` : ""}\\documentclass[review]{elsarticle}
\\usepackage[utf8]{inputenc}
\\usepackage{amsmath}
\\biboptions{authoryear}

\\begin{document}
\\begin{frontmatter}
\\title{${latexEscape(idea.title)}}
\\author{}
\\begin{abstract}
${idea.pitch.map(latexEscape).join("\n\n")}
\\end{abstract}
\\begin{keyword}
% keywords
\\end{keyword}
\\end{frontmatter}

${sections}
${bib ? "\\bibliographystyle{elsarticle-harv}\n\\bibliography{\\jobname}\n" : ""}\\end{document}
`;
}

/** The outline as a download: an ASCII file name from the title ("idea-12-does-the-season-matter.tex") and the source. */
export function latexOutlineFile(idea: OutlineIdea, refs: { key: string; bibtex: string }[], id: number): { name: string; tex: string } {
  const slug = idea.title.normalize("NFKD").replace(/[^\w\s-]/g, "").trim().toLowerCase().split(/\s+/).slice(0, 6).join("-");
  return { name: `idea-${id}${slug ? `-${slug}` : ""}.tex`, tex: ideaOutlineTex(idea, refs) };
}
