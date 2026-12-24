/** Database connection tunables (Postgres/Neon online; PGlite locally needs none). */
export const DB_LIMITS = {
  /** Connections per server instance; serverless functions need few. */
  poolMax: 5,
  /** Close idle connections after this long (Neon scales to zero when idle). */
  idleTimeoutMs: 10_000,
  /** Advisory lock id held while migrations run, so parallel cold starts don't race. */
  migrationLockKey: 727_001,
  /** Rows per insert when copying a database. */
  copyBatchRows: 500,
  /** Approximate JSON size per insert when copying (full texts are large). */
  copyBatchBytes: 2_000_000,
} as const;
