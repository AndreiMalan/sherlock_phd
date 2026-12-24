"use client";
import { useActionState } from "react";
import { unlockAction, type UnlockResult } from "./actions";

/** Password field and Unlock button. */
export function UnlockForm({ next }: { next: string }) {
  const [state, action, pending] = useActionState<UnlockResult, FormData>(unlockAction, null);
  return (
    <form action={action} className="mt-4 space-y-3">
      <input type="hidden" name="next" value={next} />
      <label className="block text-sm text-mute">
        Password
        <input
          name="password"
          type="password"
          autoComplete="current-password"
          required
          autoFocus
          className="mt-1 block w-full rounded-lg border border-line bg-soft px-3 py-2 text-sm text-ink"
        />
      </label>
      <button className="rounded-full bg-accent px-5 py-2 text-sm font-semibold text-white disabled:opacity-50" disabled={pending}>
        {pending ? "Checking…" : "Unlock"}
      </button>
      {state && (
        <p className="text-sm text-bad" role="alert">
          {state.message}
        </p>
      )}
    </form>
  );
}
