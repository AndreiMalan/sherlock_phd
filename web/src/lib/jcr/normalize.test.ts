import { describe, it, expect } from "vitest";
import { normalizeIssn, toNumber, cellValue, rowToJournal } from "./normalize";

describe("normalizeIssn", () => {
  it("formats valid ISSNs", () => {
    expect(normalizeIssn("0960-7692")).toBe("0960-7692");
    expect(normalizeIssn("1234567x")).toBe("1234-567X");
  });
  it("rejects junk", () => {
    expect(normalizeIssn("N/A")).toBeNull();
    expect(normalizeIssn(null)).toBeNull();
    expect(normalizeIssn("123")).toBeNull();
  });
});

describe("toNumber", () => {
  it("parses numbers and numeric strings", () => {
    expect(toNumber(1.5)).toBe(1.5);
    expect(toNumber("2.3")).toBe(2.3);
  });
  it("returns null for N/A and '<0.1'", () => {
    expect(toNumber("N/A")).toBeNull();
    expect(toNumber("<0.1")).toBeNull();
    expect(toNumber(undefined)).toBeNull();
  });
});

describe("cellValue", () => {
  it("unwraps exceljs objects", () => {
    expect(cellValue({ result: 3 })).toBe(3);
    expect(cellValue({ richText: [{ text: "A" }, { text: "B" }] })).toBe("AB");
    expect(cellValue({ text: "link" })).toBe("link");
    expect(cellValue("x")).toBe("x");
  });
});

describe("rowToJournal", () => {
  it("maps JCR headers", () => {
    const j = rowToJournal({
      "Journal name": "CITIES", Edition: "SSCI", ISSN: "0264-2751", eISSN: "1873-6084",
      "WoS Category": "URBAN STUDIES", "FSEGA Category": "Connex", AIS: 1.2, "AIS Quartile": "Q1",
      "AIS Rank": "3/50", JIF: "6.1", "JIF Quartile": "Q1", Publisher: "ELSEVIER", ABDC: "A", "CAB Grade >2": "3",
    });
    expect(j).toMatchObject({
      name: "CITIES", issn: "0264-2751", eissn: "1873-6084", ais: 1.2, jif: 6.1, aisQuartile: "Q1", abdcRating: "A",
    });
  });
  it("skips rows with no name or no ISSN", () => {
    expect(rowToJournal({ "Journal name": "X", ISSN: "N/A", eISSN: null })).toBeNull();
    expect(rowToJournal({ ISSN: "0264-2751" })).toBeNull();
  });
});
