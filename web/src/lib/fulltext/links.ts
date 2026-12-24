/**
 * The link the user opens in their own browser to get a paper through the university library:
 * the library proxy prefix (`LIBRARY_PROXY_PREFIX`) + the DOI page, or the DOI page alone. Sherlock
 * only builds this link; it never opens or fetches it (spec C1). null without a DOI.
 */
export function libraryLink(doi: string | null, proxyPrefix: string | undefined): { href: string; viaLibrary: boolean } | null {
  if (!doi) return null;
  const target = `https://doi.org/${doi}`;
  const usable = proxyPrefix && /^https?:\/\//i.test(proxyPrefix);
  return usable ? { href: `${proxyPrefix}${target}`, viaLibrary: true } : { href: target, viaLibrary: false };
}
