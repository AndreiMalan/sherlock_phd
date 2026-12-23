import os from "node:os";
import path from "node:path";
import fs from "node:fs";
import ExcelJS from "exceljs";
import { describe, it, expect, beforeAll } from "vitest";
import { createDb, type Db } from "@/lib/db/client";
import { getSetting } from "@/lib/settings/store";
import { importJcr, JCR_IMPORT_SETTING_KEY, type JcrImportResult } from "./import";
import { lookupJournalByIssn } from "./lookup";

const HEADERS = ["#", "Journal name", "Edition", "ISSN", "eISSN", "WoS Category", "FSEGA Category", "RIS", "AIS",
  "AIS Quartile", "AIS Rank", "JIF", "JIF Quartile", "JIF Rank", "Publisher", "ABDC", "CAB Grade >2"];

let file: string;
let db: Db;

beforeAll(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sherlock-jcr-"));
  file = path.join(dir, "jcr.xlsx");
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet("JCR");
  ws.addRow(HEADERS);
  ws.addRow([1, "CITIES", "SSCI", "0264-2751", "1873-6084", "URBAN STUDIES", "Connex", 1, 1.25, "Q1", "3/50", 6.1, "Q1", "4/50", "ELSEVIER", "A", null]);
  ws.addRow([2, "CITIES", "SSCI", "0264-2751", "1873-6084", "GEOGRAPHY", null, 1, 1.25, "Q2", "20/80", 6.1, "Q1", "9/80", "ELSEVIER", "A", null]);
  ws.addRow([3, "BROKEN", "SCIE", "N/A", null, "X", null, 1, 0.1, "Q4", "1/1", "N/A", null, null, "P", null, null]);
  wb.addWorksheet("ABDC").addRow(["Title"]);
  await wb.xlsx.writeFile(file);
  db = await createDb();
});

describe("importJcr", () => {
  it("imports valid rows, skips invalid, records metadata", async () => {
    const r = await importJcr(db, file, 2);
    expect(r.imported).toBe(2);
    expect(r.skipped).toBe(1);
    const meta = await getSetting<JcrImportResult | null>(db, JCR_IMPORT_SETTING_KEY, null);
    expect(meta?.imported).toBe(2);
  });
  it("is idempotent (re-import replaces)", async () => {
    const r = await importJcr(db, file);
    expect(r.imported).toBe(2);
    const q = await lookupJournalByIssn(db, ["0264-2751"]);
    expect(q?.categories).toHaveLength(2);
  });
  it("throws a clear error for a missing file", async () => {
    await expect(importJcr(db, path.join(os.tmpdir(), "missing-sherlock.xlsx"))).rejects.toThrow(/not found/);
  });
});

describe("lookupJournalByIssn", () => {
  it("aggregates categories and picks the best quartile", async () => {
    const q = await lookupJournalByIssn(db, ["1873-6084"]);
    expect(q).toMatchObject({ name: "CITIES", bestAisQuartile: "Q1", bestAis: 1.25, jif: 6.1, abdcRating: "A" });
    expect(q?.categories.sort()).toEqual(["GEOGRAPHY", "URBAN STUDIES"]);
    expect(q?.fsegaCategories).toEqual(["Connex"]);
  });
  it("normalizes input and returns null for unknown", async () => {
    expect((await lookupJournalByIssn(db, ["02642751"]))?.name).toBe("CITIES");
    expect(await lookupJournalByIssn(db, ["9999-9999"])).toBeNull();
    expect(await lookupJournalByIssn(db, ["junk"])).toBeNull();
  });
});
