import { randomUUID } from "node:crypto";
import { estimateCallUsd, type AgentRunner } from "@/lib/agents/runner";
import { AgentError } from "@/lib/agents/errors";
import { MODEL_ROLES } from "@/lib/config/models";
import { THEMES, type ThemeConfig } from "@/lib/config/themes";
import type { Db } from "@/lib/db/client";
import { sameTitle } from "@/lib/seeds/titles";
import type { SeedDoc } from "@/lib/seeds/types";
import { ProfileBuilderOutputSchema, type ThemeProfile } from "./schema";
import { saveBaseProfile } from "./store";

/** Profile Builder call settings. */
export const PROFILE_BUILDER = {
  agent: "profile-builder",
  model: MODEL_ROLES.profileBuilder,
  effort: "high",
  /** Output budget including adaptive thinking; two profiles need roughly 5–8K tokens of JSON. */
  maxTokens: 16_000,
} as const;

/** System prompt: who the agent works for, what the profile is used for, and what good looks like. */
export const PROFILE_BUILDER_SYSTEM = `You build research profiles for a PhD researcher in business informatics.
Each profile is used by a literature-search tool: its keyword groups become search queries against
scholarly databases (OpenAlex, Semantic Scholar), and the whole profile is the rubric a screening model
uses to judge whether a newly found paper is relevant. Write for that use.

Keyword groups
- One group per concept the researcher works on. Terms are phrased the way they appear in paper
  titles and abstracts, including common synonyms, acronyms and spelled-out forms (e.g. "street view
  imagery", "SVI", "street-level imagery"), because the search engines match words, not meaning.
- Mark a group "core" when it is central to the researcher's own papers and "related" when it is
  adjacent. Prefer many specific terms over few broad ones: broad terms ("deep learning", "AI") flood
  the results and should only appear combined with a specific concept.
- The baseline vocabulary listed for each theme must be considered: keep every baseline term that fits
  the researcher's work, placed in the right group. The AI-orchestration theme has few seed papers, so
  lean on its baseline and on current industry practice (agent frameworks, Model Context Protocol,
  agent skills, agent-to-agent protocols, evaluation, contrarian/critic agents) to make it complete.

Other fields
- methods, datasets: concrete names (models, architectures, statistical methods; named datasets).
- exclusions: nearby topics that a keyword search would wrongly pull in (e.g. autonomous-driving
  perception, indoor scene segmentation), so the screener can reject them.
- ownGaps: only gaps stated in the researcher's own documents (own="true"); set source to that
  document's ref (e.g. "D1"). Keep their wording close to the original; these drive the
  researcher's next papers.
- seedPapers: the 10–25 documents that best represent each theme, titles copied exactly from the
  documents below. Never list a paper that is not among them.
- summary: 3–5 sentences describing the researcher's focus in that theme, in the third person.

Return one profile for every theme listed.`;

