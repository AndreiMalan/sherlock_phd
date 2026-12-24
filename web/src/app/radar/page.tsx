import { Suspense } from "react";
import Link from "next/link";
import { io } from "next/cache";
import { RadarRefreshButton } from "@/components/radar-buttons";
import { RADAR, type RadarKind } from "@/lib/config/radar";
import { getTheme } from "@/lib/config/themes";
import { getDb } from "@/lib/db/client";
import { estimateRadarUsd } from "@/lib/radar/agent";
import { sourceName } from "@/lib/radar/refresh";
import { listRadar, type RadarEntry } from "@/lib/radar/store";
import { plural } from "@/lib/text";

const CARD = "rounded-[22px] border border-line bg-card p-6";
const PILL = "rounded-full px-3 py-1 text-sm";

type SearchParams = Promise<{ [key: string]: string | string[] | undefined }>;

/** Filters on the Radar tab: all items, labs and specifications, or preprints. */
const FILTERS: { key: string; label: string; kinds: RadarKind[] | undefined }[] = [
  { key: "all", label: "All", kinds: undefined },
  { key: "labs", label: "Labs & specs", kinds: ["lab", "spec"] },
  { key: "preprints", label: "Preprints", kinds: ["preprint"] },
];

/** Label per source kind. */
const KIND_LABEL: Record<RadarKind, string> = { spec: "Specification", lab: "Lab", preprint: "Preprint" };

/** One Radar item: score, title (opens the source), summary, why it matters, linked gaps. */
function RadarCard({ e }: { e: RadarEntry }) {
  const a = e.analysis;
  const date = (e.publishedAt ?? e.firstSeenAt).toISOString().slice(0, 10);
  return (
    <article className="rounded-[22px] border border-line bg-card p-5">
      <div className="flex items-start justify-between gap-4">
        <div>
          <p className="text-xs text-mute">
            {KIND_LABEL[e.kind]} · {sourceName(e.source)} · {e.publishedAt ? date : `seen ${date}`}
            {a.theme ? ` · ${getTheme(a.theme).label}` : ""}
          </p>
          <h2 className="mt-1 text-base font-semibold">
            <a href={e.url} target="_blank" rel="noopener noreferrer" className="hover:text-accent">
              {e.title}
            </a>
          </h2>
        </div>
        <p
          className="shrink-0 text-right text-2xl font-bold tabular-nums"
          title={`Relevance ${e.score.relevance} + recency ${e.score.recency} + source ${e.score.authority}`}
        >
          {Math.round(e.score.total)}
          <span className="block text-xs font-normal text-mute">score</span>
        </p>
      </div>
      <p className="mt-2 text-sm">{a.summary}</p>
      <p className="mt-1 text-sm text-mute">
        <strong className="font-semibold text-ink">Why it matters: </strong>
        {a.whyItMatters}
      </p>
      {a.gaps.length > 0 && (
        <p className="mt-2 flex flex-wrap gap-2 text-xs">
          {a.gaps.map((g) => (
            <Link key={g.gapId} href={`/gaps#gap-${g.gapId}`} className="rounded-full bg-soft px-2.5 py-1 text-accent">
              Gap: {g.title}
            </Link>
          ))}
        </p>
      )}
    </article>
  );
}

/** The Radar feed, best score first, filtered by kind. */
async function RadarList({ searchParams }: { searchParams: SearchParams }) {
  await io();
  const want = (await searchParams).kind;
  const filter = FILTERS.find((f) => f.key === want) ?? FILTERS[0];
  const list = await listRadar(await getDb(), { kinds: filter.kinds });
  return (
    <div className="space-y-6">
      <section className={CARD}>
        <h1 className="text-2xl font-bold tracking-tight">AI Radar</h1>
        <p className="mt-1 text-sm text-mute">
          News from AI labs, protocol specifications and new preprints from the last {RADAR.windowDays} days, judged against your
          research. Kept apart from your ranked papers. Every run also checks the feeds at the end.
        </p>
        <div className="mt-4">
          <RadarRefreshButton estimateUsd={estimateRadarUsd()} />
        </div>
        <nav aria-label="Radar filter" className="mt-4 inline-flex rounded-full bg-soft p-1">
          {FILTERS.map((f) => (
            <Link
              key={f.key}
              href={f.key === "all" ? "/radar" : `/radar?kind=${f.key}`}
              aria-current={f === filter ? "true" : undefined}
              className={`${PILL} ${f === filter ? "bg-card font-semibold text-ink shadow-sm" : "text-mute"}`}
            >
              {f.label}
            </Link>
          ))}
        </nav>
      </section>
      <section aria-label="Radar items" className="space-y-3">
        {list.map((e) => (
          <RadarCard key={e.id} e={e} />
        ))}
        {list.length === 0 && <p className={`${CARD} text-sm text-mute`}>Nothing on the Radar yet. Press Refresh to check the feeds.</p>}
        {list.length > 0 && <p className="text-xs text-mute">{plural(list.length, "item")}, best score first.</p>}
      </section>
    </div>
  );
}

/** AI Radar tab (spec §7, §6.4). */
export default function Page({ searchParams }: { searchParams: SearchParams }) {
  return (
    <Suspense fallback={<div className={`${CARD} h-40 animate-pulse`} aria-hidden />}>
      <RadarList searchParams={searchParams} />
    </Suspense>
  );
}
