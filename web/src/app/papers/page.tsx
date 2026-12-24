import { Suspense } from "react";
import Link from "next/link";
import { io } from "next/cache";
import { getTheme, type ThemeId } from "@/lib/config/themes";
import { UI_DEFAULTS } from "@/lib/config/ui";
import { getDb } from "@/lib/db/client";
import { paperKey, votesFor, type Vote } from "@/lib/feedback/store";
import { getRun, recentRuns, SEARCH_KINDS, runPaperList, type RankedPaper, type RunView } from "@/lib/run/store";
import { plural } from "@/lib/text";
import { PaperCard } from "@/components/paper-card";
import { SaveButton } from "@/components/save-button";
import { savedPaperIds } from "@/lib/library/store";
import { fulltextSources, type FulltextSource } from "@/lib/fulltext/store";
import { analysisInfo } from "@/lib/reader/store";
import type { ReadingStatus } from "@/components/paper-card";

const CARD = "rounded-[22px] border border-line bg-card p-6";
const PILL = "rounded-full px-3 py-1 text-sm";

type SearchParams = Promise<{ [key: string]: string | string[] | undefined }>;
/** Papers tab filters, from the URL. */
type Filters = { run?: string; quartile?: "q1" | "q2"; oa?: boolean; ft?: boolean };

/** Read the filters from `?run=&quartile=q1|q2&oa=1&ft=1` (open access and full text are exclusive). */
function readFilters(sp: Awaited<SearchParams>): Filters {
  const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);
  const quartile = one(sp.quartile);
  const ft = one(sp.ft) === "1";
  return { run: one(sp.run), quartile: quartile === "q1" || quartile === "q2" ? quartile : undefined, oa: !ft && one(sp.oa) === "1", ft };
}

/** URL for these filters. */
function href(f: Filters): string {
  const q = new URLSearchParams();
  if (f.run) q.set("run", f.run);
  if (f.quartile) q.set("quartile", f.quartile);
  if (f.oa) q.set("oa", "1");
  if (f.ft) q.set("ft", "1");
  const s = q.toString();
  return s ? `/papers?${s}` : "/papers";
}

/** Does a paper pass the quartile / open-access / full-text filters? */
function passes(p: RankedPaper, f: Filters, fulltext: Map<number, FulltextSource>): boolean {
  const q = p.journal?.bestAisQuartile;
  if (f.quartile === "q1" && q !== "Q1") return false;
  if (f.quartile === "q2" && q !== "Q1" && q !== "Q2") return false;
  if (f.oa && !p.paper.isOa) return false;
  if (f.ft && !fulltext.has(p.paperId)) return false;
  return true;
}

/** Filter pills (plain links, so they work without JavaScript). */
function FilterBar({ f }: { f: Filters }) {
  const pill = (label: string, next: Filters, on: boolean) => (
    <Link key={label} href={href(next)} aria-current={on ? "true" : undefined} className={`${PILL} ${on ? "bg-card font-semibold text-ink shadow-sm" : "text-mute"}`}>
      {label}
    </Link>
  );
  return (
    <div className="flex flex-wrap gap-3">
      <nav aria-label="Journal quartile" className="inline-flex rounded-full bg-soft p-1">
        {pill("All journals", { ...f, quartile: undefined }, !f.quartile)}
        {pill("Q1", { ...f, quartile: "q1" }, f.quartile === "q1")}
        {pill("Q1–Q2", { ...f, quartile: "q2" }, f.quartile === "q2")}
      </nav>
      <nav aria-label="Access" className="inline-flex rounded-full bg-soft p-1">
        {pill("Any access", { ...f, oa: false, ft: false }, !f.oa && !f.ft)}
        {pill("Open access", { ...f, oa: true, ft: false }, Boolean(f.oa))}
        {pill("Full text", { ...f, oa: false, ft: true }, Boolean(f.ft))}
      </nav>
    </div>
  );
}

/** Links to recent finished runs. */
function RunPicker({ runs, current, f }: { runs: RunView[]; current: string; f: Filters }) {
  if (runs.length < 2) return null;
  return (
    <details className="text-sm">
      <summary className="cursor-pointer text-accent">Earlier runs</summary>
      <ul className="mt-2 space-y-1">
        {runs.map((r) => (
          <li key={r.id}>
            <Link href={href({ ...f, run: r.id })} className={r.id === current ? "font-semibold" : "text-mute hover:text-ink"}>
              {r.createdAt.toISOString().slice(0, 10)} · {r.themes.map((t) => getTheme(t).label).join(" + ")} · {r.fromYear}–{r.toYear}
              {r.focus ? ` · “${r.focus}”` : ""}
            </Link>
          </li>
        ))}
      </ul>
    </details>
  );
}

/** The user's votes for the run's themes, keyed by paper key. */
async function loadVotes(themes: ThemeId[]): Promise<Map<string, Vote>> {
  const db = await getDb();
  const out = new Map<string, Vote>();
  for (const t of themes) for (const [k, v] of await votesFor(db, t)) out.set(`${t}|${k}`, v);
  return out;
}

