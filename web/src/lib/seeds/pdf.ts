import { extractText } from "unpdf";
import { normalizeDoi } from "./selection";
import type { SeedDoc, SeedMeta } from "./types";

const DOI_IN_TEXT = /\b(10\.\d{4,9}\/[^\s"<>]+[^\s"<>.,;)\]])/;

/**
 * Extract a seed from a PDF: whitespace-collapsed text of the first `pages` pages,
 * capped at `maxChars`, plus the first DOI printed there (if any).
 */
export async function extractPdfSeed(
  bytes: Uint8Array,
  meta: SeedMeta,
  limits: { pages: number; maxChars: number },
): Promise<SeedDoc> {
  // Passing bytes (not a proxy) lets unpdf open and release the document itself;
  // `pages` makes it parse only the pages we need.
  const pages = Array.from({ length: limits.pages }, (_, i) => i + 1);
  const { text } = await extractText(bytes, { mergePages: false, pages });
  const excerpt = text.join("\n").replace(/\s+/g, " ").trim().slice(0, limits.maxChars);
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
