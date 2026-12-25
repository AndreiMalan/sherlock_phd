"use client";
import { useOptimistic, useState, useTransition } from "react";
import { ideaSaveAction, ideaVoteAction } from "@/app/ideas/actions";
import type { Vote } from "@/lib/feedback/store";

/** ☆ Save idea / ★ Saved toggle. Optimistic, saved in the background. */
export function IdeaSaveButton({ ideaId, saved }: { ideaId: number; saved: boolean }) {
  const [shown, setShown] = useOptimistic(saved);
  const [, startTransition] = useTransition();
  const toggle = () =>
    startTransition(async () => {
      const next = !shown;
      setShown(next);
      const fd = new FormData();
      fd.set("ideaId", String(ideaId));
      fd.set("saved", next ? "1" : "0");
      await ideaSaveAction(fd);
    });
  return (
    <button
      type="button"
      aria-pressed={shown}
      onClick={toggle}
      className={`rounded-full border px-3 py-1 text-sm ${shown ? "border-warn bg-warn/10 text-warn" : "border-line text-ink"}`}
    >
      {shown ? "★ Saved" : "☆ Save idea"}
    </button>
  );
}

/** 👍 / 👎 for an idea; pressing the active one clears it. */
export function IdeaVoteButtons({ ideaId, vote }: { ideaId: number; vote: Vote }) {
  const [shown, setShown] = useOptimistic(vote);
  const [, startTransition] = useTransition();
  const send = (v: Vote) =>
    startTransition(async () => {
      const next = shown === v ? 0 : v;
      setShown(next);
      const fd = new FormData();
      fd.set("ideaId", String(ideaId));
      fd.set("vote", String(next));
      await ideaVoteAction(fd);
    });
  const cls = (on: boolean) => `rounded-full border px-3 py-1 text-sm ${on ? "border-accent bg-accent/10" : "border-line"}`;
  return (
    <span className="inline-flex gap-1">
      <button type="button" aria-label="More ideas like this" aria-pressed={shown === 1} title="More ideas like this" className={cls(shown === 1)} onClick={() => send(1)}>
        👍
      </button>
      <button type="button" aria-label="Fewer ideas like this" aria-pressed={shown === -1} title="Fewer ideas like this" className={cls(shown === -1)} onClick={() => send(-1)}>
        👎
      </button>
    </span>
  );
}

/** What "Copy for Claude" says while and after copying. */
const COPY_STATE = { idle: "Copy for Claude", busy: "Copying…", done: "✓ Copied: paste it into Claude Code", failed: "Could not copy: use Download" } as const;

/**
 * "Copy for Claude": puts the whole idea, as compact Markdown, on the clipboard, to paste into
 * a chat with Claude Code as context for questions.
 */
export function IdeaCopyButton({ ideaId, className }: { ideaId: number; className: string }) {
  const [state, setState] = useState<keyof typeof COPY_STATE>("idle");
  const copy = async () => {
    setState("busy");
    try {
      const res = await fetch(`/api/ideas/${ideaId}/markdown`, { cache: "no-store" });
      if (!res.ok) throw new Error("export failed");
      await navigator.clipboard.writeText(await res.text());
      setState("done");
    } catch {
      setState("failed");
    }
  };
  return (
    <button type="button" onClick={copy} disabled={state === "busy"} className={className} aria-live="polite">
      {COPY_STATE[state]}
    </button>
  );
}
