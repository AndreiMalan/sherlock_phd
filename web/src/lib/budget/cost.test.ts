import { describe, it, expect } from "vitest";
import { costUsd } from "./cost";

describe("costUsd", () => {
  it("prices Opus input/output", () => {
    expect(costUsd("claude-opus-5-5", { inputTokens: 1_000_000, outputTokens: 100_000 })).toBeCloseTo(4 + 2, 6);
  });
  it("prices cache reads and writes", () => {
    expect(
      costUsd("claude-opus-5-5", { inputTokens: 0, outputTokens: 0, cacheReadTokens: 1_000_000, cacheWriteTokens: 1_000_000 }),
    ).toBeCloseTo(0.2 + 5, 6);
  });
  it("uses Haiku long-context tier above 100K prompt tokens", () => {
    expect(costUsd("claude-haiku-5-5", { inputTokens: 50_000, outputTokens: 0 })).toBeCloseTo(0.005, 6);
    expect(costUsd("claude-haiku-5-5", { inputTokens: 200_000, outputTokens: 0 })).toBeCloseTo(0.1, 6);
  });
});
