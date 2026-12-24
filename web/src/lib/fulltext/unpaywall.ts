import { SOURCE_DEFAULTS } from "@/lib/config/run";
import { fetchJson, HttpError, type FetchOptions } from "@/lib/sources/http";

/** The part of an Unpaywall record Sherlock reads. */
type UnpaywallRecord = {
  is_oa?: boolean;
  best_oa_location?: { url_for_pdf?: string | null } | null;
  oa_locations?: { url_for_pdf?: string | null }[] | null;
};

/**
 * Direct open-access PDF links for a DOI, best first (Unpaywall). Empty if the paper is not open
 * access or unknown. The contact email is redacted from any error.
 */
export async function unpaywallPdfUrls(doi: string, email: string, http: FetchOptions = {}): Promise<string[]> {
  const url = `${SOURCE_DEFAULTS.unpaywallBaseUrl}/${encodeURIComponent(doi)}?${new URLSearchParams({ email })}`;
  try {
    const r = await fetchJson<UnpaywallRecord>(url, { ...http, redact: [email, encodeURIComponent(email)] });
    if (!r.is_oa) return [];
    const urls = [r.best_oa_location?.url_for_pdf, ...(r.oa_locations ?? []).map((l) => l.url_for_pdf)];
    return [...new Set(urls.filter((u): u is string => Boolean(u)))];
  } catch (e) {
    if (e instanceof HttpError && e.status === 404) return [];
    throw e;
  }
}
