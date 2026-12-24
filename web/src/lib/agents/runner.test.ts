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
  createClaudeRunner, createFixtureRunner, estimateCallUsd, getRunner, userContent, type MessagesClient, type StructuredCall,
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

/**
 * A fake client. Each call returns the next of `responses` (the last one repeats),
 * merged over a valid answer; it remembers the params it got.
 */
function fakeClient(...responses: Record<string, unknown>[]) {
  const calls: Record<string, unknown>[] = [];
  const client = {
    beta: {
      messages: {
        create: async (params: Record<string, unknown>) => {
          calls.push(params);
          const over = responses[Math.min(calls.length - 1, responses.length - 1)] ?? {};
          return {
            model: "claude-opus-5-5",
            stop_reason: "end_turn",
            usage: { input_tokens: 1_000_000, output_tokens: 0, cache_read_input_tokens: null, cache_creation_input_tokens: null },
            content: [{ type: "thinking", thinking: "..." }, { type: "text", text: JSON.stringify({ answer: "42" }) }],
            ...over,
          };
        },
      },
    },
  } as unknown as MessagesClient;
  return { client, calls };
}

/** Content blocks holding `text` as the answer. */
const answer = (text: string) => ({ content: [{ type: "text", text }] });

let db: Db;
beforeEach(async () => {
  db = await createDb();
});

