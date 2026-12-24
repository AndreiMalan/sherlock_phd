import fs from "node:fs";
import path from "node:path";
import { FULLTEXT_LIMITS } from "@/lib/config/fulltext";
import { SOURCE_DEFAULTS } from "@/lib/config/run";
import type { Db } from "@/lib/db/client";
import { safeWhere } from "@/lib/sources/http";
import { extractPages, isPdf, sha256 } from "./extract";
import { saveFulltext } from "./store";
import { unpaywallPdfUrls } from "./unpaywall";

/** Outcome of trying to get a paper's open-access PDF. */
export type FetchOutcome = { ok: true; url: string } | { ok: false; reason: string };

/** Options for downloads (tests pass a fake fetch). */
export type DownloadOptions = {
  fetchImpl?: typeof fetch;
  /** Hosts never contacted automatically (the library proxy, spec C1). */
  blockedHosts?: string[];
};

/**
 * Download one URL if it is a direct PDF: http(s) only, never a blocked host, size-capped,
 * time-limited, and the bytes must start with %PDF (many "PDF links" return an HTML page).
 */
export async function downloadPdf(url: string, opts: DownloadOptions = {}): Promise<{ bytes: Uint8Array } | { problem: string }> {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return { problem: "invalid link" };
  }
  if (u.protocol !== "https:" && u.protocol !== "http:") return { problem: "not a web link" };
  if ((opts.blockedHosts ?? []).some((h) => h && (u.hostname === h || u.hostname.endsWith(`.${h}`)))) return { problem: "library proxy links are never fetched automatically" };
  try {
    const res = await (opts.fetchImpl ?? fetch)(u, {
      headers: { "User-Agent": SOURCE_DEFAULTS.userAgent, Accept: "application/pdf" },
      signal: AbortSignal.timeout(FULLTEXT_LIMITS.downloadTimeoutMs),
      redirect: "follow",
    });
    if (!res.ok) return { problem: `HTTP ${res.status} from ${safeWhere(url)}` };
    const length = Number(res.headers.get("content-length") ?? 0);
    if (length > FULLTEXT_LIMITS.maxBytes) return { problem: "file too large" };
    const bytes = new Uint8Array(await res.arrayBuffer());
    if (bytes.length > FULLTEXT_LIMITS.maxBytes) return { problem: "file too large" };
    if (!isPdf(bytes)) return { problem: `${safeWhere(url)} returned a web page, not a PDF` };
    return { bytes };
  } catch (e) {
    return { problem: e instanceof Error && e.name === "TimeoutError" ? "download timed out" : "download failed" };
  }
}

/**
 * Get a paper's open-access full text: the OpenAlex PDF link first, then Unpaywall's links
 * (when an email is configured). The first usable PDF is saved under `storeDir` and stored as
 * the paper's full text. Never replaces a PDF the user copied in.
 */
export async function fetchOpenAccess(
  db: Db,
  paper: { paperId: number; doi: string | null; oaUrl: string | null },
  opts: DownloadOptions & { unpaywallEmail?: string; storeDir?: string } = {},
): Promise<FetchOutcome> {
  const urls: string[] = paper.oaUrl ? [paper.oaUrl] : [];
  const problems: string[] = [];
  if (paper.doi && opts.unpaywallEmail) {
    try {
      urls.push(...(await unpaywallPdfUrls(paper.doi, opts.unpaywallEmail, { fetchImpl: opts.fetchImpl })));
    } catch (e) {
      problems.push(`Unpaywall: ${e instanceof Error ? e.message : "failed"}`);
    }
  }
  if (!urls.length) return { ok: false, reason: problems[0] ?? "no open-access PDF" };
  for (const url of [...new Set(urls)]) {
    const got = await downloadPdf(url, opts);
    if ("problem" in got) {
      problems.push(got.problem);
      continue;
    }
    let pages: string[];
    try {
      pages = await extractPages(got.bytes);
    } catch {
      problems.push("PDF could not be read");
      continue;
    }
    if (pages.reduce((n, p) => n + p.length, 0) < FULLTEXT_LIMITS.minTextChars) {
      problems.push("PDF has no text layer");
      continue;
    }
    const sha = sha256(got.bytes);
    // Downloaded PDFs are runtime data, not app code: keep them out of the bundler trace.
    const dir = path.resolve(/*turbopackIgnore: true*/ opts.storeDir ?? FULLTEXT_LIMITS.storeDir);
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, `${sha}.pdf`);
    fs.writeFileSync(file, got.bytes);
    await saveFulltext(db, { paperId: paper.paperId, source: "oa", path: file, sha256: sha, pages });
    return { ok: true, url };
  }
  return { ok: false, reason: problems.join("; ") };
}
