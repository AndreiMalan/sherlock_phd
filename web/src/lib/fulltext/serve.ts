import path from "node:path";
import { resolveDataPath, type Env } from "@/lib/config/env";
import { FULLTEXT_LIMITS } from "@/lib/config/fulltext";

/** The folders Sherlock may serve PDFs from: the user's full-text folder and the download store. */
export function pdfRoots(env: Env): string[] {
  return [resolveDataPath(env, env.FULLTEXT_DIR), path.resolve(/*turbopackIgnore: true*/ FULLTEXT_LIMITS.storeDir)];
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
