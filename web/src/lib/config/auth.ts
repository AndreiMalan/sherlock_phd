/** Password lock settings (spec C6). The password and the signing secret come from the environment. */
export const AUTH = {
  /** Name of the unlock cookie. */
  cookie: "sherlock_session",
  /** How long one unlock lasts. */
  sessionDays: 30,
  /** Pause after a wrong password, to slow guessing. */
  failDelayMs: 1_000,
  /** Shortest accepted SESSION_SECRET. */
  minSecretChars: 32,
  /** Paths reachable without unlocking: the unlock page and the Cron route (it has its own secret). */
  publicPrefixes: ["/unlock", "/api/cron/"],
  /** Where a locked page is sent. */
  unlockPath: "/unlock",
} as const;
