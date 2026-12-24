# Sherlock Phase 7: guide, password lock, upload, Postgres/Neon, sliced runs, Cron, deploy

**Goal:** Sherlock runs on Vercel + Neon, locked by a password, with PDFs added by upload; a "How to use Sherlock" guide explains every workflow and its cost.

**Spec:** §2 C5–C6, §3 scheduler row, §11 phase 7. User requests (2026-12-24): step-by-step Vercel/Neon guidance; an in-app "How to Sherlock" page explaining tasks (find gaps/ideas, find new papers on a topic…) and approximate costs.

## 1. Requirements

**Summary:** make the app deployable and safe online (lock, Postgres, uploads, time-limited functions, weekly Cron) and add an in-app guide.

**Acceptance criteria**
1. `/guide` page ("How to use Sherlock"), reachable from the top navigation, lists tasks → steps → where to click → approximate cost. Costs are computed from the same config/estimate functions the app uses (no hard-coded dollar values in the page).
2. When `APP_PASSWORD` is set, every page, action and API route except `/unlock`, `/api/cron/*` and static assets redirects (pages) or returns 401 (API) without a valid session cookie. Unset → no lock (local use unchanged).
3. Session cookie: HMAC-SHA256 signed with `SESSION_SECRET` (≥32 chars, required when the lock is on), expiry `AUTH.sessionDays`, HttpOnly, SameSite=Lax, Secure on https. Wrong password → generic message, fixed delay. Password compared in constant time. Lock out (sign out) button in Settings.
4. Upload: Library gets "Add PDFs" (multiple files). The browser extracts the text (unpdf) and sends only text + SHA-256; the PDF never leaves the computer. Matched → stored as the paper's full text (source "upload") and re-read in the background, as the folder scan does. Unmatched → the user picks the paper from a list and the same text is sent again. Works locally and online.
5. Online (`SHERLOCK_HOSTED=1`, set automatically when `VERCEL` is set): the folder scan, seed-folder profile building and JCR file import are hidden/disabled with an explanation; OA downloads keep their text but files go to the OS temp dir.
6. `DATABASE_URL` set → Postgres via node-postgres (Neon works); unset → PGlite as today. Migrations run on first use for both. Same `Db` type for all code.
7. `scripts/copy-to-postgres.ts` copies every table from the local PGlite DB into an empty Postgres DB (FK order, batches, sequences reset), refusing a non-empty target.
8. Runs survive function time limits: with `RUN_LIMITS.sliceMs` set (online), `advanceRun` stops at the next checkpoint after the slice and leaves the run `queued`; the progress poll resumes a queued or stale run in the background. Locally no slice (unchanged behaviour).
9. `/api/cron/weekly` (Vercel Cron, `Authorization: Bearer CRON_SECRET`) resumes unfinished runs; it starts the weekly digest only when `CRON_START_DIGEST=1` (default off — Phase 6 decision "offered, never automatic"), never over budget.
10. README "Deploy" section and the guide's "Put Sherlock online" steps.
11. No secrets in logs; no research files committed; generic UA unchanged.

**Edge cases:** cookie tampered/expired; lock on but `SESSION_SECRET` missing → app shows a configuration error instead of being open; upload of a scanned/encrypted/non-PDF/too-large file (client-side message); same PDF uploaded twice (sha known → skipped); upload text over the server action body limit (pages trimmed client-side to `UPLOAD.maxChars`); two polls resuming the same run (claimRun is atomic); slice ends inside a long Claude call (the call finishes; the next checkpoint yields); cron without/with wrong secret → 401; copy script against a non-empty DB → refuses.

**Dependencies:** db/client (driver), orchestrator (slice), runs poll route, Library page/actions, Settings page, top tabs, env config, README. New deps: `pg` (+ `@types/pg`); dev `@electric-sql/pglite-socket` (tests the Postgres path against PGlite over the wire).

**GO** — all within spec; the only open product choice (Cron auto-digest) defaults to the user's Phase 6 decision.

## 2. Brainstorm

| | A. Server-side PDF upload to Vercel Blob | B. Browser extracts text, uploads text only (chosen) | C. Keep folder; sync via a desktop helper |
|---|---|---|---|
| How | client → Blob → function extracts | unpdf in the browser → server action with pages | local script pushes to Neon |
| Pros | PDF viewable online | no 4.5 MB body limit issue, no storage, no paywalled PDF copies in the cloud | no UI change |
| Cons | new account/storage cost, copyright copies stored online | can't open the PDF online (Reader shows text analysis anyway) | two programs, fragile |
| Complexity | Medium | Low–Medium | High |

Runs: (1) one long function (fails on 300 s limit) — no; (2) **slices + resume on poll + daily/weekly Cron safety net (chosen)**; (3) queue service (Inngest/QStash) — new account, overkill.

