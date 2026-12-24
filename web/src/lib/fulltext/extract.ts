import { createHash } from "node:crypto";
import { extractText } from "unpdf";
import { normalizeDoi } from "@/lib/seeds/selection";
import { normalizeTitle } from "@/lib/seeds/titles";

/** DOIs printed in text (same shape as the seed extractor). */
const DOI_IN_TEXT = /\b(10\.\d{4,9}\/[^\s"<>]+[^\s"<>.,;)\]])/g;

/** SHA-256 of a file's bytes (identifies a PDF whatever its file name). */
export function sha256(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

/** True if the bytes start like a PDF. */
export function isPdf(bytes: Uint8Array): boolean {
  return bytes.length > 4 && bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46; // %PDF
}

/** Text of each page (page n = result[n - 1]). Throws if the file is not a readable PDF. */
export async function extractPages(bytes: Uint8Array): Promise<string[]> {
  const { text } = await extractText(bytes.slice(), { mergePages: false });
  return (Array.isArray(text) ? text : [text]).map((t) => t.replace(/\u0000/g, ""));
}

/** Every DOI printed in the text, normalized, in order of appearance, without duplicates. */
export function doisIn(text: string): string[] {
  return [...new Set([...text.matchAll(DOI_IN_TEXT)].map((m) => normalizeDoi(m[1])).filter((d): d is string => Boolean(d)))];
}

/** A paper a PDF might belong to. */
export type MatchCandidate = { paperId: number; doi: string | null; title: string };

/** Titles shorter than this are too generic to match on their own. */
const MIN_TITLE_KEY = 20;

/** Compact form for title containment: normalized, spaces removed. */
const compact = (s: string) => normalizeTitle(s).replace(/ /g, "");

/**
 * Which paper the first pages of a PDF belong to: a candidate whose DOI is printed there (first
 * printed wins), else the only candidate whose full title appears in the text. Null if none, or
 * if several titles match (the user then matches it by hand).
 */
export function matchPdf(firstPages: string, candidates: MatchCandidate[]): number | null {
  const byDoi = new Map(candidates.filter((c) => c.doi).map((c) => [c.doi!.toLowerCase(), c.paperId]));
  for (const doi of doisIn(firstPages)) {
    const id = byDoi.get(doi.toLowerCase());
    if (id !== undefined) return id;
  }
  const text = compact(firstPages);
  const hits = new Set(
    candidates.filter((c) => {
      const key = compact(c.title);
      return key.length >= MIN_TITLE_KEY && text.includes(key);
    }).map((c) => c.paperId),
  );
  return hits.size === 1 ? [...hits][0] : null;
}
