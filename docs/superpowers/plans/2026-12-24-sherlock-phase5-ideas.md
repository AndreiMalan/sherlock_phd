# Sherlock Phase 5: Gaps, Ideas and Contrarian Review

**Goal:** each run turns the analysed top papers into gap clusters (with verified evidence and a status against the user's own gaps) and into Idea Cards that survived up to three contrarian rounds; the Gaps and Ideas tabs, the Idea Card page, ☆ Save idea, BibTeX export of the Library and a LaTeX (elsarticle) outline per idea.

**Spec:** `docs/superpowers/specs/2026-12-24-sherlock-design.md` §5 steps 8–9, §5.2 (Gap Synthesizer, Idea Generator, Contrarian), §5.3 (feedback on ideas), §6.3 (Idea Card, mockup detail-v2), §7 (Gaps, Ideas, Library), §8 (cost), §11 phase 5.

## Requirements
1. **Synthesize** (after `read`), per theme of the run: the Gap Synthesizer (Opus) clusters the gaps found across the run's analysed top papers plus the Library's analysed papers of that theme. Each cluster has a title, description, status `open | being_closed | closed` with a reason, the user's own gap it corresponds to (if any) and evidence items (paper + point + optional quote).
2. **Anti-hallucination for evidence:** a quote must be found in that paper's full text (or its abstract for abstract-only papers); otherwise the quote is removed (the point stays, unquoted). Evidence pointing to an unknown paper is dropped; a cluster left with no evidence and no own gap is dropped.
3. **Ideate**, per theme: the Idea Generator (Opus) writes Idea Cards (§6.3) from the clusters, papers and the user's profile; target journals are chosen only from JCR journals seen in the run (refs J1…), conferences are free text and labelled as such. The Contrarian (Opus) attacks every idea and gives a verdict `survives | revise | reject` and four sub-scores (0–10). Ideas to revise are revised by the Idea Generator with a rebuttal per attack and reviewed again, at most 3 rounds; still "revise" after round 3 = rejected.
4. **Idea score** = gap strength 30 + novelty 25 + feasibility 25 + profile fit 20 (from the last review's sub-scores), computed in code.
5. **Resumable and budgeted:** every agent result is stored before the next call (a crash or budget pause never repeats a finished call); the run estimate includes the new steps; Stop works between calls.
6. **UI:** Gaps tab (clusters by theme with status chips, evidence with links and quotes; the user's own gaps with their status); Ideas tab (survivors sorted by score, "Rejected" filter with the reason); Idea Card page per mockup (header, pitch, gap with evidence, RQs/hypotheses, method, contribution, closest work table, contrarian rounds, outline, score breakdown, venues, ☆ Save, 👍/👎, Draft outline (LaTeX)); Library "Saved ideas" and **Export BibTeX** of saved papers.
7. **Feedback:** 👍/👎 on ideas; recent liked/disliked idea titles are shown to the Idea Generator as examples.

Edge cases: a theme with no analysed papers (skip, note); fewer papers than clusters; an agent returning refs that don't exist; all ideas rejected (show a clear empty state with the rejected ones); budget pause between rounds; a run resumed after the synthesize step; LaTeX special characters in titles; ideas whose venues are not in JCR.

**GO:** Phase 4 analyses are in place; JCR journals are attached to run papers; profiles carry own gaps.

## Approaches considered
1. **Two new run steps (chosen):** `synthesize` and `ideate` after `read`, state in tables (`gaps`, `ideas`), each call persisted. Medium-high complexity; fits the resumable step machine, budget checks, progress UI and the weekly digest later.
2. **On-demand from the Gaps/Ideas tabs** ("Generate ideas" button). Lower complexity and cost control per click, but a run would not deliver ideas (spec §5 step 9) and the digest could not include them.
3. **One call per idea for review and revision** (generator → contrarian per idea, in parallel). Simplest prompts, but 3–4× the calls and no cross-idea comparison; batching all of a theme's ideas into one Contrarian call per round is cheaper and lets it rank them against each other.

## Architecture
```
read → synthesize (per theme)                       → ideate (per theme)
        papers P1..Pk: run top N of the theme           C1..Cm clusters, P refs, J1..Jj JCR journals, G own gaps
        + Library papers with analyses                  Idea Generator → ideas I1..In (status draft, pending review)
        Gap Synthesizer → clusters (C refs)              loop round 1..3:
        verify quotes (full text / abstract)              Contrarian(all pending) → verdict + scores per idea (stored)
        → gaps table                                      Reviser(ideas marked revise) → rebuttals + revised idea (stored)
                                                        → ideas table (survived | rejected, score)
UI: /gaps  /ideas  /ideas/[id]  /api/ideas/[id]/latex  /api/library/bibtex
```
- `src/lib/ideas/`: `gap-schema.ts`, `synthesizer.ts` (prompt, verify, estimate), `idea-schema.ts`, `ideator.ts` (generate, revise prompts), `contrarian.ts`, `score.ts`, `store.ts` (gaps, ideas, votes, saves), `latex.ts`, `steps.ts` (stepSynthesize, stepIdeate).
- Config: `SYNTHESIZER`, `IDEATOR`, `CONTRARIAN` in `config/run.ts`; `IDEA_WEIGHTS` in `config/scoring.ts`.
- Tables: `gaps(id, run_id, theme, position, data jsonb)`, `ideas(id, run_id, theme, position, status draft|survived|rejected, round, pending review|revise|null, score, data jsonb, vote, saved_at)`.
- Risk flags: cost (Opus ×~5 calls per theme; capped `maxTokens`, batched reviews, estimate shown); ref hallucination (all refs validated in code, unknown dropped); fixture loop must terminate (round cap in code).

## Tasks
1. Schema, migrations, stores for gaps and ideas.
2. Gap Synthesizer: schema, prompt, evidence verification, fixture; `synthesize` step.
3. Idea Generator, Reviser and Contrarian: schemas, prompts, scoring, fixtures; resumable `ideate` step; estimate.
4. Gaps tab, Ideas tab, Idea Card page, save/vote actions, Library saved ideas.
5. Exports: Library BibTeX, LaTeX outline (elsarticle).
6. e2e (fixture), live check, Review, QA, Retro, merge.

## Deviations
- **Saved ideas use `ideas.saved_at`**, not `library_items` (one table holds the idea and its state; the Library reads both).
- **Ideation context is rebuilt, not snapshotted:** run top N of the theme + papers cited in gap evidence + JCR journals of the run's ranked papers, all fixed after synthesis, so refs (P, J, C) are identical on resume.
- **Thesis chapter** is a free-text `thesisFit` the Idea Generator infers from the profile (the profile has no chapter list); can become a Settings field later.
- **"Connected to" library papers** comes from synthesis including the user's analysed Library papers of the theme (up to 10).
- **Runner fix (found in the live check):** the SDK zod helper's `parse` made `finalMessage()` throw on a truncated answer before usage was recorded; the format is now sent as a plain JSON schema and validated by Sherlock after recording. One truncated generator call (≤ $0.28) went unrecorded before the fix.
- **Output ceilings raised** after the live check: Idea Generator 24K, Contrarian 12K (billed only as used); worst-case estimate ≈ $2.8 per theme.
- **Agent failures in synthesis/ideation are noted per theme** (`ideaProblems` in run stats) and unfinished drafts are rejected with the reason; budget stops still pause the run.
- **Live check** (2026-12-24, urbanism, 1 analysed paper): 4 gap clusters mapped to the user's own gaps; 3 ideas, all survived after 2–3 rounds (scores 66–71), Q1 venues from JCR; $0.83 for ideation.

## Review, QA, Retro
- **Review:** first pass 7.5/10 (REVISE): an idea-agent failure paused the whole run instead of flagging (spec §9); unscored rejected ideas sorted first (NULLS FIRST); truncated streamed answers unrecorded. All fixed with tests → 9/10 APPROVED.
- **QA:** PASS. 249 unit tests (97.5% lines overall; ideas modules 89–100%), 7 Playwright tests (Gaps, Ideas, Idea Card, LaTeX download, save idea, Library export, rejected filter), lint and build clean.
- **Retro.** Built: runs now end with verified gap clusters and contrarian-reviewed Idea Cards, browsable in Gaps/Ideas with LaTeX and BibTeX exports. Went well: persisting every agent result made resume exact (tested with a budget stop mid-review); refs validated in code kept venues inside the JCR list. Rework: shell heredocs again mangled backslashes in tests (use Write); first live call hit the output ceiling and exposed the SDK parse/usage bug. Decision: batch all of a theme's ideas into one Contrarian call per round (cheaper, comparative). Pipeline improvement: run one small live call per new agent before writing the UI, to calibrate output ceilings early.
