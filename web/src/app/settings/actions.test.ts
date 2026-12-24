import os from "node:os";
import path from "node:path";
import { describe, it, expect, beforeEach, vi } from "vitest";
import { createDb, type Db } from "@/lib/db/client";
import { getBudgetSettings } from "@/lib/budget/budget";

let db: Db;

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/db/client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/db/client")>();
  return { ...actual, getDb: () => Promise.resolve(db) };
});

const { importJcrAction, saveBudgetAction } = await import("./actions");
const { revalidatePath } = await import("next/cache");

/** Build the FormData the budget form submits. */
function budgetForm(runCap: string, monthly: string, warnPercent: string): FormData {
  const fd = new FormData();
  fd.set("runCapUsd", runCap);
  fd.set("monthlyBudgetUsd", monthly);
  fd.set("warnAtPercent", warnPercent);
  return fd;
}

beforeEach(async () => {
  db = await createDb();
  vi.mocked(revalidatePath).mockClear();
});

describe("saveBudgetAction", () => {
  it("saves valid limits and refreshes pages", async () => {
    const r = await saveBudgetAction(budgetForm("3", "25", "70"));
    expect(r.ok).toBe(true);
    expect(await getBudgetSettings(db)).toEqual({ runCapUsd: 3, monthlyBudgetUsd: 25, warnAtFraction: 0.7 });
    expect(revalidatePath).toHaveBeenCalledWith("/settings");
  });

  it("rejects a run cap above the monthly budget without saving", async () => {
    const r = await saveBudgetAction(budgetForm("50", "30", "80"));
    expect(r).toMatchObject({ ok: false });
    expect(r.message).toMatch(/cannot exceed/);
    expect((await getBudgetSettings(db)).runCapUsd).toBe(5);
    expect(revalidatePath).not.toHaveBeenCalled();
  });

  it("rejects empty or non-numeric fields", async () => {
    expect((await saveBudgetAction(budgetForm("", "30", "80"))).ok).toBe(false);
    expect((await saveBudgetAction(budgetForm("abc", "30", "80"))).ok).toBe(false);
    expect((await saveBudgetAction(budgetForm("3", "30", "100"))).ok).toBe(false);
  });
});

describe("importJcrAction", () => {
  it("returns a readable error when the JCR file is missing", async () => {
    const previous = process.env.JCR_XLSX_PATH;
    process.env.JCR_XLSX_PATH = path.join(os.tmpdir(), "definitely-missing-jcr.xlsx");
    try {
      const r = await importJcrAction();
      expect(r.ok).toBe(false);
      expect(r.message).toMatch(/not found/);
    } finally {
      if (previous === undefined) delete process.env.JCR_XLSX_PATH;
      else process.env.JCR_XLSX_PATH = previous;
    }
  });
});
