/** Full-text tunables (spec §5 steps 6–7, §9). */
export const FULLTEXT_LIMITS = {
  /** Largest PDF accepted (download or folder). */
  maxBytes: 40 * 1024 * 1024,
  /** Below this many characters of text the PDF is treated as having no usable text layer (e.g. a scan). */
  minTextChars: 1_500,
  /** Pages searched for the paper's DOI and title when matching a PDF. */
  matchPages: 2,
  /** Characters of the first pages kept for an unmatched PDF (for later and manual matching). */
  unmatchedTextChars: 6_000,
  /** Abort a PDF download after this long. */
  downloadTimeoutMs: 45_000,
  /** Redirects followed for one PDF link (each hop is checked against the blocked hosts). */
  maxRedirects: 5,
  /** Where downloaded open-access PDFs are kept (gitignored, inside the web app). */
  storeDir: ".data/fulltext",
} as const;
