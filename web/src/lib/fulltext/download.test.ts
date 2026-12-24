import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it, expect, beforeEach } from "vitest";
import { createDb, type Db } from "@/lib/db/client";
import { papers } from "@/lib/db/schema";
import { FULLTEXT_LIMITS } from "@/lib/config/fulltext";
import { makePdf } from "@/lib/seeds/test-pdf";
import { downloadPdf, fetchOpenAccess } from "./download";
import { getFulltext, saveFulltext } from "./store";
import { unpaywallPdfUrls } from "./unpaywall";

const body = Array.from({ length: 40 }, (_, i) => `Line ${i} of an open-access paper body.`).join("\n");
const PDF = makePdf([body, body]);
const EMAIL = "someone@example.org";

/** A fake fetch serving `routes` (URL prefix → response) and recording requested URLs. */
function fakeFetch(routes: Record<string, () => Response>) {
  const seen: string[] = [];
  const impl = (async (input: string | URL) => {
    const url = String(input);
    seen.push(url);
    const key = Object.keys(routes).find((k) => url.startsWith(k));
    return key ? routes[key]() : new Response("not found", { status: 404 });
  }) as typeof fetch;
  return { impl, seen };
}
const pdfResponse = () => new Response(PDF as BodyInit, { headers: { "content-type": "application/pdf" } });
const json = (o: unknown) => () => new Response(JSON.stringify(o), { headers: { "content-type": "application/json" } });

describe("Unpaywall", () => {
  it("returns direct PDF links best first, none for closed or unknown DOIs, and hides the email in errors", async () => {
    const { impl, seen } = fakeFetch({
      "https://api.unpaywall.org/v2/10.1234%2Fopen": json({ is_oa: true, best_oa_location: { url_for_pdf: "https://repo.org/a.pdf" }, oa_locations: [{ url_for_pdf: "https://repo.org/a.pdf" }, { url_for_pdf: "https://b.org/b.pdf" }, { url_for_pdf: null }] }),
      "https://api.unpaywall.org/v2/10.1234%2Fclosed": json({ is_oa: false }),
      "https://api.unpaywall.org/v2/10.1234%2Fbroken": () => new Response(`bad request for ${EMAIL}`, { status: 400 }),
    });
    expect(await unpaywallPdfUrls("10.1234/open", EMAIL, { fetchImpl: impl })).toEqual(["https://repo.org/a.pdf", "https://b.org/b.pdf"]);
    expect(seen[0]).toContain("email=someone%40example.org");
    expect(await unpaywallPdfUrls("10.1234/closed", EMAIL, { fetchImpl: impl })).toEqual([]);
    expect(await unpaywallPdfUrls("10.1234/unknown", EMAIL, { fetchImpl: impl })).toEqual([]);
    const err = await unpaywallPdfUrls("10.1234/broken", EMAIL, { fetchImpl: impl, retries: 0 }).catch((e: Error) => e);
    expect(String(err)).not.toContain(EMAIL);
    expect(String(err)).not.toContain("someone");
  });
});