DB driver: neon-http (no interactive transactions — the code uses 6) — no; **node-postgres `pg` (chosen; Neon supports it, testable locally via pglite-socket)**; neon-serverless WebSocket — works but untestable offline.

Lock: Vercel Deployment Protection (password needs Pro plan) — no; **own HMAC cookie in `proxy.ts` (chosen)**.

## 3. Architecture

```
src/proxy.ts ── isPublicPath? ─ yes → next
                └ no → verifySession(cookie, SESSION_SECRET) ─ ok → next | page → 302 /unlock?next= | api → 401
src/lib/auth/session.ts   signSession(secret, now, days) / verifySession(token, secret, now) / safeEqual(a,b)
src/app/unlock/{page.tsx,actions.ts}   unlockAction(form) → cookie; lockAction() → clear
src/lib/config/auth.ts    AUTH {cookie, sessionDays, failDelayMs, publicPaths}
src/lib/config/env.ts     + APP_PASSWORD, SESSION_SECRET, CRON_SECRET, CRON_START_DIGEST, SHERLOCK_HOSTED, VERCEL; isHosted(env)

browser: UploadPdfs (client) ─ unpdf.extractText per file, sha256 via crypto.subtle
   → uploadPdfTextAction({name, sha256, pages}) → ingestUpload(db, upload, paperId?) → saveFulltext(source "upload", path "upload:<name>")
   → after(readArrivedInBackground)
src/lib/fulltext/upload.ts  ingestUpload / UploadSchema

src/lib/db/client.ts  createDb(dataDir?) (PGlite) | createPgDb(url) (pg Pool) ; getDb picks by DATABASE_URL ; Db = PgDatabase<PgQueryResultHKT, schema>
scripts/copy-to-postgres.ts → src/lib/db/copy.ts copyAll(from, to)

orchestrator.advanceRun(db, id, deps{sliceMs?}) — checkpoint throws SliceEnded after deadline → status queued
GET /api/runs/[id] → if queued|stale → after(advanceInBackground)
GET /api/cron/weekly → resumeUnfinished(); maybe startDigest
vercel.json crons ; route maxDuration from config
src/app/guide/page.tsx ← src/lib/guide/content.ts (tasks, steps, costs from estimate fns)
```

**Risks:** proxy can't import the DB (keep it to Web Crypto only); unpdf bundle size in the client (load it with dynamic import on first use); hosted temp dir is ephemeral (text is in the DB, so fine); a function killed mid-call repeats that call after takeover (cost repeated once, bounded by budget).

## 4. Tasks

1. Guide page + nav link + tests.
2. Auth: session lib, proxy, unlock page, lock button, tests (unit + e2e with lock on).
3. Upload: client component, action, ingest lib, hosted flags, tests.
4. Postgres driver + Db type + copy script, tests over pglite-socket.
5. Sliced runs + resume on poll + cron route + vercel.json, tests.
6. README deploy guide, plan Deviations/Review/QA/Retro.

## Deviations

- Uploads are stored as source "folder" with path `upload:<name>` (no migration); the PDF route falls back to the open-access link for uploads and for files missing online.
- Cron route is `/api/cron/daily` (Hobby allows one run per day); the digest is still only started when `CRON_START_DIGEST=1`.
- Added a takeover limit (`RUN_LIMITS.maxTakeovers`) so a step killed by the time limit pauses instead of being re-paid forever.
- Online, the JCR import, profile build from seed folders and folder scan are disabled with an explanation (`HOSTED_ONLY_LOCAL`).

## Review

Score 9/10 (Correctness 2, Code quality 2, Edge cases 2, Integration 2, Documentation 1.5→ rounded). Notes: a single Claude call longer than ~180 s cannot fit Vercel Hobby's 300 s even with slices (guarded by the takeover limit, documented); between-slice runs only advance while a page is open or at the daily Cron. APPROVED.

## QA

PASS. Unit 307 tests (49 files); e2e 11 (incl. Add PDFs in a real browser and the guide); `next build` OK; new-code coverage 98% lines. Online smoke test: `next start` with SHERLOCK_HOSTED=1, APP_PASSWORD, Postgres over the wire (pglite-server): pages → 307 /unlock, API → 401, Cron 401 without secret and 200 with it (migrations ran on Postgres), browser unlock/wrong password/Lock Sherlock work, folder scan hidden.

## Retro

**Built:** an in-app guide with live costs, a password lock, browser-side PDF upload, Postgres/Neon support with a copy script, and time-sliced runs with a daily Cron, so Sherlock can run on Vercel. **Went well:** testing the Neon path over the Postgres wire protocol without an account; the step machine already made runs resumable. **Rework:** fake timers vs Web Crypto in a test; JCR button still visible online (found by the smoke test). **Decision:** text-only upload (no PDF storage online, no Blob account). **Pipeline improvement:** add a "simulated production" smoke step (prod build + online env) to QA for deploy-related phases.
