import type { ThemeId } from "./themes";

/** One place Sherlock reads seed material from (paths relative to SHERLOCK_ROOT). */
export type SeedSource = {
  path: string;
  kind: "pdf" | "tex" | "bib" | "selection";
  themes: ThemeId[];
  /** True for the user's own writing: its gaps become "your gaps". */
  own: boolean;
  /** For folders: scan subfolders too. */
  recursive?: boolean;
};

/** The user's seed material (spec §5.3). Order matters: earlier sources win the size budget. */
export const SEED_SOURCES: SeedSource[] = [
  { path: "Assignment_Andrei_Malan/Paper_Andrei_Malan.tex", kind: "tex", themes: ["urbanism"], own: true },
  {
    path: "GEBA2026_paper_Andrei_Malan_Dan_Sitar_Diana_Ghenie.pdf",
    kind: "pdf",
    themes: ["urbanism", "orchestration"],
    own: true,
  },
  { path: "Literature_review/Literature_Review_first_final_draft.pdf", kind: "pdf", themes: ["urbanism"], own: true },
  { path: "Assignment_Andrei_Malan/Article_selection.xlsx", kind: "selection", themes: ["urbanism"], own: false },
  { path: "Assignment_Andrei_Malan/Paper_Andrei_Malan.bib", kind: "bib", themes: ["urbanism"], own: false },
  { path: "Literature_review", kind: "pdf", themes: ["urbanism"], own: false, recursive: true },
];

/** File names never used as seeds (user-marked discards, admin documents, slide decks). */
export const SEED_EXCLUDE_PATTERNS: RegExp[] = [
  /^useless_/i,
  /^old_/i,
  /^final exam requirements/i,
  /^GEBA_2026\.pdf$/i,
];

/** File-name prefix the user puts on important papers ("IMP Measuring human perceptions…"); case-sensitive. */
export const SEED_IMPORTANT_PREFIX = /^IMP\s+/;

/** Size limits that keep the Profile Builder prompt small (spec §8). */
export const SEED_LIMITS = {
  /** Pages read from the start of each PDF. */
  pdfPages: 2,
  /** If the first pages give less text than this (cover/image pages), read further. */
  pdfMinChars: 500,
  /** Pages read at most when the first pages are too short. */
  pdfFallbackPages: 5,
  maxCharsPerDoc: 3500,
  // Was 9000: the user's own paper has five gap sections (~12K chars cleaned) that must all fit.
  maxCharsOwnDoc: 18_000,
  // Was 220_000; raised to fit the larger own-document excerpts (~ +$0.04 per build).
  maxTotalChars: 260_000,
} as const;
