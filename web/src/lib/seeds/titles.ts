/**
 * Matching key for titles: lower-case alphanumeric words with a plural "s" dropped
 * ("Streetscapes" and "streetscape" match).
 */
export function normalizeTitle(title: string): string {
  return title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .split(" ")
    .map((w) => (w.length > 3 ? w.replace(/s$/, "") : w))
    .join(" ");
}

/** Shared prefix needed to treat two titles as the same paper (file names get typos, notes and truncation). */
const TWIN_PREFIX_CHARS = 40;
/** A title shorter than this only matches an identical title, never as a prefix. */
const MIN_PREFIX_TITLE_CHARS = 15;

/**
 * True if two titles name the same paper: identical after normalization, or sharing a
 * prefix of {@link TWIN_PREFIX_CHARS} characters (ignoring spaces), or one (long enough) is a prefix of the other.
 */
export function sameTitle(a: string, b: string): boolean {
  // Spaces dropped so "HQ-CLIP"/"Hqclip" and "image-text"/"imagetext" match.
  const x = normalizeTitle(a).replace(/ /g, "");
  const y = normalizeTitle(b).replace(/ /g, "");
  if (x === y) return x.length > 0;
  const need = Math.min(TWIN_PREFIX_CHARS, x.length, y.length);
  if (need < MIN_PREFIX_TITLE_CHARS) return false;
  let i = 0;
  while (i < need && x[i] === y[i]) i++;
  return i >= need;
}
