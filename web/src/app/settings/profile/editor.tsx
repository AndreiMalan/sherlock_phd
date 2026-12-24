"use client";
import { useActionState } from "react";
import type { ThemeId } from "@/lib/config/themes";
import { plural } from "@/lib/text";
import type { OverrideField } from "@/lib/profile/overrides";
import type { ActionResult } from "../actions";
import { addTermAction, previewRebuildAction, rebuildProfilesAction, removeTermAction, type RebuildPreview } from "./actions";

const BTN = "rounded-full bg-accent px-5 py-2 text-sm font-semibold text-white transition-opacity disabled:opacity-50";
const BTN_GHOST = "rounded-full border border-line px-4 py-2 text-sm font-semibold text-ink transition-opacity disabled:opacity-50";
const INPUT = "rounded-lg border border-line bg-soft px-3 py-1.5 text-sm text-ink";

/** Inline status line. */
function Status({ result }: { result: ActionResult | null }) {
  if (!result?.message) return null;
  return (
    <p className={`mt-2 text-sm ${result.ok ? "text-ok" : "text-bad"}`} role="status">
      {result.message}
    </p>
  );
}

/** One term chip with a remove button. */
export function Chip({ theme, field, term }: { theme: ThemeId; field: OverrideField; term: string }) {
  const [state, action, pending] = useActionState<ActionResult | null, FormData>((_p, fd) => removeTermAction(fd), null);
  return (
    <li className={`inline-flex ${pending ? "opacity-40" : ""}`}>
      <form action={action} className="inline-flex items-center gap-1 rounded-full bg-soft py-1 pr-1 pl-3 text-sm">
        <input type="hidden" name="theme" value={theme} />
        <input type="hidden" name="field" value={field} />
        <input type="hidden" name="term" value={term} />
        <span>{term}</span>
        <button
          aria-label={`Remove ${term}`}
          title="Remove"
          disabled={pending}
          className="flex h-5 w-5 items-center justify-center rounded-full text-mute hover:bg-line hover:text-ink"
        >
          ×
        </button>
      </form>
      {state && !state.ok && <span className="ml-1 text-xs text-bad">{state.message}</span>}
    </li>
  );
}

/** Field to add a term; for keywords, a group picker (existing groups or a new one). */
export function AddTermForm({
  theme,
  field,
  groups,
  label,
}: {
  theme: ThemeId;
  field: OverrideField;
  groups?: string[];
  label: string;
}) {
  const [state, action, pending] = useActionState<ActionResult | null, FormData>((_p, fd) => addTermAction(fd), null);
  return (
    <form action={action} className="mt-3" key={state?.ok ? state.message : "form"}>
      <input type="hidden" name="theme" value={theme} />
      <input type="hidden" name="field" value={field} />
      <div className="flex flex-wrap items-center gap-2">
        <input name="term" aria-label={label} placeholder={label} className={`${INPUT} w-64`} required />
        {groups && (
          <>
            <input name="group" aria-label="Group" list={`groups-${theme}`} placeholder="Group (optional)" className={`${INPUT} w-52`} />
            <datalist id={`groups-${theme}`}>
              {groups.map((g) => (
                <option key={g} value={g} />
              ))}
            </datalist>
          </>
        )}
        <button className={BTN_GHOST} disabled={pending}>
          {pending ? "Adding…" : "Add"}
        </button>
      </div>
      <Status result={state} />
    </form>
  );
}

/** Rebuild panel state: idle (button), or confirm (preview shown); `result` is the last outcome. */
type PanelState = { step: "idle" | "confirm"; preview?: RebuildPreview; result?: ActionResult };

/** Move the rebuild panel to its next state for the pressed button ("preview", "build" or "cancel"). */
async function nextPanelState(prev: PanelState, formData: FormData): Promise<PanelState> {
  const intent = formData.get("intent");
  if (intent === "preview") {
    const preview = await previewRebuildAction();
    return preview.ok ? { step: "confirm", preview } : { step: "idle", result: preview };
  }
  if (intent === "build") return { step: "idle", result: await rebuildProfilesAction() };
  return { step: "idle" };
}

/**
 * Two-step rebuild: first collect the papers and show the cost estimate, then build on confirmation.
 * Nothing is sent to Claude until "Build now" is pressed.
 */
export function RebuildPanel() {
  const [state, dispatch, pending] = useActionState(nextPanelState, { step: "idle" });
  const { preview } = state;
  return (
    <form action={dispatch}>
      {state.step === "idle" ? (
        <button name="intent" value="preview" className={BTN} disabled={pending}>
          {pending ? "Working… (building takes 1–2 minutes)" : "Rebuild from my papers"}
        </button>
      ) : (
        <div className="rounded-xl bg-soft p-4 text-sm">
          <p>
            {plural(preview?.seeds ?? 0, "paper")} ({preview?.ownSeeds} of yours) will be sent{" "}
            {preview?.mode === "fixture" ? (
              <>in <b>sample mode</b>: no call to Claude, no cost.</>
            ) : (
              <>
                to Claude in one call. Estimated cost: <b>at most ${preview?.estimateUsd?.toFixed(2)}</b>, checked against your budget first.
              </>
            )}{" "}
            Your edits are kept.
          </p>
          <div className="mt-3 flex gap-2">
            <button name="intent" value="build" className={BTN} disabled={pending}>
              {pending ? "Building… (1–2 minutes)" : "Build now"}
            </button>
            <button name="intent" value="cancel" className={BTN_GHOST} disabled={pending}>
              Cancel
            </button>
          </div>
        </div>
      )}
      <Status result={state.result ?? null} />
    </form>
  );
}
