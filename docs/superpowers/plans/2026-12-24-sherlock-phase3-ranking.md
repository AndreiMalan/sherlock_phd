# Sherlock Phase 3 (Sources, Screening, Ranking) Implementation Plan

> **For agentic workers:** use superpowers:executing-plans. Every task is TDD: failing test → implement → pass → commit.

**Goal:** a run turns a theme profile into a ranked, explained Top N of journal papers in the Papers tab.

**Architecture:** a code-controlled, resumable step machine (plan → search → dedupe → enrich → screen → rank) started with Next `after()`. Each step's output is persisted, so a resumed run never repeats paid work. Sources are plug-ins; scoring is a pure function; the Screener is a budget-guarded Haiku structured-output call.

Spec: §4 (sources), §5 (pipeline steps 1–5), §5.3 (feedback), §6.1 (score), §7 (Home, Papers), §8 (cost), §9 (errors), §10 (ranking validation).

## Global constraints
- All Phase 1–2 constraints apply (keys only in .env.local, no research files in git, JSDoc on exports, no hardcoded tunables, budget guard on every Claude call, commit trailer).
- OpenAlex: `api_key` query parameter; search via `filter=title_and_abstract.search:` with AND/OR/NOT and quoted phrases; `per_page=100`; cursor paging; ~$0.001 per search call; free key gives $1/day; check `/rate-limit` (free) before a run.
- Semantic Scholar: optional (`x-api-key` header), `/graph/v1/paper/search/bulk`; skipped without a key.
- Run limits from `RUN_DEFAULTS` (N = 10, ≤ 300 candidates screened); new tunables live in `src/lib/config/run.ts`.
- Score weights "Balanced": relevance 45, journal 25 (Q1 18 / Q2 13 / Q3 8 / Q4 3 + ≤ 4 AIS percentile + ≤ 3 preferred field), citations 15 (citations/year percentile), recency 15 (linear over the year range).
- Verified live 2026-12-24: all selected OpenAlex fields exist with the expected names; a search costs $0.001. `primary_location.source.is_suspected_hijacked` → warn and exclude from the ranking.
- Network code is tested only against recorded fixtures (`web/fixtures/sources/*.json`); there are no live calls in tests.

