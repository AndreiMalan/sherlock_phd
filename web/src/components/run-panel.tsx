"use client";
import { useActionState, useEffect, useMemo, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { resumeRunAction, startRunAction, stopRunAction, type StartRunResult } from "@/app/run-actions";
import type { RunEstimate } from "@/lib/run/orchestrator";
import type { RunSnapshot } from "@/lib/run/store";
import { costLine } from "@/lib/run/cost-line";
import { runScopeLabel } from "@/lib/run/scope-label";
import { plural } from "@/lib/text";

const BTN = "rounded-full bg-accent px-6 py-2.5 text-sm font-semibold text-white transition-opacity disabled:opacity-50";
const BTN_GHOST = "rounded-full border border-line px-4 py-2 text-sm font-semibold text-ink transition-opacity disabled:opacity-50";
const SELECT = "rounded-lg border border-line bg-soft px-3 py-1.5 text-sm text-ink";

/** A theme choice on the form: estimate when its profiles exist, otherwise why it can't run. */
export type ThemeChoice = { value: string; label: string; estimate: RunEstimate | null; unavailable?: string };

/** What the step is doing, in the user's words. */
const STEP_LABEL: Record<RunSnapshot["step"], string> = {
  search: "Searching scholarly databases",
  select: "Merging duplicates and checking journals",
  screen: "Screening abstracts against your profile",
  rank: "Ranking",
  fetch: "Getting full texts",
  read: "Reading the top papers",
  synthesize: "Finding gaps across the papers",
  ideate: "Writing ideas and reviewing them",
  radar: "Checking the AI Radar feeds",
  done: "Done",
};

/** Heading of a finished run, by kind. */
const DONE_LABEL: Record<RunSnapshot["kind"], string> = {
  run: "Your ranked papers are ready",
  digest: "Your weekly digest is ready",
  ideas: "Your new ideas are ready",
};

/**
 * Estimate line under the Run button: the upper bound, and (once runs have finished) what a run
 * usually costs, from `typicalRatio` = actual ÷ estimate of the last runs.
 */
function EstimateLine({ estimate, typicalRatio }: { estimate: RunEstimate | null; typicalRatio: number | null }) {
  if (!estimate) return null;
  return (
    <p className="text-sm text-mute">
      Claude: {typicalRatio !== null && (
        <>
          usually about <strong className="text-ink">${(estimate.claudeUsd * typicalRatio).toFixed(2)}</strong> (from your last runs),{" "}
        </>
      )}
      up to <strong className="text-ink">${estimate.claudeUsd.toFixed(2)}</strong> · {plural(estimate.queries, "search query", "search queries")} on
      OpenAlex (~${estimate.openAlexUsd.toFixed(3)} of its free daily $1)
    </p>
  );
}

/** True while a run has a worker on it (or is waiting for its next slice). */
export function isLive(run: Pick<RunSnapshot, "status" | "stale">): boolean {
  return (run.status === "running" || run.status === "queued") && !run.stale;
}

/**
 * Live progress of one run, polled until it finishes, stops or pauses. Key it by run id: `initial`
 * is read once. `onChange` hears every new state, so the form can enable Run again after a stop.
 */
export function RunProgress({ initial, pollMs, onChange }: { initial: RunSnapshot; pollMs: number; onChange?: (run: RunSnapshot) => void }) {
  const [run, setRunState] = useState(initial);
  /** Keep the state and tell the parent. */
  const setRun = (next: RunSnapshot | ((x: RunSnapshot) => RunSnapshot)) =>
    setRunState((x) => {
      const v = typeof next === "function" ? next(x) : next;
      queueMicrotask(() => onChange?.(v));
      return v;
    });
  const [note, setNote] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const router = useRouter();
  const live = isLive(run);

  useEffect(() => {
    if (!live) return;
    const timer = setInterval(async () => {
      const res = await fetch(`/api/runs/${run.id}`, { cache: "no-store" }).catch(() => null);
      if (!res?.ok) return;
      const next = (await res.json()) as RunSnapshot;
      setRun(next);
      if (next.status === "done") router.refresh();
    }, pollMs);
    return () => clearInterval(timer);
    // setRun only wraps the state setter and onChange; re-creating the timer for it is not needed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [live, run.id, pollMs, router]);

  const act = (fn: (id: string) => Promise<{ message: string }>, status?: RunSnapshot["status"]) =>
    startTransition(async () => {
      const r = await fn(run.id);
      setNote(r.message);
      if (status) setRun((x) => ({ ...x, status, stale: false, message: null }));
    });

  const pct = run.progress.total ? Math.round((run.progress.done / run.progress.total) * 100) : 0;
  const s = run.stats;
  return (
    <section aria-label="Run progress" className="rounded-[22px] border border-line bg-card p-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="text-sm text-mute">
            {run.status === "done" ? "Finished" : run.status === "stopped" ? "Stopped" : run.status === "paused" ? "Paused" : run.stale ? "Interrupted" : "Running"}
          </p>
          <h2 className="text-lg font-semibold">
            {run.status !== "done" ? STEP_LABEL[run.step] : DONE_LABEL[run.kind]}
          </h2>
          {run.scope && <p className="text-sm text-mute">{runScopeLabel(run.scope, run.topN, run.kind, run.request)}</p>}
        </div>
        <div className="flex gap-2">
          {live && (
            <button className={BTN_GHOST} disabled={pending} onClick={() => act(stopRunAction)}>
              Stop
            </button>
          )}
          {(run.status === "paused" || run.status === "stopped" || run.stale) && (
            <button className={BTN} disabled={pending} onClick={() => act(resumeRunAction, "running")}>
              Resume
            </button>
          )}
          {run.status === "done" && run.kind !== "ideas" && (
            <Link className={BTN} href={`/papers?run=${run.id}`}>
              See top {run.topN}
            </Link>
          )}
        </div>
      </div>
      {run.status !== "done" && run.progress.total > 0 && (
        <div className="mt-4">
          <div className="h-2 overflow-hidden rounded-full bg-soft" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}>
            <div className="h-full rounded-full bg-accent transition-all" style={{ width: `${pct}%` }} />
          </div>
          <p className="mt-1 text-xs text-mute">
            {run.progress.done} of {run.progress.total} {run.step === "search" ? "searches" : "papers"}
          </p>
        </div>
      )}
      {s.found !== undefined && (
        <p className="mt-3 text-sm text-mute">
          {plural(s.found, "paper")} found · {plural(s.candidates ?? 0, "candidate")} screened
          {s.screenReused ? ` (${s.screenReused} reused from earlier runs)` : ""}
          {s.overLimit ? ` (${s.overLimit} more over the limit)` : ""} ·{" "}
          {Object.values(s.setAside ?? {}).reduce((a, b) => a + b, 0)} set aside
          {s.failedQueries ? ` · ${plural(s.failedQueries, "search")} failed` : ""}
        </p>
      )}
      {(s.radarAdded !== undefined || s.radarProblem) && (
        <p className="mt-1 text-sm text-mute">
          AI Radar: {s.radarProblem ? `not updated (${s.radarProblem})` : `${plural(s.radarAdded ?? 0, "new item")}`}
          {s.radarWaiting ? ` · ${s.radarWaiting} more next time` : ""}
          {s.radarFeedsDown?.length ? ` · unavailable: ${s.radarFeedsDown.join(", ")}` : ""}
        </p>
      )}
      {run.kind === "ideas" && run.status === "done" && (
        <p className="mt-3 text-sm text-mute">
          {plural(s.ideasSurvived ?? 0, "idea")} survived the Contrarian · {s.ideasRejected ?? 0} rejected
          {s.ideaProblems?.length ? ` · ${s.ideaProblems.join("; ")}` : ""}
        </p>
      )}
      {run.kind !== "ideas" && (s.ideaProblems?.length || s.ideaNotes?.length) ? (
        <p className="mt-1 text-sm text-mute">Ideas: {[...(s.ideaProblems ?? []), ...(s.ideaNotes ?? [])].join("; ")}</p>
      ) : null}
      {run.kind === "ideas" && s.ideaNotes?.length ? <p className="mt-1 text-sm text-mute">{s.ideaNotes.join("; ")}</p> : null}
      {costLine(run.costs) && <p className="mt-1 text-xs text-mute">{costLine(run.costs)}</p>}
      {run.message && <p className="mt-3 text-sm text-warn" role="status">{run.message}</p>}
      {note && !run.message && <p className="mt-2 text-xs text-mute" role="status">{note}</p>}
    </section>
  );
}

/** The Home run form (theme, years, N, focus, estimate, Run) and, once started, its progress. */
export function RunPanel({
  choices, years, defaultFrom, nOptions, defaultN, active, pollMs, typicalRatio = null,
}: {
  choices: ThemeChoice[];
  years: number[];
  defaultFrom: number;
  nOptions: readonly number[];
  defaultN: number;
  active: RunSnapshot | null;
  pollMs: number;
  /** Actual ÷ estimate of the last finished runs (null before the first). */
  typicalRatio?: number | null;
}) {
  const [state, action, pending] = useActionState<StartRunResult | null, FormData>(startRunAction, null);
  const firstOk = choices.find((c) => !c.unavailable)?.value ?? choices[0]?.value;
  const [theme, setTheme] = useState(firstOk);
  const choice = choices.find((c) => c.value === theme);
  const startedId = state?.runId;
  // A placeholder until the first poll; memoized so the progress view isn't reset on every render.
  const started = useMemo<RunSnapshot | null>(
    () => (startedId ? { id: startedId, status: "queued", step: "search", progress: { done: 0, total: 0 }, message: null, stats: {}, topN: defaultN, kind: "run", stale: false } : null),
    [startedId, defaultN],
  );
  const shown = active && (!started || active.id === started.id) ? active : started;
  // The shown run's latest state as polled (a stopped or paused run no longer blocks a new one).
  const [latest, setLatest] = useState<RunSnapshot | null>(null);
  const current = latest && latest.id === shown?.id ? latest : shown;
  const running = current !== null && isLive(current);

  return (
    <div className="space-y-6">
      <form action={action} className="rounded-[22px] border border-line bg-card p-8">
        <p className="text-mute">New run</p>
        <h1 className="text-3xl font-bold tracking-tight">What should Sherlock investigate?</h1>
        <fieldset className="mt-5">
          <legend className="sr-only">Theme</legend>
          <div className="inline-flex flex-wrap rounded-full bg-soft p-1">
            {choices.map((c) => (
              <label key={c.value} title={c.unavailable} className={`cursor-pointer rounded-full px-4 py-1.5 text-sm font-medium ${theme === c.value ? "bg-card text-ink shadow-sm" : "text-mute"} ${c.unavailable ? "opacity-50" : ""}`}>
                <input type="radio" name="theme" value={c.value} className="sr-only" checked={theme === c.value} disabled={Boolean(c.unavailable)} onChange={() => setTheme(c.value)} />
                {c.label}
              </label>
            ))}
          </div>
        </fieldset>
        <div className="mt-4 flex flex-wrap items-center gap-3 text-sm">
          <label className="flex items-center gap-2">
            From
            <select name="fromYear" defaultValue={defaultFrom} className={SELECT}>
              {years.map((y) => <option key={y} value={y}>{y}</option>)}
            </select>
          </label>
          <label className="flex items-center gap-2">
            to
            <select name="toYear" defaultValue={years[years.length - 1]} className={SELECT}>
              {years.map((y) => <option key={y} value={y}>{y}</option>)}
            </select>
          </label>
          <label className="flex items-center gap-2">
            Top
            <select name="topN" defaultValue={defaultN} className={SELECT}>
              {nOptions.map((n) => <option key={n} value={n}>{n}</option>)}
            </select>
          </label>
        </div>
        <input
          name="focus"
          aria-label="Optional focus"
          placeholder='Optional focus, e.g. "economic outcomes from satellite imagery"'
          maxLength={200}
          className="mt-4 w-full rounded-lg border border-line bg-soft px-3 py-2 text-sm text-ink"
        />
        <div className="mt-5 flex flex-wrap items-center gap-4">
          <button className={BTN} disabled={pending || Boolean(running) || !choice || Boolean(choice.unavailable)}>
            {pending ? "Starting…" : "Run"}
          </button>
          {choice?.unavailable ? <p className="text-sm text-warn">{choice.unavailable}</p> : <EstimateLine estimate={choice?.estimate ?? null} typicalRatio={typicalRatio} />}
        </div>
        {running && <p className="mt-2 text-sm text-mute">A run is in progress below.</p>}
        {state && !state.ok && <p className="mt-3 text-sm text-bad" role="status">{state.message}</p>}
      </form>
      {shown && <RunProgress key={shown.id} initial={shown} pollMs={pollMs} onChange={setLatest} />}
    </div>
  );
}
