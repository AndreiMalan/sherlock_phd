"use client";
import { useActionState } from "react";
import { saveNoteAction } from "@/app/library/actions";
import type { ActionResult } from "@/app/settings/actions";
import { UI_DEFAULTS } from "@/lib/config/ui";

/** A note on a saved paper. */
export function NoteForm({ paperId, note }: { paperId: number; note: string | null }) {
  const [state, action, pending] = useActionState<ActionResult | null, FormData>(saveNoteAction, null);
  return (
    <form action={action} className="mt-3">
      <input type="hidden" name="paperId" value={paperId} />
      <textarea
        name="note"
        aria-label="Note"
        defaultValue={note ?? ""}
        maxLength={UI_DEFAULTS.maxNoteChars}
        rows={2}
        placeholder="Your note (e.g. where to cite it)"
        className="w-full rounded-lg border border-line bg-soft px-3 py-2 text-sm text-ink"
      />
      <div className="mt-1 flex items-center gap-3">
        <button className="rounded-full border border-line px-3 py-1 text-xs font-semibold disabled:opacity-50" disabled={pending}>
          {pending ? "Saving…" : "Save note"}
        </button>
        {state && <span className={`text-xs ${state.ok ? "text-ok" : "text-bad"}`} role="status">{state.message}</span>}
      </div>
    </form>
  );
}
