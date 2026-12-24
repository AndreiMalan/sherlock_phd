# Sherlock: PhD research assistant

Finds, ranks and reads the newest literature for two themes (computational urbanism; AI orchestration), then turns recurring gaps into article ideas. Design: [`docs/superpowers/specs/2026-12-24-sherlock-design.md`](../docs/superpowers/specs/2026-12-24-sherlock-design.md).

Phase 1 (current): app shell, Settings (API-key status, JCR journal data, budget). Searching and reading arrive in phases 3–4.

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

## Data locations

| What | Where | In git? |
|---|---|---|
| Local database | `web/.data/pglite/` | no |
| Your PDFs | `../Full_text_articles/` | no |
| JCR file, papers, LaTeX | `../` | no |

## Development

```bash
npm test          # unit tests (Vitest)
npm run e2e       # browser tests (Playwright; starts the dev server)
npm run lint
npx tsc --noEmit
npm run db:generate   # after changing src/lib/db/schema.ts
```

This project uses Next.js 16 with Cache Components: read the guides in `node_modules/next/dist/docs/` before changing data loading (see `AGENTS.md`).
