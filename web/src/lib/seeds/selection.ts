import ExcelJS from "exceljs";
import { cellValue } from "@/lib/jcr/normalize";
import type { SeedDoc, SeedMeta } from "./types";

/** Column headers of the user's Article_selection.xlsx. */
const COLUMNS = {
  title: "Article name",
  doi: "DOI",
  seed: "Seed paper?",
  relevant: "Relevant for my research?",
  journal: "Journal name",
} as const;

/**
 * Normalize a DOI or DOI URL to the bare lower-case DOI ("10.xxxx/..."),
 * or null when the value is not a DOI (e.g. an arXiv URL).
 */
export function normalizeDoi(raw: unknown): string | null {
  if (raw == null) return null;
  const s = String(cellValue(raw))
    .trim()
    .replace(/^(https?:\/\/(dx\.)?doi\.org\/|doi:\s*)/i, "")
    .replace(/[.,;]+$/, ""); // stray punctuation copied from reference lists
  return /^10\.\d{4,9}\/\S+$/.test(s) ? s.toLowerCase() : null;
}

/** "Yes"/"No" cell to boolean, anything else to null. */
function yesNo(raw: unknown): boolean | null {
  const s = String(cellValue(raw) ?? "").trim().toLowerCase();
  return s === "yes" ? true : s === "no" ? false : null;
}

/**
 * Read the user's article selection sheet: one seed per titled row, carrying the
 * user's own relevance label, which is the most valuable signal Sherlock has.
 */
export async function readArticleSelection(file: string, meta: SeedMeta): Promise<SeedDoc[]> {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.readFile(file);
  const ws = wb.worksheets[0];
  if (!ws) return [];
  const header = (ws.getRow(1).values as unknown[]).map((v) => String(cellValue(v) ?? "").trim());
  const col = (name: string) => header.indexOf(name);
  const docs: SeedDoc[] = [];
  ws.eachRow((row, n) => {
    if (n === 1) return;
    const values = row.values as unknown[];
    const title = String(cellValue(values[col(COLUMNS.title)]) ?? "").trim();
    if (!title) return;
    const journal = String(cellValue(values[col(COLUMNS.journal)]) ?? "").trim();
    const relevant = yesNo(values[col(COLUMNS.relevant)]);
    const seed = yesNo(values[col(COLUMNS.seed)]);
    const label = relevant === true ? "marked relevant by the user" : relevant === false ? "marked NOT relevant by the user" : "unlabelled";
    docs.push({
      ...meta,
      id: `${meta.id}#${n}`,
      kind: "selection",
      title,
      doi: normalizeDoi(values[col(COLUMNS.doi)]),
      year: null,
      relevant,
      excerpt: `${title}${journal ? ` (${journal})` : ""}; ${label}${seed ? "; a seed paper" : ""}`,
    });
  });
  return docs;
}
