"use client";
import { useOptimistic, useTransition } from "react";
import { toggleSaveAction } from "@/app/library/actions";

/** ☆ Save / ★ Saved toggle for a paper. Optimistic, saved in the background. */
export function SaveButton({ paperId, runId, saved }: { paperId: number; runId: string | null; saved: boolean }) {
  const [shown, setShown] = useOptimistic(saved);
  const [, startTransition] = useTransition();
  const toggle = () =>
    startTransition(async () => {
      const next = !shown;
      setShown(next);
      const fd = new FormData();
      fd.set("paperId", String(paperId));
      if (runId) fd.set("runId", runId);
      fd.set("saved", next ? "1" : "0");
      await toggleSaveAction(fd);
    });
  return (
    <button
      type="button"
      aria-pressed={shown}
      onClick={toggle}
      className={`rounded-full border px-3 py-1 text-sm ${shown ? "border-warn bg-warn/10 text-warn" : "border-line text-ink"}`}
    >
      {shown ? "★ Saved" : "☆ Save"}
    </button>
  );
}
