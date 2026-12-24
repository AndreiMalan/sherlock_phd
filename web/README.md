# Sherlock: PhD research assistant

Finds, ranks and reads the newest literature for two themes (computational urbanism; AI orchestration), then turns recurring gaps into article ideas. Design: [`docs/superpowers/specs/2026-12-24-sherlock-design.md`](../docs/superpowers/specs/2026-12-24-sherlock-design.md).

Built so far (phases 1–4): Settings (keys, JCR, budget), research profiles, search runs with ranking, and full-text reading of the top papers. Gaps, ideas, Radar and the weekly digest arrive in phases 5–6.

## What Sherlock never does

- It never logs in to BCU, Web of Science, Scopus or publisher sites, and never stores library or university credentials.
- Paywalled PDFs are downloaded **by you** in your own browser and copied into `Full_text_articles/`.

## Setup (once)

Requirements: Node.js 24+, run from the `web/` folder.

```bash
npm install
cp .env.example .env.local
```

Open `.env.local` and fill in:

| Variable | Required | Where to get it |
|---|---|---|
| `ANTHROPIC_API_KEY` | yes | https://console.anthropic.com/settings/keys |
| `OPENALEX_API_KEY` | yes | https://openalex.org/settings/api (free) |
| `UNPAYWALL_EMAIL` | yes | any contact email you choose |
| `CORE_API_KEY` | no | https://core.ac.uk/services/api (free) |
| `SEMANTIC_SCHOLAR_API_KEY` | no | https://www.semanticscholar.org/product/api#api-key-form (free) |
| `WOS_STARTER_API_KEY` | no | https://developer.clarivate.com/apis/wos-starter (free tier) |

`.env.local` is ignored by git. Never paste keys into chats or commit them.

**Safety net:** in the Anthropic console, set a monthly spend limit for your organization (Settings → Limits). Even a bug in Sherlock cannot spend past it. Sherlock's own caps (per run $5, per month $30 by default) are adjustable in Settings.

## Run

```bash
npm run dev
```

Open http://localhost:3000. In **Settings → Journal data**, click **Import JCR file** once (about 15 seconds). It reads `../JCR_Concatenat_Editia 2024.xlsx` (path configurable via `JCR_XLSX_PATH`).

The import can also be run without the app: `npx tsx scripts/import-jcr.ts`. Only one process can use the database at a time, so stop `npm run dev` first; otherwise you get an "already in use" message.

## Research profile

**Settings → Research profile** shows what Sherlock searches for in each theme: keyword groups, methods, datasets, exclusions, the gaps stated in your own papers, and the seed papers. Click × on a term to remove it, or type one to add it. Your edits are stored separately and re-applied after every rebuild, so a rebuild never undoes them.

**Rebuild from my papers** reads your own papers (`Assignment_Andrei_Malan/`, the GEBA paper, the literature-review draft), `Article_selection.xlsx`, the `.bib` file and the `Literature_review/` folder. It first shows how many papers it found and the maximum cost; nothing is sent until you click **Build now**. Files whose names start with `useless_` or `old_` are skipped; a file named `IMP …` counts as marked relevant.

Agent mode (`SHERLOCK_AGENT_MODE` in `.env.local`):

- `fixture`: replays sample output from `fixtures/agents/` with no call to Claude and no cost. The profile is labelled "Sample data".
- `live` (default): calls Claude. It needs `ANTHROPIC_API_KEY` and is checked against your budget before every call. One profile build costs about $0.55 (first real build: $0.546; the estimate shown is at most about $0.65).

From the terminal (stop `npm run dev` first): `npx tsx scripts/build-profiles.ts` shows the papers and the estimate; add `--yes` to build.

## Search runs (Home → Papers → Library)
- **Home:** pick a theme (or Both), years, top N and an optional focus; the Claude estimate is shown before you press Run. Progress updates live; **Stop** pauses at the next checkpoint and **Resume** continues without repeating finished searches or rated batches. A run also pauses itself if it would pass the per-run cap or monthly budget.
- **What a run does:** plans 20–40 queries per theme from the profile, searches OpenAlex (and Semantic Scholar with a key), merges duplicates, sets aside retracted papers, suspected hijacked journals, preprints and papers you already have, keeps the 500 best by rank fusion, rates them with the Screener (Haiku, relevance 0–45 with a reason), and scores them: relevance 45 + journal 25 (JCR quartile, rank, FSEGA field) + citations per year 15 + recency 15.
- **Papers:** the top N with score breakdown, journal quality and the Screener's reason; filter by quartile or open access; 👍/👎 teaches the next run's Screener; ☆ Save keeps a paper in your **Library** (with a note). Saved papers are not shown as new again.
- CLI: `npx tsx --env-file=.env.local scripts/estimate-run.ts both` (cost only), `scripts/run.ts both` (a real run), `scripts/validate-search.ts --cache=name` (search recall against your seed papers, no Claude cost).
- Typical cost: a Both run was $0.04 of Claude and ~$0.05 of OpenAlex's free daily $1.

## Reading the top papers (Phase 4)
- After ranking, a run gets each top paper's full text: **your PDF** in `Full_text_articles/` first, else an **open-access PDF** (OpenAlex link, then Unpaywall). Links are downloaded only when they really are PDFs; redirects are checked at every hop and the library proxy is never contacted.
- The **Reader** (Opus) analyses each paper once (cached): summary, why it matters for your gaps, study at a glance, key findings and limitations with page and quote, and a citation sentence. Every quote is checked against the PDF text; claims whose quote is not found are dropped. Without a PDF the analysis uses the abstract and is labelled *abstract only · lower confidence*.
- **Paywalled paper?** On its page, **Download via BCU** opens the library link in your own browser (set `LIBRARY_PROXY_PREFIX` in `.env.local`, e.g. your library's `…/login?url=`; without it the button opens the publisher page). Copy the PDF into `Full_text_articles/`, then **Library → Scan folder**: it is matched by DOI or title and the paper is re-read from the full text. PDFs Sherlock cannot match wait in **Unmatched PDFs**, where you pick the paper.
- **Papers** shows a chip per paper (*Read from full text* / *Abstract only*) and a **Full text** filter; each title opens the **Paper detail** page with Open PDF and BibTeX.
- Cost: about $0.12 per paper read (live check: 2 papers for $0.24), so ~$1–1.50 for a top 10. The run estimate includes it.
- CLI: `npx tsx --env-file=.env.local scripts/read-top.ts --count=2` reads the top K of the latest run.

## Data locations

| What | Where | In git? |
|---|---|---|
| Local database | `web/.data/pglite/` | no |
| Your PDFs | `../Full_text_articles/` | no |
| Downloaded open-access PDFs | `web/.data/fulltext/` | no |
| JCR file, papers, LaTeX | `../` | no |

## Development

```bash
npm test          # unit tests (Vitest)
npm run e2e       # browser tests: own server on port 3100, fresh .data/e2e database, sample agents,
                  # generated research folder (stop `npm run dev` first: one Next dev server per folder)
npm run lint
npx tsc --noEmit
npm run db:generate   # after changing src/lib/db/schema.ts
```

This project uses Next.js 16 with Cache Components: read the guides in `node_modules/next/dist/docs/` before changing data loading (see `AGENTS.md`).
