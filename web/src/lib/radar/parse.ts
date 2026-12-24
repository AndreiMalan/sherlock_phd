/** An item as read from a feed, before analysis. */
export type RawItem = { url: string; title: string; published: Date | null; snippet: string };

/** Named and numeric HTML/XML entities found in feeds. */
const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", hellip: "…", mdash: "—", ndash: "–", rsquo: "’", lsquo: "‘", rdquo: "”", ldquo: "“" };

/** Decode entities ("&amp;", "&#x27;", "&#8217;"). Unknown named entities are kept. */
export function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => {
    if (e[0] === "#") {
      const code = e[1].toLowerCase() === "x" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : m;
    }
    return ENTITIES[e.toLowerCase()] ?? m;
  });
}

/** Plain text of an HTML fragment: CDATA unwrapped, tags removed, entities decoded, spaces collapsed. */
export function textOf(html: string): string {
  const raw = html.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1");
  // Entities first: escaped HTML inside RSS descriptions ("&lt;p&gt;") becomes tags, then is removed.
  return decodeEntities(decodeEntities(raw).replace(/<[^>]*>/g, " "))
    .replace(/\s+/g, " ")
    .replace(/ ([.,;:!?)])/g, "$1") // a removed closing tag left a space before punctuation
    .trim();
}

/** Inner text of the first `<tag>` in a block (namespace prefixes allowed, e.g. content:encoded). */
function inner(block: string, tag: string): string | null {
  const m = new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)</${tag}>`, "i").exec(block);
  return m ? m[1] : null;
}

/** A date, or null if missing or invalid. */
function dateOf(s: string | null): Date | null {
  if (!s) return null;
  const d = new Date(textOf(s));
  return Number.isNaN(d.getTime()) ? null : d;
}

/** Keep only http(s) URLs, resolved against `base`. */
function absolute(url: string, base?: string): string | null {
  try {
    const u = new URL(decodeEntities(url.trim()), base);
    return u.protocol === "https:" || u.protocol === "http:" ? u.toString() : null;
  } catch {
    return null;
  }
}

/** RSS 2.0 items: title, link, pubDate, description (or content:encoded). */
export function parseRss(xml: string): RawItem[] {
  return [...xml.matchAll(/<item(?:\s[^>]*)?>([\s\S]*?)<\/item>/gi)].flatMap(([, b]) => {
    const url = absolute(textOf(inner(b, "link") ?? inner(b, "guid") ?? ""));
    const title = textOf(inner(b, "title") ?? "");
    if (!url || !title) return [];
    return [{ url, title, published: dateOf(inner(b, "pubDate") ?? inner(b, "dc:date")), snippet: textOf(inner(b, "description") ?? inner(b, "content:encoded") ?? "") }];
  });
}

/** Atom entries (also arXiv's API): title, the alternate link, published/updated, summary or content. */
export function parseAtom(xml: string): RawItem[] {
  return [...xml.matchAll(/<entry(?:\s[^>]*)?>([\s\S]*?)<\/entry>/gi)].flatMap(([, b]) => {
    const links = [...b.matchAll(/<link\b([^>]*)\/?>/gi)].map((m) => m[1]);
    const alt = links.find((l) => /rel=["']alternate["']/i.test(l)) ?? links.find((l) => !/rel=/i.test(l)) ?? links[0];
    const href = alt ? /href=["']([^"']+)["']/i.exec(alt)?.[1] : null;
    const url = absolute(href ?? textOf(inner(b, "id") ?? ""));
    const title = textOf(inner(b, "title") ?? "");
    if (!url || !title) return [];
    return [{ url, title, published: dateOf(inner(b, "published") ?? inner(b, "updated")), snippet: textOf(inner(b, "summary") ?? inner(b, "content") ?? "") }];
  });
}

/** Shortest link text that counts as an article title (skips "Policy", "Announcements"…). */
const MIN_TITLE_CHARS = 15;

/**
 * Article links on an index page (for sites without a feed): anchors whose path starts with
 * `linkPrefix`, titled by the heading inside the anchor (else its text), with the first paragraph
 * as snippet. Index pages carry no reliable dates, so `published` is null.
 */
export function parseHtmlIndex(html: string, baseUrl: string, linkPrefix: string, exclude: string[] = []): RawItem[] {
  const byUrl = new Map<string, RawItem>();
  for (const m of html.matchAll(/<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi)) {
    const url = absolute(m[1], baseUrl);
    if (!url) continue;
    const path = new URL(url).pathname;
    if (!path.startsWith(linkPrefix) || path.length <= linkPrefix.length || exclude.some((x) => path.startsWith(x))) continue;
    const heading = /<h[1-4][^>]*>([\s\S]*?)<\/h[1-4]>/i.exec(m[2]);
    const title = textOf(heading ? heading[1] : m[2]);
    if (title.length < MIN_TITLE_CHARS) continue;
    const para = /<p[^>]*>([\s\S]*?)<\/p>/i.exec(m[2]);
    const item = { url, title, published: null, snippet: para ? textOf(para[1]) : "" };
    const seen = byUrl.get(url);
    if (!seen || item.snippet.length > seen.snippet.length) byUrl.set(url, item);
  }
  return [...byUrl.values()];
}
