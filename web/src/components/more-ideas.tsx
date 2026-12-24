"use client";
import { useActionState, useMemo, useState } from "react";
import { startMoreIdeasAction, type MoreIdeasResult } from "@/app/ideas/actions";
import { RunProgress, isLive } from "@/components/run-panel";
import { IDEA_LEVELS, MORE_IDEAS } from "@/lib/config/run";
import type { RunSnapshot } from "@/lib/run/store";

const BTN = "rounded-full bg-accent px-5 py-2 text-sm font-semibold text-white transition-opacity disabled:opacity-50";
const SELECT = "rounded-lg border border-line bg-soft px-3 py-1.5 text-sm text-ink";

/** A theme "Generate more ideas" can write for: its newest run with gaps, and the estimate per count. */
export type MoreIdeasSource = { theme: string; label: string; runDate: string; topN: number; estimates: Record<number, number> };

/**
 * Ideas tab: "Generate more ideas": N ideas of one level (Easy / Medium / Hard) for a theme, from
 * the gaps its newest run found. Shows the upper-bound cost before pressing, then the progress
 * (also of an ideas run already in progress when the page opened).
 */
export function MoreIdeasForm({
  sources, active, pollMs, defaultEffort,
}: {
  sources: MoreIdeasSource[];
  active: RunSnapshot | null;
  pollMs: number;
  defaultEffort?: string;
}) {
  const [state, action, pending] = useActionState<MoreIdeasResult | null, FormData>(startMoreIdeasAction, null);
  const [theme, setTheme] = useState(sources[0]?.theme ?? "");
  const [count, setCount] = useState<number>(MORE_IDEAS.defaultCount);
  const [effort, setEffort] = useState(defaultEffort ?? IDEA_LEVELS[0].code);
  const source = sources.find((s) => s.theme === theme);
  const startedId = state?.runId;
  // A placeholder until the first poll; memoized so the progress view isn't reset on every render.
  const started = useMemo<RunSnapshot | null>(
    () => (startedId ? { id: startedId, status: "queued", step: "ideate", progress: { done: 0, total: 0 }, message: null, stats: {}, topN: source?.topN ?? 0, kind: "ideas", stale: false } : null),
    // Only a new run id makes a new placeholder.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [startedId],
  );
  const shown = started ?? active;
  const [latest, setLatest] = useState<RunSnapshot | null>(null);
  const current = latest && latest.id === shown?.id ? latest : shown;
  const running = current !== null && isLive(current);

  if (!sources.length) {
    return <p className="mt-4 text-sm text-mute">Generate more ideas becomes available once a run has found gaps.</p>;
  }
  return (
    <div className="mt-5 space-y-4">
      <form action={action} aria-label="Generate more ideas" className="flex flex-wrap items-center gap-3 rounded-2xl bg-soft p-4 text-sm">
        <span className="font-semibold">Generate more ideas</span>
        <select name="count" aria-label="How many" value={count} onChange={(e) => setCount(Number(e.target.value))} className={SELECT}>
          {MORE_IDEAS.countOptions.map((n) => <option key={n} value={n}>{n}</option>)}
        </select>
        <fieldset className="inline-flex rounded-full bg-card p-1">
          <legend className="sr-only">Difficulty</legend>
          {IDEA_LEVELS.map((l) => (
            <label key={l.code} title={`≈ ${l.months} months · ${l.aim}`} className={`cursor-pointer rounded-full px-3 py-1 ${effort === l.code ? "bg-accent font-semibold text-white" : "text-mute"}`}>
              <input type="radio" name="effort" value={l.code} className="sr-only" checked={effort === l.code} onChange={() => setEffort(l.code)} />
              {l.label}
            </label>
          ))}
        </fieldset>
        {sources.length > 1 ? (
          <select name="theme" aria-label="Theme" value={theme} onChange={(e) => setTheme(e.target.value)} className={SELECT}>
            {sources.map((s) => <option key={s.theme} value={s.theme}>{s.label}</option>)}
          </select>
        ) : (
          <input type="hidden" name="theme" value={theme} />
        )}
        <button type="submit" className={BTN} disabled={pending || running}>
          {pending ? "Starting…" : "Generate"}
        </button>
        {source && (
          <span className="w-full text-xs text-mute">
            {sources.length === 1 ? `${source.label} · ` : ""}from the gaps of your run of {source.runDate} (no new search or reading) · Claude: up to $
            {(source.estimates[count] ?? 0).toFixed(2)} · reviewed by the Contrarian like every idea
          </span>
        )}
        {state && !state.ok && <p role="status" className="w-full text-sm text-warn">{state.message}</p>}
      </form>
      {shown && <RunProgress key={shown.id} initial={shown} pollMs={pollMs} onChange={setLatest} />}
    </div>
  );
}
