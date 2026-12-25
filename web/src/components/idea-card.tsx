import { levelLabel } from "@/lib/config/run";
import Link from "next/link";
import { getTheme } from "@/lib/config/themes";
import type { GapStatus } from "@/lib/ideas/gap-schema";
import type { IdeaScores } from "@/lib/ideas/idea-schema";
import { ideaScoreParts } from "@/lib/ideas/score";
import { resolveRefs, type RefLabels } from "@/lib/ideas/refs";
import type { StoredIdea } from "@/lib/ideas/store";
import { IdeaSaveButton, IdeaVoteButtons } from "./idea-buttons";
import { ScoreRing } from "./paper-card";

const CHIP = "inline-block rounded-md bg-soft px-2 py-0.5 text-xs font-semibold";

/** Display text and colour of a gap status. */
const GAP_STATUS: Record<GapStatus, { label: string; cls: string }> = {
  open: { label: "Open", cls: "text-warn" },
  being_closed: { label: "Being closed", cls: "text-accent" },
  closed: { label: "Closed", cls: "text-ok" },
};

/** "Open" / "Being closed" / "Closed" chip. */
export function GapStatusChip({ status }: { status: string }) {
  const s = GAP_STATUS[status as GapStatus] ?? { label: status, cls: "text-mute" };
  return <span className={`${CHIP} ${s.cls}`}>{s.label}</span>;
}

/** Labels of the idea score parts (spec §6.3). */
const SCORE_LABEL: Record<keyof IdeaScores, string> = {
  gapStrength: "Gap strength",
  novelty: "Novelty vs. closest work",
  feasibility: "Feasibility",
  profileFit: "Fit with your profile",
};

/** The idea score's four parts as bars. */
export function IdeaScoreBars({ scores }: { scores: IdeaScores }) {
  return (
    <dl className="space-y-2 text-xs">
      {ideaScoreParts(scores).map((p) => (
        <div key={p.key}>
          <div className="flex justify-between">
            <dt className="text-mute">{SCORE_LABEL[p.key]}</dt>
            <dd className="font-semibold">
              {p.points}/{p.max}
            </dd>
          </div>
          <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-soft">
            <div className="h-full rounded-full bg-accent" style={{ width: `${(p.points / p.max) * 100}%` }} />
          </div>
        </div>
      ))}
    </dl>
  );
}

/** The verdict line: "Survived 2 contrarian rounds" or "Rejected after 1 round". */
export function verdictLine(i: Pick<StoredIdea, "status" | "round">): string {
  const rounds = `${i.round} contrarian round${i.round === 1 ? "" : "s"}`;
  return i.status === "survived" ? `✓ Survived ${rounds}` : i.status === "rejected" ? `✕ Rejected after ${rounds}` : "Under review";
}

/**
 * A compact Idea Card for lists: score, title, verdict, pitch opening, gaps, save and vote.
 * `refs` (see ideaRefLabels) shows the agents' refs (P1, C1…) in the texts as names.
 */
export function IdeaSummaryCard({ idea, meta, refs = {} }: { idea: StoredIdea; meta?: string; refs?: RefLabels }) {
  const c = idea.data.card;
  return (
    <article className="rounded-[22px] border border-line bg-card p-5">
      <div className="flex gap-4">
        {idea.score !== null && <ScoreRing total={idea.score} />}
        <div className="min-w-0 flex-1">
          <p className="text-xs text-mute">
            {meta ? `${meta} · ` : ""}
            {getTheme(idea.theme).label} · {levelLabel(c.effort)}
          </p>
          <h3 className="mt-0.5 text-base leading-snug font-semibold">
            <Link href={`/ideas/${idea.id}`} className="hover:text-accent">
              {c.title}
            </Link>
          </h3>
          <p className={`mt-1 text-xs font-semibold ${idea.status === "survived" ? "text-ok" : "text-bad"}`}>{verdictLine(idea)}</p>
          {idea.status === "rejected" && c.rejectedReason && <p className="mt-1 text-sm text-mute">Why: {resolveRefs(c.rejectedReason, refs)}</p>}
          <p className="mt-2 line-clamp-3 text-sm">{resolveRefs(c.pitch[0] ?? "", refs)}</p>
          {c.gaps.length > 0 && (
            <div className="mt-2 flex flex-wrap gap-1">
              {c.gaps.map((g) => (
                <span key={g.gapId} className={`${CHIP} text-mute`}>
                  {g.title}
                </span>
              ))}
            </div>
          )}
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <IdeaSaveButton ideaId={idea.id} saved={idea.savedAt !== null} />
            <IdeaVoteButtons ideaId={idea.id} vote={idea.vote} />
          </div>
        </div>
      </div>
    </article>
  );
}