/** The ranked list for the chosen (or latest finished) run. */
async function Results({ searchParams }: { searchParams: SearchParams }) {
  await io();
  const f = readFilters(await searchParams);
  const db = await getDb();
  const runs = (await recentRuns(db, UI_DEFAULTS.recentRuns, SEARCH_KINDS)).filter((r) => r.status === "done");
  const run = f.run ? await getRun(db, f.run) : (runs[0] ?? null);
  if (!run) {
    return (
      <section className={CARD}>
        <h1 className="text-2xl font-bold tracking-tight">Papers</h1>
        <p className="mt-2 text-mute">
          No finished run yet. <Link className="text-accent" href="/">Start one on Home</Link>.
        </p>
      </section>
    );
  }
  const [ranked, setAside, votes, saved] = await Promise.all([
    runPaperList(db, run.id), runPaperList(db, run.id, { setAside: true }), loadVotes(run.themes), savedPaperIds(db),
  ]);
  const ids = ranked.map((p) => p.paperId);
  const [fulltext, analysed] = await Promise.all([fulltextSources(db, ids), analysisInfo(db, ids)]);
  const reading = (p: RankedPaper): ReadingStatus => ({ fulltext: fulltext.get(p.paperId) ?? null, basis: analysed.get(p.paperId)?.basis ?? null });
  const save = (p: RankedPaper) => <SaveButton paperId={p.paperId} runId={run.id} saved={saved.has(p.paperId)} />;
  const shown = ranked.filter((p) => passes(p, f, fulltext));
  const top = shown.filter((p) => p.rank !== null && p.rank <= run.topN);
  const more = shown.filter((p) => p.rank === null || p.rank > run.topN).slice(0, UI_DEFAULTS.moreCandidates);
  const voteOf = (p: RankedPaper) => votes.get(`${p.theme}|${paperKey(p.paper)}`) ?? 0;
  const byReason = new Map<string, RankedPaper[]>();
  for (const p of setAside) byReason.set(p.setAsideReason!, [...(byReason.get(p.setAsideReason!) ?? []), p]);

  return (
    <div className="space-y-6">
      <section className={CARD}>
        <p className="text-sm text-mute">
          {run.themes.map((t) => getTheme(t).label).join(" + ")} · {run.fromYear}–{run.toYear}
          {run.focus ? ` · focus “${run.focus}”` : ""} · {run.createdAt.toISOString().slice(0, 10)}
        </p>
        <h1 className="text-2xl font-bold tracking-tight">Top {run.topN} papers</h1>
        <p className="mt-1 text-sm text-mute">
          Ranked from {plural(ranked.length, "screened candidate")} out of {plural(run.stats.found ?? 0, "paper")} found.
          {run.status !== "done" ? " This run has not finished; scores may be missing." : ""}
          {run.stats.unrated ? ` ${plural(run.stats.unrated, "paper")} could not be rated.` : ""}
        </p>
        <div className="mt-4 flex flex-wrap items-start justify-between gap-3">
          <FilterBar f={f} />
          <RunPicker runs={runs} current={run.id} f={f} />
        </div>
      </section>

      <section aria-label="Top papers" className="space-y-3">
        {top.map((p) => (
          <PaperCard key={p.paperId} p={p} vote={voteOf(p)} actions={save(p)} reading={reading(p)} runId={run.id} />
        ))}
        {top.length === 0 && <p className="text-sm text-mute">No top paper matches these filters.</p>}
      </section>

      {more.length > 0 && (
        <details className={CARD}>
          <summary className="cursor-pointer font-semibold">More candidates ({more.length})</summary>
          <div className="mt-4 space-y-3">
            {more.map((p) => (
              <PaperCard key={p.paperId} p={p} vote={voteOf(p)} actions={save(p)} reading={reading(p)} runId={run.id} />
            ))}
          </div>
        </details>
      )}

      {setAside.length > 0 && (
        <details className={CARD}>
          <summary className="cursor-pointer font-semibold">Set aside ({setAside.length})</summary>
          <div className="mt-3 space-y-4 text-sm">
            {[...byReason].map(([reason, list]) => (
              <div key={reason}>
                <h3 className="font-semibold capitalize">
                  {reason} ({list.length})
                </h3>
                <ul className="mt-1 list-disc space-y-0.5 pl-5 text-mute">
                  {list.slice(0, UI_DEFAULTS.moreCandidates).map((p) => (
                    <li key={p.paperId}>
                      {p.paper.title} {p.paper.year ? `(${p.paper.year})` : ""}
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        </details>
      )}
    </div>
  );
}

/** Papers tab: the latest run's ranked papers with filters, feedback and the papers set aside. */
export default function Page({ searchParams }: { searchParams: SearchParams }) {
  return (
    <Suspense fallback={<div className={`${CARD} h-40 animate-pulse`} aria-hidden />}>
      <Results searchParams={searchParams} />
    </Suspense>
  );
}
