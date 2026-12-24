import type { ThemeId } from "@/lib/config/themes";

/** One piece of seed material, reduced to the text Sherlock sends to the Profile Builder. */
export type SeedDoc = {
  /** Stable id: source path, plus a row/entry key for multi-entry files. */
  id: string;
  path: string;
  kind: "pdf" | "tex" | "bib" | "selection";
  themes: ThemeId[];
  own: boolean;
  title: string | null;
  doi: string | null;
  year: number | null;
  /** The user's own relevance label (Article_selection.xlsx); null when unknown. */
  relevant: boolean | null;
  excerpt: string;
};

/** Fields every extractor receives from the seed source. */
export type SeedMeta = Pick<SeedDoc, "id" | "path" | "themes" | "own">;
