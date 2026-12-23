import type { NewJournal } from "@/lib/db/schema";

const ISSN_LENGTH = 8;

/** Normalize an ISSN to "NNNN-NNNX" or return null when it is not a valid 8-character ISSN. */
export function normalizeIssn(raw: unknown): string | null {
  if (raw == null) return null;
  const s = String(raw).toUpperCase().replace(/[^0-9X]/g, "");
  if (s.length !== ISSN_LENGTH) return null;
  return `${s.slice(0, 4)}-${s.slice(4)}`;
}

/** Parse a number; returns null for blanks, "N/A" and censored values such as "<0.1". */
export function toNumber(raw: unknown): number | null {
  if (typeof raw === "number") return Number.isFinite(raw) ? raw : null;
  if (typeof raw !== "string") return null;
  const t = raw.trim();
  if (!/^-?\d+(\.\d+)?$/.test(t)) return null;
  return Number(t);
}

/** Unwrap exceljs cell objects (formula results, rich text, hyperlinks) to plain values. */
export function cellValue(raw: unknown): unknown {
  if (raw && typeof raw === "object") {
    const o = raw as Record<string, unknown>;
    if ("result" in o) return o.result;
    if (Array.isArray(o.richText)) return (o.richText as { text: string }[]).map((r) => r.text).join("");
    if ("text" in o) return o.text;
  }
  return raw;
}

/** Trimmed string or null. */
function str(raw: unknown): string | null {
  const v = cellValue(raw);
  if (v == null) return null;
  const s = String(v).trim();
  return s === "" ? null : s;
}

/** Map one JCR sheet row (keyed by header) to a journal insert, or null if unusable. */
export function rowToJournal(row: Record<string, unknown>): NewJournal | null {
  const name = str(row["Journal name"]);
  const issn = normalizeIssn(cellValue(row["ISSN"]));
  const eissn = normalizeIssn(cellValue(row["eISSN"]));
  if (!name || (!issn && !eissn)) return null;
  return {
    name,
    issn,
    eissn,
    edition: str(row["Edition"]),
    wosCategory: str(row["WoS Category"]),
    fsegaCategory: str(row["FSEGA Category"]),
    ais: toNumber(cellValue(row["AIS"])),
    aisQuartile: str(row["AIS Quartile"]),
    aisRank: str(row["AIS Rank"]),
    jif: toNumber(cellValue(row["JIF"])),
    jifQuartile: str(row["JIF Quartile"]),
    publisher: str(row["Publisher"]),
    abdcRating: str(row["ABDC"]),
    cabGrade: str(row["CAB Grade >2"]),
  };
}
