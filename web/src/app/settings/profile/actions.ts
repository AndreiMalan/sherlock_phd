"use server";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { getRunner } from "@/lib/agents/runner";
import { HOSTED_ONLY_LOCAL, isHosted, loadEnv } from "@/lib/config/env";
import { THEME_IDS } from "@/lib/config/themes";
import { getDb } from "@/lib/db/client";
import { buildProfiles, estimateProfileBuildUsd } from "@/lib/profile/builder";
import { editProfile } from "@/lib/profile/store";
import { collectSeeds } from "@/lib/seeds/collect";
import { plural } from "@/lib/text";
import type { ActionResult } from "../actions";

const PROFILE_PATH = "/settings/profile";
/** Longest term a user can add (keeps search queries sane). */
const MAX_TERM_CHARS = 120;

const EditSchema = z.object({
  theme: z.enum(THEME_IDS),
  field: z.enum(["keyword", "methods", "datasets", "exclusions"]),
  term: z.string().trim().min(1, "Type a term first.").max(MAX_TERM_CHARS, `Terms are limited to ${MAX_TERM_CHARS} characters.`),
  group: z.string().trim().max(MAX_TERM_CHARS).optional(),
});

/** Apply one add/remove edit from a form; returns a user-facing result. */
async function applyEdit(op: "add" | "remove", formData: FormData): Promise<ActionResult> {
  const parsed = EditSchema.safeParse({
    theme: formData.get("theme"),
    field: formData.get("field"),
    term: formData.get("term") ?? "",
    group: formData.get("group") || undefined,
  });
  if (!parsed.success) return { ok: false, message: parsed.error.issues[0]?.message ?? "Invalid edit." };
  const { theme, ...override } = parsed.data;
  try {
    await editProfile(await getDb(), theme, { op, ...override });
    revalidatePath(PROFILE_PATH);
    return { ok: true, message: op === "add" ? `Added “${override.term}”.` : `Removed “${override.term}”.` };
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : "Could not save the edit." };
  }
}

/** Add a term to a profile list (form fields: theme, field, term, group?). */
export async function addTermAction(formData: FormData): Promise<ActionResult> {
  return applyEdit("add", formData);
}

/** Remove a term from a profile list (form fields: theme, field, term). */
export async function removeTermAction(formData: FormData): Promise<ActionResult> {
  return applyEdit("remove", formData);
}

/** Shown when the configured folders contain no readable papers. */
const NO_SEEDS_MESSAGE = "No papers found in your folders. Check SHERLOCK_ROOT in web/.env.local and the seed sources.";

/** What a rebuild would send and cost, shown before the user confirms. */
export type RebuildPreview = ActionResult & {
  seeds?: number;
  ownSeeds?: number;
  estimateUsd?: number;
  mode?: "live" | "fixture";
};

/** Collect the seeds and estimate the rebuild cost without calling Claude. */
export async function previewRebuildAction(): Promise<RebuildPreview> {
  try {
    const env = loadEnv();
    if (isHosted(env)) return { ok: false, message: HOSTED_ONLY_LOCAL };
    const runner = getRunner(await getDb(), env); // throws a clear message when the key is missing
    const { seeds } = await collectSeeds(env);
    if (seeds.length === 0) return { ok: false, message: NO_SEEDS_MESSAGE };
    return {
      ok: true,
      message: "",
      seeds: seeds.length,
      ownSeeds: seeds.filter((s) => s.own).length,
      estimateUsd: estimateProfileBuildUsd(seeds),
      mode: runner.mode,
    };
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : "Could not read your papers." };
  }
}

/** Rebuild both profiles from the user's papers. User edits are kept. */
export async function rebuildProfilesAction(): Promise<ActionResult> {
  try {
    const env = loadEnv();
    if (isHosted(env)) return { ok: false, message: HOSTED_ONLY_LOCAL };
    const db = await getDb();
    const { seeds } = await collectSeeds(env);
    if (seeds.length === 0) return { ok: false, message: NO_SEEDS_MESSAGE };
    const profiles = await buildProfiles(db, getRunner(db, env), seeds);
    revalidatePath(PROFILE_PATH);
    revalidatePath("/settings");
    revalidatePath("/");
    return { ok: true, message: `Rebuilt ${plural(profiles.length, "profile")} from ${plural(seeds.length, "paper")}. Your edits were kept.` };
  } catch (e) {
    // Budget stops and agent errors carry user-facing messages.
    return { ok: false, message: e instanceof Error ? e.message : "Rebuild failed." };
  }
}
