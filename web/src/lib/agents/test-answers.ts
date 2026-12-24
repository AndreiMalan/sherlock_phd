import fs from "node:fs";
import path from "node:path";
import type { ReaderOutput } from "@/lib/reader/schema";

/** Test helper: the sample Reader answer (fixtures/agents/reader.json), for fake runners. */
export function sampleReaderAnswer(): ReaderOutput {
  return JSON.parse(fs.readFileSync(path.resolve("fixtures/agents/reader.json"), "utf8")) as ReaderOutput;
}