describe("downloadPdf", () => {
  it("accepts real PDFs only, and never contacts blocked hosts or non-web links", async () => {
    const { impl, seen } = fakeFetch({
      "https://ok.org/": pdfResponse,
      "https://landing.org/": () => new Response("<html>Login</html>", { headers: { "content-type": "text/html" } }),
      "https://big.org/": () => new Response(PDF as BodyInit, { headers: { "content-length": String(10 ** 9) } }),
      "https://down.org/": () => new Response("", { status: 503 }),
    });
    expect(await downloadPdf("https://ok.org/p.pdf", { fetchImpl: impl })).toHaveProperty("bytes");
    expect(await downloadPdf("https://landing.org/p.pdf", { fetchImpl: impl })).toEqual({ problem: "landing.org/p.pdf returned a web page, not a PDF" });
    expect(await downloadPdf("https://big.org/p.pdf", { fetchImpl: impl })).toEqual({ problem: "file too large" });
    expect(await downloadPdf("https://down.org/p.pdf?token=secret", { fetchImpl: impl })).toEqual({ problem: "HTTP 503 from down.org/p.pdf" });
    const before = seen.length;
    expect(await downloadPdf("https://www.proxy.library.ro/login?url=x", { fetchImpl: impl, blockedHosts: ["proxy.library.ro"] })).toMatchObject({ problem: /never fetched/ });
    expect(await downloadPdf("file:///etc/passwd", { fetchImpl: impl })).toEqual({ problem: "not a web link" });
    expect(await downloadPdf("not a url", { fetchImpl: impl })).toEqual({ problem: "invalid link" });
    expect(seen.length).toBe(before);
  });

  it("checks every redirect hop: follows to a PDF, never into the proxy, and stops redirect loops", async () => {
    const to = (location: string) => () => new Response(null, { status: 302, headers: { location } });
    const { impl, seen } = fakeFetch({
      "https://doi.example/ok": to("https://ok.org/p.pdf"),
      "https://doi.example/relative": to("/files/p.pdf"),
      "https://doi.example/files/": pdfResponse,
      "https://doi.example/proxy": to("https://login.proxy.library.ro/login?url=x"),
      "https://loop.org/": to("https://loop.org/again"),
      "https://ok.org/": pdfResponse,
    });
    expect(await downloadPdf("https://doi.example/ok", { fetchImpl: impl })).toHaveProperty("bytes");
    expect(await downloadPdf("https://doi.example/relative", { fetchImpl: impl })).toHaveProperty("bytes");
    expect(await downloadPdf("https://doi.example/proxy", { fetchImpl: impl, blockedHosts: ["proxy.library.ro"] })).toMatchObject({ problem: /never fetched/ });
    expect(seen.some((u) => u.includes("proxy.library.ro"))).toBe(false);
    expect(await downloadPdf("https://loop.org/start", { fetchImpl: impl })).toEqual({ problem: "too many redirects" });
  });

  it("stops reading a body without a size header once it passes the limit", async () => {
    const chunk = new Uint8Array(1024 * 1024);
    let sent = 0;
    const endless = new ReadableStream<Uint8Array>({
      pull(c) {
        sent++;
        c.enqueue(chunk);
      },
    });
    const impl = (async () => new Response(endless)) as typeof fetch;
    expect(await downloadPdf("https://huge.org/p.pdf", { fetchImpl: impl })).toEqual({ problem: "file too large" });
    expect(sent).toBeLessThan(FULLTEXT_LIMITS.maxBytes / chunk.length + 5);
  });
});

describe("fetchOpenAccess", () => {
  let db: Db;
  let dir: string;
  beforeEach(async () => {
    db = await createDb();
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "sherlock-oa-"));
    await db.insert(papers).values([1, 2, 3].map((id) => ({ id, key: `k${id}`, doi: `10.1234/p${id}`, title: `T${id}`, data: {} })));
  });

  it("tries the OpenAlex link, then Unpaywall, saves the first usable PDF and stores its pages", async () => {
    const { impl } = fakeFetch({
      "https://landing.org/": () => new Response("<html>", { headers: { "content-type": "text/html" } }),
      "https://api.unpaywall.org/v2/10.1234%2Fp1": json({ is_oa: true, best_oa_location: { url_for_pdf: "https://repo.org/p1.pdf" } }),
      "https://repo.org/": pdfResponse,
    });
    const r = await fetchOpenAccess(db, { paperId: 1, doi: "10.1234/p1", oaUrl: "https://landing.org/p1" }, { fetchImpl: impl, unpaywallEmail: EMAIL, storeDir: dir });
    expect(r).toEqual({ ok: true, url: "https://repo.org/p1.pdf" });
    const ft = (await getFulltext(db, 1))!;
    expect(ft).toMatchObject({ source: "oa", pageCount: 2 });
    expect(fs.existsSync(ft.path)).toBe(true);
    expect(path.dirname(ft.path)).toBe(path.resolve(dir));
  });

  it("explains why nothing was fetched, and keeps the user's own PDF", async () => {
    const { impl } = fakeFetch({ "https://api.unpaywall.org/": json({ is_oa: false }) });
    expect(await fetchOpenAccess(db, { paperId: 2, doi: "10.1234/p2", oaUrl: null }, { fetchImpl: impl, unpaywallEmail: EMAIL, storeDir: dir })).toEqual({ ok: false, reason: "no open-access PDF" });
    expect(await fetchOpenAccess(db, { paperId: 2, doi: "10.1234/p2", oaUrl: null }, { fetchImpl: impl, storeDir: dir })).toEqual({ ok: false, reason: "no open-access PDF" });

    await saveFulltext(db, { paperId: 3, source: "folder", path: "mine.pdf", sha256: "s", pages: ["mine"] });
    const ok = fakeFetch({ "https://repo.org/": pdfResponse });
    await fetchOpenAccess(db, { paperId: 3, doi: null, oaUrl: "https://repo.org/p3.pdf" }, { fetchImpl: ok.impl, storeDir: dir });
    expect((await getFulltext(db, 3))!.source).toBe("folder");
  });
});
