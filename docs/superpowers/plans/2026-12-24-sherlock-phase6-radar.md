# Sherlock Phase 6: AI Radar and Weekly "What's new"

**Goal:** a separate AI Radar feed (lab and spec news, arXiv preprints, preprints set aside by runs), scored on relevance, recency and source authority, each item with a summary, "why it matters for your research" and links to the user's gaps; and a weekly "What's new" digest started from Home after showing its estimate.

**Spec:** `docs/superpowers/specs/2026-12-24-sherlock-design.md` §4 (AI Radar feeds, arXiv), §5 step 10, §5.1 (`scheduler`), §5.2 (Radar agent), §6.4, §7 (Home "What's new", Radar tab), §8 (cost: nothing starts without confirmation).

## Requirements
1. **Feeds** (no keys): Anthropic News and Engineering (HTML index pages, no RSS exists), OpenAI News, Google DeepMind blog, Microsoft Research blog (RSS), MCP specification releases (Atom), arXiv cs.MA / cs.AI / cs.SE (arXiv API, Atom) filtered by the orchestration profile's terms, plus preprints the latest run set aside. One polite request per feed per refresh; a failing feed is skipped and named.
2. **Prefilter in code:** keep items from the last `windowDays` that match at least one profile term; new items only (each item is analysed once, cached by URL).
3. **Radar agent** (Opus, one batched call per refresh): per item relevance 0–10, a two-sentence summary, why it matters for the researcher, the theme, and refs to the latest run's gap clusters. Refs validated in code.
4. **Score** 0–100 = relevance 50 + recency 30 (linear over the window) + authority 20 (spec 20, lab 18, preprint 10). Radar items never enter a run's top N.
5. **Radar tab:** items by score, filter by kind (labs & specs / preprints), linked gaps, source and date; a **Refresh** button showing the estimate first.
6. **Weekly digest:** Home shows "What's new" (last digest date; new papers, new Radar items and new ideas since). When the last digest is older than 7 days (or none), Home offers **Check what's new** with its estimate; nothing starts automatically (spec §8.1). A digest is a run of kind `digest`: both themes, the last two years, top 5, only papers published since the last digest and not ranked in an earlier run; it reads the top papers and refreshes the Radar, and skips gaps/ideas (cost).
7. **Default top N = 5** (user decision 2026-12-24: cheaper runs; 10/15/20 still selectable).

Edge cases: feed HTML/XML changes (parser returns nothing → feed reported); items without dates (HTML index: first-seen date); duplicate URLs across feeds; arXiv rate limits; no finished run yet (no gaps to link; radar still works); a digest with no new papers; refresh while a run is in progress.

**GO:** profiles, gaps and the run machine exist; feeds verified reachable on 2026-12-24 (Anthropic has no RSS; HTML index works).

