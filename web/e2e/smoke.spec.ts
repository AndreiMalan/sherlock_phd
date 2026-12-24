import { test, expect } from "@playwright/test";

test("tabs navigate and settings render", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "What should Sherlock investigate?" })).toBeVisible();
  await expect(page.getByRole("progressbar", { name: "Monthly budget used" })).toBeVisible();

  await page.getByRole("link", { name: "Settings" }).click();
  await expect(page.getByRole("heading", { name: "API keys" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Journal data (JCR 2024)" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Budget" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Settings" })).toHaveAttribute("aria-current", "page");

  await page.getByRole("link", { name: "Ideas" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Ideas" })).toBeVisible();
  await page.getByRole("link", { name: "Radar" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "AI Radar" })).toBeVisible();
});

test("budget form rejects a run cap above the monthly budget", async ({ page }) => {
  await page.goto("/settings");
  await page.getByLabel("Per-run cap ($)").fill("50");
  await page.getByLabel("Monthly budget ($)").fill("30");
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByRole("status")).toContainText("cannot exceed");
});

test("the guide explains each workflow with its cost, and Settings shows the lock is off", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("navigation", { name: "Sections" }).getByRole("link", { name: "Guide" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "How to use Sherlock" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "What it costs" })).toBeVisible();
  const gaps = page.locator("li#gaps");
  await expect(gaps.getByRole("heading", { name: /Find research gaps for an article/ })).toBeVisible();
  await expect(page.locator("li#radar")).toContainText(/Cost: Up to \$\d+\.\d\d per refresh/);
  await page.getByRole("navigation", { name: "Guide topics" }).getByRole("link", { name: "Find new, good papers on my themes" }).click();
  await expect(page).toHaveURL(/#find-papers$/);

  await page.goto("/settings");
  await expect(page.getByRole("heading", { name: "Password lock" })).toBeVisible();
  await expect(page.getByText("No password. Only needed when Sherlock is online.")).toBeVisible();
});
