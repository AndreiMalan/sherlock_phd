import { test, expect } from "@playwright/test";

test("run a search in sample mode, see the ranked papers, give feedback and filter", async ({ page }) => {
  // The run needs profiles; build the sample ones if the profile test has not.
  await page.goto("/settings/profile");
  const rebuild = page.getByRole("button", { name: "Rebuild from my papers" });
  if (await page.getByRole("heading", { name: /No profile yet/ }).isVisible()) {
    await rebuild.click();
    await page.getByRole("button", { name: "Build now" }).click();
    await expect(page.getByText("Sample data")).toBeVisible();
  }

  await page.goto("/");
  await expect(page.getByRole("heading", { name: "What should Sherlock investigate?" })).toBeVisible();
  await expect(page.getByText(/Claude: up to \$\d+\.\d\d/)).toBeVisible();
  await page.getByRole("button", { name: "Run", exact: true }).click();

  const progress = page.getByRole("region", { name: "Run progress" });
  await expect(progress.getByRole("heading", { name: "Your ranked papers are ready" })).toBeVisible({ timeout: 60_000 });
  await expect(progress.getByText(/24 papers found · 22 candidates screened/)).toBeVisible();
  await progress.getByRole("link", { name: "See top 10" }).click();

  await expect(page.getByRole("heading", { name: "Top 10 papers" })).toBeVisible();
  const top = page.getByRole("region", { name: "Top papers" }).getByRole("article");
  await expect(top).toHaveCount(10);
  await expect(top.first().getByText("SAMPLE (fixture).")).toBeVisible();
  await expect(top.first().getByText("Not in JCR")).toBeVisible();

  const like = top.first().getByRole("button", { name: "More like this" });
  await like.click();
  await expect(like).toHaveAttribute("aria-pressed", "true");
  await page.reload();
  await expect(page.getByRole("region", { name: "Top papers" }).getByRole("article").first().getByRole("button", { name: "More like this" })).toHaveAttribute("aria-pressed", "true");

  await page.getByRole("link", { name: "Open access" }).click();
  await expect(page).toHaveURL(/oa=1/);
  const openOnly = page.getByRole("region", { name: "Top papers" }).getByRole("article");
  for (const card of await openOnly.all()) await expect(card.getByText("Open access")).toBeVisible();

  await page.getByText(/Set aside \(2\)/).click();
  await expect(page.getByRole("heading", { name: /retracted \(1\)/i })).toBeVisible();
  await expect(page.getByRole("heading", { name: /not a journal article \(1\)/i })).toBeVisible();
});
