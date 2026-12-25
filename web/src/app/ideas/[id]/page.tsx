import { levelLabel } from "@/lib/config/run";
import { Suspense } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { io } from "next/cache";
import { IdeaCopyButton, IdeaSaveButton, IdeaVoteButtons } from "@/components/idea-buttons";
import { GapStatusChip, IdeaScoreBars, verdictLine } from "@/components/idea-card";
import { ScoreRing } from "@/components/paper-card";
import { RefText } from "@/components/ref-text";
import { getTheme } from "@/lib/config/themes";
import { getDb } from "@/lib/db/client";
import { resolvedIdea } from "@/lib/ideas/export-data";
import { gapsFor, getIdea } from "@/lib/ideas/store";

const CARD = "rounded-[22px] border border-line bg-card p-6";
const SEC = "mt-7 mb-2 text-xs font-semibold tracking-wider text-mute uppercase";
const BOX = "rounded-2xl bg-soft px-4 py-3 text-sm";
const BTN = "block rounded-xl border border-line px-3 py-2 text-center text-sm font-medium hover:bg-soft";

// Effort codes are shown with levelLabel (config/run.ts): Easy / Medium / Hard and months.
// const EFFORT: Record<string, string> = { S: "S (≈ 1–3 months)", M: "M (≈ 4–6 months)", L: "L (≈ 7–12 months)" };

type Params = Promise<{ id: string }>;

