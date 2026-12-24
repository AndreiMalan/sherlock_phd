# Sherlock Phase 4: Full Text and Reader

**Goal:** every top-N paper gets a structured analysis (spec §6.2): from its full text when a legal PDF is available (open access, or a PDF the user copied into `Full_text_articles/`), otherwise from the abstract, labelled "abstract-only · lower confidence" and upgraded automatically when the PDF appears.

**Spec:** `docs/superpowers/specs/2026-12-24-sherlock-design.md` §2 (C1, C3, C4), §5 steps 6–7, §5.2 (Reader), §6.2 (Paper detail), §9.

## Requirements
1. After ranking, the run fetches full text for the top N: OpenAlex OA PDF link, else Unpaywall (`UNPAYWALL_EMAIL`). Only direct OA PDF links are downloaded; never through the BCU proxy or by crawling publisher pages (C1). Downloads must be real PDFs (`%PDF` header), size-capped, time-limited.
2. `Full_text_articles/` is scanned (on each run, and from a "Scan folder" button). Each new PDF is matched to a paper by a DOI found in its first pages, else by title. Unmatched PDFs appear in an "Unmatched PDFs" tray where the user picks the paper.
3. The Reader (Opus 5.5) analyses each top-N paper once and the result is cached. Output: summary (2 paragraphs), why it matters (linked to the user's own gaps), study at a glance (RQ, data, methods, evaluation, code/data), ≈5 key findings with page and quote, limitations and gaps (author-stated with quote, or Sherlock-identified, labelled), a suggested citation sentence.
4. **Anti-hallucination:** every quote is checked against the extracted page text; a finding or limitation whose quote is not found on that page (or nearby) is dropped. Abstract-only analyses never carry page citations.
5. A paper analysed from its abstract is re-read automatically when its PDF arrives (budget-checked).
6. Budget: the run estimate includes the Reader; the per-run cap and monthly budget apply; Stop works between papers.
7. UI: Paper detail page (§6.2, approved mockup detail-v2) with Open PDF, BibTeX, Download via BCU (opens the library proxy link in the user's own browser when `LIBRARY_PROXY_PREFIX` is set, otherwise the DOI page); full-text status chips and filter on Papers; the Library shows each saved paper's analysis.

Edge cases: PDF link returns HTML; encrypted or scanned PDFs (no text); huge PDFs; the same PDF copied twice; a PDF matching two papers; a paper with neither PDF nor abstract; Reader refusal/truncation; quotes with hyphenation and line breaks.

**GO:** dependencies are in place (Phase 3 run store, JCR, profiles; `UNPAYWALL_EMAIL` set).

## Approaches considered
1. **Reader inside the run (chosen).** New steps `fetch` and `read` after `rank`, persisted like the others; resumable; one Reader call per paper. Medium complexity; reuses the step machine, budget checks and progress UI.
2. Read on demand from the Paper detail page only. Low complexity, cheaper, but the top N would not be "complete" (violates C4) and the weekly digest needs analyses ahead of time.
3. Batch API for the Reader (50% cheaper). Results arrive within hours, not minutes; poor fit for an interactive run. Kept as an option for the weekly digest (Phase 6).

## Architecture
```
rank → fetch (top N)                              → read (top N)
        ├ folder scan (Full_text_articles/)          ├ fulltext? pages with [p. n] markers : abstract
        ├ OpenAlex oaUrl / Unpaywall url_for_pdf     ├ Reader (Opus, streaming, cached system prompt)
        └ download → .data/fulltext/<sha>.pdf        ├ verify quotes against page text
          extract pages (unpdf) → fulltexts table    └ analyses table (basis fulltext|abstract)
scan button / run → match by DOI|title → fulltexts, or unmatched_pdfs tray → manual match → re-read
```
- `src/lib/fulltext/`: `extract.ts` (pages), `store.ts` (fulltexts, unmatched), `unpaywall.ts`, `download.ts`, `scan.ts` (folder scan + matching).
- `src/lib/reader/`: `schema.ts`, `reader.ts` (prompt, call, estimate), `verify.ts` (quote check), `store.ts` (analyses).
- Runner: `StructuredCall.stream` → `client.beta.messages.stream(...).finalMessage()`.
- Tables: `fulltexts(paper_id pk, source oa|folder, path, sha256, page_count, chars, pages jsonb)`, `unmatched_pdfs(sha256 pk, path, title_guess, seen_at)`, `analyses(paper_id pk, basis, fulltext_sha, analysis jsonb, model, created_at)`.
- Risk flags: Reader cost (Opus): cap the text per paper (`READER.maxChars`) and show the estimate; PDF text quality (two-column layouts, ligatures): verification normalizes whitespace, hyphenation and ligatures; local files only in this phase (Vercel upload is Phase 7).

## Tasks
1. Runner streaming.
2. Full-text extraction + store + folder scan and matching + unmatched tray data.
3. Unpaywall + OA download.
4. Reader agent + quote verification + analyses store + fixture.
5. Orchestrator steps `fetch` and `read`; estimate; re-read on PDF arrival.
6. UI: Paper detail, PDF route, BibTeX, Download via BCU, chips/filter, Unmatched tray + Scan button, Library analysis.
7. e2e (fixture), live check on a few papers, Review, QA, Retro.

## Deviations
(recorded during implementation)
