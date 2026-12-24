import { Suspense } from "react";
import Link from "next/link";
import { connection } from "next/server";
import { io } from "next/cache";
import { getDb } from "@/lib/db/client";
import { budgetSummary } from "@/lib/budget/budget";
import { loadEnv } from "@/lib/config/env";
import { RUN_DEFAULTS } from "@/lib/config/models";
import { RUN_LIMITS } from "@/lib/config/run";
import { THEMES, THEME_IDS, type ThemeId } from "@/lib/config/themes";
import { UI_DEFAULTS } from "@/lib/config/ui";
import { digestInput, estimateRun, RunInputError } from "@/lib/run/orchestrator";
import { whatsNew } from "@/lib/radar/whats-new";
import { plural } from "@/lib/text";
import { recentRuns, SEARCH_KINDS, toSnapshot } from "@/lib/run/store";
import { activeSources } from "@/lib/sources/registry";
import { getKeyStatuses, requiredKeysReady } from "@/lib/settings/key-status";
import { BudgetMeter } from "@/components/budget-meter";
import { DigestButton } from "@/components/radar-buttons";
import { RunPanel, type ThemeChoice } from "@/components/run-panel";
import { spendRatio } from "@/lib/guide/costs";

const CARD = "rounded-[22px] border border-line bg-card";

/** Setup hint: points to Settings until required keys exist. */
async function SetupStatus() {
  await connection();
  const ready = requiredKeysReady(getKeyStatuses(loadEnv()));
  if (ready) return null;
  return (
    <p className="text-sm text-warn">
      First,{" "}
      <Link className="text-accent" href="/settings">
        add your API keys
      </Link>
      .
    </p>
  );
}

/** Month-to-date budget card. */
async function BudgetCard() {
  await connection();
  const summary = await budgetSummary(await getDb());
  return (
    <section className={`${CARD} p-6`}>
      <BudgetMeter summary={summary} />
    </section>
  );
}

/** The run form with per-theme estimates, and the latest unfinished run's progress. */
async function Runs() {
  await io();
  const db = await getDb();
  const sourceCount = activeSources(loadEnv()).sources.length;
  const now = new Date();
  const year = now.getFullYear();
  const options: { value: string; label: string; themes: ThemeId[] }[] = [
    ...THEMES.map((t) => ({ value: t.id, label: t.label, themes: [t.id] })),
    { value: "both", label: "Both", themes: [...THEME_IDS] },
  ];
  const choices: ThemeChoice[] = [];
  for (const o of options) {
    try {
      const estimate = await estimateRun(db, { themes: o.themes, fromYear: year - RUN_LIMITS.defaultYears + 1, toYear: year, topN: RUN_DEFAULTS.papersPerRun }, sourceCount);
      choices.push({ value: o.value, label: o.label, estimate });
    } catch (e) {
      choices.push({ value: o.value, label: o.label, estimate: null, unavailable: e instanceof RunInputError ? e.message : "Unavailable." });
    }
  }
  const [latest] = await recentRuns(db, 1, SEARCH_KINDS);
  const active = latest && latest.status !== "done" ? toSnapshot(latest, now) : null;
  const years = Array.from({ length: UI_DEFAULTS.selectableYears }, (_, i) => year - UI_DEFAULTS.selectableYears + 1 + i);
  return (
    <RunPanel
      choices={choices}
      years={years}
      defaultFrom={year - RUN_LIMITS.defaultYears + 1}
      nOptions={RUN_DEFAULTS.papersPerRunOptions}
      defaultN={RUN_DEFAULTS.papersPerRun}
      active={active}
      pollMs={UI_DEFAULTS.pollMs}
      typicalRatio={await spendRatio(db, "run", UI_DEFAULTS.typicalFromRuns)}
    />
  );
}

/**
 * "What's new" (Requirement 6): new papers, Radar items and ideas since the last digest, and,
 * when a digest is due, the button to start one with its estimate (never started automatically).
 */
async function WhatsNewCard() {
  await io();
  const db = await getDb();
  const now = new Date();
  const w = await whatsNew(db, now);
  let estimateUsd: number | null = null;
  try {
    estimateUsd = (await estimateRun(db, await digestInput(db, now), activeSources(loadEnv()).sources.length)).claudeUsd;
  } catch (e) {
    if (!(e instanceof RunInputError)) throw e;
  }
  return (
    <section aria-label="What's new" className={`${CARD} p-6`}>
      <h2 className="text-lg font-semibold">What&apos;s new</h2>
      <p className="mt-1 text-sm text-mute">
        {w.lastDigest ? `Since your last digest (${w.lastDigest.toISOString().slice(0, 10)})` : "In the last week"}:{" "}
        <Link className="text-accent" href="/papers">{plural(w.papers, "new top paper")}</Link> ·{" "}
        <Link className="text-accent" href="/radar">{plural(w.radarItems, "Radar item")}</Link> ·{" "}
        <Link className="text-accent" href="/ideas">{plural(w.ideas, "new idea")}</Link>
      </p>
      {estimateUsd !== null && (
        <div className="mt-4">
          {w.due && (
            <p className="mb-2 text-sm text-mute">
              A weekly digest searches your themes for papers published since the last one, reads the top 5 and checks the AI Radar. It
              skips gaps and ideas.
            </p>
          )}
          <DigestButton estimateUsd={estimateUsd} pollMs={UI_DEFAULTS.pollMs} due={w.due} />
        </div>
      )}
    </section>
  );
}

/** Home: start a run and follow its progress; what's new; budget at a glance. */
export default function Home() {
  return (
    <div className="space-y-6">
      <Suspense fallback={null}>
        <SetupStatus />
      </Suspense>
      <Suspense fallback={<div className={`${CARD} h-72 animate-pulse`} aria-hidden />}>
        <Runs />
      </Suspense>
      <Suspense fallback={<div className={`${CARD} h-28 animate-pulse`} aria-hidden />}>
        <WhatsNewCard />
      </Suspense>
      <Suspense fallback={<div className={`${CARD} h-28 animate-pulse`} aria-hidden />}>
        <BudgetCard />
      </Suspense>
    </div>
  );
}
