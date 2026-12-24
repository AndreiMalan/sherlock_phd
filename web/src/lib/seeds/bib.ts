import { readBraced } from "./tex";

/** The fields Sherlock uses from one BibTeX entry. */
export type BibEntry = { key: string; title: string | null; year: number | null; doi: string | null; venue: string | null };

const SKIPPED_TYPES = new Set(["comment", "string", "preamble"]);

/** Read a field value starting at `i`: {braced}, "quoted" or a bare word/number. */
function readValue(body: string, i: number): { value: string; end: number } | null {
  if (body[i] === "{") return readBraced(body, i);
  if (body[i] === '"') {
    const close = body.indexOf('"', i + 1);
    return close < 0 ? null : { value: body.slice(i + 1, close), end: close };
  }
  const m = body.slice(i).match(/^[^,}\s]+/);
  return m ? { value: m[0], end: i + m[0].length - 1 } : null;
}

/** Parse the fields of an entry body into a lower-cased map. */
function parseFields(body: string): Map<string, string> {
  const fields = new Map<string, string>();
  const nameRe = /([A-Za-z][\w-]*)\s*=\s*/g;
  let m: RegExpExecArray | null;
  while ((m = nameRe.exec(body))) {
    const v = readValue(body, m.index + m[0].length);
    if (!v) break;
    fields.set(m[1].toLowerCase(), v.value.replace(/[{}]/g, "").replace(/\s+/g, " ").trim());
    nameRe.lastIndex = v.end + 1;
  }
  return fields;
}

/** Parse BibTeX source into entries; @comment, @string and @preamble are ignored. */
export function parseBibEntries(source: string): BibEntry[] {
  const entries: BibEntry[] = [];
  const headRe = /@(\w+)\s*\{/g;
  let m: RegExpExecArray | null;
  while ((m = headRe.exec(source))) {
    const braceAt = m.index + m[0].length - 1;
    const group = readBraced(source, braceAt);
    if (!group) break;
    headRe.lastIndex = group.end + 1;
    if (SKIPPED_TYPES.has(m[1].toLowerCase())) continue;
    const comma = group.value.indexOf(",");
    const key = (comma >= 0 ? group.value.slice(0, comma) : group.value).trim();
    const fields = parseFields(comma >= 0 ? group.value.slice(comma + 1) : "");
    const year = Number.parseInt(fields.get("year") ?? "", 10);
    entries.push({
      key,
      title: fields.get("title") ?? null,
      year: Number.isFinite(year) ? year : null,
      doi: fields.get("doi") ?? null,
      venue: fields.get("journal") ?? fields.get("booktitle") ?? null,
    });
  }
  return entries;
}
