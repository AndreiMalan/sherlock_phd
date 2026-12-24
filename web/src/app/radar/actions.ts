"use server";
import { revalidatePath } from "next/cache";
import { BudgetExceededError } from "@/lib/agents/errors";
import { getRunner } from "@/lib/agents/runner";
import { loadEnv } from "@/lib/config/env";
import { getDb } from "@/lib/db/client";
import { feedLoaderFor, refreshRadar } from "@/lib/radar/refresh";
import { plural } from "@/lib/text";
import type { ActionResult } from "../settings/actions";

/**
 * Refresh the AI Radar now (the Radar tab's button, after showing its estimate): read the feeds,
 * analyse new items in one call and store them. Waits for the result (well under a minute).
 */
export async function refreshRadarAction(): Promise<ActionResult> {
  try {
    const db = await getDb();
    const env = loadEnv();
    const s = await refreshRadar(db, getRunner(db, env), feedLoaderFor(env));
    revalidatePath("/radar");
    revalidatePath("/");
    const parts = [s.radarAdded ? `${plural(s.radarAdded, "new item")} added.` : "Nothing new."];
    if (s.radarWaiting) parts.push(`${s.radarWaiting} more next time.`);
    if (s.radarFeedsDown.length) parts.push(`Unavailable: ${s.radarFeedsDown.join(", ")}.`);
    return { ok: true, message: parts.join(" ") };
  } catch (e) {
    const message = e instanceof BudgetExceededError || e instanceof Error ? e.message : "Could not refresh the Radar.";
    return { ok: false, message };
  }
}
