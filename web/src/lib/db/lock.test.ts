import os from "node:os";
import path from "node:path";
import fs from "node:fs";
import { describe, it, expect, beforeEach } from "vitest";
import { acquireDataDirLock, LOCK_FILE_NAME } from "./lock";

let dir: string;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "sherlock-lock-"));
});

describe("acquireDataDirLock", () => {
  it("creates a lock file with our pid", () => {
    acquireDataDirLock(dir);
    expect(fs.readFileSync(path.join(dir, LOCK_FILE_NAME), "utf8").trim()).toBe(String(process.pid));
  });

  it("allows the same process to re-acquire (hot reload)", () => {
    acquireDataDirLock(dir);
    expect(() => acquireDataDirLock(dir)).not.toThrow();
  });

  it("refuses when another live process holds the lock", () => {
    // The parent process (the test runner) is alive and is not us.
    fs.writeFileSync(path.join(dir, LOCK_FILE_NAME), String(process.ppid));
    expect(() => acquireDataDirLock(dir)).toThrow(/already in use/);
  });

  it("takes over a stale lock from a dead process", () => {
    fs.writeFileSync(path.join(dir, LOCK_FILE_NAME), "2147483646");
    acquireDataDirLock(dir);
    expect(fs.readFileSync(path.join(dir, LOCK_FILE_NAME), "utf8").trim()).toBe(String(process.pid));
  });

  it("takes over an unreadable lock file", () => {
    fs.writeFileSync(path.join(dir, LOCK_FILE_NAME), "garbage");
    expect(() => acquireDataDirLock(dir)).not.toThrow();
  });
});