## Tasks
1. **HTTP client + OpenAlex source.** `fetchJson` (timeout, retry with backoff on 429/5xx, Retry-After); `Candidate` type; `openAlexSource.search(query, filters)` mapping works → Candidate (abstract rebuilt from inverted index, ISSNs, citations, OA, type, retracted); `openAlexBudget()`.
2. **Semantic Scholar source** (optional) + source registry (`activeSources(env)`, a reason for each inactive source).
3. **Query planner** (profile → 20–40 boolean queries; exclusions as NOT; focus term ANDed) + **dedupe** (DOI / fuzzy title, merging fields) + **prefilter** (keyword hit score, ≤ 300).
4. **Enrich + scoring** (JCR lookup by ISSN, citations/year percentile, recency, journal points; pure `scorePaper` with breakdown; preprint/non-journal exclusion).
5. **Screener agent** (Haiku, batches of 20, relevance 0–45 + reason; 👍/👎 examples; fixture) + feedback table.
6. **Orchestrator + run store** (tables runs, papers, run_papers, feedback; resumable steps; Stop; progress; report; budget pause).
7. **UI**: Home run form with estimate + progress + Stop; Papers tab ranked list with breakdown, reasons, filters, 👍/👎. Playwright in fixture mode.
8. **Save to Library (user request, 2026-12-24).** ☆ Save on every paper (list and detail). The Library tab is **one Library with two sections**: *Saved papers* now (score, journal quality, why recommended, screener reason) and *Saved ideas* (Phase 5). The full-text analysis from Phase 4 attaches to saved papers automatically. Saved papers are never re-shown as "new". Table `library_items(kind paper|idea, ref_id, saved_at, note)`.
9. **Ranking validation** (Article_selection relevant papers' rank percentile) + live run with the user's OpenAlex key.

## Deviations
- **Exclusions are not turned into `NOT` clauses.** The Profile Builder writes them as sentences ("Indoor scene segmentation for robotics or AR"), which are useless as search operators and would wrongly cut results. The Screener applies them instead.
- **Already-known papers** (seed DOIs and titles) are set aside with the reason "already in your collection" rather than ranked separately. The Papers tab lists them under their own heading.
- **Real profiles:** urbanism gives 31 queries and orchestration 21; the longest is 374 characters. A "Both" run is about 52 search calls ≈ $0.05 of the free OpenAlex budget.

- **Journal points:** Q1 18 / Q2 13 / Q3 8 / Q4 3, plus up to 4 for the position within the quartile (AIS rank), plus up to 3 for the FSEGA field: InfoEconomics +3, Core ECO +2, Connex +1 (order confirmed by the user, 2026-12-24). Not in JCR = 0, labelled.
- **Haiku 5.5 has no server-side fallback**, and sending `fallbacks` to it is ignored (a list returns 400). The runner sends the fallback beta only to models that have it (`MODEL_FEATURES`). The Screener caches its system prompt (the profile rubric, sent with every batch).
- **Screener failures:** a batch that is cut off, malformed or declined is split in half and retried, down to single papers, which are then marked "could not be rated". Missing ratings are retried once. Budget and network errors pause the run.
- **Fixture mode uses a sample search source only** (`fixtures/sources/search.json`), even when real keys are in `.env.local`, so tests and demos never spend OpenAlex budget.
- **Saved papers** are set aside in later runs as "already in your collection", like seed papers.

## Validation (Task 9, 2026-12-24)
`scripts/validate-search.ts` searches with the real profiles (no Claude call) and checks recall of the user's seed papers (not their own, not labelled irrelevant, 2017–2026; 44 for urbanism). Measured on urbanism, cached in `.data/validation/`:

| Variant | Found | Kept in top 300 |
|---|---|---|
| Planned (6 terms per concept, title + abstract search, keyword-count prefilter) | 20 (45%) | 15 (34%) |
| All terms per concept | 22 (50%) | 13 (30%) |
| OpenAlex `default.search` (title, abstract and indexed full text) | 22 (50%) | 13 (30%) |
| Both | 29 (66%) | 11 (25%) |
| Both + reciprocal rank fusion prefilter (shipped) | 29 (66%) | 16 (36%) |

Causes found: OpenAlex lacks abstracts for some publishers (e.g. "Valuing curb appeal"), so a two-concept query could only match the title; and only the first 6 of up to 22 terms per concept were used. Keyword counts ranked papers without abstracts low; **rank fusion** (sum of 1/(60 + position) over the queries that returned a paper) uses each engine's own relevance order instead. With fusion, 22 of the 26 found seeds rank within the top 500 and 16 within the top 300, so the 300-candidate cap (spec §8) is now the main limit. Most seeds not found are generic deep-learning papers (CNN surveys, Mask2Former, indoor segmentation) that an urbanism query should not return.

Orchestration: 1,246 of 1,530 found papers are set aside as non-journal items (623 preprints, mostly arXiv and Zenodo; about 340 conference papers such as ICLR, EMNLP, ICML and ACL), as spec §6.1 requires ("they go to AI Radar").

**User decisions after validation (2026-12-24):** candidate cap raised to **500** (22 of 26 found seeds kept instead of 16); **conference papers are ranked** (0 journal points unless in the JCR, labelled "Conference"); preprints and repository postings still go to AI Radar.

**First live run (both themes, 2022–2026, top 10):** 52 queries, 3,551 papers found, 1,232 preprints/non-journal items and 10 known papers set aside, 500 screened, 0 unrated, 346 s. **Claude cost $0.044** (estimate: at most $0.30). The top 10 mixes both themes: e.g. #2 "Quantifying seasonal bias in street view imagery…" (CEUS 2025, relevance 44) and #10 "To use or not to use proprietary street view images…" (Health & Place 2024), both on the user's own gaps (seasonal bias, reproducibility); orchestration papers such as "LLM-Based Multi-Agent Orchestration: A Survey…" (#7). Screener reasons note when a paper was rated from its title alone (no abstract in OpenAlex).
