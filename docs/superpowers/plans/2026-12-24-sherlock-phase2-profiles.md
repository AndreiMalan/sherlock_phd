# Sherlock Phase 2 (Theme Profiles) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking. Every task is TDD: failing test → run (fails) → implement → run (passes) → commit.

**Goal:** Build one editable research profile per theme (computational urbanism, AI orchestration) from the user's own papers and literature folder, using one Claude call, with user edits that survive rebuilds.

**Architecture:** Local seed extraction (PDF/LaTeX/BibTeX/xlsx → short text excerpts) feeds a single structured-output Claude call (Profile Builder agent) through a reusable, budget-guarded agent runner. The result is stored per theme as a *base* profile plus user *overrides*; the effective profile = base + overrides. A Settings sub-page edits the profile. Everything runs in `$0` fixture mode until the user adds keys at the end of the phase.

**Tech Stack:** Phase 1 stack + `@anthropic-ai/sdk` 1.25 (`client.beta.messages.parse` + `zodOutputFormat`, server-side refusal fallback), `unpdf` (PDF text).

Spec: `docs/superpowers/specs/2026-12-24-sherlock-design.md` §5.2, §5.3, §7 (Settings → profile/keyword editor), §8.

## Global Constraints

- All Phase 1 global constraints apply (no credentials, keys only in `.env.local`, research files never committed, JSDoc on exports, no hardcoded tunables, commit trailer).
- Profile Builder model: `claude-opus-5-5` (`MODEL_ROLES.profileBuilder`), adaptive thinking (default), `output_config.effort: "high"`, `fallbacks: "default"` with beta `server-side-fallback-2026-07-01`.
- Every Claude call goes through the runner: budget check **before** the call (`checkBudget`), usage recorded **after** (`recordUsage`), even on refusal.
- `SHERLOCK_AGENT_MODE=fixture` replays `web/fixtures/agents/<agent>.json` (validated against the same schema); no network, no cost.
- Seed text sent to Claude is capped per document (`SEED_LIMITS.maxCharsPerDoc = 3500`) and in total (`SEED_LIMITS.maxTotalChars = 220_000`).
- Seed exclusions: files starting `useless_` or `old_`, `final exam requirements*`, the `GEBA_2026.pdf` slide deck, `.docx` duplicates.
- Rebuilding a profile must never discard user edits.

## File Structure

```
web/src/lib/config/themes.ts          THEMES, ThemeId, baseline vocabulary per theme
web/src/lib/config/seeds.ts           SEED_SOURCES, SEED_LIMITS
web/src/lib/seeds/types.ts            SeedDoc
web/src/lib/seeds/tex.ts              extractTexSeed (title, abstract, keywords, sections, conclusion)
web/src/lib/seeds/bib.ts              parseBibEntries
web/src/lib/seeds/pdf.ts              extractPdfSeed (unpdf, first pages)
web/src/lib/seeds/selection.ts        readArticleSelection (Article_selection.xlsx)
web/src/lib/seeds/collect.ts          collectSeeds (walk sources, exclusions, caps)
web/src/lib/agents/errors.ts          AgentError, BudgetExceededError
web/src/lib/agents/runner.ts          AgentRunner, StructuredCall, createClaudeRunner, createFixtureRunner, getRunner, estimateCallUsd
web/src/lib/profile/schema.ts         ThemeProfile, ProfileBuilderOutput (zod)
web/src/lib/profile/overrides.ts      ProfileOverride, applyOverrides, addOverride (pure)
web/src/lib/profile/store.ts          getProfile, saveBaseProfile, editProfile (db)
web/src/lib/profile/builder.ts        PROFILE_BUILDER_SYSTEM, buildProfilePrompt, buildProfiles
web/src/lib/db/schema.ts              + themeProfiles table (migration 0001)
web/fixtures/agents/profile-builder.json
web/src/app/settings/profile/page.tsx, actions.ts, editor.tsx
web/scripts/build-profiles.ts         CLI equivalent of the Rebuild button
```

## Tasks

