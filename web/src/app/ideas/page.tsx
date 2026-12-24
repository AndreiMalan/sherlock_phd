import { Suspense } from "react";
import Link from "next/link";
import { io } from "next/cache";
import { IdeaSummaryCard } from "@/components/idea-card";
import { IDEA_LEVELS } from "@/lib/config/run";
import { UI_DEFAULTS } from "@/lib/config/ui";
import { getDb } from "@/lib/db/client";
import { listIdeas } from "@/lib/ideas/store";
import { plural } from "@/lib/text";

const CARD = "rounded-[22px] border border-line bg-card p-6";
const PILL = "rounded-full px-3 py-1 text-sm";

type SearchParams = Promise<{ [key: string]: string | string[] | undefined }>;

/** Survived ideas by score, or (`?status=rejected`) the rejected ones with the reason. */
async function IdeaList({ searchParams }: { searchParams: SearchParams }) {
  await io();
  const params = await searchParams;
  const rejected = params.status === "rejected";
  const level = IDEA_LEVELS.find((l) => l.key === params.level);
  const db = await getDb();
  const list = await listIdeas(db, rejected ? "rejected" : "survived", UI_DEFAULTS.ideasListed, level?.code);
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
      </section>
      <section aria-label={rejected ? "Rejected ideas" : "Ideas"} className="space-y-3">
        {list.map((idea) => (
          <IdeaSummaryCard key={idea.id} idea={idea} meta={idea.runDate.toISOString().slice(0, 10)} />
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
