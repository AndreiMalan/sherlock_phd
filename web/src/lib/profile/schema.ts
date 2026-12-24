import { z } from "zod";
import { THEME_IDS } from "@/lib/config/themes";

/** A concept with the search terms that express it. */
export const KeywordGroupSchema = z.object({
  concept: z.string().describe("Short name of the concept, e.g. 'Street-view imagery'"),
  importance: z.enum(["core", "related"]).describe("core = central to the user's research; related = adjacent"),
  terms: z.array(z.string()).describe("Search terms and synonyms, as they appear in titles/abstracts"),
});

/** A research gap the user identified in their own work. */
export const OwnGapSchema = z.object({
  title: z.string(),
  description: z.string(),
  source: z.string().describe("Which of the user's documents states it"),
});

/** A paper the profile was built from. */
export const SeedPaperSchema = z.object({
  title: z.string(),
  year: z.number().int().nullable(),
  doi: z.string().nullable(),
  own: z.boolean().describe("true if written by the user"),
});

/** One theme's research profile: what Sherlock searches for and how it judges relevance. */
export const ThemeProfileSchema = z.object({
  theme: z.enum(THEME_IDS),
  summary: z.string().describe("3-5 sentences on the user's research focus in this theme"),
  keywordGroups: z.array(KeywordGroupSchema),
  methods: z.array(z.string()),
  datasets: z.array(z.string()),
  exclusions: z.array(z.string()).describe("Topics that look similar but are out of scope"),
  ownGaps: z.array(OwnGapSchema),
  seedPapers: z.array(SeedPaperSchema),
});

/** One theme's research profile. */
export type ThemeProfile = z.infer<typeof ThemeProfileSchema>;
/** A keyword group. */
export type KeywordGroup = z.infer<typeof KeywordGroupSchema>;

/** The Profile Builder's output: one profile per theme. */
export const ProfileBuilderOutputSchema = z.object({ profiles: z.array(ThemeProfileSchema) });
/** The Profile Builder's output. */
export type ProfileBuilderOutput = z.infer<typeof ProfileBuilderOutputSchema>;