### Task 1: Themes, seed config, PDF/TeX/Bib/xlsx extractors
- Produces: `type ThemeId = "urbanism" | "orchestration"`; `THEMES: {id, label, description, baseline: string[]}[]`; `SeedDoc = { id: string; path: string; kind: "pdf"|"tex"|"bib"|"selection"; themes: ThemeId[]; own: boolean; title: string|null; doi: string|null; year: number|null; relevant: boolean|null; excerpt: string }`.
- `extractTexSeed(source: string, meta): SeedDoc`: strips LaTeX commands/comments; keeps title, abstract, keywords (`\sep` → commas), section titles, first part of a Conclusion/Discussion section.
- `parseBibEntries(source: string): {key, title, year, doi, venue}[]`: brace-balanced field values; ignores `@comment`/`@string`.
- `extractPdfSeed(bytes, meta): Promise<SeedDoc>`: text of the first `SEED_LIMITS.pdfPages` pages, whitespace-collapsed, capped.
- `readArticleSelection(file): Promise<SeedDoc[]>`: one doc per row; `relevant` from "Relevant for my research?"; DOI normalised (`https://doi.org/` stripped).
- Tests: LaTeX fixture string; bib fixture with nested braces; a hand-written minimal PDF; an exceljs-generated selection sheet.

### Task 2: Seed collection
- `collectSeeds(env, sources = SEED_SOURCES): Promise<{ seeds: SeedDoc[]; skipped: {path, reason}[] }>`: walks folders (recursive), applies exclusions, prefers `.pdf` over same-named `.docx`, de-duplicates by DOI/normalised title, enforces per-doc and total caps (own papers first, then relevant selection rows, then PDFs), and reports every skipped file with a reason.
- Tests: temp folder tree with excluded names, docx duplicates, missing source, total cap.

### Task 3: Agent runner (budget-guarded, structured output)
- `StructuredCall<T> = { agent: string; model: ModelId; system: string; user: string; schema: z.ZodType<T>; maxTokens: number; effort: "low"|"medium"|"high"|"xhigh"; runId?: string; estimateUsd: number }`.
- `interface AgentRunner { readonly mode: "live"|"fixture"; run<T>(call: StructuredCall<T>): Promise<T> }`.
- `createClaudeRunner(db, client)`: `checkBudget` → throws `BudgetExceededError` without calling; `client.beta.messages.parse({ model, max_tokens, system, messages, output_config: { effort, format: zodOutputFormat(schema) }, betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" })` → records usage → `refusal` / `max_tokens` / null `parsed_output` → `AgentError` with reason.
- `createFixtureRunner(dir)`: reads `<dir>/<agent>.json`, validates with `schema`; missing fixture → `AgentError`.
- `getRunner(db, env)`: fixture when `SHERLOCK_AGENT_MODE=fixture`; else live, requiring `ANTHROPIC_API_KEY` (clear error otherwise).
- `estimateCallUsd(model, inputChars, maxOutputTokens)`: chars/`CHARS_PER_TOKEN` input + full output budget (upper bound).
- Tests: fake client object (records params), budget refusal path, refusal/truncation/null parse, usage recorded, fixture validation.

### Task 4: Profile schema, overrides, store
- `ThemeProfile = { theme: ThemeId; summary: string; keywordGroups: {concept, importance: "core"|"related", terms: string[]}[]; methods: string[]; datasets: string[]; exclusions: string[]; ownGaps: {title, description, source}[]; seedPapers: {title, year: number|null, doi: string|null, own: boolean}[] }`.
- `ProfileOverride = { op: "add"|"remove"; field: "keyword"|"methods"|"datasets"|"exclusions"; term: string; group?: string }`; `applyOverrides(base, overrides): ThemeProfile` (case-insensitive, add to missing group creates a "related" group, removal wins over base, re-adding cancels a removal); `addOverride(list, o)` collapses opposite ops.
- Table `theme_profiles(theme pk, base jsonb, overrides jsonb, source text, built_at, updated_at)`; `getProfile(db, theme): Promise<{ profile: ThemeProfile; base; overrides; source; builtAt } | null>`; `saveBaseProfile(db, profile, source)` keeps overrides; `editProfile(db, theme, override)`.
- Tests: pure override semantics; store round-trip; rebuild keeps edits.

### Task 5: Profile Builder
- `buildProfilePrompt(seeds, themes): string` groups seeds by theme, marks own papers and the user's relevant/irrelevant labels, lists baseline vocabulary that must be considered.
- `buildProfiles(db, runner, seeds): Promise<ThemeProfile[]>`: one call; requires both themes in output; drops seed-paper titles not present in seeds (no invented papers); saves base profiles with source = runner mode.
- Fixture `web/fixtures/agents/profile-builder.json`: realistic profiles for both themes.
- CLI `scripts/build-profiles.ts` (closes DB).
- Tests: prompt contents; fixture build saves both themes; missing theme → error; hallucinated seed titles dropped; budget error propagates.

