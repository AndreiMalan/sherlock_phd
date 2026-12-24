import fs from "node:fs";
import path from "node:path";
import { resolveDataPath, type Env } from "@/lib/config/env";
import { SEED_EXCLUDE_PATTERNS, SEED_LIMITS, SEED_SOURCES, type SeedSource } from "@/lib/config/seeds";
import { parseBibEntries } from "./bib";
import { extractPdfSeed } from "./pdf";
import { normalizeDoi, readArticleSelection } from "./selection";
import { extractTexSeed } from "./tex";
import type { SeedDoc, SeedMeta } from "./types";

/** A file Sherlock did not use, with the reason (shown to the user). */
export type SkippedSeed = { path: string; reason: string };

/** Result of collecting seeds: what will be sent, and what was left out. */
export type SeedCollection = { seeds: SeedDoc[]; skipped: SkippedSeed[] };

/** Lower-case alphanumerics only, for matching the same title across sources. */
export function normalizeTitle(title: string): string {
  return title.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}

/** Shared prefix needed to treat two file names as the same paper (names get typos and truncation). */
const TWIN_PREFIX_CHARS = 40;

/**
 * True if two titles name the same paper: their normalized forms share a prefix of
 * {@link TWIN_PREFIX_CHARS} characters, or one is a prefix of the other.
 */
export function sameTitle(a: string, b: string): boolean {
  const x = normalizeTitle(a);
  const y = normalizeTitle(b);
  let i = 0;
  while (i < x.length && x[i] === y[i]) i++;
  return i >= Math.min(TWIN_PREFIX_CHARS, x.length, y.length) && i > 0;
}

/** File name without extension: the user's PDFs are named after their titles. */
function fileTitle(file: string): string {
  return path.basename(file, path.extname(file)).replace(/[_]+/g, " ").trim();
}

/** All files under `dir` (optionally recursive), sorted for stable output. */
function listFiles(dir: string, recursive: boolean): string[] {
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (recursive) out.push(...listFiles(full, true));
    } else out.push(full);
  }
  return out.sort();
}

/** Read one PDF as a seed, titled by its file name. */
async function pdfSeed(file: string, meta: SeedMeta): Promise<SeedDoc> {
  const limit = meta.own ? SEED_LIMITS.maxCharsOwnDoc : SEED_LIMITS.maxCharsPerDoc;
  const doc = await extractPdfSeed(new Uint8Array(fs.readFileSync(file)), meta, {
    pages: SEED_LIMITS.pdfPages,
    maxChars: limit,
    minChars: SEED_LIMITS.pdfMinChars,
    fallbackPages: SEED_LIMITS.pdfFallbackPages,
    closingSection: meta.own,
  });
  return { ...doc, title: fileTitle(file) };
}

