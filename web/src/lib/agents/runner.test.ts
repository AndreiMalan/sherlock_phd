import os from "node:os";
import path from "node:path";
import fs from "node:fs";
import { describe, it, expect, beforeEach } from "vitest";
import { z } from "zod";
import { createDb, type Db } from "@/lib/db/client";
import { monthSpendUsd, runSpendUsd, saveBudgetSettings } from "@/lib/budget/budget";
import { loadEnv } from "@/lib/config/env";
import { AgentError, BudgetExceededError } from "./errors";
import {
  createClaudeRunner, createFixtureRunner, estimateCallUsd, getRunner, type MessagesClient, type StructuredCall,
} from "./runner";

const Out = z.object({ answer: z.string() });
type Out = z.infer<typeof Out>;

/** A call with sensible defaults; override per test. */
function call(over: Partial<StructuredCall<Out>> = {}): StructuredCall<Out> {
  return {
    agent: "tester", model: "claude-opus-5-5", system: "sys", user: "hello", schema: Out,
    maxTokens: 1000, effort: "high", runId: "run-1", estimateUsd: 0.1, ...over,
  };
}

/** A fake client returning `response` and remembering the params it got. */
function fakeClient(response: Record<string, unknown>) {
  const calls: Record<string, unknown>[] = [];
  const client = {
    beta: {
      messages: {
        parse: async (params: Record<string, unknown>) => {
          calls.push(params);
          return {
            model: "claude-opus-5-5",
            stop_reason: "end_turn",
            usage: { input_tokens: 1_000_000, output_tokens: 0, cache_read_input_tokens: null, cache_creation_input_tokens: null },
            parsed_output: { answer: "42" },
            ...response,
          };
        },
      },
    },
  } as unknown as MessagesClient;
  return { client, calls };
}

let db: Db;
beforeEach(async () => {
  db = await createDb();
});

describe("estimateCallUsd", () => {
  it("counts input from characters and the full output budget", () => {
    // 3.5M chars ≈ 1M tokens at $4 + 100K output at $20/M = $4 + $2
    expect(estimateCallUsd("claude-opus-5-5", 3_500_000, 100_000)).toBeCloseTo(6, 5);
  });
});

describe("createClaudeRunner", () => {
  it("sends the structured-output request with effort and refusal fallback, returns the parsed output and records usage", async () => {
    const { client, calls } = fakeClient({});
    const out = await createClaudeRunner(db, client).run(call());
    expect(out).toEqual({ answer: "42" });
    const p = calls[0] as { output_config: { effort: string; format: { type: string } } };
    expect(p).toMatchObject({
      model: "claude-opus-5-5", max_tokens: 1000, system: "sys",
      messages: [{ role: "user", content: "hello" }],
      betas: ["server-side-fallback-2026-07-01"], fallbacks: "default",
    });
    expect(p.output_config.effort).toBe("high");
    expect(p.output_config.format.type).toBe("json_schema");
    expect(await runSpendUsd(db, "run-1")).toBeCloseTo(4, 5); // 1M input tokens of Opus
  });

  it("does not call Claude when the budget would be exceeded", async () => {
    await saveBudgetSettings(db, { runCapUsd: 1, monthlyBudgetUsd: 30, warnAtFraction: 0.8 });
    const { client, calls } = fakeClient({});
    const err = await createClaudeRunner(db, client).run(call({ estimateUsd: 2 })).catch((e) => e);
    expect(err).toBeInstanceOf(BudgetExceededError);
    expect(err.message).toMatch(/per-run cap/);
    expect(calls).toHaveLength(0);
  });

  it.each([
    [{ stop_reason: "refusal", parsed_output: null }, "refusal"],
    [{ stop_reason: "max_tokens", parsed_output: null }, "max_tokens"],
    [{ stop_reason: "end_turn", parsed_output: null }, "invalid_output"],
  ])("raises AgentError for %j and still records the billed usage", async (response, reason) => {
    const { client } = fakeClient(response);
    const err = await createClaudeRunner(db, client).run(call()).catch((e) => e);
    expect(err).toBeInstanceOf(AgentError);
    expect(err.reason).toBe(reason);
    expect(await monthSpendUsd(db)).toBeGreaterThan(0);
  });

  it("bills the model that actually answered after a fallback", async () => {
    const { client } = fakeClient({ model: "claude-haiku-5-5" });
    await createClaudeRunner(db, client).run(call());
    // Haiku's price, at its long-context tier (1M tokens > 100K threshold): $0.50/M, not Opus's $4/M.
    expect(await runSpendUsd(db, "run-1")).toBeCloseTo(0.5, 5);
  });

  it("refuses maxTokens above the non-streaming limit before any request", async () => {
    const { client, calls } = fakeClient({});
    const err = await createClaudeRunner(db, client).run(call({ maxTokens: 50_000 })).catch((e) => e);
    expect(err.reason).toBe("too_many_tokens");
    expect(calls).toHaveLength(0);
  });
});

describe("createFixtureRunner", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sherlock-fixtures-"));
  fs.writeFileSync(path.join(dir, "tester.json"), JSON.stringify({ answer: "from fixture" }));
  fs.writeFileSync(path.join(dir, "bad.json"), JSON.stringify({ wrong: 1 }));

  it("replays a valid fixture without spending", async () => {
    expect(await createFixtureRunner(dir).run(call())).toEqual({ answer: "from fixture" });
    expect(await monthSpendUsd(db)).toBe(0);
  });

  it("rejects missing and invalid fixtures", async () => {
    await expect(createFixtureRunner(dir).run(call({ agent: "nope" }))).rejects.toMatchObject({ reason: "missing_fixture" });
    await expect(createFixtureRunner(dir).run(call({ agent: "bad" }))).rejects.toMatchObject({ reason: "invalid_output" });
  });
});

describe("getRunner", () => {
  it("chooses fixture mode, live mode with a key, and explains a missing key", () => {
    expect(getRunner(db, loadEnv({ SHERLOCK_AGENT_MODE: "fixture" })).mode).toBe("fixture");
    expect(getRunner(db, loadEnv({ ANTHROPIC_API_KEY: "sk-ant-test" })).mode).toBe("live");
    expect(() => getRunner(db, loadEnv({}))).toThrow(/ANTHROPIC_API_KEY/);
  });
});
