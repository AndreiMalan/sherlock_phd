import { venueKind } from "@/lib/run/prefilter";

/** The paper fields a BibTeX entry needs. */
export type BibPaper = {
  doi: string | null; title: string; year: number | null; venue: string | null; venueType: string | null;
  type: string | null; authors: string[]; oaUrl: string | null;
};

/** Lower-case ASCII letters and digits only ("López" → "lopez"). */
function slug(s: string): string {
  return s.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]/g, "");
}

/** Escape the characters LaTeX treats specially in a field value. */
function escape(s: string): string {
  return s.replace(/[\\{}&%$#_]/g, (c) => (c === "\\" ? "\\textbackslash{}" : "\\" + c));
}

/** Citation key: first author's surname + year + first title word, e.g. "lopez2025street". */
export function bibKey(p: Pick<BibPaper, "authors" | "year" | "title">): string {
  const surname = p.authors[0]?.trim().split(/\s+/).pop() ?? "";
  const word = p.title.split(/\s+/).map(slug).find((w) => w.length > 0 && !["the", "a", "an", "on", "of"].includes(w)) ?? "";
  return `${slug(surname) || "anon"}${p.year ?? ""}${word}`;
}

/** One BibTeX entry: @article for journals, @inproceedings for conferences, @misc otherwise. */
export function toBibtex(p: BibPaper): string {
  const kind = venueKind(p);
  const type = kind === "journal" ? "article" : kind === "conference" ? "inproceedings" : "misc";
  const fields: [string, string | null][] = [
    ["title", `{${escape(p.title)}}`], // double braces keep the title's capitalisation
    ["author", p.authors.length ? p.authors.map(escape).join(" and ") : null],
    [type === "article" ? "journal" : type === "inproceedings" ? "booktitle" : "howpublished", p.venue ? escape(p.venue) : null],
    ["year", p.year !== null ? String(p.year) : null],
    ["doi", p.doi],
    ["url", p.doi ? null : p.oaUrl],
  ];
  const body = fields.filter(([, v]) => v !== null).map(([k, v]) => `  ${k} = {${v}},`);
  return [`@${type}{${bibKey(p)},`, ...body, "}"].join("\n");
}

/**
 * BibTeX entries for several papers with unique keys: a repeated key gets a, b, c… appended
 * ("lopez2025street", "lopez2025streeta"), so a .bib file never has duplicates.
 */
export function bibEntries(list: BibPaper[]): { key: string; bibtex: string }[] {
  const used = new Map<string, number>();
  return list.map((p) => {
    const base = bibKey(p);
    const n = used.get(base) ?? 0;
    used.set(base, n + 1);
    const key = n === 0 ? base : `${base}${String.fromCharCode(96 + n)}`;
    return { key, bibtex: toBibtex(p).replace(`{${base},`, `{${key},`) };
  });
}
