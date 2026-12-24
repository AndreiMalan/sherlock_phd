"use client";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { refreshRadarAction } from "@/app/radar/actions";
import { startDigestAction } from "@/app/run-actions";
import { RunProgress } from "@/components/run-panel";
import { DIGEST } from "@/lib/config/radar";

const BTN = "rounded-full bg-accent px-5 py-2 text-sm font-semibold text-white transition-opacity disabled:opacity-50";

/** Radar tab: Refresh now, with its upper-bound cost shown before pressing (spec §8.1). */
export function RadarRefreshButton({ estimateUsd }: { estimateUsd: number }) {
  const [note, setNote] = useState<{ ok: boolean; message: string } | null>(null);
  const [pending, startTransition] = useTransition();
  const router = useRouter();
  const refresh = () =>
    startTransition(async () => {
      setNote(null);
      const r = await refreshRadarAction();
      setNote(r);
      router.refresh();
    });
  return (
    <div className="flex flex-wrap items-center gap-3">
      <button type="button" className={BTN} disabled={pending} onClick={refresh}>
        {pending ? "Refreshing… (up to a minute)" : "Refresh"}
      </button>
      <span className="text-sm text-mute">Claude: up to ${estimateUsd.toFixed(2)}, only for new items</span>
      {note && (
        <p role="status" className={`w-full text-sm ${note.ok ? "text-mute" : "text-warn"}`}>
          {note.message}
        </p>
      )}
    </div>
  );
}

/** Home: start the weekly digest, with its estimate shown first; nothing starts on its own. Shows its progress once started. */
export function DigestButton({ estimateUsd, pollMs, due }: { estimateUsd: number; pollMs: number; due: boolean }) {
  const [note, setNote] = useState<{ ok: boolean; message: string } | null>(null);
  const [runId, setRunId] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const start = () =>
    startTransition(async () => {
      const r = await startDigestAction();
      setNote(r);
      if (r.ok && r.runId) setRunId(r.runId);
    });
  if (runId) {
    return (
      <RunProgress
        key={runId}
        initial={{ id: runId, status: "queued", step: "search", progress: { done: 0, total: 0 }, message: null, stats: {}, topN: DIGEST.topN, kind: "digest", stale: false }}
        pollMs={pollMs}
      />
    );
  }
  // Stays mounted after the page refreshes (a finished digest is no longer due) so its progress stays visible.
  if (!due) return null;
  return (
    <div className="flex flex-wrap items-center gap-3">
      <button type="button" className={BTN} disabled={pending} onClick={start}>
        Check what&apos;s new
      </button>
      <span className="text-sm text-mute">Claude: up to ${estimateUsd.toFixed(2)}</span>
      {note && (
        <p role="status" className={`w-full text-sm ${note.ok ? "text-mute" : "text-warn"}`}>
          {note.message}
        </p>
      )}
    </div>
  );
}
