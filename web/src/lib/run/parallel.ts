/**
 * Run `tasks` at the same time and wait for all of them, so every finished (paid) result is kept
 * by its task; then throw the first error, if any (a budget stop or Stop pauses the run as before).
 */
export async function settleAll<T>(tasks: (() => Promise<T>)[]): Promise<T[]> {
  const results = await Promise.allSettled(tasks.map((t) => t()));
  const failed = results.find((r): r is PromiseRejectedResult => r.status === "rejected");
  if (failed) throw failed.reason;
  return results.map((r) => (r as PromiseFulfilledResult<T>).value);
}

/** `list` in consecutive chunks of `size` (the last may be shorter). */
export function chunks<T>(list: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < list.length; i += Math.max(1, size)) out.push(list.slice(i, i + Math.max(1, size)));
  return out;
}