## Approaches considered
1. **Radar as its own refresh plus a `radar` run step (chosen):** a `refreshRadar` service used by the Radar tab's button and as the last step of every run; items cached in `radar_items`. Low–medium complexity; one Opus call per refresh for new items only.
2. Radar items scored by Haiku per item. Cheaper, but the spec assigns Opus, and per-item calls lose comparison; a batched Opus call is already cheap (~$0.1).
3. Automatic weekly digest on app open. Matches spec §5.1 literally but starts spending without confirmation (violates §8.1, and the user's credit is small); Home offers it with the estimate instead. Vercel Cron in Phase 7.

## Architecture
```
feeds (rss | atom | html | arxiv) → parse → items {url, title, published?, snippet, source, kind}
  + latest run's set-aside preprints
  → dedupe by URL (radar_items) → prefilter (window, profile terms) → new items R1..Rk
  → Radar agent (Opus, batched, cached system) → relevance, summary, why, theme, gap refs
  → score in code → radar_items
run steps: … read → synthesize → ideate → radar → done   (digest: … read → radar → done)
Home: What's new card (digest run kind) · Radar tab · Refresh button (estimate → refresh)
```
- `src/lib/radar/`: `feeds.ts` (config-driven fetch), `parse.ts` (RSS/Atom/HTML/arXiv), `prefilter.ts`, `agent.ts` (prompt, schema, estimate), `score.ts`, `store.ts`, `refresh.ts`.
- `src/lib/config/radar.ts`: feeds, window, limits, weights, authority.
- Tables: `radar_items(id, url unique, source, kind, title, published_at, first_seen_at, snippet, analysis jsonb, score, analysed_at)`; `runs.kind`, `runs.since`.
- Risk flags: HTML scraping fragility (Anthropic) → parser tests on saved snippets, feed reported when empty; cost → new items only, capped per refresh; prompt injection from feed text → treated as data, refs validated.

## Tasks
1. Config, parsers (RSS, Atom, HTML index, arXiv) with tests on saved samples; feed fetching with failures reported.
2. Store, prefilter, Radar agent, scoring, `refreshRadar`; fixture.
3. Run step `radar`; digest runs (kind, since, set-aside rules, skip ideas); estimate; default top N 5.
4. UI: Radar tab with Refresh, Home "What's new" card and digest button.
5. e2e (fixture), live check (one refresh), Review, QA, Retro, merge.

## Deviations
(recorded during implementation)
- No XML library: `fast-xml-parser`'s latest release was published the same day (too new to pin); a small RSS/Atom/HTML parser with tests on feed-shaped samples instead.
- Prefilter terms = profile keyword terms **plus** each theme's baseline vocabulary (lab news rarely uses the profiles' narrow terms); specification releases skip the term check (their titles are version numbers).
- Index pages (Anthropic) carry no dates: only the newest 6 links per page are kept, dated by first-seen, so older articles don't flood the first refresh.
- arXiv query terms are taken in turn from each profile (the first profile's long list crowded out the other theme).
- Items the agent skips are not stored, so they are retried next refresh (bounded by the per-refresh cap).
- The first digest has no date limit (no previous digest); it still sets aside papers shown in an earlier run's top N.
- A Radar failure other than the budget is noted in the run report (`radarProblem`) and the run still finishes.
- Recency decays, so the Radar order is computed when listed, not stored.

## Review
9/10 APPROVED with minor notes. Correctness 2 (requirements 1–7 met; refs validated, items analysed once, digest rules tested), quality 2, edge cases 1.5 (`fetchText` has no body-size cap: acceptable for the fixed feed hosts; HTML index pages are fragile and are reported as "empty" when they change), integration 2 (run step, estimate, stats and run panel), documentation 1.5 (parser constants are local named constants rather than config).

## QA
PASS. 265 unit tests (Radar: parsers, feeds with failures, prefilter, ref validation, prompt has no URLs, score, fixture refresh twice with no second call, budget stop, window expiry; digest: step skipping, date rules, first and second digest, Radar failure doesn't pause a run); 9 e2e (Radar from the run, filter, gap link, Refresh "Nothing new."; Home digest with estimate and progress). Radar modules 92% lines. Build and lint clean. Live dry run on 2026-12-24: all 7 feeds parsed (none failed or empty), 30 new matching items, estimate ≤ $0.29.

## Retro
- Built: the AI Radar (7 public feeds plus set-aside preprints, analysed once per item by one batched Opus call, scored relevance/recency/authority, with gap links) and the weekly digest offered on Home with its estimate; runs default to top 5.
- Went well: the free dry run against the live feeds before any paid call caught the arXiv term imbalance.
- Rework: e2e locators (two estimates on Home, two status regions) and the digest's progress panel (Home only shows unfinished runs; a revalidation then showed it twice).
- Decision: digest offered, never automatic (spec §8.1, small credit); Cron arrives with Vercel in Phase 7.
- Pipeline suggestion: add a "free live dry run" step before every paid live check.
