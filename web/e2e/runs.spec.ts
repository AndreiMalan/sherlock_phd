import { test, expect } from "@playwright/test";
import { makePdf } from "../src/lib/seeds/test-pdf";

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
  await expect(page.getByText(/Claude: up to \$\d+\.\d\d · /)).toBeVisible(); // the run form's estimate (the digest has its own)
  await page.getByRole("button", { name: "Run", exact: true }).click();

  const progress = page.getByRole("region", { name: "Run progress" });
  await expect(progress.getByRole("heading", { name: "Your ranked papers are ready" })).toBeVisible({ timeout: 60_000 });
  await expect(progress.getByText(/24 papers found · 23 candidates screened/)).toBeVisible();
  await expect(progress.getByText(/^Computational urbanism · \d{4}–\d{4} · top 5$/)).toBeVisible(); // what the run analyses
  await expect(progress.getByText("AI Radar: 3 new items")).toBeVisible(); // the run's last step checks the feeds
  await progress.getByRole("link", { name: "See top 5" }).click(); // top 5 is the default (user decision 2026-12-24)

  await expect(page.getByRole("heading", { name: "Top 5 papers" })).toBeVisible();
  const top = page.getByRole("region", { name: "Top papers" }).getByRole("article");
  await expect(top).toHaveCount(5);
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

  await page.getByText(/Set aside \(1\)/).click();
  await expect(page.getByRole("heading", { name: /retracted \(1\)/i })).toBeVisible();
});

test("save a paper to the Library, add a note, and remove it", async ({ page }) => {
  await page.goto("/papers");
  const first = page.getByRole("region", { name: "Top papers" }).getByRole("article").first();
  const title = (await first.getByRole("heading").textContent())!.trim();
  await first.getByRole("button", { name: "☆ Save" }).click();
  await expect(first.getByRole("button", { name: "★ Saved" })).toBeVisible();

  await page.getByRole("link", { name: "Library" }).click();
  const saved = page.getByRole("region", { name: "Saved papers" }).getByRole("article");
  await expect(saved).toHaveCount(1);
  await expect(saved.getByRole("heading", { name: title })).toBeVisible();
  await expect(saved.getByText("SAMPLE (fixture).")).toBeVisible(); // the Screener's reason travels with it
  await expect(page.getByRole("region", { name: "Saved ideas" })).toContainText("No saved ideas yet.");

  await saved.getByLabel("Note").fill("Cite in the literature review");
  await saved.getByRole("button", { name: "Save note" }).click();
  await expect(saved.getByText("Note saved.")).toBeVisible();
  await page.reload();
  await expect(page.getByLabel("Note")).toHaveValue("Cite in the literature review");

  await page.getByRole("button", { name: "★ Saved" }).click();
  await page.reload();
  await expect(page.getByText("Nothing saved yet.")).toBeVisible();
});

