import path from "node:path";
import { Suspense } from "react";
import Link from "next/link";
import { io } from "next/cache";
import { getTheme } from "@/lib/config/themes";
import { getDb, type Db } from "@/lib/db/client";
import { isHosted, loadEnv } from "@/lib/config/env";
import { UI_DEFAULTS } from "@/lib/config/ui";
import { fulltextSources, listUnmatched } from "@/lib/fulltext/store";
import { savedIdeas } from "@/lib/ideas/store";
import { listSavedPapers } from "@/lib/library/store";
import type { Analysis } from "@/lib/reader/schema";
import { getAnalysis } from "@/lib/reader/store";
import { recentRuns, SEARCH_KINDS, runPaperList } from "@/lib/run/store";
import { plural } from "@/lib/text";
import { BasisLine, SummaryParagraphs } from "@/components/analysis-view";
import { ScanButton, UnmatchedTray } from "@/components/fulltext-tray";
import { UploadPdfs } from "@/components/upload-pdfs";
import { IdeaSummaryCard } from "@/components/idea-card";
import { ideaRefLabels } from "@/lib/ideas/steps";
import { NoteForm } from "@/components/note-form";
import { PaperCard } from "@/components/paper-card";
import { SaveButton } from "@/components/save-button";

const CARD = "rounded-[22px] border border-line bg-card p-6";

