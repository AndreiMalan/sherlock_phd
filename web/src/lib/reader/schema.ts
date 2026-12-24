import { z } from "zod";

/** A finding with its evidence: page = the "[p. n]" marker it was read on; quote = exact words from that page. */
const Evidence = {
  page: z.number().nullable().describe('The [p. n] marker of the page the quote is on; null when reading from the abstract'),
  quote: z.string().nullable().describe("A short verbatim quote (one sentence or less) from that page; null when reading from the abstract"),
};

/** The Reader's answer (spec §6.2). */
export const ReaderOutputSchema = z.object({
  summary: z.array(z.string()).describe("Two paragraphs: what the paper asks and does; what it finds and argues"),
  whyItMatters: z.string().describe("Why this paper matters for the researcher's own work, in 2–4 sentences"),
  matchedGaps: z.array(z.string()).describe('Refs of the researcher\'s own gaps this paper addresses or confirms as open, e.g. ["G2"]'),
  study: z.object({
    researchQuestion: z.string(),
    data: z.string(),
    methods: z.string(),
    evaluation: z.string(),
    codeAndData: z.string().describe("Code/data availability, or 'Not reported'"),
  }),
  keyFindings: z.array(z.object({ finding: z.string(), ...Evidence })).describe("About 5 key findings"),
  limitations: z.array(
    z.object({
      text: z.string(),
      kind: z.enum(["author", "sherlock"]).describe("author = stated by the authors (quote required); sherlock = a gap you identify"),
      ...Evidence,
    }),
  ),
  citeSentence: z.string().describe("A sentence the researcher could use to cite this paper in a literature review"),
});

/** The Reader's raw answer. */
export type ReaderOutput = z.infer<typeof ReaderOutputSchema>;

/** What an analysis was based on. */
export type AnalysisBasis = "fulltext" | "abstract";

/** A stored, verified analysis. Gap refs are replaced by the gaps' titles. */
export type Analysis = Omit<ReaderOutput, "matchedGaps"> & {
  basis: AnalysisBasis;
  matchedGaps: string[];
  /** Claims dropped because their quote was not found in the text. */
  droppedClaims: number;
  /** Pages the Reader saw (full text may be cut to the length limit). */
  pagesRead: number | null;
};
