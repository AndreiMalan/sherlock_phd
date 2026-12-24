import fs from "node:fs";
import path from "node:path";

/** Name of the lock file placed inside the PGlite data directory. */
export const LOCK_FILE_NAME = ".sherlock.lock";

/** True if a process with this pid is currently running. */
function isProcessAlive(pid: number): boolean {
  try {
    process.kill(pid, 0); // signal 0 checks existence without affecting the process
    return true;
  } catch (e) {
    // EPERM means it exists but belongs to another user: still alive.
    return (e as NodeJS.ErrnoException).code === "EPERM";
  }
}

/**
 * Claim exclusive use of a PGlite data directory for this process.
 *
 * PGlite does not lock its directory, and two processes writing the same
 * directory can corrupt it (e.g. the CLI importer while the app runs). The lock
 * is re-entrant for the same process (Next.js hot reload), stale locks from dead
 * processes are taken over, and the file is removed when this process exits.
 *
 * @throws Error when another live process holds the lock.
 */
export function acquireDataDirLock(dataDir: string): void {
  fs.mkdirSync(dataDir, { recursive: true });
  const lockPath = path.join(dataDir, LOCK_FILE_NAME);
  if (fs.existsSync(lockPath)) {
    const holder = Number.parseInt(fs.readFileSync(lockPath, "utf8").trim(), 10);
    if (holder === process.pid) return;
    if (Number.isInteger(holder) && holder > 0 && isProcessAlive(holder)) {
      throw new Error(
        `Sherlock's database (${dataDir}) is already in use by process ${holder}. ` +
          "Close the other Sherlock window or script, then try again.",
      );
    }
  }
  fs.writeFileSync(lockPath, String(process.pid));
  process.once("exit", () => {
    try {
      if (fs.readFileSync(lockPath, "utf8").trim() === String(process.pid)) fs.unlinkSync(lockPath);
    } catch {
      // Lock already gone: nothing to clean up.
    }
  });
}
