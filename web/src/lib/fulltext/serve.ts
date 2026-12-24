import os from "node:os";
import path from "node:path";
import { isHosted, resolveDataPath, type Env } from "@/lib/config/env";
import { FULLTEXT_LIMITS } from "@/lib/config/fulltext";

/** Where downloaded open-access PDFs are kept: the app's data folder, or (online, read-only disk) the temp folder. */
export function fulltextStoreDir(env: Env): string {
  return isHosted(env) ? path.join(os.tmpdir(), "sherlock-fulltext") : path.resolve(/*turbopackIgnore: true*/ FULLTEXT_LIMITS.storeDir);
}

/** The folders Sherlock may serve PDFs from: the user's full-text folder and the download store. */
export function pdfRoots(env: Env): string[] {
  return [resolveDataPath(env, env.FULLTEXT_DIR), fulltextStoreDir(env)];
}

/** Is `file` a .pdf inside one of `roots` (no `..` escape)? Guards the PDF route. */
export function isServablePdf(file: string, roots: string[]): boolean {
  const abs = path.resolve(file);
  if (path.extname(abs).toLowerCase() !== ".pdf") return false;
  return roots.some((root) => {
    const rel = path.relative(path.resolve(root), abs);
    return rel !== "" && !rel.startsWith("..") && !path.isAbsolute(rel);
  });
}
