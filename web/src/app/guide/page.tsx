import { Suspense } from "react";
import Link from "next/link";
import { io } from "next/cache";
import { getDb } from "@/lib/db/client";
import { GUIDE_TASKS, type GuideCostKey } from "@/lib/guide/content";
import { guideCosts, type CostLine, type GuideCosts } from "@/lib/guide/costs";

const CARD = "rounded-[22px] border border-line bg-card p-6";

/** "$0.12" with two decimals. */
const usd = (n: number) => `$${n.toFixed(2)}`;

/** One cost line: the upper bound and, once something has run, the user's own average. */
function CostText({ line, unit }: { line: CostLine; unit: string }) {
  if (line.upToUsd === null && line.typicalUsd === null) return <>Shown once your research profile exists.</>;
  return (
    <>
      {line.upToUsd !== null && <>Up to {usd(line.upToUsd)} {unit}</>}
      {line.upToUsd !== null && line.typicalUsd !== null && " · "}
      {line.typicalUsd !== null && <>your average so far: {usd(line.typicalUsd)}</>}
    </>
  );
}

/** The cost sentence for a task. */
function TaskCost({ cost, costs }: { cost: GuideCostKey; costs: GuideCosts }) {
  if (cost === "free") return <>Free: no Claude call.</>;
  if (cost === "setup") return <>API keys and JCR: free. Profile: one Claude call per theme, estimate on the button.</>;
  const unit: Record<Exclude<GuideCostKey, "free" | "setup">, string> = {
    run: `per run (all your themes, top ${costs.topN})`,
    digest: "per digest",
    readPaper: "per paper read again",
    gapsAndIdeas: "per theme, included in the run",
    radar: "per refresh with new items",
  };
  return <CostText line={costs[cost]} unit={unit[cost]} />;
}

/** The guide body; costs are live (estimates and averages from this database). */
async function Guide() {
  await io();
  const costs = await guideCosts(await getDb());
  return (
    <>
      <section className={CARD} aria-label="Costs">
        <h2 className="text-lg font-semibold">What it costs</h2>
        <p className="mt-1 text-sm text-mute">
          Searching the databases, voting, saving and the Library are free. Only Claude costs money, and every button that calls
          Claude shows the most it can cost before you press it. Real costs are usually well below that bound. Sherlock stops
          before a call that would cross your per-run cap ({usd(costs.runCapUsd)}) or monthly budget ({usd(costs.monthlyBudgetUsd)};{" "}
          {usd(costs.spentUsd)} used this month). Change both in{" "}
          <Link className="text-accent" href="/settings">
            Settings
          </Link>
          .
        </p>
      </section>
      <ol className="space-y-4">
        {GUIDE_TASKS.map((t, i) => (
          <li key={t.id} id={t.id} className={`${CARD} scroll-mt-24`}>
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <h2 className="text-lg font-semibold">
                {i + 1}. {t.goal}
              </h2>
              <Link className="text-sm text-accent" href={t.where.href}>
                Go to {t.where.label} →
              </Link>
            </div>
            <ol className="mt-3 list-decimal space-y-1.5 pl-5 text-sm">
              {t.steps.map((s) => (
                <li key={s}>{s}</li>
              ))}
            </ol>
            {t.tip && <p className="mt-3 text-sm text-mute">Tip: {t.tip}</p>}
            <p className="mt-3 text-sm">
              <span className="font-medium">Cost: </span>
              <TaskCost cost={t.cost} costs={costs} />
            </p>
          </li>
        ))}
      </ol>
    </>
  );
}

/** "How to use Sherlock": every workflow, step by step, with what it costs. */
export default function Page() {
  return (
    <div className="space-y-6">
      <section className={CARD}>
        <h1 className="text-2xl font-bold tracking-tight">How to use Sherlock</h1>
        <p className="mt-1 text-sm text-mute">Pick what you want to do; each card says where to click and what it costs.</p>
        <nav aria-label="Guide topics" className="mt-4 flex flex-wrap gap-2">
          {GUIDE_TASKS.map((t) => (
            <a key={t.id} href={`#${t.id}`} className="rounded-full bg-soft px-3 py-1 text-sm text-ink hover:text-accent">
              {t.goal}
            </a>
          ))}
        </nav>
      </section>
      <Suspense fallback={<div className={`${CARD} h-40 animate-pulse`} aria-hidden />}>
        <Guide />
      </Suspense>
    </div>
  );
}
