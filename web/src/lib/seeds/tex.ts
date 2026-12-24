import type { SeedDoc, SeedMeta } from "./types";

/** Section titles whose full text is worth sending (gaps, conclusions, future work). */
const FULL_TEXT_SECTIONS = /^(gap\b|conclusion|discussion|future|limitation|research agenda|research opportunit)/i;
const SECTION_RE = /\\(section|subsection|subsubsection)\*?\{/g;

/**
 * Read a brace-delimited group starting at `start` (which must be "{").
 * Returns the inner text and the index of the closing brace, or null if unbalanced.
 */
export function readBraced(text: string, start: number): { value: string; end: number } | null {
  if (text[start] !== "{") return null;
  let depth = 0;
  for (let i = start; i < text.length; i++) {
    const ch = text[i];
    if (ch === "\\") {
      i++; // skip escaped character
      continue;
    }
    if (ch === "{") depth++;
    else if (ch === "}" && --depth === 0) return { value: text.slice(start + 1, i), end: i };
  }
  return null;
}

/** Remove LaTeX comments (unescaped % to end of line). */
function stripComments(text: string): string {
  return text.replace(/(^|[^\\])%.*$/gm, "$1");
}

/** Turn a LaTeX fragment into plain text: drop citations/refs, unwrap commands, unescape. */
export function cleanLatex(text: string): string {
  return text
    .replace(/\\(cite[a-z]*|ref|eqref|label|url|footnote)\*?(\[[^\]]*\])*\{[^}]*\}/g, "")
    .replace(/\\(textbf|textit|emph|underline|texttt|textsc|mathrm)\{([^}]*)\}/g, "$2")
    .replace(/\\%/g, "%")
    .replace(/\\&/g, "&")
    .replace(/~/g, " ")
    .replace(/\\[a-zA-Z]+\*?(\[[^\]]*\])?/g, "")
    .replace(/[{}$]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

/** Text between \begin{env} and \end{env}, or null. */
function environment(text: string, env: string): string | null {
  const m = text.match(new RegExp(String.raw`\\begin\{${env}\}([\s\S]*?)\\end\{${env}\}`));
  return m ? m[1] : null;
}

/** Split the document body into sections: heading title + body text until the next heading. */
function sections(text: string): { title: string; body: string }[] {
  const marks: { title: string; start: number; bodyStart: number }[] = [];
  for (const m of text.matchAll(SECTION_RE)) {
    const braced = readBraced(text, (m.index ?? 0) + m[0].length - 1);
    if (braced) marks.push({ title: cleanLatex(braced.value), start: m.index ?? 0, bodyStart: braced.end + 1 });
  }
  return marks.map((mark, i) => ({
    title: mark.title,
    body: text.slice(mark.bodyStart, i + 1 < marks.length ? marks[i + 1].start : undefined).replace(/\\end\{document\}/, ""),
  }));
}

/**
 * Extract a seed from a LaTeX paper: title, abstract, keywords, every section heading,
 * and the full text of gap / conclusion / future-work sections (and their subsections).
 */
export function extractTexSeed(source: string, meta: SeedMeta, maxChars: number): SeedDoc {
  const text = stripComments(source);
  const titleAt = text.indexOf("\\title{");
  const title = titleAt >= 0 ? readBraced(text, titleAt + "\\title".length) : null;
  const abstract = environment(text, "abstract");
  const keywords = environment(text, "keyword");

  const parts: string[] = [];
  if (abstract) parts.push(`Abstract: ${cleanLatex(abstract)}`);
  if (keywords) parts.push(`Keywords: ${cleanLatex(keywords.replace(/\\sep/g, ","))}`.replace(/\s+,/g, ","));

  let insideFullSection = false;
  for (const s of sections(text)) {
    // A matching heading switches full text on; a later top-level non-matching heading (no "The Problem"-style child) switches it off.
    if (FULL_TEXT_SECTIONS.test(s.title)) insideFullSection = true;
    else if (!/^(the problem|research opportunities|problem|opportunities)$/i.test(s.title)) insideFullSection = false;
    const body = insideFullSection ? cleanLatex(s.body) : "";
    parts.push(body ? `## ${s.title}\n${body}` : `## ${s.title}`);
  }

  return {
    ...meta,
    kind: "tex",
    title: title ? cleanLatex(title.value) : null,
    doi: null,
    year: null,
    relevant: null,
    excerpt: parts.join("\n").slice(0, maxChars),
  };
}
