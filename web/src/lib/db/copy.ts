import { getTableColumns, getTableName, is, sql } from "drizzle-orm";
import { getTableConfig, PgTable } from "drizzle-orm/pg-core";
import { DB_LIMITS } from "@/lib/config/db";
import type { Db } from "./client";
import * as schema from "./schema";

/** Rows copied per table. */
export type CopyReport = { table: string; rows: number }[];

/** Every table in Sherlock's schema. */
export function schemaTables(): PgTable[] {
  return (Object.values(schema) as unknown[]).filter((t): t is PgTable => is(t, PgTable));
}

/** Tables ordered so that every table comes after the tables its foreign keys point to. */
export function insertOrder(tables: PgTable[]): PgTable[] {
  const deps = new Map(tables.map((t) => [t, getTableConfig(t).foreignKeys.map((fk) => fk.reference().foreignTable).filter((f) => f !== t)]));
  const done = new Set<PgTable>();
  const out: PgTable[] = [];
  /** Depth-first: dependencies first. */
  const visit = (t: PgTable, path: Set<PgTable>) => {
    if (done.has(t)) return;
    if (path.has(t)) throw new Error(`Foreign keys form a cycle at ${getTableName(t)}`);
    path.add(t);
    for (const d of deps.get(t) ?? []) visit(d, path);
    path.delete(t);
    done.add(t);
    out.push(t);
  };
  for (const t of tables) visit(t, new Set());
  return out;
}

/** Split rows into insert batches by count and approximate size (full texts are large). */
export function batches<T>(rows: T[], maxRows: number = DB_LIMITS.copyBatchRows, maxBytes: number = DB_LIMITS.copyBatchBytes): T[][] {
  const out: T[][] = [];
  let cur: T[] = [];
  let bytes = 0;
  for (const r of rows) {
    const size = JSON.stringify(r).length;
    if (cur.length && (cur.length >= maxRows || bytes + size > maxBytes)) {
      out.push(cur);
      cur = [];
      bytes = 0;
    }
    cur.push(r);
    bytes += size;
  }
  if (cur.length) out.push(cur);
  return out;
}

/** Number of rows in a table. */
async function countRows(db: Db, t: PgTable): Promise<number> {
  const [r] = await db.select({ n: sql<number>`count(*)::int` }).from(t);
  return Number(r.n);
}

/**
 * Copy every table from `from` (the local PGlite database) into `to` (an empty, migrated Postgres
 * such as Neon), in foreign-key order, then move each serial id sequence past the copied ids.
 * Refuses a target that already has data, so nothing online is ever overwritten.
 */
export async function copyAll(from: Db, to: Db): Promise<CopyReport> {
  const tables = insertOrder(schemaTables());
  for (const t of tables) {
    if ((await countRows(to, t)) > 0) throw new Error(`The target database is not empty (table ${getTableName(t)} has rows). Nothing was copied.`);
  }
  const report: CopyReport = [];
  for (const t of tables) {
    const rows = await from.select().from(t);
    for (const b of batches(rows)) await to.insert(t).values(b);
    for (const col of Object.values(getTableColumns(t))) {
      if (col.columnType !== "PgSerial") continue;
      const name = getTableName(t);
      await to.execute(
        sql`select setval(pg_get_serial_sequence(${`"${name}"`}, ${col.name}), coalesce((select max(${sql.identifier(col.name)}) from ${sql.identifier(name)}), 0) + 1, false)`,
      );
    }
    report.push({ table: getTableName(t), rows: rows.length });
  }
  return report;
}
