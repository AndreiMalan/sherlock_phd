import { Suspense } from "react";
import Link from "next/link";
import { io } from "next/cache";
import { THEMES, THEME_IDS, getTheme, type ThemeId } from "@/lib/config/themes";
import { getDb } from "@/lib/db/client";
import type { OverrideField } from "@/lib/profile/overrides";
import { getProfile } from "@/lib/profile/store";
import { plural } from "@/lib/text";
import { AddTermForm, Chip, RebuildPanel } from "./editor";

const CARD = "rounded-[22px] border border-line bg-card p-6";

type SearchParams = Promise<{ [key: string]: string | string[] | undefined }>;

/** The theme named in `?theme=`, defaulting to the first theme. */
function pickTheme(value: string | string[] | undefined): ThemeId {
  return THEME_IDS.find((id) => id === value) ?? THEME_IDS[0];
}

/** Segmented control switching between themes (plain links, so it works without JavaScript). */
async function ThemeSwitch({ searchParams }: { searchParams: SearchParams }) {
  const current = pickTheme((await searchParams).theme);
  return (
    <nav aria-label="Theme" className="inline-flex rounded-full bg-soft p-1">
      {THEMES.map((t) => (
        <Link
          key={t.id}
          href={`/settings/profile?theme=${t.id}`}
          aria-current={t.id === current ? "page" : undefined}
          className={`rounded-full px-4 py-1.5 text-sm font-medium ${t.id === current ? "bg-card text-ink shadow-sm" : "text-mute"}`}
        >
          {t.label}
        </Link>
      ))}
    </nav>
  );
}

/** A titled list of removable chips with an add field. */
function TermList({ theme, field, title, terms, hint }: { theme: ThemeId; field: OverrideField; title: string; terms: string[]; hint: string }) {
  return (
    <section className={CARD}>
      <h2 className="text-lg font-semibold">{title}</h2>
      <p className="mt-1 text-sm text-mute">{hint}</p>
      <ul className="mt-3 flex flex-wrap gap-2">
        {terms.map((t) => (
          <Chip key={t} theme={theme} field={field} term={t} />
        ))}
        {terms.length === 0 && <li className="text-sm text-mute">None yet.</li>}
      </ul>
      <AddTermForm theme={theme} field={field} label={`Add to ${title.toLowerCase()}`} />
    </section>
  );
}

/** The selected theme's profile, or an empty state with the build button. */
async function ProfileView({ searchParams }: { searchParams: SearchParams }) {
  const theme = pickTheme((await searchParams).theme);
  await io(); // database reads and dates: render at request time, outside the static shell
  const stored = await getProfile(await getDb(), theme);
  const config = getTheme(theme);

  if (!stored) {
    return (
      <section className={CARD}>
        <h2 className="text-lg font-semibold">No profile yet for {config.label}</h2>
        <p className="mt-1 mb-4 text-sm text-mute">
          Sherlock reads your own papers and literature folder and builds the keywords, methods and gaps it searches for.
          You can edit everything afterwards.
        </p>
        <RebuildPanel />
      </section>
    );
  }

  const { profile, overrides, source, builtAt } = stored;
  return (
    <div className="space-y-6">
      <section className={CARD}>
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="text-lg font-semibold">{config.label}</h2>
          <span className={`rounded-md bg-soft px-2 py-0.5 text-xs font-semibold ${source === "fixture" ? "text-warn" : "text-ok"}`}>
            {source === "fixture" ? "Sample data" : "Built from your papers"}
          </span>
        </div>
        <p className="mt-3 leading-relaxed">{profile.summary}</p>
        <p className="mt-3 text-xs text-mute">
          Built {builtAt.toLocaleString()} · {plural(overrides.length, "edit")} of yours, kept when rebuilding
        </p>
      </section>

      <section className={CARD}>
        <h2 className="text-lg font-semibold">Keywords</h2>
        <p className="mt-1 text-sm text-mute">Used as search queries and to judge relevance. Core concepts weigh more.</p>
        <div className="mt-4 space-y-5">
          {profile.keywordGroups.map((g) => (
            <div key={g.concept}>
              <h3 className="text-sm font-semibold">
                {g.concept}{" "}
                <span className={`ml-1 text-xs font-medium ${g.importance === "core" ? "text-accent" : "text-mute"}`}>{g.importance}</span>
              </h3>
              <ul className="mt-2 flex flex-wrap gap-2">
                {g.terms.map((t) => (
                  <Chip key={t} theme={theme} field="keyword" term={t} />
                ))}
              </ul>
            </div>
          ))}
        </div>
        <AddTermForm theme={theme} field="keyword" groups={profile.keywordGroups.map((g) => g.concept)} label="Add a keyword" />
      </section>

      <TermList theme={theme} field="methods" title="Methods" terms={profile.methods} hint="Models and techniques you use or follow." />
      <TermList theme={theme} field="datasets" title="Datasets" terms={profile.datasets} hint="Named datasets that signal a relevant paper." />
      <TermList
        theme={theme}
        field="exclusions"
        title="Exclusions"
        terms={profile.exclusions}
        hint="Look-alike topics the screener should reject."
      />

      <section className={CARD}>
        <h2 className="text-lg font-semibold">Gaps from your own papers</h2>
        <ul className="mt-3 space-y-3">
          {profile.ownGaps.map((g) => (
            <li key={g.title}>
              <p className="font-medium">{g.title}</p>
              <p className="text-sm text-mute">{g.description}</p>
              <p className="text-xs text-mute">Source: {g.source}</p>
            </li>
          ))}
          {profile.ownGaps.length === 0 && <li className="text-sm text-mute">None found.</li>}
        </ul>
      </section>

      <section className={CARD}>
        <details>
          <summary className="cursor-pointer text-lg font-semibold">Seed papers ({profile.seedPapers.length})</summary>
          <ul className="mt-3 space-y-1 text-sm">
            {profile.seedPapers.map((p) => (
              <li key={p.title}>
                {p.own && <span className="mr-1 text-xs font-semibold text-accent">YOURS</span>}
                {p.title}
                {p.year ? <span className="text-mute"> ({p.year})</span> : null}
              </li>
            ))}
          </ul>
        </details>
      </section>

      <section className={CARD}>
        <h2 className="text-lg font-semibold">Rebuild</h2>
        <p className="mt-1 mb-4 text-sm text-mute">
          Re-read your papers (for example after adding new ones to your folders). Shows the cost before anything is sent.
        </p>
        <RebuildPanel />
      </section>
    </div>
  );
}

/** Loading placeholder. */
function Skeleton() {
  return <div className={`${CARD} h-64 animate-pulse`} aria-hidden />;
}

/** Settings → Research profile: view and edit the per-theme profiles. */
export default function ProfilePage({ searchParams }: { searchParams: SearchParams }) {
  return (
    <div className="space-y-6">
      <Link href="/settings" className="text-sm text-accent">
        ‹ Settings
      </Link>
      <h1 className="text-3xl font-bold tracking-tight">Research profile</h1>
      <Suspense fallback={<div className="h-10" />}>
        <ThemeSwitch searchParams={searchParams} />
      </Suspense>
      <Suspense fallback={<Skeleton />}>
        <ProfileView searchParams={searchParams} />
      </Suspense>
    </div>
  );
}
