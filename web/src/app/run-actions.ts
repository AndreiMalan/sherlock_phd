"use server";
import { revalidatePath } from "next/cache";
import { after } from "next/server";
import { z } from "zod";
import { RUN_DEFAULTS } from "@/lib/config/models";
import { loadEnv } from "@/lib/config/env";
import { THEME_IDS } from "@/lib/config/themes";
import { getDb } from "@/lib/db/client";
import { createRun, digestInput, requestStop, RunInputError } from "@/lib/run/orchestrator";
import { advanceInBackground, runDepsFromEnv } from "@/lib/run/worker";
import type { ActionResult } from "./settings/actions";

/** Result of starting a run. */
export type StartRunResult = ActionResult & { runId?: string };

const StartSchema = z.object({
  themes: z.array(z.enum(THEME_IDS)).min(1, "Choose a theme."),
  fromYear: z.coerce.number().int(),
  toYear: z.coerce.number().int(),
  topN: z.coerce.number().int().refine((n) => (RUN_DEFAULTS.papersPerRunOptions as readonly number[]).includes(n), "Choose 5, 10, 15 or 20 papers."),
  focus: z.string().trim().max(200, "Keep the focus under 200 characters.").optional(),
});

/** Start a run from the Home form (fields: theme = urbanism | orchestration | both, fromYear, toYear, topN, focus). */
export async function startRunAction(_prev: StartRunResult | null, formData: FormData): Promise<StartRunResult> {
  const theme = String(formData.get("theme") ?? "");
  const parsed = StartSchema.safeParse({
    themes: theme === "both" ? [...THEME_IDS] : [theme],
    fromYear: formData.get("fromYear"),
    toYear: formData.get("toYear"),
    topN: formData.get("topN"),
    focus: formData.get("focus") || undefined,
  });
  if (!parsed.success) return { ok: false, message: parsed.error.issues[0]?.message ?? "Check the form." };
  try {
    const db = await getDb();
    const deps = runDepsFromEnv(db, loadEnv());
    const runId = await createRun(db, parsed.data, deps);
    after(() => advanceInBackground(db, runId, deps));
    revalidatePath("/");
    return { ok: true, message: "Run started.", runId };
  } catch (e) {
    return { ok: false, message: e instanceof RunInputError || e instanceof Error ? e.message : "Could not start the run." };
  }
}

/**
 * Start the weekly "What's new" digest (Home's button, after showing its estimate; never
 * automatic): every profiled theme, the last two years, top 5, only new papers, no ideas.
 */
export async function startDigestAction(): Promise<StartRunResult> {
  try {
    const db = await getDb();
    const deps = runDepsFromEnv(db, loadEnv());
    const runId = await createRun(db, await digestInput(db, new Date()), deps);
    after(() => advanceInBackground(db, runId, deps));
    // No revalidation: the digest button shows this run's progress itself (a second panel would duplicate it).
    return { ok: true, message: "Checking what's new…", runId };
  } catch (e) {
    return { ok: false, message: e instanceof RunInputError || e instanceof Error ? e.message : "Could not start the digest." };
  }
}

/** Ask a run to stop at its next checkpoint. */
export async function stopRunAction(runId: string): Promise<ActionResult> {
  await requestStop(await getDb(), runId);
  // If no worker was active, the run is stopped already: refresh Home so a new run can start.
  revalidatePath("/");
  return { ok: true, message: "Stopping after the current step…" };
}

/** Resume a paused, stopped or stalled run in the background. */
export async function resumeRunAction(runId: string): Promise<ActionResult> {
  try {
    const db = await getDb();
    const deps = runDepsFromEnv(db, loadEnv());
    after(() => advanceInBackground(db, runId, deps));
    return { ok: true, message: "Resuming…" };
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : "Could not resume the run." };
  }
}
