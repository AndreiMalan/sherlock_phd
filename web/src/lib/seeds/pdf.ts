import { extractText } from "unpdf";
import { normalizeDoi } from "./selection";
import type { SeedDoc, SeedMeta } from "./types";

const DOI_IN_TEXT = /\b(10\.\d{4,9}\/[^\s"<>]+[^\s"<>.,;)\]])/;

/** A numbered closing-section heading, e.g. "5. Discussion" or "6 Conclusions". */
const CLOSING_HEADING = /(?:^|\s)\d+(?:\.\d+)*\.?\s+(Discussion|Conclusions?|Limitations|Future (?:Work|Research|Directions)|Research Gaps)\b/g;
/** Fallback when headings are not numbered. */
const CLOSING_WORD = /\b(CONCLUSIONS?|Conclusions?)\b/g;
const REFERENCES = /\b(References|REFERENCES|Bibliography)\b/g;

/** Options for {@link extractPdfSeed}. */
export type PdfSeedLimits = {
  /** Pages read from the start. */
  pages: number;
  /** Maximum excerpt length. */
  maxChars: number;
  /** If the first pages give fewer characters than this, read up to `fallbackPages`. */
  minChars?: number;
  fallbackPages?: number;
  /** Also include the closing section (discussion/conclusions, up to the references): used for the user's own papers. */
  closingSection?: boolean;
};

/** Collapse whitespace so excerpts are compact and regexes see one line. */
function collapse(pages: string[]): string {
  return pages.join("\n").replace(/\s+/g, " ").trim();
}

/** Index of the last match of `re` in `text`, or -1. */
function lastIndex(re: RegExp, text: string, from = 0): number {
  let last = -1;
  for (const m of text.matchAll(re)) if (m.index >= from) last = m.index;
  return last;
}

/**
 * The paper's closing section: from the first numbered Discussion/Conclusion/Limitations
 * heading in the second half of the body up to the references. Empty if none is found.
 * "Body" excludes the reference list, which can be a third of a paper and would
 * otherwise push the halfway point past the discussion.
 */
export function closingSection(text: string): string {
  const refs = lastIndex(REFERENCES, text, Math.floor(text.length / 3));
  const end = refs >= 0 ? refs : text.length;
  const half = Math.floor(end / 2);
  const numbered = [...text.matchAll(CLOSING_HEADING)].find((m) => m.index >= half && m.index < end);
  const start = numbered ? numbered.index : lastIndex(CLOSING_WORD, text.slice(0, end), half);
  return start >= 0 ? text.slice(start, end).trim() : "";
}

/**
 * Extract a seed from a PDF: whitespace-collapsed text of the first `pages` pages
 * (more if they hold almost no text), optionally followed by the closing section,
 * capped at `maxChars`, plus the first DOI printed there (if any).
 */
export async function extractPdfSeed(bytes: Uint8Array, meta: SeedMeta, limits: PdfSeedLimits): Promise<SeedDoc> {
  // Passing bytes (not a proxy) lets unpdf open and release the document itself.
  const firstPages = (n: number) => Array.from({ length: n }, (_, i) => i + 1);
  let excerpt: string;
  if (limits.closingSection) {
    const { text } = await extractText(bytes.slice(), { mergePages: false });
    const head = collapse(text.slice(0, limits.pages));
    const tail = closingSection(collapse(text.slice(limits.pages)));
    excerpt = tail ? `${head} […] ${tail}` : head;
  } else {
    // `pages` makes unpdf parse only the pages we need. unpdf may detach the buffer, so pass a copy.
    excerpt = collapse((await extractText(bytes.slice(), { mergePages: false, pages: firstPages(limits.pages) })).text);
    if (limits.minChars && limits.fallbackPages && excerpt.length < limits.minChars) {
      excerpt = collapse((await extractText(bytes.slice(), { mergePages: false, pages: firstPages(limits.fallbackPages) })).text);
    }
  }
  excerpt = excerpt.slice(0, limits.maxChars);
  const doiMatch = excerpt.match(DOI_IN_TEXT);
  return {
    ...meta,
    kind: "pdf",
    title: null, // titles in PDFs are unreliable; the Profile Builder reads them from the excerpt
    doi: doiMatch ? normalizeDoi(doiMatch[1]) : null,
    year: null,
    relevant: null,
    excerpt,
  };
}
