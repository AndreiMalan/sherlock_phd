import { Suspense } from "react";
import Link from "next/link";
import { connection } from "next/server";
import { getDb } from "@/lib/db/client";
import { budgetSummary } from "@/lib/budget/budget";
import { loadEnv } from "@/lib/config/env";
import { getKeyStatuses, requiredKeysReady } from "@/lib/settings/key-status";
import { BudgetMeter } from "@/components/budget-meter";

const CARD = "rounded-[22px] border border-line bg-card";

/** Setup hint: points to Settings until required keys exist. */
async function SetupStatus() {
  await connection();
  const ready = requiredKeysReady(getKeyStatuses(loadEnv()));
  return ready ? (
    <>Your required keys are set.</>
  ) : (
    <>
      First,{" "}
      <Link className="text-accent" href="/settings">
        add your API keys
      </Link>
      .
    </>
  );
}

/** Month-to-date budget card. */
async function BudgetCard() {
  await connection();
  const summary = await budgetSummary(await getDb());
  return (
    <section className={`${CARD} p-6`}>
      <BudgetMeter summary={summary} />
    </section>
  );
}

/** Home: setup status and budget until runs arrive in phase 3. */
export default function Home() {
  return (
    <div className="space-y-6">
      <section className={`${CARD} p-8`}>
        <p className="text-mute">Welcome</p>
        <h1 className="text-3xl font-bold tracking-tight">What should Sherlock investigate?</h1>
        <p className="mt-3 text-mute">
          Runs arrive in phase 3.{" "}
          <Suspense fallback={null}>
            <SetupStatus />
          </Suspense>
        </p>
      </section>
      <Suspense fallback={<div className={`${CARD} h-28 animate-pulse`} aria-hidden />}>
        <BudgetCard />
      </Suspense>
    </div>
  );
}
