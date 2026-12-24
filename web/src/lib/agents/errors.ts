import type { BudgetCheck } from "@/lib/budget/budget";

/** Why an agent call produced no usable result. */
export type AgentFailure =
  | "refusal"
  | "max_tokens"
  | "invalid_output"
  | "missing_fixture"
  | "missing_key"
  | "too_many_tokens";

/** An agent call failed; `reason` is machine-readable, `message` is shown to the user. */
export class AgentError extends Error {
  /**
   * @param agent  Agent name, e.g. "profile-builder".
   * @param reason Machine-readable failure kind.
   * @param message Human-readable explanation.
   */
  constructor(
    readonly agent: string,
    readonly reason: AgentFailure,
    message: string,
  ) {
    super(message);
    this.name = "AgentError";
  }
}

/** A call was blocked before it was sent because it would exceed the run cap or monthly budget. */
export class BudgetExceededError extends Error {
  /**
   * @param agent Agent name.
   * @param check The failed budget check (which limit, spent so far, limit).
   * @param estimateUsd Estimated cost of the blocked call.
   */
  constructor(
    readonly agent: string,
    readonly check: Extract<BudgetCheck, { allowed: false }>,
    readonly estimateUsd: number,
  ) {
    const limit = check.reason === "run_cap" ? "per-run cap" : "monthly budget";
    super(
      `Stopped before calling Claude: this step (~$${estimateUsd.toFixed(2)}) would exceed your ${limit} ` +
        `($${check.spentUsd.toFixed(2)} of $${check.limitUsd.toFixed(2)} used). Raise it in Settings → Budget.`,
    );
    this.name = "BudgetExceededError";
  }
}
