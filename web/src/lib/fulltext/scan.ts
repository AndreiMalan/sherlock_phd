import fs from "node:fs";
import path from "node:path";
import { FULLTEXT_LIMITS } from "@/lib/config/fulltext";
import type { Db } from "@/lib/db/client";
import { extractPages, isPdf, matchPdf, sha256 } from "./extract";
import { deleteUnmatched, knownShas, listUnmatched, matchCandidates, recordUnmatched, saveFulltext } from "./store";

/** What a folder scan did. */
export type ScanResult = { matched: number[]; unmatched: number; problems: number; skipped: number };

/** PDF files under `dir` (recursively); empty if the folder does not exist. */
export function listPdfs(dir: string): string[] {
  if (!fs.existsSync(dir)) return [];
  return (fs.readdirSync(dir, { recursive: true, withFileTypes: true }) as fs.Dirent[])
    .filter((e) => e.isFile() && e.name.toLowerCase().endsWith(".pdf"))
    .map((e) => path.join(e.parentPath, e.name))
    .sort();
}

/** Read a PDF file and its pages, or explain why it can't be used. */
export async function readPdf(file: string): Promise<{ bytes: Uint8Array; pages: string[] } | { problem: string; bytes?: Uint8Array }> {
  const size = fs.statSync(file).size;
  if (size > FULLTEXT_LIMITS.maxBytes) return { problem: `larger than ${Math.round(FULLTEXT_LIMITS.maxBytes / 1024 / 1024)} MB` };
  const bytes = new Uint8Array(fs.readFileSync(file));
  if (!isPdf(bytes)) return { problem: "not a PDF file", bytes };
  try {
    const pages = await extractPages(bytes);
    const chars = pages.reduce((n, p) => n + p.length, 0);
    if (chars < FULLTEXT_LIMITS.minTextChars) return { problem: "no text layer (a scanned PDF?)", bytes };
    return { bytes, pages };
  } catch {
    return { problem: "could not be read (damaged or encrypted?)", bytes };
  }
}

/**
 * Scan Full_text_articles: every new PDF is matched to a known paper (DOI on its first pages,
 * else its title) and stored as that paper's full text; the rest go to the Unmatched tray.
 * PDFs already handled are skipped; tray PDFs are re-matched, since later runs find new papers.
 */
export async function scanFolder(db: Db, dir: string): Promise<ScanResult> {
  const result: ScanResult = { matched: [], unmatched: 0, problems: 0, skipped: 0 };
  const candidates = await matchCandidates(db);

  for (const u of await listUnmatched(db)) {
    if (u.problem || !fs.existsSync(u.path)) continue;
    const paperId = matchPdf(u.firstText, candidates);
    if (paperId === null) continue;
    const read = await readPdf(u.path);
    if ("pages" in read) {
      await saveFulltext(db, { paperId, source: "folder", path: u.path, sha256: u.sha256, pages: read.pages });
      await deleteUnmatched(db, u.sha256);
      result.matched.push(paperId);
    }
  }

  const known = await knownShas(db);
  for (const file of listPdfs(dir)) {
    const read = await readPdf(file);
    const sha = read.bytes ? sha256(read.bytes) : `size:${file}`;
    if (known.has(sha)) {
      result.skipped++;
      continue;
    }
    known.add(sha);
    if (!("pages" in read)) {
      await recordUnmatched(db, { sha256: sha, path: file, firstText: "", problem: read.problem });
      result.problems++;
      continue;
    }
    const firstText = read.pages.slice(0, FULLTEXT_LIMITS.matchPages).join("\n");
    const paperId = matchPdf(firstText, candidates);
    if (paperId === null) {
      await recordUnmatched(db, { sha256: sha, path: file, firstText: firstText.slice(0, FULLTEXT_LIMITS.unmatchedTextChars), problem: null });
      result.unmatched++;
    } else {
      await saveFulltext(db, { paperId, source: "folder", path: file, sha256: sha, pages: read.pages });
      result.matched.push(paperId);
    }
  }
  return result;
}

/** The user's manual match from the tray: store the PDF as that paper's full text. */
export async function matchManually(db: Db, sha: string, paperId: number): Promise<{ ok: boolean; message: string }> {
  const u = (await listUnmatched(db)).find((x) => x.sha256 === sha);
  if (!u) return { ok: false, message: "That PDF is no longer in the tray." };
  if (!fs.existsSync(u.path)) return { ok: false, message: "The file was moved or deleted." };
  const read = await readPdf(u.path);
  if (!("pages" in read)) return { ok: false, message: `This PDF can't be used: ${read.problem}.` };
  await saveFulltext(db, { paperId, source: "folder", path: u.path, sha256: sha, pages: read.pages });
  await deleteUnmatched(db, sha);
  return { ok: true, message: "Matched. The paper will be read from its full text." };
}
