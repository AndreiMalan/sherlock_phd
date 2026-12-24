/**
 * Password lock (spec C6): a signed, expiring unlock cookie. Web Crypto only, so the same code
 * runs in the proxy and in server actions. The password itself is never stored in the cookie;
 * its hash is part of the signed message, so changing APP_PASSWORD signs everyone out.
 */
import { AUTH } from "@/lib/config/auth";

/** What the lock needs from the environment. */
export type LockEnv = { APP_PASSWORD?: string; SESSION_SECRET?: string };

/** The lock's state: off (no password), on (ready), or misconfigured (password without a usable secret). */
export type LockConfig =
  | { on: false }
  | { on: true; password: string; secret: string }
  | { on: true; misconfigured: string };

/** Read the lock settings; a password with a missing or short secret is a configuration error, not "open". */
export function lockConfig(env: LockEnv): LockConfig {
  const password = env.APP_PASSWORD?.trim();
  if (!password) return { on: false };
  const secret = env.SESSION_SECRET?.trim() ?? "";
  if (secret.length < AUTH.minSecretChars) {
    return { on: true, misconfigured: `SESSION_SECRET must be set to at least ${AUTH.minSecretChars} random characters.` };
  }
  return { on: true, password, secret };
}

const enc = new TextEncoder();

/** Bytes → base64url (no padding). */
function b64url(bytes: ArrayBuffer): string {
  let s = "";
  for (const b of new Uint8Array(bytes)) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/** HMAC-SHA256 of `message` with `secret`, base64url. */
async function hmac(secret: string, message: string): Promise<string> {
  const key = await crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return b64url(await crypto.subtle.sign("HMAC", key, enc.encode(message)));
}

/** SHA-256 of `text`, base64url. */
async function sha(text: string): Promise<string> {
  return b64url(await crypto.subtle.digest("SHA-256", enc.encode(text)));
}

/** Compare two strings in time that depends only on their length. */
export function safeEqual(a: string, b: string): boolean {
  const x = enc.encode(a);
  const y = enc.encode(b);
  let diff = x.length ^ y.length;
  for (let i = 0; i < Math.max(x.length, y.length); i++) diff |= (x[i] ?? 0) ^ (y[i] ?? 0);
  return diff === 0;
}

/** The signed message: expiry plus the password's hash. */
async function message(expiresMs: number, password: string): Promise<string> {
  return `sherlock:${expiresMs}:${await sha(password)}`;
}

/** A new unlock token, valid for `AUTH.sessionDays` from `now`: "<expiresMs>.<signature>". */
export async function signSession(cfg: { password: string; secret: string }, now: Date): Promise<string> {
  const expiresMs = now.getTime() + AUTH.sessionDays * 86_400_000;
  return `${expiresMs}.${await hmac(cfg.secret, await message(expiresMs, cfg.password))}`;
}

/** Is `token` a correctly signed, unexpired unlock token for this password and secret? */
export async function verifySession(token: string | undefined, cfg: { password: string; secret: string }, now: Date): Promise<boolean> {
  if (!token) return false;
  const dot = token.indexOf(".");
  if (dot < 1) return false;
  const expiresMs = Number(token.slice(0, dot));
  if (!Number.isSafeInteger(expiresMs) || expiresMs <= now.getTime()) return false;
  const expected = await hmac(cfg.secret, await message(expiresMs, cfg.password));
  return safeEqual(token.slice(dot + 1), expected);
}

/** Is the typed password right? (Constant-time over the hashes, so the length leaks nothing either.) */
export async function passwordMatches(typed: string, password: string): Promise<boolean> {
  return safeEqual(await sha(typed), await sha(password));
}

/** What the proxy does with a request. */
export type GateDecision = "allow" | "redirect" | "unauthorized" | "misconfigured";

/** True for paths that never need unlocking. */
export function isPublicPath(pathname: string): boolean {
  return AUTH.publicPrefixes.some((p) => (p.endsWith("/") ? pathname.startsWith(p) : pathname === p || pathname.startsWith(`${p}/`)));
}

/**
 * Decide a request: public paths and an unlocked browser pass; otherwise pages are sent to the
 * unlock page and API routes get 401. A misconfigured lock blocks everything except public paths.
 */
export async function gate(pathname: string, token: string | undefined, cfg: LockConfig, now: Date): Promise<GateDecision> {
  if (!cfg.on || isPublicPath(pathname)) return "allow";
  if ("misconfigured" in cfg) return "misconfigured";
  if (await verifySession(token, cfg, now)) return "allow";
  return pathname.startsWith("/api/") ? "unauthorized" : "redirect";
}

/** A safe place to return to after unlocking: a same-site path, never another origin. */
export function safeNext(next: string | null | undefined): string {
  if (!next || !next.startsWith("/") || next.startsWith("//") || next.startsWith("/\\") || next.startsWith(AUTH.unlockPath)) return "/";
  return next;
}
