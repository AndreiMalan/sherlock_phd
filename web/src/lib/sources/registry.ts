import type { Env } from "@/lib/config/env";
import { createFixtureSource } from "./fixture";
import type { FetchOptions } from "./http";
import { createOpenAlexSource } from "./openalex";
import { createSemanticScholarSource } from "./semantic-scholar";
import type { Source, SourceId } from "./types";

/** A source that will not be used in a run, and why (shown in the run report). */
export type InactiveSource = { id: SourceId; reason: string };

/** Sample search results used in fixture mode (relative to the web app). */
export const FIXTURE_SEARCH_FILE = "fixtures/sources/search.json";

/**
 * Sources usable with the configured keys, plus the ones switched off and why (spec §4).
 * In fixture mode only the sample source is used, even when real keys are set, so a test or
 * demo run never spends API budget.
 */
export function activeSources(env: Env, http: FetchOptions = {}): { sources: Source[]; inactive: InactiveSource[] } {
  if (env.SHERLOCK_AGENT_MODE === "fixture") {
    return { sources: [createFixtureSource(FIXTURE_SEARCH_FILE)], inactive: [{ id: "semanticscholar", reason: "sample mode" }] };
  }
  const sources: Source[] = [];
  const inactive: InactiveSource[] = [];
  if (env.OPENALEX_API_KEY) sources.push(createOpenAlexSource(env.OPENALEX_API_KEY, http));
  else inactive.push({ id: "openalex", reason: "OPENALEX_API_KEY is missing (required)" });
  if (env.SEMANTIC_SCHOLAR_API_KEY) sources.push(createSemanticScholarSource(env.SEMANTIC_SCHOLAR_API_KEY, http));
  else inactive.push({ id: "semanticscholar", reason: "no SEMANTIC_SCHOLAR_API_KEY (optional)" });
  return { sources, inactive };
}
