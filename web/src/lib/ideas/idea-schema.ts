import { z } from "zod";
import type { RefLabels } from "./refs";

/** One Idea Card as the Idea Generator writes it (spec §6.3), with refs to clusters, papers and journals. */
export const IdeaDraftSchema = z.object({
  title: z.string().describe("The article's working title"),
  effort: z.enum(["S", "M", "L"]).describe("Difficulty: S = easy (≈ 1–3 months; workshops, smaller conferences), M = medium (≈ 4–6; good conferences, Q2–Q3 journals), L = hard (≈ 7–12; Q1 journals)"),
  effortNote: z.string().describe("Why this effort, in one short sentence"),
  thesisFit: z.string().describe("Where it fits in the researcher's PhD (which part or theme of the thesis)"),
  pitch: z.array(z.string()).describe("Extended pitch: two paragraphs"),
  gapRefs: z.array(z.string()).describe('Cluster refs it addresses, e.g. ["C1"]'),
  ownGapRefs: z.array(z.string()).describe('The researcher\'s own gaps it addresses, e.g. ["G1"]'),
  researchQuestions: z.array(z.object({ question: z.string(), hypothesis: z.string().nullable() })),
  method: z.object({
    data: z.string().describe("Prefer open data (Mapillary, Global Streetscapes, open satellite imagery, public statistics)"),
    targets: z.string(),
    features: z.string(),
    models: z.string(),
    analysis: z.string(),
  }),
  contribution: z.object({ scientific: z.string(), methodological: z.string(), practical: z.string() }),
  closestWork: z.array(z.object({ paper: z.string().describe('Paper ref, e.g. "P2"'), whatItDoes: z.string(), whatItLeavesOut: z.string() })),
  outline: z.array(z.string()).describe("Section headings of a possible article outline"),
  venues: z.array(z.object({ journal: z.string().describe('Journal ref from the list, e.g. "J3"'), reason: z.string() })).describe("Target journals, only from the given list: 3–5 for medium and hard ideas, 0–3 for easy ones"),
  conferences: z.array(z.object({ name: z.string(), reason: z.string() })).describe("Conferences or workshops: 1–3 for easy ideas, 0–2 otherwise (e.g. a short version first)"),
});

/** A draft idea. */
export type IdeaDraft = z.infer<typeof IdeaDraftSchema>;

/** The Idea Generator's answer. */
export const IdeaGeneratorOutputSchema = z.object({ ideas: z.array(IdeaDraftSchema) });
/** The Idea Generator's raw answer. */
export type IdeaGeneratorOutput = z.infer<typeof IdeaGeneratorOutputSchema>;

/** Sub-scores 0–10 the Contrarian gives each idea. */
export const IdeaScoresSchema = z.object({
  gapStrength: z.number().describe("0–10: how well the literature supports the gap"),
  novelty: z.number().describe("0–10: difference from the closest existing work"),
  feasibility: z.number().describe("0–10: data access, methods and effort for one PhD researcher"),
  profileFit: z.number().describe("0–10: fit with the researcher's profile and skills"),
});
/** Sub-scores 0–10. */
export type IdeaScores = z.infer<typeof IdeaScoresSchema>;

/** The Contrarian's verdict per idea. */
export const ContrarianOutputSchema = z.object({
  reviews: z.array(
    z.object({
      idea: z.string().describe('Idea ref, e.g. "I2"'),
      attacks: z.array(z.object({ attack: z.string(), severity: z.enum(["fatal", "major", "minor"]) })),
      verdict: z.enum(["survives", "revise", "reject"]),
      reason: z.string().describe("One or two sentences justifying the verdict"),
      scores: IdeaScoresSchema,
    }),
  ),
});
/** The Contrarian's raw answer. */
export type ContrarianOutput = z.infer<typeof ContrarianOutputSchema>;

/** The Idea Generator's revision of ideas the Contrarian asked to revise. */
export const ReviserOutputSchema = z.object({
  revisions: z.array(
    z.object({
      idea: z.string().describe('Idea ref, e.g. "I2"'),
      rebuttals: z.array(z.string()).describe("One rebuttal per attack, in the attacks' order"),
      revised: IdeaDraftSchema,
    }),
  ),
});
/** The reviser's raw answer. */
export type ReviserOutput = z.infer<typeof ReviserOutputSchema>;

/** One contrarian round as stored on an idea. */
export type ReviewRound = {
  round: number;
  attacks: { attack: string; severity: "fatal" | "major" | "minor"; rebuttal: string | null }[];
  verdict: "survives" | "revise" | "reject";
  reason: string;
  scores: IdeaScores;
};

/** A stored Idea Card: the draft with refs resolved, plus its review history. */
export type IdeaCard = Omit<IdeaDraft, "gapRefs" | "ownGapRefs" | "closestWork" | "venues"> & {
  gaps: { gapId: number; title: string; status: string }[];
  ownGaps: string[];
  closestWork: { paperId: number; label: string; title: string; whatItDoes: string; whatItLeavesOut: string }[];
  venues: { name: string; quartile: string | null; ais: number | null; reason: string }[];
  review: ReviewRound[];
  /** Why it was rejected (set when status = rejected). */
  rejectedReason: string | null;
  /** What the refs in its texts (P1, C1, G1, J1) stand for; absent on ideas written before 2026-12-25. */
  refs?: RefLabels;
};
