import { z } from "zod";

/** Where a gap stands in the analysed literature. */
export const GAP_STATUSES = ["open", "being_closed", "closed"] as const;
/** A gap's status. */
export type GapStatus = (typeof GAP_STATUSES)[number];

/** The Gap Synthesizer's answer (spec §5.2): clusters with evidence by paper ref. */
export const SynthesizerOutputSchema = z.object({
  clusters: z.array(
    z.object({
      title: z.string().describe("Short name of the gap, e.g. 'Seasonal bias in street-level imagery'"),
      description: z.string().describe("What is missing in the literature, in 2–3 sentences"),
      status: z.enum(GAP_STATUSES).describe("open = no paper addresses it; being_closed = some papers start to; closed = addressed"),
      statusReason: z.string().describe("One sentence explaining the status, citing paper refs"),
      ownGapRef: z.string().nullable().describe('The researcher\'s own gap this corresponds to, e.g. "G1"; null if none'),
      evidence: z.array(
        z.object({
          paper: z.string().describe('Paper ref, e.g. "P3"'),
          point: z.string().describe("What this paper shows or states about the gap"),
          quote: z.string().nullable().describe("A verbatim quote from that paper's evidence (finding or limitation quote); null if none"),
        }),
      ),
    }),
  ),
});

/** The Synthesizer's raw answer. */
export type SynthesizerOutput = z.infer<typeof SynthesizerOutputSchema>;

/** One verified piece of evidence for a gap. */
export type GapEvidence = { paperId: number; paperLabel: string; point: string; quote: string | null; page: number | null };

/** A stored gap cluster (refs resolved, quotes verified). */
export type GapCluster = {
  title: string;
  description: string;
  status: GapStatus;
  statusReason: string;
  /** Title of the researcher's own gap it corresponds to, or null. */
  ownGap: string | null;
  evidence: GapEvidence[];
  /** Distinct papers giving evidence. */
  paperCount: number;
  /** Papers the Synthesizer saw for this theme. */
  papersSeen: number;
  /** Quotes removed because they were not found in the paper's text. */
  droppedQuotes: number;
};
