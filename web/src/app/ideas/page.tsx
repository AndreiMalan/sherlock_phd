import { Suspense } from "react";
import Link from "next/link";
import { io } from "next/cache";
import { IdeaSummaryCard } from "@/components/idea-card";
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
  const rejected = (await searchParams).status === "rejected";
  const db = await getDb();
  const list = await listIdeas(db, rejected ? "rejected" : "survived", UI_DEFAULTS.ideasListed);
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
          {pill("Survived", "/ideas", !rejected)}
          {pill("Rejected", "/ideas?status=rejected", rejected)}
        </nav>
      </section>
      <section aria-label={rejected ? "Rejected ideas" : "Ideas"} className="space-y-3">
        {list.map((idea) => (
          <IdeaSummaryCard key={idea.id} idea={idea} meta={idea.runDate.toISOString().slice(0, 10)} />
        ))}
        {list.length === 0 && (
          <p className={`${CARD} text-sm text-mute`}>
            {rejected ? "No rejected ideas." : "No idea has survived yet. "}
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

/** Ideas tab (spec §7): Idea Cards sorted by score, with a Rejected filter. */
export default function Page({ searchParams }: { searchParams: SearchParams }) {
  return (
    <Suspense fallback={<div className={`${CARD} h-40 animate-pulse`} aria-hidden />}>
      <IdeaList searchParams={searchParams} />
    </Suspense>
  );
}
