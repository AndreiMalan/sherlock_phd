import { SOURCE_DEFAULTS } from "@/lib/config/run";

/** A failed HTTP request. The message never contains the URL's query string (it may hold an API key). */
export class HttpError extends Error {
  /**
   * @param status HTTP status, or 0 for network/timeout errors.
   * @param where  Host and path only, safe to show.
   */
  constructor(
    readonly status: number,
    readonly where: string,
    detail: string,
  ) {
    super(`${where}: ${status ? `HTTP ${status}` : "network error"}${detail ? ` (${detail})` : ""}`);
    this.name = "HttpError";
  }
}

/** Options for {@link fetchJson}; the defaults come from SOURCE_DEFAULTS. */
export type FetchOptions = {
  headers?: Record<string, string>;
  timeoutMs?: number;
  retries?: number;
  backoffMs?: number;
  maxBackoffMs?: number;
  /** Secrets (API keys) to blank out of any error text. */
  redact?: string[];
  /** Injected for tests. */
  fetchImpl?: typeof fetch;
  /** Injected for tests (so retries don't really wait). */
  sleep?: (ms: number) => Promise<void>;
};

/** Host + path of a URL, without query string (which may contain keys). */
export function safeWhere(url: string): string {
  try {
    const u = new URL(url);
    return `${u.host}${u.pathname}`;
  } catch {
    return "request";
  }
}

/** Should this status be retried? Rate limits and server errors only. */
const retryable = (status: number) => status === 429 || status >= 500;

/** Delay before the next attempt: Retry-After (seconds) if given, else exponential backoff; both capped. */
function delayFor(attempt: number, retryAfter: string | null, o: Required<Pick<FetchOptions, "backoffMs" | "maxBackoffMs">>): number {
  const seconds = retryAfter ? Number(retryAfter) : NaN;
  const ms = Number.isFinite(seconds) ? seconds * 1000 : o.backoffMs * 2 ** attempt;
  return Math.min(ms, o.maxBackoffMs);
}

/**
 * GET a JSON document with a timeout, retrying 429/5xx/network errors with backoff.
 * Throws HttpError (without the query string) when attempts run out or on other 4xx.
 */
export async function fetchJson<T>(url: string, opts: FetchOptions = {}): Promise<T> {
  return (await (await fetchOk(url, opts)).json()) as T;
}

/** GET a text document (RSS, Atom, HTML) with the same timeout, retries and safe errors as {@link fetchJson}. */
export async function fetchText(url: string, opts: FetchOptions = {}): Promise<string> {
  return (await fetchOk(url, opts)).text();
}

/** GET with a timeout and retries; returns the OK response or throws HttpError without the query string. */
async function fetchOk(url: string, opts: FetchOptions): Promise<Response> {
  const o = {
    timeoutMs: opts.timeoutMs ?? SOURCE_DEFAULTS.timeoutMs,
    retries: opts.retries ?? SOURCE_DEFAULTS.retries,
    backoffMs: opts.backoffMs ?? SOURCE_DEFAULTS.backoffMs,
    maxBackoffMs: opts.maxBackoffMs ?? SOURCE_DEFAULTS.maxBackoffMs,
  };
  const doFetch = opts.fetchImpl ?? fetch;
  const sleep = opts.sleep ?? ((ms: number) => new Promise((r) => setTimeout(r, ms)));
  const where = safeWhere(url);
  for (let attempt = 0; ; attempt++) {
    let res: Response;
    try {
      res = await doFetch(url, { headers: opts.headers, signal: AbortSignal.timeout(o.timeoutMs) });
    } catch (e) {
      if (attempt >= o.retries) throw new HttpError(0, where, e instanceof Error ? e.name : "failed");
      await sleep(delayFor(attempt, null, o));
      continue;
    }
    if (res.ok) return res;
    if (!retryable(res.status) || attempt >= o.retries) {
      let body = (await res.text().catch(() => "")).replace(/\s+/g, " ");
      for (const secret of opts.redact ?? []) if (secret) body = body.split(secret).join("•••");
      body = body.slice(0, 200);
      throw new HttpError(res.status, where, body);
    }
    await sleep(delayFor(attempt, res.headers.get("retry-after"), o));
  }
}
