import { Suspense } from "react";
import Link from "next/link";
import { io } from "next/cache";
import { IdeaSummaryCard } from "@/components/idea-card";
import { MoreIdeasForm, type MoreIdeasSource } from "@/components/more-ideas";
import { IDEA_LEVELS, MORE_IDEAS } from "@/lib/config/run";
import { THEME_IDS, getTheme } from "@/lib/config/themes";
import type { Db } from "@/lib/db/client";
import { estimateMoreIdeasUsd, ideaRefLabels } from "@/lib/ideas/steps";
import { latestRunWithGaps } from "@/lib/run/orchestrator";
import { recentRuns, toSnapshot, type RunSnapshot } from "@/lib/run/store";
import { UI_DEFAULTS } from "@/lib/config/ui";
import { getDb } from "@/lib/db/client";
import { listIdeas } from "@/lib/ideas/store";
import { plural } from "@/lib/text";

const CARD = "rounded-[22px] border border-line bg-card p-6";
const PILL = "rounded-full px-3 py-1 text-sm";

type SearchParams = Promise<{ [key: string]: string | string[] | undefined }>;

/** Themes "Generate more ideas" can write for (their newest run with gaps), with the estimate per count. */
async function moreIdeasSources(db: Db): Promise<MoreIdeasSource[]> {
  const out: MoreIdeasSource[] = [];
  for (const theme of THEME_IDS) {
    const run = await latestRunWithGaps(db, theme);
    if (!run) continue;
    const estimates = Object.fromEntries(MORE_IDEAS.countOptions.map((n) => [n, estimateMoreIdeasUsd(n, run.topN)]));
    out.push({ theme, label: getTheme(theme).label, runDate: run.createdAt.toISOString().slice(0, 10), topN: run.topN, estimates });
  }
  return out;
}

/** The newest ideas run when it has not finished (its progress is shown again after a reload). */
async function activeIdeasRun(db: Db): Promise<RunSnapshot | null> {
  const [run] = await recentRuns(db, 1, ["ideas"]);
  return run && run.status !== "done" ? toSnapshot(run) : null;
}

/** Survived ideas by score, or (`?status=rejected`) the rejected ones with the reason. */
async function IdeaList({ searchParams }: { searchParams: SearchParams }) {
  await io();
  const params = await searchParams;
  const rejected = params.status === "rejected";
  const level = IDEA_LEVELS.find((l) => l.key === params.level);
  const db = await getDb();
  const [list, sources, active] = await Promise.all([
    listIdeas(db, rejected ? "rejected" : "survived", UI_DEFAULTS.ideasListed, level?.code),
    moreIdeasSources(db),
    activeIdeasRun(db),
  ]);
  const refs = await ideaRefLabels(db, list);
  /** Link keeping the other filter. */
  const href = (status: string | null, lvl: string | null) => {
    const q = new URLSearchParams();
    if (status) q.set("status", status);
    if (lvl) q.set("level", lvl);
    return q.size ? `/ideas?${q}` : "/ideas";
  };
  const statusKey = rejected ? "rejected" : null;
  const pill = (label: string, href: string, on: boolean) => (
    <Link href={href} aria-current={on ? "true" : undefined} className={`${PILL} ${on ? "bg-card font-semibold text-ink shadow-sm" : "text-mute"}`}>
      {label}
    </Link>
  );
  return (
    <div className="space-y-6">
      <section className={CARD}>
        <h1 className="text-2xl font-bold tracking-tight">Ideas</h1>
        <p className="mt-1 text-sm text-mute">
          Article ideas from your runs&apos; gaps. Only ideas that survived the contrarian review are shown; the rejected ones keep the reason.
        </p>
        <nav aria-label="Idea status" className="mt-4 inline-flex rounded-full bg-soft p-1">
          {pill("Survived", href(null, level?.key ?? null), !rejected)}
          {pill("Rejected", href("rejected", level?.key ?? null), rejected)}
        </nav>
        <nav aria-label="Idea difficulty" className="mt-3 ml-0 inline-flex flex-wrap rounded-full bg-soft p-1 sm:ml-3">
          {pill("All levels", href(statusKey, null), !level)}
          {IDEA_LEVELS.map((l) => (
            <span key={l.key} title={`≈ ${l.months} months · ${l.aim}`}>
              {pill(l.label, href(statusKey, l.key), level?.key === l.key)}
            </span>
          ))}
        </nav>
        {level && <p className="mt-2 text-xs text-mute">{level.label}: ≈ {level.months} months, aimed at {level.aim}.</p>}
        <MoreIdeasForm sources={sources} active={active} pollMs={UI_DEFAULTS.pollMs} defaultEffort={level?.code} />
      </section>
      <section aria-label={rejected ? "Rejected ideas" : "Ideas"} className="space-y-3">
        {list.map((idea) => (
          <IdeaSummaryCard key={idea.id} idea={idea} meta={idea.runDate.toISOString().slice(0, 10)} refs={refs.get(idea.id)} />
        ))}
        {list.length === 0 && (
          <p className={`${CARD} text-sm text-mute`}>
            {rejected ? "No rejected ideas" : "No idea has survived yet"}{level ? ` at the ${level.label.toLowerCase()} level` : ""}.{" "}
            {!rejected && (
              <>
                Each run writes ideas after reading its top papers; <Link className="text-accent" href="/">start one on Home</Link>.
              </>
            )}
          </p>
        )}
        {list.length > 0 && <p className="text-xs text-mute">{plural(list.length, rejected ? "rejected idea" : "idea")}, best score first.</p>}
      </section>
    </div>
  );
}

/** Ideas tab (spec §7): Idea Cards sorted by score, with Rejected and difficulty (Easy / Medium / Hard) filters. */
export default function Page({ searchParams }: { searchParams: SearchParams }) {
  return (
    <Suspense fallback={<div className={`${CARD} h-40 animate-pulse`} aria-hidden />}>
      <IdeaList searchParams={searchParams} />
    </Suspense>
  );
}
