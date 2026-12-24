import fs from "node:fs";
import path from "node:path";
import type { Candidate, Source } from "./types";

/**
 * A source that returns saved sample papers (no network, no cost), filtered by year.
 * Used in fixture mode so tests and demos never call the real APIs.
 */
export function createFixtureSource(file: string): Source {
  return {
    id: "openalex",
    async search(_query, filters) {
      const all = JSON.parse(fs.readFileSync(path.resolve(file), "utf8")) as Candidate[];
      return all.filter((c) => c.year === null || (c.year >= filters.fromYear && c.year <= filters.toYear)).slice(0, filters.maxResults);
    },
  };
}