test("open a paper's analysis, get its BibTeX, and match a downloaded PDF", async ({ page }) => {
  await page.goto("/papers");
  const first = page.getByRole("region", { name: "Top papers" }).getByRole("article").first();
  await expect(first.getByText("Abstract only · lower confidence")).toBeVisible(); // fixture mode: no downloads
  const title = (await first.getByRole("heading").textContent())!.trim();
  await first.getByRole("link", { name: title }).click();

  await expect(page.getByRole("heading", { level: 1, name: title })).toBeVisible();
  for (const section of ["Summary", "Why it matters for you", "Study at a glance", "Key findings", "Limitations & gaps", "How you could cite it"]) {
    await expect(page.getByRole("heading", { name: section })).toBeVisible();
  }
  await expect(page.getByText(/Abstract only · lower confidence\. Add the PDF/)).toBeVisible();
  await expect(page.getByRole("link", { name: "Publisher page" })).toHaveAttribute("href", /^https:\/\/doi\.org\//);
  const bib = await page.request.get((await page.getByRole("link", { name: "Download BibTeX" }).getAttribute("href"))!);
  expect(bib.headers()["content-disposition"]).toMatch(/attachment; filename=".+\.bib"/);
  expect(await bib.text()).toMatch(/^@(article|inproceedings|misc)\{/);

  await page.goto("/library");
  const pdfs = page.getByRole("region", { name: "Your PDFs" });
  await expect(pdfs.getByText("Unmatched PDFs (1)")).toBeVisible();
  await expect(pdfs.getByText("download (3).pdf")).toBeVisible();
  await pdfs.getByLabel("Paper for this PDF").selectOption({ index: 1 });
  await pdfs.getByRole("button", { name: "Match" }).click();
  await expect(pdfs.getByText("Matched. The paper will be read from its full text.")).toBeVisible();

  await page.goto("/papers?ft=1");
  const withText = page.getByRole("region", { name: "Top papers" }).getByRole("article");
  await expect(withText).toHaveCount(1);
  await expect(withText.getByText(/Read from full text|Full text, not read yet/)).toBeVisible();
  await expect(withText.getByRole("link", { name: "Open PDF" })).toHaveAttribute("href", /\/api\/papers\/\d+\/pdf$/);
  const pdf = await page.request.get((await withText.getByRole("link", { name: "Open PDF" }).getAttribute("href"))!);
  expect(pdf.headers()["content-type"]).toBe("application/pdf");
  expect((await pdf.body()).subarray(0, 4).toString()).toBe("%PDF");
});

test("see the run's gaps, open a surviving idea, get its LaTeX outline and save it", async ({ page }) => {
  await page.goto("/gaps");
  await expect(page.getByRole("heading", { level: 1, name: "Gaps" })).toBeVisible();
  const urban = page.getByRole("region", { name: "Computational urbanism gaps" });
  await expect(urban.getByRole("heading", { name: "Seasonal bias in street-level imagery (sample)" })).toBeVisible();
  await expect(urban.getByText("Your own gaps")).toBeVisible();

  await page.goto("/ideas");
  const ideas = page.getByRole("region", { name: "Ideas" }).getByRole("article");
  const first = ideas.filter({ hasText: "Does the season matter" }).first();
  await expect(first.getByText("✓ Survived 1 contrarian round")).toBeVisible();
  await first.getByRole("link", { name: /Does the season matter/ }).click();

  await expect(page.getByRole("heading", { level: 1, name: /Does the season matter/ })).toBeVisible();
  for (const section of ["Extended pitch", "The gap, with evidence", "Research questions & hypotheses", "Method, step by step", "Closest existing work & how this differs", "Contrarian review", "Possible outline"]) {
    await expect(page.getByRole("heading", { name: section })).toBeVisible();
  }
  await expect(page.getByRole("region", { name: "Idea score" })).toContainText("85");
  // The agents' refs in the text (P1, C1) are names linking to the analysed paper and the gap.
  const pitch = page.getByRole("article").filter({ hasText: "Extended pitch" });
  await expect(pitch.getByText(/\bP1\b|\bC1\b/)).toHaveCount(0);
  await expect(pitch.locator('a[href^="/papers/"]').filter({ hasText: /\(20\d\d\)/ }).first()).toBeVisible();
  const gapLink = pitch.locator('a[href*="/gaps?run="]').filter({ hasText: "Seasonal bias in street-level imagery (sample)" }).first();
  await expect(gapLink).toHaveAttribute("href", /#gap-\d+$/);
  const tex = await page.request.get((await page.getByRole("link", { name: "Draft outline (LaTeX)" }).getAttribute("href"))!);
  expect(tex.headers()["content-disposition"]).toMatch(/attachment; filename="idea-\d+-does-the-season-matter.*\.tex"/);
  expect(await tex.text()).toContain("\documentclass[review]{elsarticle}");

  // The whole idea for Claude Code: a .md download, and the same text copied to the clipboard.
  const md = await page.request.get((await page.getByRole("link", { name: "Download for Claude (.md)" }).getAttribute("href"))!);
  expect(md.headers()["content-disposition"]).toMatch(/attachment; filename="sherlock-idea-\d+-does-the-season-matter.*\.md"/);
  const text = await md.text();
  expect(text).toMatch(/^# Does the season matter/);
  expect(text).toContain("## Contrarian review");
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.getByRole("button", { name: "Copy for Claude" }).click();
  await expect(page.getByRole("button", { name: /Copied: paste it into Claude Code/ })).toBeVisible();
  // (Windows' clipboard turns line breaks into CRLF.)
  expect((await page.evaluate(() => navigator.clipboard.readText())).replace(/\r\n/g, "\n")).toBe(text);

  await page.getByRole("button", { name: "☆ Save idea" }).click();
  await expect(page.getByRole("button", { name: "★ Saved" })).toBeVisible();
  await page.goto("/library");
  await expect(page.getByRole("region", { name: "Saved ideas" }).getByRole("article")).toHaveCount(1);
  const bib = await page.request.get("/api/library/bibtex");
  expect(bib.headers()["content-disposition"]).toContain("sherlock-library.bib");

  await page.goto("/ideas?status=rejected");
  await expect(page.getByRole("region", { name: "Rejected ideas" })).toContainText("Still unresolved after 3 contrarian rounds");

  // Difficulty filter: only easy survivors, and the rejected filter keeps the level.
  await page.goto("/ideas");
  await page.getByRole("navigation", { name: "Idea difficulty" }).getByRole("link", { name: "Easy" }).click();
  await expect(page).toHaveURL(/\/ideas\?level=easy$/);
  const easy = page.getByRole("region", { name: "Ideas" }).getByRole("article");
  await expect(easy.first()).toContainText("Easy · ≈ 1–3 months");
  await expect(easy.filter({ hasText: /Medium ·|Hard ·/ })).toHaveCount(0);
  await page.getByRole("link", { name: "Rejected" }).click();
  await expect(page).toHaveURL(/\/ideas\?status=rejected&level=easy$/);
});

test("generate 2 more hard ideas from the run's gaps, with the cost shown first", async ({ page }) => {
  await page.goto("/ideas?level=hard");
  const form = page.getByRole("form", { name: "Generate more ideas" });
  await expect(form).toContainText(/from the gaps of your run of \d{4}-\d{2}-\d{2} \(no new search or reading\) · Claude: up to \$\d+\.\d{2}/);
  const before = await page.getByRole("region", { name: "Ideas" }).getByRole("article").count();
  await form.getByLabel("How many").selectOption("2");
  await expect(form.getByRole("radio", { name: "Hard" })).toBeChecked(); // follows the level filter
  await form.getByRole("button", { name: "Generate" }).click();

  const progress = page.getByRole("region", { name: "Run progress" });
  await expect(progress.getByRole("heading", { name: "Your new ideas are ready" })).toBeVisible({ timeout: 60_000 });
  await expect(progress).toContainText("2 more hard ideas · Computational urbanism");
  await expect(progress).toContainText(/survived the Contrarian/);
  await expect.poll(() => page.getByRole("region", { name: "Ideas" }).getByRole("article").count()).toBeGreaterThan(before);
  // The ranked papers on Home are still those of the search run.
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Your new ideas are ready" })).toHaveCount(0);
});

test("see the AI Radar from the run, filter it, follow a gap link, and refresh with nothing new", async ({ page }) => {
  await page.goto("/radar");
  await expect(page.getByRole("heading", { level: 1, name: "AI Radar" })).toBeVisible();
  const items = page.getByRole("region", { name: "Radar items" }).getByRole("article");
  await expect(items).toHaveCount(3);
  await expect(items.first()).toContainText("Specification");
  await expect(items.first()).toContainText("Why it matters:");
  await expect(page.getByText(/Claude: up to \$\d+\.\d\d, only for new items/)).toBeVisible();

  await page.getByRole("link", { name: "Preprints" }).click();
  await expect(page).toHaveURL(/kind=preprints/);
  await expect(items).toHaveCount(1);
  await items.first().getByRole("link", { name: /^Gap: / }).first().click();
  await expect(page).toHaveURL(/\/gaps#gap-\d+$/);

  await page.goto("/radar");
  await page.getByRole("button", { name: "Refresh" }).click();
  await expect(page.getByText("Nothing new.")).toBeVisible();
});

test("Home offers the weekly digest with its estimate and runs it on request", async ({ page }) => {
  await page.goto("/");
  const card = page.getByRole("region", { name: "What's new" });
  await expect(card).toContainText(/In the last week: \d+ new top papers? · 3 Radar items · \d+ new ideas?/);
  await expect(card.getByText(/Claude: up to \$\d+\.\d\d/)).toBeVisible();
  await card.getByRole("button", { name: "Check what's new" }).click();

  const progress = page.getByRole("region", { name: "Run progress" });
  await expect(progress.getByRole("heading", { name: "Your weekly digest is ready" })).toBeVisible({ timeout: 60_000 });
  await page.reload();
  await expect(page.getByRole("region", { name: "What's new" })).toContainText("Since your last digest");
  await expect(page.getByRole("button", { name: "Check what's new" })).toHaveCount(0); // not due again for a week
});

test("add PDFs from the computer: matched by DOI, picked by hand, and recognised again", async ({ page }) => {
  const body = Array.from({ length: 40 }, (_, i) => `Line ${i} of an uploaded paper about street view imagery.`).join("\n");
  const matched = Buffer.from(makePdf([`Journal of Tests https://doi.org/10.5555/sample.0\n${body}`, body]));
  const unknown = Buffer.from(makePdf([`An untitled preface\n${body}`, body]));

  await page.goto("/library");
  const pdfs = page.getByRole("region", { name: "Your PDFs" });
  await pdfs.locator('input[type="file"]').setInputFiles([
    { name: "matched.pdf", mimeType: "application/pdf", buffer: matched },
    { name: "unknown.pdf", mimeType: "application/pdf", buffer: unknown },
  ]);
  const added = pdfs.getByRole("list", { name: "Added PDFs" });
  await expect(added.getByRole("listitem").filter({ hasText: "matched.pdf" }).getByText("Matched. The paper will be read from its full text.")).toBeVisible({ timeout: 20_000 });
  const row = added.getByRole("listitem").filter({ hasText: "unknown.pdf" });
  await expect(row.getByText("No paper matched. Pick it below.")).toBeVisible();
  await row.getByLabel("Paper for this PDF").selectOption({ index: 1 });
  await row.getByRole("button", { name: "Match" }).click();
  await expect(row.getByText("Matched. The paper will be read from its full text.")).toBeVisible();

  await pdfs.locator('input[type="file"]').setInputFiles([{ name: "matched.pdf", mimeType: "application/pdf", buffer: matched }]);
  await expect(added.getByText("Already in Sherlock.")).toBeVisible({ timeout: 20_000 });
});
