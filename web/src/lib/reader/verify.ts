import type { ReaderOutput } from "./schema";

/** Ligatures and typographic characters PDF text extraction often produces. */
const LIGATURES: Record<string, string> = { "ﬁ": "fi", "ﬂ": "fl", "ﬀ": "ff", "ﬃ": "ffi", "ﬄ": "ffl", "ﬅ": "st", "ﬆ": "st" };

/** Shortest quote (normalized characters) that counts as evidence. */
export const MIN_QUOTE_CHARS = 15;

/**
 * Normalize text for quote matching: ligatures expanded, words split by line-end hyphenation
 * rejoined, case and accents folded, and every run of non-alphanumeric characters made one space.
 */
export function normalizeForMatch(text: string): string {
  return text
    .replace(/[ﬁﬂﬀﬃﬄﬅﬆ]/g, (c) => LIGATURES[c])
    .replace(/(\p{L})-\s*\n\s*(\p{L})/gu, "$1$2")
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

/**
 * The page (1-based) where `quote` appears: the cited page first, then its neighbours (printed
 * and PDF page numbers often differ by one), then anywhere. Null if it is not in the text.
 */
export function findQuote(quote: string, pages: string[], citedPage: number | null): number | null {
  const q = normalizeForMatch(quote);
  if (q.length < MIN_QUOTE_CHARS) return null;
  const norm = pages.map(normalizeForMatch);
  const order = citedPage ? [citedPage, citedPage - 1, citedPage + 1] : [];
  for (const p of [...order, ...norm.map((_, i) => i + 1)]) {
    if (p >= 1 && p <= norm.length && norm[p - 1].includes(q)) return p;
  }
  return null;
}

/**
 * Apply the anti-hallucination rule (spec §5.2). With full text, a key finding or an
 * author-stated limitation is kept only if its quote is found (its page corrected to where it
 * was found); Sherlock's own gaps need no quote but any quote they give must be found or is
 * removed. From an abstract, page citations and quotes are removed entirely.
 */
export function verifyAnalysis(out: ReaderOutput, pages: string[] | null): { verified: ReaderOutput; dropped: number } {
  if (!pages) {
    return {
      verified: {
        ...out,
        keyFindings: out.keyFindings.map((f) => ({ ...f, page: null, quote: null })),
        limitations: out.limitations.map((l) => ({ ...l, page: null, quote: null })),
      },
      dropped: 0,
    };
  }
  let dropped = 0;
  const keyFindings = out.keyFindings.flatMap((f) => {
    const page = f.quote ? findQuote(f.quote, pages, f.page) : null;
    if (page === null) {
      dropped++;
      return [];
    }
    return [{ ...f, page }];
  });
  const limitations = out.limitations.flatMap((l) => {
    const page = l.quote ? findQuote(l.quote, pages, l.page) : null;
    if (l.kind === "author" && page === null) {
      dropped++;
      return [];
    }
    return [page === null ? { ...l, page: null, quote: null } : { ...l, page }];
  });
  return { verified: { ...out, keyFindings, limitations }, dropped };
}
