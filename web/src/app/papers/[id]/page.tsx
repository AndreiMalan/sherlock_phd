import { Suspense } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { io } from "next/cache";
import { AnalysisView } from "@/components/analysis-view";
import { Breakdown, JournalChips, ReadingChip, ScoreRing } from "@/components/paper-card";
import { SaveButton } from "@/components/save-button";
import { VoteButtons } from "@/components/vote-buttons";
import { loadEnv } from "@/lib/config/env";
import { getTheme } from "@/lib/config/themes";
import { UI_DEFAULTS } from "@/lib/config/ui";
import { getDb } from "@/lib/db/client";
import { paperKey, votesFor } from "@/lib/feedback/store";
import { libraryLink } from "@/lib/fulltext/links";
import { fulltextFile } from "@/lib/fulltext/store";
import { toBibtex } from "@/lib/library/bibtex";
import { savedPaperIds } from "@/lib/library/store";
import { getAnalysis } from "@/lib/reader/store";
import { latestRanking, paperById, type RankedPaper } from "@/lib/run/store";

const CARD = "rounded-[22px] border border-line bg-card p-6";
const BTN = "block rounded-xl border border-line px-3 py-2 text-center text-sm font-medium hover:bg-soft";

type Params = Promise<{ id: string }>;
type SearchParams = Promise<{ [key: string]: string | string[] | undefined }>;

/** The paper, its ranking, analysis, PDF and library state; 404 for an unknown id. */
async function Detail({ params, searchParams }: { params: Params; searchParams: SearchParams }) {
  await io();
  const paperId = Number((await params).id);
  const run = (await searchParams).run;
  if (!Number.isInteger(paperId) || paperId <= 0) notFound();
  const db = await getDb();
  const paper = await paperById(db, paperId);
  if (!paper) notFound();
  const [ranking, stored, file, saved] = await Promise.all([
    latestRanking(db, paperId, typeof run === "string" ? run : undefined),
    getAnalysis(db, paperId),
    fulltextFile(db, paperId),
    savedPaperIds(db),
  ]);
  const vote = ranking ? ((await votesFor(db, ranking.theme)).get(paperKey(paper)) ?? 0) : 0;
  const library = libraryLink(paper.doi, loadEnv().LIBRARY_PROXY_PREFIX);
  const pdf = file ? `/api/papers/${paperId}/pdf` : paper.oaUrl;
  // The chips need a RankedPaper; without a ranking, show the paper's own metadata only.
  const chipsFor: RankedPaper = ranking ?? {
    paperId, paper, theme: "urbanism", rank: null, total: null, score: null, relevance: null, reason: null, journal: null, setAsideReason: null, note: null,
  };

  return (
    <div className="grid gap-8 lg:grid-cols-[1fr_300px]">
      <article className={CARD}>
        <p className="text-xs text-mute">
          {ranking?.rank ? `#${ranking.rank} of the top ${ranking.topN} · ${getTheme(ranking.theme).label} · ` : ""}
          {paper.year ?? ""} {paper.venue ? `· ${paper.venue}` : ""} · {paper.citedBy} citations
        </p>
        <h1 className="mt-1 text-[23px] leading-tight font-bold tracking-tight">{paper.title}</h1>
        {paper.authors.length > 0 && <p className="mt-1 text-sm text-mute">{paper.authors.join(", ")}</p>}
        <div className="mt-3 flex flex-wrap items-center gap-1">
          <JournalChips p={chipsFor} />
          <ReadingChip status={{ fulltext: file?.source ?? null, basis: stored?.basis ?? null }} />
        </div>
        {ranking?.note && <p className="mt-3 text-sm text-warn">{ranking.note}</p>}
        <div className="mt-6">
          {stored ? (
            <AnalysisView a={stored.analysis} />
          ) : (
            <div className="rounded-2xl bg-soft px-4 py-3 text-sm">
              <p>Not analysed yet. Sherlock reads the top papers of each run.</p>
              {paper.abstract && <p className="mt-2 text-mute">{paper.abstract}</p>}
            </div>
          )}
        </div>
      </article>

      <aside className="space-y-4">
        {ranking?.score && ranking.total !== null && (
          <section aria-label="Score" className={CARD}>
            <div className="flex items-center gap-3">
              <ScoreRing total={ranking.total} />
              <p className="text-sm text-mute">Score out of 100</p>
            </div>
            <div className="mt-4">
              <Breakdown score={ranking.score} />
            </div>
            {ranking.reason && <p className="mt-3 text-xs text-mute">Why: {ranking.reason}</p>}
          </section>
        )}
        <section aria-label="Actions" className={`${CARD} space-y-2`}>
          <div className="flex flex-wrap items-center gap-2">
            <SaveButton paperId={paperId} runId={ranking?.runId ?? null} saved={saved.has(paperId)} />
            {ranking && <VoteButtons theme={ranking.theme} paperId={paperId} vote={vote} />}
          </div>
          {pdf && (
            <a href={pdf} target="_blank" rel="noreferrer" className={BTN}>
              Open PDF{file ? (file.source === "folder" ? " (your copy)" : " (open access)") : ""}
            </a>
          )}
          {library && (
            <a href={library.href} target="_blank" rel="noreferrer" className={BTN}>
              {library.viaLibrary ? `Download via ${UI_DEFAULTS.libraryName}` : "Publisher page"}
            </a>
          )}
          <a href={`/api/papers/${paperId}/bibtex`} className={BTN}>
            Download BibTeX
          </a>
          <details className="text-xs">
            <summary className="cursor-pointer text-accent">Show BibTeX</summary>
            <pre className="mt-2 overflow-x-auto rounded-lg bg-soft p-2 whitespace-pre-wrap">{toBibtex(paper)}</pre>
          </details>
          {library?.viaLibrary && <p className="text-xs text-mute">Opens in your browser; after downloading, copy the PDF to Full_text_articles.</p>}
        </section>
        <Link href={ranking ? `/papers?run=${ranking.runId}` : "/papers"} className="block text-sm text-accent">
          ← Back to papers
        </Link>
      </aside>
    </div>
  );
}

/** Paper detail (spec §6.2): the Reader's analysis with the score, PDF, BibTeX and library actions. */
export default function Page({ params, searchParams }: { params: Params; searchParams: SearchParams }) {
  return (
    <Suspense fallback={<div className={`${CARD} h-64 animate-pulse`} aria-hidden />}>
      <Detail params={params} searchParams={searchParams} />
    </Suspense>
  );
}
