import { Suspense } from "react";
import Link from "next/link";
import { connection } from "next/server";
import { HOSTED_ONLY_LOCAL, isHosted, loadEnv } from "@/lib/config/env";
import { lockConfig } from "@/lib/auth/session";
import { lockAction } from "@/app/unlock/actions";
import { getDb } from "@/lib/db/client";
import { getKeyStatuses, requiredKeysReady } from "@/lib/settings/key-status";
import { getSetting } from "@/lib/settings/store";
import { budgetSummary, getBudgetSettings } from "@/lib/budget/budget";
import { JCR_IMPORT_SETTING_KEY, type JcrImportResult } from "@/lib/jcr/import";
import { BudgetMeter } from "@/components/budget-meter";
import { THEMES } from "@/lib/config/themes";
import { getProfile } from "@/lib/profile/store";
import { BudgetForm, JcrImportForm } from "./forms";

const CARD = "rounded-[22px] border border-line bg-card p-6";

/** API key status. Reads env at request time so a restart with new keys shows up. */
async function KeysCard() {
  await connection();
  const keys = getKeyStatuses(loadEnv());
  return (
    <section className={CARD}>
      <h2 className="text-lg font-semibold">API keys</h2>
      <p className="mt-1 text-sm text-mute">
        {requiredKeysReady(keys)
          ? "All required keys are set."
          : "Add missing keys to web/.env.local, then restart Sherlock."}{" "}
        Values are never shown in full.
      </p>
      <ul className="mt-4 divide-y divide-line">
        {keys.map((k) => (
          <li key={k.envVar} className="flex flex-wrap items-center justify-between gap-2 py-3">
            <div>
              <span className="font-medium">{k.label}</span>{" "}
              <span className="text-xs text-mute">
                {k.required ? "Required" : "Optional"} · {k.purpose}
              </span>
              {k.note && <p className="text-xs text-bad">{k.note}</p>}
            </div>
            <div className="flex items-center gap-3 text-sm">
              {k.present ? (
                <code className="text-mute">{k.masked}</code>
              ) : (
                <a className="text-accent" href={k.signupUrl} target="_blank" rel="noreferrer">
                  {k.kind === "email" ? "Why an email? ↗" : "Get key ↗"}
                </a>
              )}
              <span
                className={`rounded-md bg-soft px-2 py-0.5 text-xs font-semibold ${
                  k.present && k.valid ? "text-ok" : k.required ? "text-bad" : "text-mute"
                }`}
              >
                {k.present && k.valid ? "Active" : k.required ? "Missing" : "Off"}
              </span>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** JCR import status and import button. */
async function JcrCard() {
  await connection();
  const jcr = await getSetting<JcrImportResult | null>(await getDb(), JCR_IMPORT_SETTING_KEY, null);
  return (
    <section className={CARD}>
      <h2 className="text-lg font-semibold">Journal data (JCR 2024)</h2>
      <p className="mt-1 mb-4 text-sm text-mute">
        {jcr
          ? `${jcr.imported.toLocaleString()} rows from ${jcr.file}, imported ${new Date(jcr.at).toLocaleString()}.`
          : "Not imported yet. Import once to enable journal-quality scoring."}
      </p>
      {isHosted(loadEnv()) ? <p className="text-sm text-mute">{HOSTED_ONLY_LOCAL}</p> : <JcrImportForm />}
    </section>
  );
}

/** Budget meter and limits form. */
async function BudgetCard() {
  await connection();
  const db = await getDb();
  const [summary, budget] = await Promise.all([budgetSummary(db), getBudgetSettings(db)]);
  return (
    <section className={CARD}>
      <h2 className="text-lg font-semibold">Budget</h2>
      <div className="mt-4 mb-6">
        <BudgetMeter summary={summary} />
      </div>
      <BudgetForm initial={budget} />
    </section>
  );
}

/** Status of each theme's research profile, linking to the editor. */
async function ProfileCard() {
  await connection();
  const db = await getDb();
  const stored = await Promise.all(THEMES.map(async (t) => ({ theme: t, p: await getProfile(db, t.id) })));
  return (
    <section className={CARD}>
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-lg font-semibold">Research profile</h2>
        <Link href="/settings/profile" className="text-sm font-semibold text-accent">
          Open ›
        </Link>
      </div>
      <p className="mt-1 text-sm text-mute">Keywords, methods and gaps per theme, built from your papers. Editable.</p>
      <ul className="mt-4 divide-y divide-line">
        {stored.map(({ theme, p }) => (
          <li key={theme.id} className="flex items-center justify-between py-3 text-sm">
            <span className="font-medium">{theme.label}</span>
            <span className={p ? (p.source === "fixture" ? "text-warn" : "text-ok") : "text-mute"}>
              {p
                ? `${p.source === "fixture" ? "Sample data" : "Built"} · ${p.profile.keywordGroups.reduce((n, g) => n + g.terms.length, 0)} keywords`
                : "Not built yet"}
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** Password lock status (spec C6), with a button that signs this browser out. */
async function LockCard() {
  await connection();
  const env = loadEnv();
  const cfg = lockConfig(env);
  let text: string;
  if (!cfg.on) text = isHosted(env) ? "Warning: Sherlock is online without a password. Set APP_PASSWORD and SESSION_SECRET in Vercel." : "No password. Only needed when Sherlock is online.";
  else if ("misconfigured" in cfg) text = cfg.misconfigured;
  else text = "Sherlock asks for your password once per browser.";
  return (
    <section className={CARD}>
      <h2 className="text-lg font-semibold">Password lock</h2>
      <p className={`mt-1 text-sm ${cfg.on && !("misconfigured" in cfg) ? "text-mute" : isHosted(env) ? "text-bad" : "text-mute"}`}>{text}</p>
      {cfg.on && !("misconfigured" in cfg) && (
        <form action={lockAction} className="mt-4">
          <button className="rounded-full border border-line px-5 py-2 text-sm font-semibold">Lock Sherlock</button>
        </form>
      )}
    </section>
  );
}

/** Loading placeholder matching card size. */
function CardSkeleton() {
  return <div className={`${CARD} h-40 animate-pulse`} aria-hidden />;
}

/** Settings: API key status, research profile, journal data, budget. */
export default function SettingsPage() {
  return (
    <div className="space-y-6">
      <h1 className="text-3xl font-bold tracking-tight">Settings</h1>
      <Suspense fallback={<CardSkeleton />}>
        <KeysCard />
      </Suspense>
      <Suspense fallback={<CardSkeleton />}>
        <ProfileCard />
      </Suspense>
      <Suspense fallback={<CardSkeleton />}>
        <JcrCard />
      </Suspense>
      <Suspense fallback={<CardSkeleton />}>
        <BudgetCard />
      </Suspense>
      <Suspense fallback={<CardSkeleton />}>
        <LockCard />
      </Suspense>
    </div>
  );
}