/** Saved papers with what made them worth saving, and a note each. */
async function SavedPapers() {
  await io();
  const db = await getDb();
  const saved = await listSavedPapers(db);
  const ids = saved.map((s) => s.paperId);
  const [fulltext, analyses] = await Promise.all([fulltextSources(db, ids), Promise.all(ids.map((id) => getAnalysis(db, id)))]);
  const analysisOf = new Map(ids.map((id, i) => [id, analyses[i]]));
  if (!saved.length) {
    return (
      <p className="text-sm text-mute">
        Nothing saved yet. Press ☆ Save on a paper in <Link className="text-accent" href="/papers">Papers</Link>.
      </p>
    );
  }
  return (
    <div className="space-y-3">
      {saved.map((s) => (
        <div key={s.id}>
          <PaperCard
            p={{
              paperId: s.paperId, paper: s.paper, theme: s.snapshot.theme ?? "urbanism", rank: null, total: s.snapshot.total,
              score: s.snapshot.score, relevance: s.snapshot.relevance, reason: s.snapshot.reason, journal: s.snapshot.journal, setAsideReason: null, note: null,
            }}
            vote={0}
            showVotes={false}
            reading={{ fulltext: fulltext.get(s.paperId) ?? null, basis: analysisOf.get(s.paperId)?.basis ?? null }}
            meta={`Saved ${s.savedAt.toISOString().slice(0, 10)}${s.snapshot.theme ? ` · ${getTheme(s.snapshot.theme).label}` : ""}${s.snapshot.rank ? ` · was #${s.snapshot.rank} in its run` : ""}`}
            actions={<SaveButton paperId={s.paperId} runId={s.runId} saved />}
            footer={
              <>
                <AnalysisSummary paperId={s.paperId} analysis={analysisOf.get(s.paperId)?.analysis ?? null} />
                <NoteForm paperId={s.paperId} note={s.note} />
              </>
            }
          />
        </div>
      ))}
      <p className="text-xs text-mute">{plural(saved.length, "saved paper")}. Saved papers are not shown as new in later runs.</p>
    </div>
  );
}

/** A saved paper's analysis summary, linking to the full analysis on its detail page. */
function AnalysisSummary({ paperId, analysis }: { paperId: number; analysis: Analysis | null }) {
  if (!analysis) {
    return <p className="mt-3 rounded-lg bg-soft px-3 py-2 text-xs text-mute">Not analysed yet. Papers are read when they reach a run&apos;s top list.</p>;
  }
  return (
    <details className="mt-3 rounded-lg bg-soft px-3 py-2">
      <summary className="cursor-pointer text-sm font-semibold">Summary</summary>
      <div className="mt-2">
        <SummaryParagraphs a={analysis} />
        <BasisLine a={analysis} />
        <Link href={`/papers/${paperId}`} className="mt-2 inline-block text-sm text-accent">
          Findings, limitations and citation →
        </Link>
      </div>
    </details>
  );
}

/** Papers the user can match an unmatched PDF to: saved papers and recent runs' top papers. */
async function matchChoices(db: Db): Promise<{ paperId: number; label: string }[]> {
  const out = new Map<number, string>();
  const label = (p: { title: string; year: number | null }) => `${p.title}${p.year ? ` (${p.year})` : ""}`;
  for (const s of await listSavedPapers(db)) out.set(s.paperId, label(s.paper));
  for (const run of (await recentRuns(db, UI_DEFAULTS.recentRuns, SEARCH_KINDS)).filter((r) => r.status === "done")) {
    for (const p of await runPaperList(db, run.id, { limit: run.topN })) if (!out.has(p.paperId)) out.set(p.paperId, label(p.paper));
  }
  return [...out].map(([paperId, l]) => ({ paperId, label: l })).sort((a, b) => a.label.localeCompare(b.label));
}

/** The user's PDFs: Scan folder, and the tray of PDFs Sherlock could not match to a paper. */
async function YourPdfs() {
  await io();
  const db = await getDb();
  const env = loadEnv();
  const hosted = isHosted(env);
  const [tray, choices] = await Promise.all([hosted ? Promise.resolve([]) : listUnmatched(db), matchChoices(db)]);
  return (
    <div className={`${CARD} space-y-4`}>
      <div>
        <p className="text-sm">
          Add PDFs you downloaded (for example through the library). Only their text is sent to Sherlock; the files stay on your
          computer. Each PDF is matched to its paper by DOI or title, and the paper is read from its full text.
        </p>
        <div className="mt-3">
          <UploadPdfs choices={choices} />
        </div>
      </div>
      {!hosted && (
        <div>
          <p className="text-sm text-mute">
            Or copy them into <span className="font-semibold">{env.FULLTEXT_DIR}</span> and scan the folder.
          </p>
          <div className="mt-2">
            <ScanButton />
          </div>
        </div>
      )}
      <UnmatchedTray
        items={tray.map((u) => ({ sha: u.sha256, name: path.basename(u.path), preview: u.firstText.slice(0, UI_DEFAULTS.trayPreviewChars), problem: u.problem }))}
        choices={choices}
      />
    </div>
  );
}

/** Ideas the user saved with ☆ Save idea, newest first. */
async function SavedIdeas() {
  await io();
  const db = await getDb();
  const list = await savedIdeas(db);
  const refs = await ideaRefLabels(db, list);
  if (!list.length) {
    return (
      <p className={`${CARD} text-sm text-mute`}>
        No saved ideas yet. Press ☆ Save idea on an idea in <Link className="text-accent" href="/ideas">Ideas</Link>.
      </p>
    );
  }
  return (
    <div className="space-y-3">
      {list.map((idea) => (
        <IdeaSummaryCard key={idea.id} idea={idea} meta={`Saved ${idea.savedAt!.toISOString().slice(0, 10)}`} refs={refs.get(idea.id)} />
      ))}
    </div>
  );
}

/** Library: one place with two sections, saved papers and saved ideas. */
export default function Page() {
  return (
    <div className="space-y-6">
      <section className={CARD}>
        <h1 className="text-2xl font-bold tracking-tight">Library</h1>
        <p className="mt-1 text-mute">Papers and ideas you saved for later, with their analysis.</p>
      </section>
      <section aria-label="Saved papers" className="space-y-3">
        <div className="flex items-center justify-between gap-3">
          <h2 className="text-sm font-semibold tracking-wider text-mute uppercase">Saved papers</h2>
          <a href="/api/library/bibtex" className="text-sm text-accent">
            Export BibTeX
          </a>
        </div>
        <Suspense fallback={<div className={`${CARD} h-32 animate-pulse`} aria-hidden />}>
          <SavedPapers />
        </Suspense>
      </section>
      <section aria-label="Your PDFs" className="space-y-3">
        <h2 className="text-sm font-semibold tracking-wider text-mute uppercase">Your PDFs</h2>
        <Suspense fallback={<div className={`${CARD} h-24 animate-pulse`} aria-hidden />}>
          <YourPdfs />
        </Suspense>
      </section>
      <section aria-label="Saved ideas" className="space-y-3">
        <h2 className="text-sm font-semibold tracking-wider text-mute uppercase">Saved ideas</h2>
        <Suspense fallback={<div className={`${CARD} h-24 animate-pulse`} aria-hidden />}>
          <SavedIdeas />
        </Suspense>
      </section>
    </div>
  );
}
