"use server";
import { revalidatePath } from "next/cache";
import { HOSTED_ONLY_LOCAL, isHosted, loadEnv, resolveDataPath } from "@/lib/config/env";
import { getDb } from "@/lib/db/client";
import { importJcr } from "@/lib/jcr/import";
import { saveBudgetSettings } from "@/lib/budget/budget";

/** Result shape returned to the Settings forms. */
export type ActionResult = { ok: boolean; message: string };

/** Import (or re-import) the JCR xlsx configured in JCR_XLSX_PATH. */
export async function importJcrAction(): Promise<ActionResult> {
  try {
    const env = loadEnv();
    if (isHosted(env)) return { ok: false, message: HOSTED_ONLY_LOCAL };
    const r = await importJcr(await getDb(), resolveDataPath(env, env.JCR_XLSX_PATH));
    revalidatePath("/settings");
    return { ok: true, message: `Imported ${r.imported.toLocaleString()} journal rows (${r.skipped} skipped).` };
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : "Import failed" };
  }
}

/** Save budget limits from the Settings form. */
export async function saveBudgetAction(formData: FormData): Promise<ActionResult> {
  try {
    await saveBudgetSettings(await getDb(), {
      runCapUsd: Number(formData.get("runCapUsd")),
      monthlyBudgetUsd: Number(formData.get("monthlyBudgetUsd")),
      warnAtFraction: Number(formData.get("warnAtPercent")) / 100,
    });
    revalidatePath("/settings");
    revalidatePath("/");
    return { ok: true, message: "Budget saved." };
  } catch {
    return { ok: false, message: "Invalid budget: values must be positive and the run cap cannot exceed the monthly budget." };
  }
}
