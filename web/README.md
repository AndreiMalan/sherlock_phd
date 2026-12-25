# Sherlock: PhD research assistant

Finds, ranks and reads the newest literature for two themes (computational urbanism; AI orchestration), then turns recurring gaps into article ideas. Design: [`docs/superpowers/specs/2026-12-24-sherlock-design.md`](../docs/superpowers/specs/2026-12-24-sherlock-design.md).

Built so far (phases 1–5): Settings (keys, JCR, budget), research profiles, search runs with ranking, full-text reading of the top papers, and gaps and article ideas with contrarian review. AI Radar and the weekly digest arrive in phase 6; deployment in phase 7.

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

## Gaps and ideas (Phase 5)
- After reading, each run **synthesises gaps** per theme across its analysed top papers and your analysed Library papers: clusters with a status (*open / being closed / closed*), the matching gap from your own papers, and evidence per paper. Quotes are checked against each paper's text and removed if not found.
- It then **writes ideas**: 5 per theme, 2 **Easy**, 2 **Medium** and 1 **Hard** (**Easy** ≈ 1–3 months for workshops, smaller conferences or Q3–Q4 journals; **Medium** ≈ 4–6 months for good conferences or Q2–Q3 journals; **Hard** ≈ 7–12 months for Q1 journals). A **Contrarian** attacks each one: *survives*, *revise* (the idea is revised with a rebuttal per attack and reviewed again) or *reject*, for at most 3 rounds, judging each idea against its level. If a level ends with fewer than 2 survivors, one top-up generation replaces them, reviewed the same way. A new idea whose title repeats an existing idea of the theme (≥ 80% of its words, `IDEATOR.repeatSimilarity`; the first title of a revised idea counts too) is dropped before review, so no Contrarian round is paid for it; a top-up or Generate more ideas that brings nothing new stops and says so in the run report. Revisions go 2 ideas per call (`IDEATOR.reviseBatchSize`), up to 3 calls at once, so each call stays well inside the online time limit. Score = gap strength 30 + novelty 25 + feasibility 25 + profile fit 20. Target journals come only from JCR journals in the run.
- **Gaps** tab: clusters with evidence and the ideas that answer them, plus your own gaps' status. **Ideas** tab: survivors by score; **Rejected** shows the others with the reason; **All levels / Easy / Medium / Hard** filters by difficulty. **Generate more ideas** writes 1–5 more ideas of one level from the gaps of the latest run with gaps for a theme (an *ideas* run: only the idea writer and the Contrarian, billed and capped as its own run, stoppable; the ideas are stored with that earlier run, so the Gaps tab links them). An idea's page has the full card, the contrarian rounds, **☆ Save idea**, 👍/👎 (used for the next ideas) and **Draft outline (LaTeX)**: an elsarticle `.tex` with the outline, research questions and the closest work as embedded BibTeX. **Copy for Claude** / **Download for Claude (.md)** give the whole idea (pitch, gaps with evidence and quotes, questions, method, venues, every Contrarian round, papers cited with DOIs) as compact Markdown to paste into or attach to a Claude Code chat for questions. The agents' refs (P1 = a paper, C1 = a gap cluster, G1 = one of your gaps, J1 = a journal) are shown everywhere as author–year, gap titles and journal names; cards keep the labels (`card.refs`), and older ideas get them rebuilt from their run.
- **Library**: saved ideas, and **Export BibTeX** of all saved papers.
- Cost: about $1 per theme with 3 ideas (live check: 4 gaps and 3 ideas, all revised once or twice, $0.83 plus synthesis); with 5 ideas per theme and a possible top-up, expect about $1.5–2 per theme. Generate more ideas shows an upper bound of about $2–2.5 for 1–3 ideas; expect about a third of that. With reading, a 10-paper Both run is roughly $3–3.5; the estimate shown before a run is an upper bound.
- **Saving time and money on repeat runs** (same quality): screening ratings and paper analyses are reused across runs; a theme whose top papers, analyses, texts and profile are unchanged gets the earlier run's gaps copied (no Synthesizer call; the run report says so); new ideas avoid the theme's earlier idea titles; the papers-and-gaps context shared by the idea writer, reviser and Contrarian is prompt-cached; review and revision output ceilings scale with the number of ideas. Screening runs 3 batches at once (after the first) and reading 2 papers at once. Home shows "usually about $X" (your last runs' actual spend ÷ estimate) next to the upper bound.
- CLI: `npx tsx --env-file=.env.local scripts/ideate.ts --theme=urbanism` runs gaps and ideas for one theme of the latest run.

## AI Radar and weekly digest (Phase 6)
- **Radar** tab: news from Anthropic (News and Engineering pages; there is no RSS), OpenAI, Google DeepMind, Microsoft Research, MCP specification releases and new arXiv preprints (cs.MA, cs.AI, cs.SE, matched to your profile terms), plus preprints your last run set aside. All public: no keys.
- Only items from the last 30 days that match a profile term are analysed, each **once** (cached by URL), at most 30 per refresh, in one Opus call: a two-sentence summary, *why it matters for you*, the theme and links to your gaps. Score = relevance 50 + recency 30 + source 20 (specification 20, lab 18, preprint 10). Radar items never enter a run's top N.
- **Refresh** on the Radar tab shows its upper-bound cost first (about $0.30 at most; nothing new costs nothing). Every run also checks the feeds as its last step; a failing feed is skipped and named.
- **Home → What's new**: new top papers, Radar items and ideas since the last digest. When a week has passed, **Check what's new** (with its estimate) starts a digest: your themes, the last two years, top 5, only papers published since the last digest and not shown before; it reads them and checks the Radar, and skips gaps and ideas. It never starts on its own.
- Runs now default to the **top 5** (10/15/20 still selectable).
- CLI: `npx tsx --env-file=.env.local scripts/radar.ts` fetches the feeds and lists what a refresh would analyse (no cost); add `--live` to analyse them.

## Guide, Add PDFs, password lock (Phase 7)

- **Guide** tab: every workflow step by step, with its cost (the same estimates as the buttons, plus your own averages once something has run).
- **Library → Add PDFs**: the browser reads the PDF's text and sends only the text; the file stays on your computer. Works locally and online. On your computer, *Scan folder* still works too.
- **Password lock**: set `APP_PASSWORD` and `SESSION_SECRET` (32+ random characters). Unset = no lock (fine on your own computer, never online). Settings → *Lock Sherlock* signs a browser out; changing the password signs every browser out.

## Deploy (Vercel + Neon)

Online, Sherlock runs on Vercel (free Hobby plan) with a Neon Postgres database (free plan).
Your keys are typed only into the Vercel dashboard, never into code or chat.

1. **Accounts.** Sign up at https://vercel.com/signup with *Continue with GitHub* (the account that owns the `sherlock_phd` repo). Neon is created from inside Vercel in step 3, so no separate Neon sign-up is needed (https://neon.com if you prefer to manage it there).
2. **Import the project.** Vercel → *Add New… → Project* → import `sherlock_phd`. Set **Root Directory** to `web`. Framework: Next.js (detected). Don't deploy yet: open *Environment Variables* first, or deploy and let the first build fail; both are fine.
3. **Database.** In the project → *Storage* → *Create Database* → **Neon** (Marketplace) → free plan, region close to you (e.g. Frankfurt), connect it to the project. Vercel adds `DATABASE_URL` automatically.
4. **Environment variables** (Project → Settings → Environment Variables, *Production*):

   | Name | Value |
   |---|---|
   | `ANTHROPIC_API_KEY` | your Claude key |
   | `OPENALEX_API_KEY` | your OpenAlex key |
   | `UNPAYWALL_EMAIL` | the email you use for Unpaywall |
   | `SEMANTIC_SCHOLAR_API_KEY` | optional |
   | `LIBRARY_PROXY_PREFIX` | optional, same as in `.env.local` |
   | `APP_PASSWORD` | a password you choose |
   | `SESSION_SECRET` | 32+ random characters (e.g. a password manager's generator) |
   | `CRON_SECRET` | 16+ random characters |
   | `CRON_START_DIGEST` | leave unset (`1` = the Cron also starts the weekly digest, which spends credit) |

   `SHERLOCK_HOSTED` is not needed: Vercel sets `VERCEL`, which turns on online mode.
5. **Deploy** (Deployments → *Redeploy*). Open the URL: Sherlock asks for the password.
6. **Copy your data** (profiles, journals, papers, ideas) from the computer, once, into the still-empty Neon database:
   - Vercel → Storage → your Neon database → copy the connection string (`postgresql://…`).
   - Stop the local app; add `TARGET_DATABASE_URL=<that string>` to `web/.env.local`.
   - From `web/`: `npx tsx --env-file=.env.local scripts/copy-to-postgres.ts` (it refuses a database that has data).
   - Delete the `TARGET_DATABASE_URL` line again.
   If you deployed and opened the site before copying, the database already has rows: in Neon, reset the branch (or create a new database) and copy again.

**What is different online**
- PDFs arrive only through *Add PDFs*; *Scan folder*, building profiles from your seed folders and the JCR import run on your computer (then copy again into a fresh database, or keep editing the profile online).
- Runs work in slices of about two minutes (`RUN_LIMITS.hostedSliceMs`) so each fits Vercel's 300-second limit. They move on while a Sherlock page is open; if you close it, the daily Cron (06:00 UTC, `vercel.json`) continues the run. A step that dies twice in a row pauses with a message instead of being paid for again. Only one worker runs a run at a time: each claim gets a new lease token, a replaced worker stops at its next checkpoint without writing, and while a long Claude call runs the worker still reports alive every 30 s (`RUN_LIMITS.heartbeatEveryMs`), so the progress poll never starts a second worker by mistake (on 2026-12-24 one did, and the idea calls were paid twice). When a run finishes, pauses or stops, its report shows the Claude cost per step.
- Open-access PDFs are read and their text kept, but the file itself is not stored online; *Open PDF* opens the open-access link.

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
