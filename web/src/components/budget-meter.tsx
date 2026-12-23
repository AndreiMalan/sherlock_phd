import type { BudgetSummary } from "@/lib/budget/budget";

const LEVEL_COLOR = { ok: "bg-ok", warn: "bg-warn", blocked: "bg-bad" } as const;
const LEVEL_TEXT = {
  ok: "Within budget",
  warn: "Approaching monthly budget",
  blocked: "Monthly budget reached; runs are paused",
} as const;

/** Month-to-date spend bar with traffic-light color. */
export function BudgetMeter({ summary }: { summary: BudgetSummary }) {
  const pct = Math.min(100, Math.round(summary.fraction * 100));
  return (
    <div>
      <div className="flex items-baseline justify-between">
        <span className="text-2xl font-bold tracking-tight">${summary.spentUsd.toFixed(2)}</span>
        <span className="text-sm text-mute">of ${summary.monthlyBudgetUsd.toFixed(2)} this month</span>
      </div>
      <div
        className="mt-2 h-2 overflow-hidden rounded bg-soft"
        role="progressbar"
        aria-label="Monthly budget used"
        aria-valuenow={pct}
        aria-valuemin={0}
        aria-valuemax={100}
      >
        <div className={`h-full rounded ${LEVEL_COLOR[summary.level]}`} style={{ width: `${pct}%` }} />
      </div>
      <p className="mt-2 text-sm text-mute">
        {LEVEL_TEXT[summary.level]} · per-run cap ${summary.runCapUsd.toFixed(2)}
      </p>
    </div>
  );
}
