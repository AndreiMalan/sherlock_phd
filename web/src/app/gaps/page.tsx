import { Suspense } from "react";
import Link from "next/link";
import { io } from "next/cache";
import { GapStatusChip } from "@/components/idea-card";
import { getTheme } from "@/lib/config/themes";
import { UI_DEFAULTS } from "@/lib/config/ui";
import { getDb } from "@/lib/db/client";
import { gapsFor, ideasFor, type StoredGap, type StoredIdea } from "@/lib/ideas/store";
import { getRun, recentRuns, SEARCH_KINDS, runProfiles } from "@/lib/run/store";
import { plural } from "@/lib/text";

const CARD = "rounded-[22px] border border-line bg-card p-6";

type SearchParams = Promise<{ [key: string]: string | string[] | undefined }>;

/** One gap cluster: status, description, evidence by paper, and the surviving ideas that answer it. */
function GapCard({ g, ideas }: { g: StoredGap; ideas: StoredIdea[] }) {
  const c = g.cluster;
  return (
    <article id={`gap-${g.id}`} className="scroll-mt-24 rounded-[22px] border border-line bg-card p-5">
      <div className="flex flex-wrap items-center gap-2">
        <GapStatusChip status={c.status} />
        <h3 className="text-base font-semibold">{c.title}</h3>
      </div>
      <p className="mt-1 text-xs text-mute">
        {c.paperCount} of {c.papersSeen} analysed papers{c.ownGap ? ` · your gap: ${c.ownGap}` : ""}
      </p>
      <p className="mt-2 text-sm">{c.description}</p>
      <p className="mt-1 text-sm text-mute">{c.statusReason}</p>
      <details className="mt-2">
        <summary className="cursor-pointer text-xs text-accent">Evidence ({c.evidence.length})</summary>
        <ul className="mt-2 space-y-1.5 text-sm">
          {c.evidence.map((e, k) => (
            <li key={k}>
              <Link href={`/papers/${e.paperId}`} className="font-medium text-accent">
                {e.paperLabel}
              </Link>
              : {e.point}
              {e.quote && (
                <span className="text-mute">
                  {" "}
                  “{e.quote}”{e.page !== null && <span className="ml-1 text-xs font-semibold text-accent">p. {e.page}</span>}
                </span>
              )}
            </li>
          ))}
        </ul>
      </details>
      {ideas.length > 0 && (
        <p className="mt-2 text-sm">
          <span className="text-mute">Ideas that answer it: </span>
          {ideas.map((i, k) => (
            <span key={i.id}>
              {k > 0 && " · "}
              <Link href={`/ideas/${i.id}`} className="text-accent">
                {i.data.card.title}
              </Link>
            </span>
          ))}
        </p>
      )}
    </article>
  );
}

/** The chosen (or latest finished) run's gaps by theme, with the user's own gaps' status. */
async function Gaps({ searchParams }: { searchParams: SearchParams }) {
  await io();
  const want = (await searchParams).run;
  const db = await getDb();
  const runs = (await recentRuns(db, UI_DEFAULTS.recentRuns, SEARCH_KINDS)).filter((r) => r.status === "done");
  const run = typeof want === "string" ? await getRun(db, want) : (runs[0] ?? null);
  if (!run) {
    return (
      <section className={CARD}>
        <h1 className="text-2xl font-bold tracking-tight">Gaps</h1>
        <p className="mt-2 text-mute">
          No finished run yet. <Link className="text-accent" href="/">Start one on Home</Link>.
        </p>
      </section>
    );
  }
  const [gaps, profiles] = await Promise.all([gapsFor(db, run.id), runProfiles(db, run.id)]);
  const ideas = (await Promise.all(run.themes.map((t) => ideasFor(db, run.id, t)))).flat().filter((i) => i.status === "survived");
  const answering = (g: StoredGap) => ideas.filter((i) => i.data.card.gaps.some((x) => x.gapId === g.id));

  return (
    <div className="space-y-6">
      <section className={CARD}>
        <p className="text-sm text-mute">
          {run.themes.map((t) => getTheme(t).label).join(" + ")} · {run.fromYear}–{run.toYear} · {run.createdAt.toISOString().slice(0, 10)}
        </p>
        <h1 className="text-2xl font-bold tracking-tight">Gaps</h1>
        <p className="mt-1 text-sm text-mute">
          What the analysed papers leave open, grouped across papers. Quotes were checked against each paper&apos;s text.
        </p>
      </section>
      {profiles.map((profile) => {
        const theme = gaps.filter((g) => g.theme === profile.theme);
        return (
          <section key={profile.theme} aria-label={`${getTheme(profile.theme).label} gaps`} className="space-y-3">
            <h2 className="text-sm font-semibold tracking-wider text-mute uppercase">{getTheme(profile.theme).label}</h2>
            {profile.ownGaps.length > 0 && (
              <div className={CARD}>
                <h3 className="text-sm font-semibold">Your own gaps</h3>
                <ul className="mt-2 space-y-1.5 text-sm">
                  {profile.ownGaps.map((own) => {
                    const match = theme.find((g) => g.cluster.ownGap === own.title);
                    return (
                      <li key={own.title} className="flex flex-wrap items-center gap-2">
                        {match ? <GapStatusChip status={match.cluster.status} /> : <span className="rounded-md bg-soft px-2 py-0.5 text-xs text-mute">Not discussed</span>}
                        <span>{own.title}</span>
                      </li>
                    );
                  })}
                </ul>
              </div>
            )}
            {theme.map((g) => (
              <GapCard key={g.id} g={g} ideas={answering(g)} />
            ))}
            {theme.length === 0 && <p className="text-sm text-mute">No gap clusters for this theme in this run (it needs analysed papers).</p>}
            {theme.length > 0 && <p className="text-xs text-mute">{plural(theme.length, "gap cluster")}.</p>}
          </section>
        );
      })}
    </div>
  );
}

/** Gaps tab (spec §7): gap clusters with status and evidence. */
export default function Page({ searchParams }: { searchParams: SearchParams }) {
  return (
    <Suspense fallback={<div className={`${CARD} h-40 animate-pulse`} aria-hidden />}>
      <Gaps searchParams={searchParams} />
    </Suspense>
  );
}
