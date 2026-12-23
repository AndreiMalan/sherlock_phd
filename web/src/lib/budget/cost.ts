import { MODEL_PRICING, type ModelId } from "@/lib/config/models";

/** Token counts from one Claude response's `usage` block. */
export type TokenUsage = { inputTokens: number; outputTokens: number; cacheReadTokens?: number; cacheWriteTokens?: number };

const PER_MILLION = 1_000_000;

/**
 * Cost in USD of one call. The prompt size (input + cache read + cache write)
 * decides whether a model's long-context tier applies.
 */
export function costUsd(model: ModelId, usage: TokenUsage): number {
  const pricing = MODEL_PRICING[model];
  const cacheRead = usage.cacheReadTokens ?? 0;
  const cacheWrite = usage.cacheWriteTokens ?? 0;
  const promptTokens = usage.inputTokens + cacheRead + cacheWrite;
  const tier =
    pricing.longContext && pricing.longContextThreshold && promptTokens > pricing.longContextThreshold
      ? pricing.longContext
      : pricing.base;
  return (
    (usage.inputTokens * tier.input +
      usage.outputTokens * tier.output +
      cacheRead * tier.cacheRead +
      cacheWrite * tier.cacheWrite) /
    PER_MILLION
  );
}
