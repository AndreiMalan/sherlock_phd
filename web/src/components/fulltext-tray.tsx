"use client";
import { useActionState } from "react";
import { matchPdfAction, scanFolderAction } from "@/app/library/actions";
import type { ActionResult } from "@/app/settings/actions";

const BTN = "rounded-full border border-line px-3 py-1 text-sm font-semibold disabled:opacity-50";

/** Status line after an action. */
function Status({ state }: { state: ActionResult | null }) {
  return state ? (
    <p role="status" className={`text-xs ${state.ok ? "text-ok" : "text-bad"}`}>
      {state.message}
    </p>
  ) : null;
}

/** "Scan folder": looks for new PDFs in Full_text_articles and matches them to papers. */
export function ScanButton() {
  const [state, action, pending] = useActionState<ActionResult | null, FormData>(() => scanFolderAction(), null);
  return (
    <form action={action} className="flex flex-wrap items-center gap-3">
      <button className={BTN} disabled={pending}>
        {pending ? "Scanning…" : "Scan folder"}
      </button>
      <Status state={state} />
    </form>
  );
}

/** A PDF in the Unmatched tray, as the page shows it. */
export type TrayItem = { sha: string; name: string; preview: string; problem: string | null };

/**
 * The Unmatched PDFs tray: pick the paper each PDF belongs to. The status sits above the list,
 * so the confirmation stays visible after the matched PDF leaves the tray.
 */
export function UnmatchedTray({ items, choices }: { items: TrayItem[]; choices: { paperId: number; label: string }[] }) {
  const [state, action, pending] = useActionState<ActionResult | null, FormData>(matchPdfAction, null);
  if (!items.length && !state) return null;
  return (
    <div>
      {items.length > 0 && <h3 className="text-sm font-semibold">Unmatched PDFs ({items.length})</h3>}
      <Status state={state} />
      <ul className="mt-2 space-y-3">
        {items.map((u) => (
          <li key={u.sha} className="rounded-xl bg-soft px-3 py-2 text-sm">
            <p className="font-medium break-all">{u.name}</p>
            {u.problem ? (
              <p className="text-xs text-warn">Can&apos;t be used: {u.problem}.</p>
            ) : (
              <>
                <p className="line-clamp-2 text-xs text-mute">{u.preview}</p>
                {choices.length ? (
                  <form action={action} className="mt-2 flex flex-wrap items-center gap-2">
                    <input type="hidden" name="sha" value={u.sha} />
                    <select
                      name="paperId"
                      aria-label="Paper for this PDF"
                      defaultValue=""
                      className="max-w-full min-w-0 flex-1 rounded-lg border border-line bg-card px-2 py-1 text-sm text-ink"
                    >
                      <option value="" disabled>
                        Choose the paper…
                      </option>
                      {choices.map((c) => (
                        <option key={c.paperId} value={c.paperId}>
                          {c.label}
                        </option>
                      ))}
                    </select>
                    <button className={BTN} disabled={pending}>
                      {pending ? "Matching…" : "Match"}
                    </button>
                  </form>
                ) : (
                  <p className="mt-1 text-xs text-mute">Run a search first; then pick its paper here.</p>
                )}
              </>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}