/** One Idea Card (spec §6.3) with its evidence, review rounds, score and venues. */
async function Detail({ params }: { params: Params }) {
  await io();
  const ideaId = Number((await params).id);
  if (!Number.isInteger(ideaId) || ideaId <= 0) notFound();
  const db = await getDb();
  const idea = await getIdea(db, ideaId);
  if (!idea) notFound();
  // Refs the agents wrote (P1, C1, G1, J1) are shown as author–year, gap titles and journal names;
  // papers link to their analysed page and gaps to the Gaps tab.
  const { refs } = await resolvedIdea(db, idea);
  const c = idea.data.card;
  /** An idea text with its refs as names and links. */
  const withRefs = (text: string) => <RefText text={text} refs={refs} runId={idea.runId} />;
  const gapIds = new Set(c.gaps.map((g) => g.gapId));
  const gaps = (await gapsFor(db, idea.runId, idea.theme)).filter((g) => gapIds.has(g.id));
  const last = c.review.at(-1);

  return (
    <div className="grid gap-8 lg:grid-cols-[1fr_300px]">
      <article className={CARD}>
        <p className="text-xs text-mute">
          {getTheme(idea.theme).label} · {levelLabel(c.effort)} · {withRefs(c.thesisFit)}
        </p>
        <h1 className="mt-1 text-[23px] leading-tight font-bold tracking-tight">{c.title}</h1>
        <p className={`mt-2 text-sm font-semibold ${idea.status === "survived" ? "text-ok" : "text-bad"}`}>{verdictLine(idea)}</p>
        {idea.status === "rejected" && c.rejectedReason && <p className="mt-1 text-sm text-mute">Why: {withRefs(c.rejectedReason)}</p>}

        <h2 className={SEC}>Extended pitch</h2>
        {c.pitch.map((p, i) => (
          <p key={i} className={`mb-2.5 ${i === 0 ? "text-[16.5px] leading-relaxed" : "text-sm"}`}>
            {withRefs(p)}
          </p>
        ))}

        <h2 className={SEC}>The gap, with evidence</h2>
        {gaps.length === 0 && c.ownGaps.length === 0 && <p className="text-sm text-mute">No gap cluster was linked.</p>}
        <div className="space-y-3">
          {gaps.map((g) => (
            <div key={g.id} className={BOX}>
              <p className="font-semibold">
                <GapStatusChip status={g.cluster.status} /> {g.cluster.title}
                <span className="ml-1 font-normal text-mute">
                  · {g.cluster.paperCount} of {g.cluster.papersSeen} analysed papers
                </span>
              </p>
              <ul className="mt-2 space-y-1.5">
                {g.cluster.evidence.map((e, k) => (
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
            </div>
          ))}
          {c.ownGaps.length > 0 && <p className="text-sm text-mute">Your own gaps it answers: <span className="font-semibold text-ink">{c.ownGaps.join(" · ")}</span></p>}
        </div>

        <h2 className={SEC}>Research questions &amp; hypotheses</h2>
        <ol className="list-decimal space-y-2 pl-5 text-sm">
          {c.researchQuestions.map((q, i) => (
            <li key={i}>
              {withRefs(q.question)}
              {q.hypothesis && <span className="block text-mute">H{i + 1}: {withRefs(q.hypothesis)}</span>}
            </li>
          ))}
        </ol>

        <h2 className={SEC}>Method, step by step</h2>
        <dl className="space-y-1.5 text-sm">
          {(
            [
              ["Data", c.method.data], ["Targets", c.method.targets], ["Features", c.method.features],
              ["Models", c.method.models], ["Analysis", c.method.analysis],
            ] as const
          ).map(([k, v]) => (
            <div key={k}>
              <dt className="inline font-semibold">{k}. </dt>
              <dd className="inline">{withRefs(v)}</dd>
            </div>
          ))}
        </dl>

        <h2 className={SEC}>Expected contribution</h2>
        <ul className="space-y-1.5 text-sm">
          <li><span className="font-semibold">Scientific:</span> {withRefs(c.contribution.scientific)}</li>
          <li><span className="font-semibold">Methodological:</span> {withRefs(c.contribution.methodological)}</li>
          <li><span className="font-semibold">Practical:</span> {withRefs(c.contribution.practical)}</li>
        </ul>

        <h2 className={SEC}>Closest existing work &amp; how this differs</h2>
        {c.closestWork.length ? (
          <table className="w-full border-collapse text-sm">
            <thead>
              <tr className="border-b border-line text-left text-xs tracking-wider text-mute uppercase">
                <th className="py-2 pr-3 font-semibold">Paper</th>
                <th className="py-2 pr-3 font-semibold">What it does</th>
                <th className="py-2 font-semibold">What it leaves out</th>
              </tr>
            </thead>
            <tbody>
              {c.closestWork.map((w) => (
                <tr key={w.paperId} className="border-b border-line align-top">
                  <td className="py-2 pr-3">
                    <Link href={`/papers/${w.paperId}`} className="text-accent" title={w.title}>
                      {w.label}
                    </Link>
                  </td>
                  <td className="py-2 pr-3">{withRefs(w.whatItDoes)}</td>
                  <td className="py-2">{withRefs(w.whatItLeavesOut)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <p className="text-sm text-mute">None listed.</p>
        )}

        <h2 className={SEC}>Contrarian review</h2>
        <div className="space-y-4">
          {c.review.map((r) => (
            <div key={r.round}>
              <p className="text-sm font-semibold">
                Round {r.round}: {r.verdict === "survives" ? "survives" : r.verdict === "reject" ? "reject" : "revise"}
                <span className="ml-1 font-normal text-mute">· {withRefs(r.reason)}</span>
              </p>
              <ul className="mt-2 space-y-2 text-sm">
                {r.attacks.map((a, k) => (
                  <li key={k} className={BOX}>
                    <p>
                      <span className={`mr-1.5 text-xs font-semibold uppercase ${a.severity === "fatal" ? "text-bad" : a.severity === "major" ? "text-warn" : "text-mute"}`}>
                        Attack {k + 1} · {a.severity}
                      </span>
                      {withRefs(a.attack)}
                    </p>
                    {a.rebuttal && (
                      <p className="mt-1.5">
                        <span className="mr-1.5 text-xs font-semibold text-ok uppercase">Rebuttal</span>
                        {withRefs(a.rebuttal)}
                      </p>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>

        <h2 className={SEC}>Possible outline</h2>
        <ol className="list-decimal space-y-1 pl-5 text-sm">
          {c.outline.map((s, i) => (
            <li key={i}>{withRefs(s)}</li>
          ))}
        </ol>
      </article>

      <aside className="space-y-4">
        {last && idea.score !== null && (
          <section aria-label="Idea score" className={CARD}>
            <div className="flex items-center gap-3">
              <ScoreRing total={idea.score} />
              <p className="text-sm text-mute">Idea score out of 100</p>
            </div>
            <div className="mt-4">
              <IdeaScoreBars scores={last.scores} />
            </div>
          </section>
        )}
        <section aria-label="Target venues" className={CARD}>
          <h2 className="text-sm font-semibold">Target venues</h2>
          <ul className="mt-2 space-y-2 text-sm">
            {c.venues.map((v) => (
              <li key={v.name}>
                <span className="font-medium">{v.name}</span>
                <span className="text-mute">
                  {" "}
                  · {v.quartile ?? "—"}
                  {v.ais !== null ? ` · AIS ${v.ais.toFixed(2)}` : ""} · {withRefs(v.reason)}
                </span>
              </li>
            ))}
            {c.conferences.map((v) => (
              <li key={v.name}>
                <span className="font-medium">{v.name}</span>
                <span className="text-mute"> · conference · {withRefs(v.reason)}</span>
              </li>
            ))}
            {c.venues.length + c.conferences.length === 0 && <li className="text-mute">No venue from your JCR list fits.</li>}
          </ul>
        </section>
        <section aria-label="Actions" className={`${CARD} space-y-2`}>
          <div className="flex flex-wrap items-center gap-2">
            <IdeaSaveButton ideaId={idea.id} saved={idea.savedAt !== null} />
            <IdeaVoteButtons ideaId={idea.id} vote={idea.vote} />
          </div>
          <a href={`/api/ideas/${idea.id}/latex`} className={BTN}>
            Draft outline (LaTeX)
          </a>
          <p className="text-xs text-mute">An elsarticle skeleton with the outline, research questions and references.</p>
          <IdeaCopyButton ideaId={idea.id} className={`${BTN} w-full`} />
          <a href={`/api/ideas/${idea.id}/markdown?download=1`} className={BTN}>
            Download for Claude (.md)
          </a>
          <p className="text-xs text-mute">
            The whole idea (pitch, gaps with evidence, questions, method, venues, Contrarian rounds, papers cited) as compact
            Markdown: paste it into Claude Code, or attach the file, and ask about anything on this page.
          </p>
        </section>
        <Link href="/ideas" className="block text-sm text-accent">
          ← Back to ideas
        </Link>
      </aside>
    </div>
  );
}

/** Idea Card page (spec §6.3, mockup detail-v2). */
export default function Page({ params }: { params: Params }) {
  return (
    <Suspense fallback={<div className={`${CARD} h-64 animate-pulse`} aria-hidden />}>
      <Detail params={params} />
    </Suspense>
  );
}
