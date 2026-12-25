import type { AgentCost } from "@/lib/budget/budget";
import { COST_LABELS } from "@/lib/config/ui";

/** The run report's name for an agent's calls (its own name when it has no label). */
export function costLabel(agent: string): string {
  return COST_LABELS.find((c) => c.agent === agent)?.label ?? agent;
}

/**
 * The run report's cost line, most expensive part first, e.g.
 * "Claude cost $2.41: reading $0.82 (5 calls) · revising ideas $0.80 (4 calls) · …"; null if nothing was spent.
 */
export function costLine(costs: AgentCost[] | undefined): string | null {
  const paid = (costs ?? []).filter((c) => c.usd > 0);
  if (!paid.length) return null;
  const total = paid.reduce((a, c) => a + c.usd, 0);
  const parts = [...paid]
    .sort((a, b) => b.usd - a.usd)
    .map((c) => `${costLabel(c.agent)} $${c.usd.toFixed(2)} (${c.calls} call${c.calls === 1 ? "" : "s"})`);
  return `Claude cost $${total.toFixed(2)}: ${parts.join(" · ")}`;
}
