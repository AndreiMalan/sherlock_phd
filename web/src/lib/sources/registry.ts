import type { Env } from "@/lib/config/env";
import type { FetchOptions } from "./http";
import { createOpenAlexSource } from "./openalex";
import { createSemanticScholarSource } from "./semantic-scholar";
import type { Source, SourceId } from "./types";

/** A source that will not be used in a run, and why (shown in the run report). */
export type InactiveSource = { id: SourceId; reason: string };

/** Sources usable with the configured keys, plus the ones switched off and why (spec §4). */
export function activeSources(env: Env, http: FetchOptions = {}): { sources: Source[]; inactive: InactiveSource[] } {
  const sources: Source[] = [];
  const inactive: InactiveSource[] = [];
  if (env.OPENALEX_API_KEY) sources.push(createOpenAlexSource(env.OPENALEX_API_KEY, http));
  else inactive.push({ id: "openalex", reason: "OPENALEX_API_KEY is missing (required)" });
  if (env.SEMANTIC_SCHOLAR_API_KEY) sources.push(createSemanticScholarSource(env.SEMANTIC_SCHOLAR_API_KEY, http));
  else inactive.push({ id: "semanticscholar", reason: "no SEMANTIC_SCHOLAR_API_KEY (optional)" });
  return { sources, inactive };
}
