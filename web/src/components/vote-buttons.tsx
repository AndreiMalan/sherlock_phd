"use client";
import { useOptimistic, useTransition } from "react";
import { voteAction } from "@/app/papers/actions";
import type { ThemeId } from "@/lib/config/themes";
import type { Vote } from "@/lib/feedback/store";

/** 👍 / 👎 for a paper; pressing the active one clears it. Optimistic, saved in the background. */
export function VoteButtons({ theme, paperId, vote }: { theme: ThemeId; paperId: number; vote: Vote }) {
  const [shown, setShown] = useOptimistic(vote);
  const [, startTransition] = useTransition();
  const send = (v: Vote) =>
    startTransition(async () => {
      const next = shown === v ? 0 : v;
      setShown(next);
      const fd = new FormData();
      fd.set("theme", theme);
      fd.set("paperId", String(paperId));
      fd.set("vote", String(next));
      await voteAction(fd);
    });
  const cls = (on: boolean) => `rounded-full border px-3 py-1 text-sm ${on ? "border-accent bg-accent/10" : "border-line"}`;
  return (
    <span className="inline-flex gap-1">
      <button type="button" aria-label="More like this" aria-pressed={shown === 1} title="More like this" className={cls(shown === 1)} onClick={() => send(1)}>
        👍
      </button>
      <button type="button" aria-label="Less like this" aria-pressed={shown === -1} title="Less like this" className={cls(shown === -1)} onClick={() => send(-1)}>
        👎
      </button>
    </span>
  );
}