/** Escape text for use inside an XML-like attribute or element. */
function xml(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

/** Neutral reference for the i-th document ("D1", "D2", …). File paths are not sent: they contain personal names. */
const docRef = (i: number) => `D${i + 1}`;

/** The user's relevance label, as the prompt states it. */
function label(d: SeedDoc): string {
  return d.relevant === true ? "relevant" : d.relevant === false ? "not-relevant" : "unlabelled";
}

/**
 * The user prompt: every seed document once (tagged with its themes, ownership and the
 * user's relevance label), then the themes with their baseline vocabulary, then the task.
 * Documents come first because long inputs work best before the instructions.
 */
export function buildProfilePrompt(seeds: SeedDoc[], themes: ThemeConfig[] = THEMES): string {
  const docs = seeds
    .map((d, i) => {
      const attrs = [
        `ref="${docRef(i)}"`,
        `themes="${d.themes.join(",")}"`,
        `own="${d.own}"`,
        `user_label="${label(d)}"`,
        `kind="${d.kind}"`,
        d.year ? `year="${d.year}"` : null,
        d.doi ? `doi="${xml(d.doi)}"` : null,
      ].filter(Boolean);
      return `<document ${attrs.join(" ")}>\n<title>${xml(d.title ?? "(untitled)")}</title>\n${xml(d.excerpt)}\n</document>`;
    })
    .join("\n");
  const themeBlocks = themes
    .map((t) => `<theme id="${t.id}" label="${xml(t.label)}">\n${xml(t.description)}\n<baseline>${t.baseline.map(xml).join("; ")}</baseline>\n</theme>`)
    .join("\n");
  return `<documents>
${docs}
</documents>

<themes>
${themeBlocks}
</themes>

The documents are excerpts of the researcher's own papers (own="true") and of papers they collected.
user_label is their own judgement: "relevant" papers show what they want more of, "not-relevant" ones
what to steer away from. Build one research profile per theme above.`;
}

/** Upper-bound cost of a profile build whose user prompt is `user`. */
function estimateForPrompt(user: string): number {
  return estimateCallUsd(PROFILE_BUILDER.model, PROFILE_BUILDER_SYSTEM.length + user.length, PROFILE_BUILDER.maxTokens);
}

/** Upper-bound cost of one profile build for these seeds (shown before the user confirms). */
export function estimateProfileBuildUsd(seeds: SeedDoc[]): number {
  return estimateForPrompt(buildProfilePrompt(seeds));
}

/** Trimmed, non-empty strings without case-insensitive duplicates (first spelling kept). */
function uniqueTerms(terms: string[], seen = new Set<string>()): string[] {
  return terms.flatMap((t) => {
    const term = t.trim();
    const key = term.toLowerCase().replace(/\s+/g, " ");
    if (!term || seen.has(key)) return [];
    seen.add(key);
    return [term];
  });
}

/**
 * Tidy the model's profile: no blank or duplicate terms (a keyword appears in one group only),
 * no empty groups, gap sources mapped from document refs back to file paths.
 */
export function cleanProfile(profile: ThemeProfile, seeds: SeedDoc[]): ThemeProfile {
  const seenKeywords = new Set<string>();
  const keywordGroups = profile.keywordGroups
    .map((g) => ({ ...g, concept: g.concept.trim(), terms: uniqueTerms(g.terms, seenKeywords) }))
    .filter((g) => g.concept && g.terms.length > 0);
  const pathOfRef = (ref: string) => {
    const m = /^D(\d+)$/.exec(ref.trim());
    return (m && seeds[Number(m[1]) - 1]?.path) || ref;
  };
  return {
    ...profile,
    summary: profile.summary.trim(),
    keywordGroups,
    methods: uniqueTerms(profile.methods),
    datasets: uniqueTerms(profile.datasets),
    exclusions: uniqueTerms(profile.exclusions),
    ownGaps: profile.ownGaps.filter((g) => g.title.trim()).map((g) => ({ ...g, source: pathOfRef(g.source) })),
  };
}

/**
 * Keep only seed papers that exist among the seeds, taking year, DOI and ownership
 * from the seed itself (the model may not invent papers or metadata).
 */
function groundSeedPapers(profile: ThemeProfile, seeds: SeedDoc[]): ThemeProfile {
  const seen = new Set<SeedDoc>();
  const seedPapers = profile.seedPapers.flatMap((p) => {
    const seed = seeds.find((s) => s.title && sameTitle(s.title, p.title));
    if (!seed || seen.has(seed)) return [];
    seen.add(seed);
    return [{ title: seed.title!, year: seed.year, doi: seed.doi, own: seed.own }];
  });
  return { ...profile, seedPapers };
}

/**
 * Build and save one profile per theme from the seeds with a single agent call.
 * Saving keeps the user's edits (see saveBaseProfile). Throws AgentError if a theme is missing.
 */
export async function buildProfiles(
  db: Db,
  runner: AgentRunner,
  seeds: SeedDoc[],
  opts: { runId?: string } = {},
): Promise<ThemeProfile[]> {
  const user = buildProfilePrompt(seeds);
  const output = await runner.run({
    ...PROFILE_BUILDER,
    system: PROFILE_BUILDER_SYSTEM,
    user,
    schema: ProfileBuilderOutputSchema,
    runId: opts.runId ?? `profiles-${randomUUID()}`,
    estimateUsd: estimateForPrompt(user),
  });

  const profiles = THEMES.map((t) => {
    const p = output.profiles.find((x) => x.theme === t.id);
    if (!p) throw new AgentError(PROFILE_BUILDER.agent, "invalid_output", `The answer has no profile for "${t.label}".`);
    return groundSeedPapers(cleanProfile(p, seeds), seeds);
  });
  for (const p of profiles) await saveBaseProfile(db, p, runner.mode);
  return profiles;
}
