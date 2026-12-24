import type { PGlite } from "@electric-sql/pglite";
import os from "node:os";
import path from "node:path";
import fs from "node:fs";
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { closeDb, getDb } from "./client";
import { LOCK_FILE_NAME } from "./lock";

let dir: string;
const originalDir = process.env.PGLITE_DIR;

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "sherlock-db-"));
  process.env.PGLITE_DIR = dir;
});

afterEach(async () => {
  await closeDb();
  if (originalDir === undefined) delete process.env.PGLITE_DIR;
  else process.env.PGLITE_DIR = originalDir;
});

describe("getDb / closeDb", () => {
  it("returns one shared, migrated database per process", async () => {
    const [a, b] = await Promise.all([getDb(), getDb()]);
    expect(a).toBe(b);
    const res = await (a.$client as PGlite).query<{ n: number }>("select count(*)::int as n from settings");
    expect(res.rows[0].n).toBe(0);
  });

  it("persists data across close and reopen", async () => {
    const db = await getDb();
    await (db.$client as PGlite).exec(`insert into settings (key, value) values ('k', '"v"')`);
    await closeDb();
    const reopened = await getDb();
    const res = await (reopened.$client as PGlite).query<{ value: string }>("select value from settings where key = 'k'");
    expect(res.rows[0].value).toBe("v");
  });

  it("does not cache a failed open: retries once the lock is free", async () => {
    // Another live process (the test runner's parent) holds the lock.
    fs.writeFileSync(path.join(dir, LOCK_FILE_NAME), String(process.ppid));
    await expect(getDb()).rejects.toThrow(/already in use/);
    fs.unlinkSync(path.join(dir, LOCK_FILE_NAME));
    await expect(getDb()).resolves.toBeDefined();
  });

  it("closeDb is safe when nothing is open", async () => {
    await expect(closeDb()).resolves.toBeUndefined();
  });
});
