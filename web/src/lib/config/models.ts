/** Claude models Sherlock uses. */
export type ModelId = "claude-opus-5-5" | "claude-haiku-5-5";

/** Price tier in USD per million tokens. */
export type PriceTier = { input: number; output: number; cacheRead: number; cacheWrite: number };

/** Pricing per model; `longContext` applies when a prompt exceeds `longContextThreshold` input tokens. */
export const MODEL_PRICING: Record<
  ModelId,
  { base: PriceTier; longContextThreshold?: number; longContext?: PriceTier }
> = {
  "claude-opus-5-5": { base: { input: 4, output: 20, cacheRead: 0.2, cacheWrite: 5 } },
  "claude-haiku-5-5": {
    base: { input: 0.1, output: 0.5, cacheRead: 0.01, cacheWrite: 0.125 },
    longContextThreshold: 100_000,
    longContext: { input: 0.5, output: 2.5, cacheRead: 0.05, cacheWrite: 0.625 },
  },
};

/**
 * Per-model API features. Server-side refusal fallback exists for Opus 5.5; Haiku 5.5 has none,
 * and sending `fallbacks` to it is at best ignored (a list returns 400), so it is left out.
 */
export const MODEL_FEATURES: Record<ModelId, { serverFallback: boolean }> = {
  "claude-opus-5-5": { serverFallback: true },
  "claude-haiku-5-5": { serverFallback: false },
};

/** Default model per agent role (overridable in Settings in a later phase). */
export const MODEL_ROLES = {
  profileBuilder: "claude-opus-5-5",
  screener: "claude-haiku-5-5",
  reader: "claude-opus-5-5",
  gapSynthesizer: "claude-opus-5-5",
  ideaGenerator: "claude-opus-5-5",
  contrarian: "claude-opus-5-5",
  radar: "claude-opus-5-5",
} as const satisfies Record<string, ModelId>;

/** Budget defaults (spec §8). */
export const BUDGET_DEFAULTS = { runCapUsd: 5, monthlyBudgetUsd: 30, warnAtFraction: 0.8 } as const;

/** Run defaults (spec §8). */
export const RUN_DEFAULTS = {
  /** Lowered from 10 by the user (2026-12-24): cheaper runs; 10/15/20 stay selectable. */
  papersPerRun: 5,
  papersPerRunOptions: [5, 10, 15, 20],
  /** Papers screened per run. Raised from the spec's 300 by the user (2026-12-24) after the recall validation. */
  maxCandidates: 500,
} as const;

/** Agent-call defaults. */
export const AGENT_DEFAULTS = {
  /**
   * Characters per token for pre-call estimates. Measured on the user's papers: 221K chars = 76K tokens
   * (2.9/token); 2.8 keeps estimates conservative (was 3.5, which under-estimated input by ~20%).
   */
  charsPerToken: 2.8,
  /** Above this `max_tokens` the SDK requires streaming (10-minute non-streaming limit). */
  nonStreamingMaxTokens: 21_000,
  /** Extra attempts after an answer that doesn't match the schema (spec §9: one retry). */
  malformedRetries: 1,
  /** Beta that enables the server-side refusal fallback. */
  fallbackBeta: "server-side-fallback-2026-07-01",
} as const;
