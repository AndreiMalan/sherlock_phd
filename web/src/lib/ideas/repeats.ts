import { IDEATOR } from "@/lib/config/run";

/** The lower-case words of a title (letters and digits), as a set. */
export function titleWords(title: string): Set<string> {
  return new Set(title.toLowerCase().normalize("NFKD").replace(/[^\p{L}\p{N}]+/gu, " ").trim().split(" ").filter(Boolean));
}

/** Jaccard similarity of two titles' word sets: 1 = same words, 0 = none shared. */
export function titleSimilarity(a: string, b: string): number {
  const x = titleWords(a);
  const y = titleWords(b);
  if (!x.size && !y.size) return 1;
  let shared = 0;
  for (const w of x) if (y.has(w)) shared++;
  return shared / (x.size + y.size - shared);
}

/**
 * Split new ideas into those worth reviewing and repeats: an idea is a repeat when its title is
 * at least `threshold` similar to an existing title of the theme or to an earlier idea of the
 * same batch. Repeats are dropped before review, so no Contrarian round is paid for them.
 */
export function dropRepeats<T extends { title: string }>(
  drafts: T[],
  existingTitles: string[],
  threshold: number = IDEATOR.repeatSimilarity,
): { kept: T[]; repeats: T[] } {
  const seen = [...existingTitles];
  const kept: T[] = [];
  const repeats: T[] = [];
  for (const d of drafts) {
    if (seen.some((t) => titleSimilarity(t, d.title) >= threshold)) repeats.push(d);
    else {
      kept.push(d);
      seen.push(d.title);
    }
  }
  return { kept, repeats };
}
