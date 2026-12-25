/** The run report's "Claude cost" line. */
import { describe, expect, it } from "vitest";
import { costLabel, costLine } from "./cost-line";

describe("costLine", () => {
  it("lists every agent's cost, most expensive first, with the total", () => {
    const line = costLine([
      { agent: "reader", calls: 5, usd: 0.818 },
      { agent: "idea-reviser", calls: 3, usd: 1.669 },
      { agent: "screener", calls: 25, usd: 0.045 },
      { agent: "contrarian", calls: 1, usd: 0.291 },
    ]);
    expect(line).toBe("Claude cost $2.82: revising ideas $1.67 (3 calls) · reading $0.82 (5 calls) · Contrarian $0.29 (1 call) · screening $0.04 (25 calls)");
  });

  it("is empty when nothing was paid", () => {
    expect(costLine(undefined)).toBeNull();
    expect(costLine([])).toBeNull();
    expect(costLine([{ agent: "reader", calls: 0, usd: 0 }])).toBeNull();
  });

  it("names an unknown agent by itself", () => {
    expect(costLabel("gap-synthesizer")).toBe("gaps");
    expect(costLabel("new-agent")).toBe("new-agent");
  });
});