### Task 6: Profile editor UI
- `/settings/profile`: theme segmented control (`?theme=`), summary, keyword groups as chips with remove buttons and an add-term field, methods/datasets/exclusions chip lists, own gaps, seed papers (collapsible), source and build date, "Rebuild from my papers" with seed count and cost estimate, disabled with an explanation when no key (live mode).
- Settings page gets a "Research profile" card linking to it.
- Server actions: `addTermAction`, `removeTermAction`, `rebuildProfilesAction` (returns `ActionResult`).
- Tests: action unit tests (mocked db/runner); Playwright: add then remove a term in fixture mode on an isolated database (`PGLITE_DIR=.data/e2e`).

### Task 7: Live run (after the user adds keys)
- User adds `ANTHROPIC_API_KEY` (and OpenAlex/Unpaywall for Phase 3) to `web/.env.local`.
- Run the real build once, review the profiles with the user, record actual cost.

## Deviations (recorded during implementation)

- **Seed size limits raised after checking real data.** `maxCharsOwnDoc` 9,000 → 18,000 because the user's paper has five gap sections (~12K characters cleaned) that were cut off. `maxTotalChars` 220,000 → 260,000 (about +$0.04 per build). The real folder now yields 62 unique papers and about 204K characters.
- **Own PDFs include their closing section.** This is the first pages plus the Discussion/Conclusion section up to the references, so the gaps are included. PDFs whose first pages give almost no text are read further, up to 5 pages.
- **Fuzzy de-duplication.** File names have typos, truncations, notes and an `IMP ` prefix, so titles are matched ignoring plurals and spaces, with a 40-character shared prefix. `IMP ` marks a paper as relevant. Curated DOIs (bib/xlsx) beat DOIs found in PDF text. Seeds went from 77 to 62 after merging.
- **Runner extras.** It refuses `maxTokens` above the SDK's non-streaming limit (21,000), and it bills the model that actually answered after a server-side fallback.
- **`messages.create` + own zod validation instead of `messages.parse`.** The SDK's `parse()` throws after a billed call when the output fails the schema, so usage would go unrecorded. With `create()`, usage is always recorded and a malformed answer is retried once, as spec §9 requires. Refusals and truncation are not retried.
- **Non-streaming for now (spec §5.2 says streaming).** The Profile Builder's 16K output budget is well under the SDK's non-streaming limit, and the runner refuses calls above 21K tokens. Streaming is to be added to the runner in Phase 4, before the Reader agent.
- **No file paths in prompts.** Documents are sent as `ref="D1"`… because paths contain personal names; gap sources are mapped back to paths locally. Model output is cleaned before saving (blank or duplicate terms, empty groups).
- **Profile edits run in a row-locked transaction,** so near-simultaneous chip clicks don't lose edits (found in review).
- **Two-step rebuild in the UI.** A preview (paper count and cost) comes before any call, and a rebuild with zero papers is refused. The plan had a single button.
- **`io()` instead of `connection()`** in the new page, as recommended by the bundled Next 16.5 docs. Phase 1 cards still use `connection()`; migrate them in Phase 7.
- **e2e isolation.** Playwright now runs its own server on port 3100 with a fresh `.data/e2e` database, fixture agents and a generated research folder, instead of reusing the dev server on port 3000.
- **Open issue: intermittent Vitest failure on this machine.** "Failed to find the runner" / "reading 'config'" appears, even for a trivial test, in bursts right after files are written, then passes unchanged. In every case so far it cleared on the first run from `cd "d:/Sherlock/web"`, so the lower-case `d:` path is suspected but not proven.

## Task 7: live run (2026-12-24)

- One Opus 5.5 call took 100 s: 76,150 input + 12,079 output tokens, **$0.5462** (estimate shown beforehand: at most $0.58).
- Urbanism: 17 groups, 205 terms, 8 own gaps (5 from the paper, 3 from GEBA), 25 grounded seed papers. Orchestration: 9 groups, 95 terms, 1 own gap, 1 seed paper (the GEBA paper).
- Calibration: the user's papers average 2.9 characters per token, so `charsPerToken` 3.5 → 2.8. The new estimate for the same build is at most $0.64, which bounds the actual cost.

