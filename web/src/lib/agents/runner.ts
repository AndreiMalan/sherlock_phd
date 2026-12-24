import fs from "node:fs";
import path from "node:path";
import Anthropic from "@anthropic-ai/sdk";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import type { z } from "zod";
import { checkBudget, recordUsage } from "@/lib/budget/budget";
import { costUsd } from "@/lib/budget/cost";
import type { Env } from "@/lib/config/env";
import { AGENT_DEFAULTS, MODEL_FEATURES, MODEL_PRICING, type ModelId } from "@/lib/config/models";
import type { Db } from "@/lib/db/client";
import { AgentError, BudgetExceededError } from "./errors";

/** One structured-output agent call. */
export type StructuredCall<T> = {
  /** Agent name; also the fixture file name (`<agent>.json`). */
  agent: string;
  model: ModelId;
  system: string;
  /**
   * Cache the system prompt (prompt caching). Use when many calls share a long, stable system
   * prompt, e.g. the Screener's profile rubric across batches; run those calls sequentially.
   */
  cacheSystem?: boolean;
  /** Stream the response (required for long inputs/outputs and above the non-streaming token limit). */
  stream?: boolean;
  user: string;
  /**
   * Length of the start of `user` that several calls share word for word (e.g. the papers and gaps
   * every idea call sees): it is cached as a second prompt-cache breakpoint, so later calls read
   * it at a tenth of the input price instead of paying for it again. Requires `cacheSystem`.
   */
  cacheUserPrefix?: number;
  /** Output schema: the response is validated against it. */
  schema: z.ZodType<T>;
  maxTokens: number;
  effort: "low" | "medium" | "high" | "xhigh";
  /** Groups calls under one run for the per-run cap. */
  runId?: string;
  /** Upper-bound cost estimate, checked against the budget before the call. */
  estimateUsd: number;
};

/** Runs agent calls, either against Claude ("live") or saved outputs ("fixture"). */
export interface AgentRunner {
  readonly mode: "live" | "fixture";
  /** Run one call and return its validated output. */
  run<T>(call: StructuredCall<T>): Promise<T>;
}

/** The slice of the Anthropic client the runner uses (lets tests pass a fake). */
export type MessagesClient = {
  beta: { messages: { create: Anthropic["beta"]["messages"]["create"]; stream: Anthropic["beta"]["messages"]["stream"] } };
};

/**
 * Upper-bound cost of a call: input estimated from characters, output assumed to
 * use the whole `maxOutputTokens` budget (thinking counts as output).
 */
export function estimateCallUsd(model: ModelId, inputChars: number, maxOutputTokens: number): number {
  return costUsd(model, {
    inputTokens: Math.ceil(inputChars / AGENT_DEFAULTS.charsPerToken),
    outputTokens: maxOutputTokens,
  });
}

/** The model to bill: the one that answered (after a fallback) if we know its price, else the requested one. */
function billedModel(requested: ModelId, answered: string | undefined): ModelId {
  return answered && answered in MODEL_PRICING ? (answered as ModelId) : requested;
}

/**
 * The structured-output format for a schema, without the SDK helper's `parse` function. With
 * `parse`, the streaming helper parses the answer inside `finalMessage()` and throws on a
 * truncated answer before its usage is recorded and its `stop_reason` checked; Sherlock
 * validates the answer itself (`parseAnswer`) after both.
 */
export function jsonSchemaFormat<T>(schema: StructuredCall<T>["schema"]): { type: "json_schema"; schema: Record<string, unknown> } {
  const f = zodOutputFormat(schema as Parameters<typeof zodOutputFormat>[0]);
  return { type: f.type, schema: f.schema };
}

/** Validate a structured-output answer: JSON text against the call's schema. Returns null if it doesn't match. */
function parseAnswer<T>(text: string, schema: StructuredCall<T>["schema"]): T | null {
  try {
    const result = schema.safeParse(JSON.parse(text));
    return result.success ? result.data : null;
  } catch {
    return null; // not JSON
  }
}

/**
 * A runner that calls Claude. Every attempt is budget-checked first and its usage is
 * recorded afterwards, including refusals and malformed or truncated answers (they are billed too).
 * A malformed answer is retried once (spec §9); refusals and truncation are not, as a retry would repeat them.
 * Calls with `stream` use the streaming API (`finalMessage()`); non-streaming calls above
 * `AGENT_DEFAULTS.nonStreamingMaxTokens` are refused, since the API would time them out.
 */