/** Extract every seed from one source; problems are reported in `skipped`. */
async function fromSource(source: SeedSource, env: Env, seenFiles: Set<string>, skipped: SkippedSeed[]): Promise<SeedDoc[]> {
  const full = resolveDataPath(env, source.path);
  if (!fs.existsSync(full)) {
    skipped.push({ path: source.path, reason: "not found" });
    return [];
  }
  const meta = (file: string, id = file): SeedMeta => ({ id, path: path.relative(resolveDataPath(env, "."), file), themes: source.themes, own: source.own });

  if (fs.statSync(full).isFile()) {
    seenFiles.add(full);
    if (source.kind === "tex") return [extractTexSeed(fs.readFileSync(full, "utf8"), meta(full), SEED_LIMITS.maxCharsOwnDoc)];
    if (source.kind === "selection") return readArticleSelection(full, meta(full));
    if (source.kind === "bib") {
      return parseBibEntries(fs.readFileSync(full, "utf8"))
        .filter((e) => e.title)
        .map((e) => ({
          ...meta(full, `${full}#${e.key}`),
          kind: "bib" as const,
          title: e.title,
          doi: normalizeDoi(e.doi),
          year: e.year,
          relevant: null,
          excerpt: [e.title, e.venue, e.year].filter(Boolean).join(", "),
        }));
    }
    try {
      return [await pdfSeed(full, meta(full))];
    } catch {
      skipped.push({ path: source.path, reason: "could not read PDF text" });
      return [];
    }
  }

  // Folder of PDFs.
  const files = listFiles(full, source.recursive ?? false);
  const pdfs = files.filter((f) => /\.pdf$/i.test(f));
  // A .docx is skipped when a PDF of the same paper sits in the same folder.
  const hasPdfTwin = (docx: string) =>
    pdfs.some((p) => path.dirname(p) === path.dirname(docx) && sameTitle(fileTitle(p), fileTitle(docx)));
  const docs: SeedDoc[] = [];
  for (const file of files) {
    const rel = path.relative(resolveDataPath(env, "."), file);
    const name = path.basename(file);
    if (seenFiles.has(file)) continue;
    if (SEED_EXCLUDE_PATTERNS.some((p) => p.test(name))) {
      skipped.push({ path: rel, reason: "excluded by name" });
      continue;
    }
    if (/\.pdf$/i.test(name)) {
      try {
        docs.push(await pdfSeed(file, meta(file)));
      } catch {
        skipped.push({ path: rel, reason: "could not read PDF text" });
      }
    } else if (/\.docx$/i.test(name) && !hasPdfTwin(file)) {
      const title = fileTitle(file);
      docs.push({ ...meta(file), kind: "pdf", title, doi: null, year: null, relevant: null, excerpt: title });
    }
  }
  return docs;
}

/** Merge two seeds describing the same paper: richer text wins, labels are kept. */
function merge(a: SeedDoc, b: SeedDoc): SeedDoc {
  const richer = b.excerpt.length > a.excerpt.length ? b : a;
  return {
    ...richer,
    own: a.own || b.own,
    themes: [...new Set([...a.themes, ...b.themes])],
    doi: a.doi ?? b.doi,
    year: a.year ?? b.year,
    title: a.title ?? b.title,
    relevant: a.relevant ?? b.relevant,
  };
}

/** Priority for the size budget: own work, then papers the user marked relevant, then PDFs, then the rest. */
function priority(d: SeedDoc): number {
  if (d.own) return 0;
  if (d.relevant === true) return 1;
  if (d.kind === "pdf") return 2;
  return 3;
}

/**
 * Collect seed material from all sources: extract, exclude, de-duplicate (DOI or title)
 * and fit into the total size budget. Every unused file is reported with a reason.
 */
export async function collectSeeds(
  env: Env,
  sources: SeedSource[] = SEED_SOURCES,
  maxTotalChars: number = SEED_LIMITS.maxTotalChars,
): Promise<SeedCollection> {
  const skipped: SkippedSeed[] = [];
  const seenFiles = new Set<string>();
  // One entry per paper; every identity key (DOI, normalized title) points at its index.
  const docs: SeedDoc[] = [];
  const indexByKey = new Map<string, number>();
  const keysOf = (d: SeedDoc) =>
    [d.doi ? `doi:${d.doi}` : null, d.title ? `t:${normalizeTitle(d.title)}` : null, `id:${d.id}`].filter(
      (k): k is string => k !== null,
    );
  for (const source of sources) {
    for (const doc of await fromSource(source, env, seenFiles, skipped)) {
      const existing = keysOf(doc).map((k) => indexByKey.get(k)).find((i) => i !== undefined);
      const index = existing ?? docs.length;
      docs[index] = existing === undefined ? doc : merge(docs[existing], doc);
      for (const k of keysOf(docs[index])) indexByKey.set(k, index);
    }
  }

  const unique = [...docs].sort((a, b) => priority(a) - priority(b));
  const seeds: SeedDoc[] = [];
  let used = 0;
  for (const doc of unique) {
    const remaining = maxTotalChars - used;
    if (remaining <= 0) {
      skipped.push({ path: doc.path, reason: "over the total size limit" });
      continue;
    }
    const excerpt = doc.excerpt.slice(0, remaining);
    seeds.push({ ...doc, excerpt });
    used += excerpt.length;
  }
  return { seeds, skipped };
}
