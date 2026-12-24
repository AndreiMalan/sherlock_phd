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

/**
 * "Add PDFs" (upload): the browser extracts the text and sends only that. The server action body
 * limit in next.config.ts (experimental.serverActions.bodySizeLimit) must stay above maxChars × 4 bytes.
 */
export const UPLOAD = {
  /** Most characters of text kept from one PDF (the Reader reads far fewer; see READER.maxChars). */
  maxChars: 600_000,
  /** Most pages kept from one PDF. */
  maxPages: 400,
  /** Files picked at once. */
  maxFiles: 20,
  /** Prefix stored as the "path" of an uploaded PDF (there is no file on the server). */
  pathPrefix: "upload:",
  /** Longest file name kept. */
  maxNameChars: 200,
} as const;