export function createClaudeRunner(db: Db, client: MessagesClient): AgentRunner {
  return {
    mode: "live",
    async run<T>(call: StructuredCall<T>): Promise<T> {
      if (!call.stream && call.maxTokens > AGENT_DEFAULTS.nonStreamingMaxTokens) {
        throw new AgentError(call.agent, "too_many_tokens", `maxTokens ${call.maxTokens} exceeds the non-streaming limit.`);
      }
      for (let attempt = 0; ; attempt++) {
        const check = await checkBudget(db, { runId: call.runId, nextEstimateUsd: call.estimateUsd });
        if (!check.allowed) throw new BudgetExceededError(call.agent, check, call.estimateUsd);

        const fallback = MODEL_FEATURES[call.model].serverFallback
          ? { betas: [AGENT_DEFAULTS.fallbackBeta], fallbacks: "default" as const }
          : {};
        const params: Anthropic.Beta.Messages.MessageCreateParamsNonStreaming = {
          model: call.model,
          max_tokens: call.maxTokens,
          system: call.cacheSystem
            ? [{ type: "text" as const, text: call.system, cache_control: { type: "ephemeral" as const } }]
            : call.system,
          messages: [{ role: "user" as const, content: userContent(call) }],
          output_config: { effort: call.effort, format: jsonSchemaFormat(call.schema) },
          ...fallback,
        };
        const response = call.stream
          ? await client.beta.messages.stream(params).finalMessage()
          : await client.beta.messages.create(params);

        const u = response.usage;
        await recordUsage(db, {
          runId: call.runId,
          agent: call.agent,
          model: billedModel(call.model, response.model),
          inputTokens: u.input_tokens,
          outputTokens: u.output_tokens,
          cacheReadTokens: u.cache_read_input_tokens ?? 0,
          cacheWriteTokens: u.cache_creation_input_tokens ?? 0,
        });

        if (response.stop_reason === "refusal") {
          throw new AgentError(call.agent, "refusal", "Claude declined this request.");
        }
        if (response.stop_reason === "max_tokens") {
          throw new AgentError(call.agent, "max_tokens", `The answer was cut off at ${call.maxTokens} tokens.`);
        }
        const text = response.content.flatMap((b) => (b.type === "text" ? [b.text] : [])).join("");
        const parsed = parseAnswer(text, call.schema);
        if (parsed !== null) return parsed;
        if (attempt >= AGENT_DEFAULTS.malformedRetries) {
          throw new AgentError(call.agent, "invalid_output", `The answer did not match the expected format (${response.stop_reason}).`);
        }
      }
    },
  };
}

/**
 * The user message: plain text, or (with `cacheUserPrefix` and `cacheSystem`) the shared prefix
 * as a cached block followed by the rest.
 */
export function userContent(call: Pick<StructuredCall<unknown>, "user" | "cacheUserPrefix" | "cacheSystem">): string | Anthropic.Beta.Messages.BetaTextBlockParam[] {
  const n = call.cacheUserPrefix ?? 0;
  if (!call.cacheSystem || n <= 0 || n >= call.user.length) return call.user;
  return [
    { type: "text", text: call.user.slice(0, n), cache_control: { type: "ephemeral" } },
    { type: "text", text: call.user.slice(n) },
  ];
}

/** A runner that replays `<dir>/<agent>.json`, validated against the call's schema. No network, no cost. */
export function createFixtureRunner(dir: string): AgentRunner {
  return {
    mode: "fixture",
    async run<T>(call: StructuredCall<T>): Promise<T> {
      const file = path.join(dir, `${call.agent}.json`);
      if (!fs.existsSync(file)) {
        throw new AgentError(call.agent, "missing_fixture", `No fixture for "${call.agent}" at ${file}.`);
      }
      const parsed = parseAnswer(fs.readFileSync(file, "utf8"), call.schema);
      if (parsed === null) {
        throw new AgentError(call.agent, "invalid_output", `Fixture ${file} is not valid JSON for this agent's schema.`);
      }
      return parsed;
    },
  };
}

/**
 * The runner for this environment: fixture mode when `SHERLOCK_AGENT_MODE=fixture`,
 * otherwise live, which requires `ANTHROPIC_API_KEY`.
 */
export function getRunner(db: Db, env: Env): AgentRunner {
  if (env.SHERLOCK_AGENT_MODE === "fixture") {
    return createFixtureRunner(path.resolve(/*turbopackIgnore: true*/ process.cwd(), env.SHERLOCK_FIXTURE_DIR));
  }
  if (!env.ANTHROPIC_API_KEY) {
    throw new AgentError("runner", "missing_key", "Add ANTHROPIC_API_KEY to web/.env.local (see Settings → Keys).");
  }
  return createClaudeRunner(db, new Anthropic({ apiKey: env.ANTHROPIC_API_KEY }));
}
