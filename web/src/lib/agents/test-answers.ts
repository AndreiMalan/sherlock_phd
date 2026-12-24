import fs from "node:fs";
import path from "node:path";
import type { ReaderOutput } from "@/lib/reader/schema";

/** Test helper: an agent's saved fixture answer (fixtures/agents/<agent>.json), for fake runners. */
export function fixtureAnswer<T>(agent: string): T {
  return JSON.parse(fs.readFileSync(path.resolve(`fixtures/agents/${agent}.json`), "utf8")) as T;
}

/** Test helper: the sample Reader answer (fixtures/agents/reader.json), for fake runners. */
export function sampleReaderAnswer(): ReaderOutput {
  return fixtureAnswer<ReaderOutput>("reader");
}
