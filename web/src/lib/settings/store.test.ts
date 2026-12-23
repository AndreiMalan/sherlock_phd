import { describe, it, expect, beforeEach } from "vitest";
import { createDb, type Db } from "@/lib/db/client";
import { getSetting, setSetting } from "./store";

let db: Db;
beforeEach(async () => {
  db = await createDb();
});

describe("settings store", () => {
  it("returns fallback when missing", async () => {
    expect(await getSetting(db, "nope", { a: 1 })).toEqual({ a: 1 });
  });
  it("upserts values", async () => {
    await setSetting(db, "k", { v: 1 });
    await setSetting(db, "k", { v: 2 });
    expect(await getSetting(db, "k", { v: 0 })).toEqual({ v: 2 });
  });
});
