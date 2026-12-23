import fs from "node:fs";
import path from "node:path";
import ExcelJS from "exceljs";
import type { Db } from "@/lib/db/client";
import { journals, type NewJournal } from "@/lib/db/schema";
import { setSetting } from "@/lib/settings/store";
import { cellValue, rowToJournal } from "./normalize";

/** Settings key holding the last import result. */
export const JCR_IMPORT_SETTING_KEY = "jcr.lastImport";
const DEFAULT_BATCH_SIZE = 1000;

/** Outcome of a JCR import. */
export type JcrImportResult = { imported: number; skipped: number; file: string; at: string };

/**
 * Read rows of the first worksheet as objects keyed by the header row.
 *
 * Uses exceljs's full (non-streaming) reader on purpose: the streaming reader
 * depends on the zip entry order and silently returns unresolved shared-string
 * references for files not saved by Excel. The JCR file (~9 MB) fits in memory easily.
 */
export async function readJcrRows(filePath: string): Promise<Record<string, unknown>[]> {
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.readFile(filePath);
  const worksheet = workbook.worksheets[0];
  if (!worksheet) return [];
  let headers: string[] = [];
  const records: Record<string, unknown>[] = [];
  worksheet.eachRow((row, rowNumber) => {
    const values = row.values as unknown[];
    if (rowNumber === 1) {
      headers = values.map((v) => String(cellValue(v) ?? "").trim());
      return;
    }
    const record: Record<string, unknown> = {};
    headers.forEach((h, i) => {
      if (h) record[h] = values[i];
    });
    records.push(record);
  });
  return records;
}

/**
 * Replace the journals table with the contents of the JCR xlsx file.
 * Runs in one transaction so a failed import leaves the previous data intact.
 */
export async function importJcr(db: Db, filePath: string, batchSize = DEFAULT_BATCH_SIZE): Promise<JcrImportResult> {
  if (!fs.existsSync(filePath)) throw new Error(`JCR file not found: ${filePath}`);
  const rows: NewJournal[] = [];
  let skipped = 0;
  for (const record of await readJcrRows(filePath)) {
    const journal = rowToJournal(record);
    if (journal) rows.push(journal);
    else skipped++;
  }
  await db.transaction(async (tx) => {
    await tx.delete(journals);
    for (let i = 0; i < rows.length; i += batchSize) {
      await tx.insert(journals).values(rows.slice(i, i + batchSize));
    }
  });
  const result: JcrImportResult = {
    imported: rows.length,
    skipped,
    file: path.basename(filePath),
    at: new Date().toISOString(),
  };
  await setSetting(db, JCR_IMPORT_SETTING_KEY, result);
  return result;
}
