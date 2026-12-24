import { Suspense } from "react";
import Link from "next/link";
import { io } from "next/cache";
import { getTheme } from "@/lib/config/themes";
import { getDb } from "@/lib/db/client";
import { listSavedPapers } from "@/lib/library/store";
import { plural } from "@/lib/text";
import { NoteForm } from "@/components/note-form";
import { PaperCard } from "@/components/paper-card";
import { SaveButton } from "@/components/save-button";

const CARD = "rounded-[22px] border border-line bg-card p-6";

/** Saved papers with what made them worth saving, and a note each. */
async function SavedPapers() {
  await io();
  const saved = await listSavedPapers(await getDb());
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
            meta={`Saved ${s.savedAt.toISOString().slice(0, 10)}${s.snapshot.theme ? ` · ${getTheme(s.snapshot.theme).label}` : ""}${s.snapshot.rank ? ` · was #${s.snapshot.rank} in its run` : ""}`}
            actions={<SaveButton paperId={s.paperId} runId={s.runId} saved />}
            footer={
              <>
                <p className="mt-3 rounded-lg bg-soft px-3 py-2 text-xs text-mute">Full-text analysis (summary, findings, gaps) attaches here automatically once Phase 4 reads the paper.</p>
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

/** Library: one place with two sections, saved papers and saved ideas. */
export default function Page() {
  return (
    <div className="space-y-6">
      <section className={CARD}>
        <h1 className="text-2xl font-bold tracking-tight">Library</h1>
        <p className="mt-1 text-mute">Papers and ideas you saved for later, with their analysis.</p>
      </section>
      <section aria-label="Saved papers" className="space-y-3">
        <h2 className="text-sm font-semibold tracking-wider text-mute uppercase">Saved papers</h2>
        <Suspense fallback={<div className={`${CARD} h-32 animate-pulse`} aria-hidden />}>
          <SavedPapers />
        </Suspense>
      </section>
      <section aria-label="Saved ideas" className="space-y-3">
        <h2 className="text-sm font-semibold tracking-wider text-mute uppercase">Saved ideas</h2>
        <p className={`${CARD} text-sm text-mute`}>Idea cards arrive in phase 5; ☆ Save on an idea will keep it here.</p>
      </section>
    </div>
  );
}
