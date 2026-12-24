import Link from "next/link";
import { BALANCED_WEIGHTS } from "@/lib/config/scoring";
import type { Vote } from "@/lib/feedback/store";
import type { FulltextSource } from "@/lib/fulltext/store";
import type { AnalysisBasis } from "@/lib/reader/schema";
import { venueKind } from "@/lib/run/prefilter";
import type { RankedPaper } from "@/lib/run/store";
import { VoteButtons } from "./vote-buttons";

const CHIP = "inline-block rounded-md bg-soft px-2 py-0.5 text-xs font-semibold";

/** Round score ring, filled to the total (0–100). */
export function ScoreRing({ total }: { total: number }) {
  const color = total >= 75 ? "var(--ok)" : total >= 50 ? "var(--accent)" : "var(--mute)";
  return (
    <div
      className="grid h-14 w-14 shrink-0 place-items-center rounded-full"
      style={{ background: `conic-gradient(${color} ${total}%, var(--soft) 0)` }}
      aria-label={`Score ${Math.round(total)} of 100`}
    >
      <span className="grid h-11 w-11 place-items-center rounded-full bg-card text-base font-bold">{Math.round(total)}</span>
    </div>
  );
}

/** "Smith, Chen, Novak et al." */
function authorLine(authors: string[]): string {
  if (!authors.length) return "";
  return authors.length > 3 ? `${authors.slice(0, 3).join(", ")} et al.` : authors.join(", ");
}

/** What Sherlock has for a paper: where its full text came from and what the analysis was based on. */
export type ReadingStatus = { fulltext: FulltextSource | null; basis: AnalysisBasis | null };

/** Full-text / analysis chip: "Read from full text", "Read from abstract", or "Full text, not read yet". */
export function ReadingChip({ status }: { status: ReadingStatus }) {
  if (status.basis === "fulltext") return <span className={`${CHIP} text-ok`}>Read from full text</span>;
  if (status.basis === "abstract") return <span className={`${CHIP} text-warn`}>Abstract only · lower confidence</span>;
  if (status.fulltext) return <span className={`${CHIP} text-mute`}>Full text, not read yet</span>;
  return null;
}

/** Journal quality chips from the JCR file. */
export function JournalChips({ p }: { p: RankedPaper }) {
  const j = p.journal;
  return (
    <span className="inline-flex flex-wrap gap-1">
      {j?.bestAisQuartile ? (
        <span className={`${CHIP} ${j.bestAisQuartile === "Q1" ? "text-ok" : j.bestAisQuartile === "Q2" ? "text-accent" : "text-mute"}`}>
          {j.bestAisQuartile}
          {j.bestAis !== null ? ` · AIS ${j.bestAis.toFixed(2)}` : ""}
        </span>
      ) : venueKind(p.paper) === "conference" ? (
        <span className={`${CHIP} text-accent`}>Conference</span>
      ) : (
        <span className={`${CHIP} text-warn`}>Not in JCR</span>
      )}
      {j?.jif != null && <span className={`${CHIP} text-mute`}>JIF {j.jif.toFixed(1)}</span>}
      {j?.fsegaCategories.length ? <span className={`${CHIP} text-mute`}>FSEGA: {j.fsegaCategories.join(", ")}</span> : null}
      {p.paper.isOa && <span className={`${CHIP} text-ok`}>Open access</span>}
    </span>
  );
}

/** The four weighted parts of the score as bars. */
export function Breakdown({ score }: { score: NonNullable<RankedPaper["score"]> }) {
  const rows = [
    ["Relevance", score.relevance, BALANCED_WEIGHTS.relevance],
    ["Journal", score.journal, BALANCED_WEIGHTS.journal],
    ["Citations (per year)", score.citations, BALANCED_WEIGHTS.citations],
    ["Recency", score.recency, BALANCED_WEIGHTS.recency],
  ] as const;
  return (
    <dl className="grid gap-2 text-xs sm:grid-cols-2">
      {rows.map(([label, value, max]) => (
        <div key={label}>
          <div className="flex justify-between">
            <dt className="text-mute">{label}</dt>
            <dd className="font-semibold">
              {value}/{max}
            </dd>
          </div>
          <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-soft">
            <div className="h-full rounded-full bg-accent" style={{ width: `${max ? (value / max) * 100 : 0}%` }} />
          </div>
        </div>
      ))}
    </dl>
  );
}

/**
 * One ranked paper: score, metadata, journal quality, the Screener's reason, breakdown, feedback
 * and extra `actions` (e.g. ☆ Save). `meta` replaces the rank line's prefix; `footer` goes below.
 * The title opens the Paper detail page (for `runId`'s ranking when given); `reading` adds the
 * full-text chip and a link to the stored PDF.
 */
export function PaperCard({
  p, vote, actions, showVotes = true, meta, footer, reading, runId,
}: {
  p: RankedPaper; vote: Vote; actions?: React.ReactNode; showVotes?: boolean; meta?: string; footer?: React.ReactNode;
  reading?: ReadingStatus; runId?: string;
}) {
  const d = p.paper;
  const detail = `/papers/${p.paperId}${runId ? `?run=${runId}` : ""}`;
  const pdf = reading?.fulltext ? `/api/papers/${p.paperId}/pdf` : d.oaUrl;
  return (
    <article className="rounded-[22px] border border-line bg-card p-5">
      <div className="flex gap-4">
        {p.total !== null && <ScoreRing total={p.total} />}
        <div className="min-w-0 flex-1">
          <p className="text-xs text-mute">
            {meta ? `${meta} · ` : p.rank !== null ? `#${p.rank} · ` : ""}
            {d.year ?? ""} {d.venue ? `· ${d.venue}` : ""} · {d.citedBy} citations
          </p>
          <h3 className="mt-0.5 text-base leading-snug font-semibold">
            <Link href={detail} className="hover:text-accent">
              {d.title}
            </Link>
          </h3>
          {d.authors.length > 0 && <p className="mt-0.5 text-xs text-mute">{authorLine(d.authors)}</p>}
          <div className="mt-2 flex flex-wrap items-center gap-1">
            <JournalChips p={p} />
            {reading && <ReadingChip status={reading} />}
          </div>
          {p.note && <p className="mt-2 text-xs text-warn">{p.note}</p>}
          {p.reason && (
            <p className="mt-2 text-sm">
              <span className="text-mute">Why: </span>
              {p.reason}
            </p>
          )}
          {p.score && (
            <details className="mt-2">
              <summary className="cursor-pointer text-xs text-accent">Score breakdown</summary>
              <div className="mt-2">
                <Breakdown score={p.score} />
              </div>
            </details>
          )}
          <div className="mt-3 flex flex-wrap items-center gap-2">
            {showVotes && <VoteButtons theme={p.theme} paperId={p.paperId} vote={vote} />}
            {actions}
            {pdf && (
              <a href={pdf} target="_blank" rel="noreferrer" className="text-sm text-accent">
                Open PDF
              </a>
            )}
          </div>
          {footer}
        </div>
      </div>
    </article>
  );
}
