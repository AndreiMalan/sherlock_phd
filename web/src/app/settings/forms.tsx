"use client";
import { useActionState } from "react";
import { importJcrAction, saveBudgetAction, type ActionResult } from "./actions";
import type { BudgetSettings } from "@/lib/budget/budget";

const BTN = "rounded-full bg-accent px-5 py-2 text-sm font-semibold text-white transition-opacity disabled:opacity-50";
const INPUT = "mt-1 w-28 rounded-lg border border-line bg-soft px-3 py-1.5 text-sm text-ink";

/** Inline status line under a form. */
function Status({ result }: { result: ActionResult | null }) {
  if (!result) return null;
  return (
    <p className={`mt-2 text-sm ${result.ok ? "text-ok" : "text-bad"}`} role="status">
      {result.message}
    </p>
  );
}

/** Button that imports the JCR file. */
export function JcrImportForm() {
  const [state, action, pending] = useActionState<ActionResult | null>(() => importJcrAction(), null);
  return (
    <form action={action}>
      <button className={BTN} disabled={pending}>
        {pending ? "Importing… (about 15 seconds)" : "Import JCR file"}
      </button>
      <Status result={state} />
    </form>
  );
}

/** Editable budget limits. */
export function BudgetForm({ initial }: { initial: BudgetSettings }) {
  const [state, action, pending] = useActionState<ActionResult | null, FormData>(
    (_prev, formData) => saveBudgetAction(formData),
    null,
  );
  return (
    <form action={action} className="flex flex-wrap items-end gap-4">
      <label className="text-sm text-mute">
        Per-run cap ($)
        <br />
        <input name="runCapUsd" type="number" step="0.5" min="0.5" defaultValue={initial.runCapUsd} className={INPUT} />
      </label>
      <label className="text-sm text-mute">
        Monthly budget ($)
        <br />
        <input name="monthlyBudgetUsd" type="number" step="1" min="1" defaultValue={initial.monthlyBudgetUsd} className={INPUT} />
      </label>
      <label className="text-sm text-mute">
        Warn at (%)
        <br />
        <input
          name="warnAtPercent"
          type="number"
          step="5"
          min="5"
          max="95"
          defaultValue={Math.round(initial.warnAtFraction * 100)}
          className={INPUT}
        />
      </label>
      <button className={BTN} disabled={pending}>
        Save
      </button>
      <div className="w-full">
        <Status result={state} />
      </div>
    </form>
  );
}
