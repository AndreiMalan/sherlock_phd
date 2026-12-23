import type { Env } from "@/lib/config/env";
import { KEY_SPECS, type KeySpec } from "@/lib/config/keys";

/** Display status of one credential. Never contains the raw value. */
export type KeyStatus = KeySpec & { present: boolean; valid: boolean; masked: string | null; note: string | null };

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const MASK = "••••";
const VISIBLE_CHARS = 4;

/** Mask a secret, showing at most the first and last 4 characters. */
export function maskSecret(value: string): string {
  if (value.length <= VISIBLE_CHARS * 2) return MASK;
  return `${value.slice(0, VISIBLE_CHARS)}…${value.slice(-VISIBLE_CHARS)}`;
}

/** Mask an email address as "a•••@domain". */
function maskEmail(value: string): string {
  const [user, domain] = value.split("@");
  return domain ? `${user.slice(0, 1)}•••@${domain}` : MASK;
}

/** Compute the status of every known credential from the environment. */
export function getKeyStatuses(env: Env): KeyStatus[] {
  return KEY_SPECS.map((spec) => {
    const raw = env[spec.envVar];
    const value = typeof raw === "string" ? raw.trim() : "";
    if (!value) return { ...spec, present: false, valid: false, masked: null, note: null };
    if (spec.kind === "email") {
      const valid = EMAIL_RE.test(value);
      return { ...spec, present: true, valid, masked: maskEmail(value), note: valid ? null : "Not a valid email address" };
    }
    return { ...spec, present: true, valid: true, masked: maskSecret(value), note: null };
  });
}

/** True when every required credential is present and valid. */
export function requiredKeysReady(statuses: KeyStatus[]): boolean {
  return statuses.filter((s) => s.required).every((s) => s.present && s.valid);
}
