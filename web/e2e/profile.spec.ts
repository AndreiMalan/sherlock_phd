import { test, expect } from "@playwright/test";

test("build the sample profile, then add and remove a keyword", async ({ page }) => {
  await page.goto("/settings/profile");
  await expect(page.getByRole("heading", { name: "No profile yet for Computational urbanism" })).toBeVisible();

  await page.getByRole("button", { name: "Rebuild from my papers" }).click();
  await expect(page.getByText("1 paper (0 of yours) will be sent")).toBeVisible();
  await expect(page.getByText("sample mode")).toBeVisible();
  await page.getByRole("button", { name: "Build now" }).click();
  await expect(page.getByText("Sample data")).toBeVisible();

  const chip = page.getByRole("button", { name: "Remove night-time lights" });
  await page.getByLabel("Add a keyword").fill("night-time lights");
  await page.getByLabel("Group").fill("Overhead imagery");
  await page.getByRole("button", { name: "Add", exact: true }).first().click();
  await expect(chip).toBeVisible();
  await expect(page.getByText("1 edit of yours")).toBeVisible();

  await chip.click();
  await expect(chip).toHaveCount(0);

  await page.getByRole("link", { name: "AI orchestration" }).click();
  await expect(page.getByRole("button", { name: "Remove contrarian agents" })).toBeVisible();

  await page.goto("/settings");
  await expect(page.getByRole("heading", { name: "Research profile" })).toBeVisible();
  await expect(page.getByText(/Sample data · \d+ keywords/).first()).toBeVisible();
});
