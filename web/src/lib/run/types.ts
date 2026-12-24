import type { ThemeId } from "@/lib/config/themes";
import type { Candidate, SourceId } from "@/lib/sources/types";

/** A de-duplicated paper found in a run: the merged candidate plus where it came from. */
export type FoundPaper = Omit<Candidate, "source" | "sourceId"> & {
  /** Source ids per source, e.g. { openalex: "W1", semanticscholar: "abc" }. */
  sourceIds: Partial<Record<SourceId, string>>;
  themes: ThemeId[];
  /** Number of distinct queries that returned it. */
  queryHits: number;
  /** Reciprocal rank fusion of its positions across queries (higher = found early by more queries). */
  fusion: number;
};