describe("estimateCallUsd", () => {
  it("counts input from characters and the full output budget", () => {
    // 2.8M chars ≈ 1M tokens at $4 + 100K output at $20/M = $4 + $2
    expect(estimateCallUsd("claude-opus-5-5", 2_800_000, 100_000)).toBeCloseTo(6, 5);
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

  it("streams when asked, allowing output budgets above the non-streaming limit", async () => {
    const { client, calls } = fakeClient({});
    const streamed: Record<string, unknown>[] = [];
    (client.beta.messages as unknown as { stream: unknown }).stream = (params: Record<string, unknown>) => {
      streamed.push(params);
      return { finalMessage: () => (client.beta.messages.create as unknown as (p: unknown) => Promise<unknown>)(params) };
    };
    const out = await createClaudeRunner(db, client).run(call({ stream: true, maxTokens: 32_000 }));
    expect(out).toEqual({ answer: "42" });
    expect(streamed).toHaveLength(1);
    expect(streamed[0]).toMatchObject({ max_tokens: 32_000 });
    expect(calls).toHaveLength(1); // the fake's finalMessage reuses create, so usage is still recorded once
    // No SDK `parse` function in the format: with it, the real stream helper would parse (and throw
    // on a truncated answer) inside finalMessage(), before usage is recorded and stop_reason checked.
    const format = (streamed[0].output_config as { format: Record<string, unknown> }).format;
    expect(format).not.toHaveProperty("parse");
    expect(Object.keys(format).sort()).toEqual(["schema", "type"]);
    const err = await createClaudeRunner(db, client).run(call({ maxTokens: 32_000 })).catch((e) => e);
    expect(err.reason).toBe("too_many_tokens");
  });

  it("sends no fallback to Haiku (it has none) and caches the system prompt when asked", async () => {
    const { client, calls } = fakeClient({ model: "claude-haiku-5-5" });
    await createClaudeRunner(db, client).run(call({ model: "claude-haiku-5-5", cacheSystem: true }));
    const p = calls[0];
    expect(p).not.toHaveProperty("fallbacks");
    expect(p).not.toHaveProperty("betas");
    expect(p.system).toEqual([{ type: "text", text: "sys", cache_control: { type: "ephemeral" } }]);
  });

  it("caches a shared start of the user message as a second breakpoint", async () => {
    const { client, calls } = fakeClient({});
    await createClaudeRunner(db, client).run(call({ cacheSystem: true, user: "SHARED CONTEXT|ask", cacheUserPrefix: 15 }));
    expect(calls[0].messages).toEqual([
      { role: "user", content: [{ type: "text", text: "SHARED CONTEXT|", cache_control: { type: "ephemeral" } }, { type: "text", text: "ask" }] },
    ]);
    // Plain text without the system cache, or when the prefix is empty or the whole message.
    expect(userContent({ user: "abc", cacheUserPrefix: 2 })).toBe("abc");
    expect(userContent({ user: "abc", cacheUserPrefix: 0, cacheSystem: true })).toBe("abc");
    expect(userContent({ user: "abc", cacheUserPrefix: 3, cacheSystem: true })).toBe("abc");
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
    [{ stop_reason: "refusal", content: [] }, "refusal"],
    [{ stop_reason: "max_tokens", ...answer('{"answer": "tru') }, "max_tokens"],
  ])("raises AgentError for %j without retrying, and still records the billed usage", async (response, reason) => {
    const { client, calls } = fakeClient(response);
    const err = await createClaudeRunner(db, client).run(call()).catch((e) => e);
    expect(err).toBeInstanceOf(AgentError);
    expect(err.reason).toBe(reason);
    expect(calls).toHaveLength(1);
    expect(await monthSpendUsd(db)).toBeCloseTo(4, 5);
  });

  it("retries a malformed answer once and returns the valid retry; both attempts are billed", async () => {
    const { client, calls } = fakeClient(answer('{"wrong": 1}'), {});
    expect(await createClaudeRunner(db, client).run(call())).toEqual({ answer: "42" });
    expect(calls).toHaveLength(2);
    expect(await runSpendUsd(db, "run-1")).toBeCloseTo(8, 5);
  });

  it("gives up after the retry when the answer is still malformed (not JSON, then wrong shape)", async () => {
    const { client, calls } = fakeClient(answer("Sure! Here is"), answer('{"answer": 5}'));
    const err = await createClaudeRunner(db, client).run(call()).catch((e) => e);
    expect(err).toMatchObject({ reason: "invalid_output" });
    expect(calls).toHaveLength(2);
    expect(await runSpendUsd(db, "run-1")).toBeCloseTo(8, 5);
  });

  it("checks the budget again before the retry", async () => {
    await saveBudgetSettings(db, { runCapUsd: 5, monthlyBudgetUsd: 30, warnAtFraction: 0.8 });
    const { client, calls } = fakeClient(answer("{}"));
    // First attempt costs $4; a second $1.5-estimate attempt would exceed the $5 cap.
    const err = await createClaudeRunner(db, client).run(call({ estimateUsd: 1.5 })).catch((e) => e);
    expect(err).toBeInstanceOf(BudgetExceededError);
    expect(calls).toHaveLength(1);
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
  fs.writeFileSync(path.join(dir, "broken.json"), "{ not json");

  it("replays a valid fixture without spending", async () => {
    expect(await createFixtureRunner(dir).run(call())).toEqual({ answer: "from fixture" });
    expect(await monthSpendUsd(db)).toBe(0);
  });

  it("rejects missing and invalid fixtures", async () => {
    await expect(createFixtureRunner(dir).run(call({ agent: "nope" }))).rejects.toMatchObject({ reason: "missing_fixture" });
    await expect(createFixtureRunner(dir).run(call({ agent: "bad" }))).rejects.toMatchObject({ reason: "invalid_output" });
    await expect(createFixtureRunner(dir).run(call({ agent: "broken" }))).rejects.toMatchObject({ reason: "invalid_output" });
  });
});

describe("getRunner", () => {
  it("chooses fixture mode, live mode with a key, and explains a missing key", () => {
    expect(getRunner(db, loadEnv({ SHERLOCK_AGENT_MODE: "fixture" })).mode).toBe("fixture");
    expect(getRunner(db, loadEnv({ ANTHROPIC_API_KEY: "sk-ant-test" })).mode).toBe("live");
    expect(() => getRunner(db, loadEnv({}))).toThrow(/ANTHROPIC_API_KEY/);
  });
});
