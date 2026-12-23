# Sherlock: PhD Research Assistant (Design Spec)

**Date:** 2026-12-24
**Status:** Draft for user review
**Owner:** PhD researcher, Babeș-Bolyai University (FSEGA), Cluj-Napoca

---

## 1. Purpose

Sherlock finds, ranks and fully reads the most relevant new literature for the user's PhD themes. It extracts summaries, findings and gaps, and turns recurring gaps into well-argued article ideas. It keeps the literature current with a weekly digest and a separate feed of AI-industry innovations.

**Success looks like:**
- Each run produces a defensible ranked list (score 0–100% with a visible breakdown), full-text analyses with page-cited evidence, and Idea Cards that survived a contrarian critique.
- Papers the user already judged relevant (`Article_selection.xlsx`, `Literature_review/`) rank high when Sherlock is tested on them.
- A typical run costs about $3–4.5 and never exceeds the per-run cap without the user's explicit consent.

## 2. Themes

Two themes, selectable per run (one or both):

1. **Computational urbanism:** ML/DL on street-level and satellite imagery to measure and predict socio-economic and urban metrics (perception, greenery, income, housing prices, land use, segmentation, ViT, CLIP/VLMs, datasets, temporal and source bias, reproducibility).
2. **AI orchestration / AI-DLC for business:** agentic workflows, multi-agent systems, orchestrator-worker patterns, Model Context Protocol (MCP), agent skills, tool use / function calling, agent SDKs, agent-to-agent (A2A) protocols, computer use, context engineering, LLM-as-judge, contrarian/adversarial agents (multi-agent debate, red-team agents, critic/verifier agents, devil's-advocate prompting, self-critique/reflection loops), human-in-the-loop, agent evaluation, AI-driven software development lifecycle, orchestration applied to building systems (including computational urbanism pipelines).

Preferred journal fields: technical, information systems, economics, business informatics. For urbanism, also environmental, urban and cities journals.

## 3. Hard constraints (decided)

| # | Constraint | Reason |
|---|---|---|
| C1 | **No automated login, search or download through the BCU proxy or publisher websites.** The library barcode is not stored or used anywhere in code, config or memory. | Publisher and Clarivate terms forbid robots and systematic retrieval. Documented cases show this triggers institution-wide proxy blocks (Duke, Liverpool, UBC). |
| C2 | **Sherlock never handles the user's university email password**, not even via a popup. | Credentials must never pass through app code. University SSO/2FA would break stored passwords anyway. |
| C3 | Paywalled full text is obtained **by the user**: a "Download via BCU" button opens the proxied article in the user's own browser session. The user saves the PDF and copies it into `d:\Sherlock\Full_text_articles\`. Sherlock scans only that folder. | A genuine manual action, compliant with licenses. |
| C4 | **The top N is always complete.** Papers without full text are analyzed from abstract and metadata, labeled "abstract-only · lower confidence", and upgraded automatically when the PDF appears. | User choice B. |
| C5 | API keys live only in a local `.env` file (Vercel: environment variables). They are never committed and never shown in full in the UI. | Security. |
| C6 | The deployed (Vercel) instance is password-protected. | Prevents strangers from spending the user's API credit. |

## 4. Data sources

All sources are plug-ins behind one interface. A source without a key turns itself off and the run report says so.

| Source | Role | Key | Status |
|---|---|---|---|
| OpenAlex | Primary search, citations, venue ISSNs | Free API key (mandatory since Feb 2026) | Required |
| Unpaywall | Legal open-access PDF links | Contact email (user-chosen) | Required |
| Crossref | Metadata, DOI resolution | None | On by default |
| arXiv | Preprints (main AI Radar academic feed) | None | On by default |
| Semantic Scholar | Second search source, influential citations | Free key (optional; works slower without) | Optional |
| CORE | Repository open-access full text | Free key | Optional |
| Clarivate WoS Starter API | WoS times-cited, "WoS indexed" flag | Free developer key, daily quota | Optional |
| WoS / Scopus export import | User runs a manual search and exports BibTeX/RIS; Sherlock ingests the file | None | On by default |
| Elsevier / Springer / Wiley TDM APIs | Full text of subscribed content | Tokens; Elsevier needs a BCU insttoken | Later (not in v1 scope) |
| AI Radar feeds | Anthropic News/Engineering, OpenAI blog, Google DeepMind blog, Microsoft Research blog, MCP spec changelog, arXiv cs.AI/cs.MA/cs.SE | None (RSS/HTML) | On by default |

**Journal quality** comes from the user's `JCR_Concatenat_Editia 2024.xlsx`, imported once into the database:
- Sheet `Dan-AndreiSitar-TautJCRJournals` (~31k rows): ISSN, eISSN, WoS Category, FSEGA Category, AIS, AIS Quartile, JIF, JIF Quartile, etc.
- Sheet `ABDC` (~2.7k rows): ABDC rating.

Papers are matched by ISSN or eISSN. An unmatched journal gets journal score 0, labeled "not in JCR".

## 5. Architecture

**Stack:** Next.js (App Router, TypeScript), Tailwind CSS, Radix/shadcn UI, Framer Motion. Postgres via Drizzle ORM: embedded Postgres (PGlite) locally, Neon on Vercel. Anthropic TypeScript SDK (`@anthropic-ai/sdk`). Vitest for unit tests, Playwright for UI tests.

**Orchestration style:** a code-controlled pipeline of durable steps (the "workflow" tier). Claude is used only for judgment tasks. Ordering, scoring and limits are deterministic code. Each step saves its progress so a run resumes after a crash without paying twice.

```
Run(theme, years, N=10, focus?)
 1 Plan        profile → 20–40 queries (keywords × synonyms × focus)
 2 Search      ║ all active sources in parallel → ≤ ~500 candidates
 3 Dedupe      DOI / normalized-title merge; drop papers already in My Library
 4 Enrich      JCR by ISSN · citations · OA link (Unpaywall)
 5 Screen      keyword prefilter → ≤ 300 → Screener agent (relevance) → score formula → top N
 6 Fetch       OA PDFs auto · paywalled → "Download via BCU" + Full_text_articles watcher
 7 Read        ║ N Reader agents (one per paper) → structured analysis with page cites
 8 Synthesize  Gap Synthesizer: cross-paper gaps + status vs. user's own gaps
 9 Ideate      Idea Generator → Contrarian agent (up to 3 rounds) → survivors scored
10 Radar       (parallel, own feed) Radar agent: summary + "why it matters" + linked gaps
```

### 5.1 Units

| Unit | Responsibility | Depends on |
|---|---|---|
| `sources/*` | One file per source; common interface `search(query, filters) → CandidatePaper[]` | HTTP, keys |
| `profile` | Themes: keywords, synonyms, seed papers, exclusions; built from the user's papers; adjusted by feedback | DB, Profile Builder agent |
| `scoring` | Pure function → total 0–100 plus breakdown | none |
| `jcr` | xlsx import, ISSN lookup | DB |
| `pdf` | Local text extraction, page mapping, DOI/title matching of dropped files | pdf library |
| `watcher` | Watches `Full_text_articles/` (local only) | `pdf`, DB |
| `agents/*` | Prompt plus output schema per agent; every output is validated against its schema | Anthropic SDK |
| `orchestrator` | Durable run steps, progress events, resume | all of the above |
| `budget` | Token/cost metering, per-run cap, monthly budget, pre-run estimate | DB |
| `library` | My Library, gap tracking, BibTeX export, LaTeX outline export | DB |
| `scheduler` | Weekly "What's new" check (locally on app open if > 7 days; Vercel Cron when deployed) | orchestrator |

### 5.2 Agents and models

| Agent | Model | Output |
|---|---|---|
| Profile Builder | Opus 5.5 | Keywords, synonyms, concepts per theme from seed papers |
| Screener | Haiku 5.5 | Relevance 0–45 and a one-line reason per abstract |
| Reader | Opus 5.5 | Paper analysis (see §6.2) with page citations |
| Gap Synthesizer | Opus 5.5 | Gap clusters, supporting papers, open / being-closed / closed status vs. user's gaps |
| Idea Generator | Opus 5.5 | Idea Cards (see §6.3) |
| Contrarian | Opus 5.5 | Attacks and verdict per idea; up to 3 rounds |
| Radar | Opus 5.5 | Summary, why it matters, linked gaps per item |

Models are configurable in Settings. Opus calls use adaptive thinking, streaming and the server-side refusal fallback.

**Anti-hallucination rule:** every quote and page reference a Reader or Synthesizer produces is checked against the extracted PDF text. A quote that can't be found is dropped. Abstract-only analyses never produce page citations.

### 5.3 Relevance learning

- **Seed:** a profile built from the user's review (*Decoding the Streetscape*), the GEBA 2026 paper, `Paper_Andrei_Malan.bib`, `Article_selection.xlsx` and the PDFs in `Literature_review/`. Keyword sets are as broad as possible, including synonyms and method names.
- **Edit:** the keyword editor per theme (add, remove, exclude).
- **Feedback:** 👍/👎 on papers and ideas. Liked items become positive examples and disliked items negative examples in the Screener prompt. Keywords from repeatedly disliked papers are suggested as exclusions, and the user confirms them.

## 6. Scoring and content

### 6.1 Paper recommendation score (default "Balanced")

| Component | Weight | Computation |
|---|---|---|
| Topical relevance | 45 | Screener judgment (0–45) informed by keyword and seed-paper match |
| Journal quality | 25 | AIS quartile base (Q1 = 18, Q2 = 13, Q3 = 8, Q4 = 3) + up to 4 for AIS percentile within the quartile + up to 3 for a preferred field / FSEGA category; maximum 25 |
| Citations | 15 | Citations per year since publication, percentile among candidates in the run |
| Recency | 15 | Linear decay over the selected year range |

Weights are adjustable with sliders in Settings. Every paper shows its breakdown. Preprints and non-journal items do not enter this ranking; they go to AI Radar.

### 6.2 Paper detail (approved mockup `detail-v2.html`)

Header metadata and chips (quartile, AIS, JIF, FSEGA, citations, OA) · **Summary** (2 paragraphs) · **Why it matters for you** (links to the user's own gaps) · **Study at a glance** (RQ, data, methods, evaluation, code/data availability) · **Key findings** (≈ 5, with page refs) · **Limitations & gaps** (author-stated quotes, plus gaps found by Sherlock, clearly labeled) · **How you could cite it** (suggested sentence) · **Connected to** (library papers, gaps) · side panel: score ring and breakdown, Add to Library, 👍/👎, Open PDF, BibTeX.

### 6.3 Idea Card (approved mockup `detail-v2.html`)

Header (effort S/M/L, theme, thesis chapter, contrarian verdict) · **Extended pitch** (2 paragraphs) · **Gap with evidence** (status plus cited quotes) · **Research questions and hypotheses** · **Method, step by step** (data, targets, features, models, analysis; prefers open data such as Mapillary, Global Streetscapes, open satellite imagery, public statistics) · **Expected contribution** · **Closest existing work** table · **Contrarian review** (attack/rebuttal rounds) · **Possible outline** · side panel: idea score (gap strength 30, novelty 25, feasibility 25, profile fit 20), target venues (3–5 from the JCR file with quartile and fit reason, plus conferences), Save, **Draft outline (LaTeX, elsarticle)**, 👍/👎.

Only ideas that survive the contrarian review are shown. Rejected ideas are viewable under a "Rejected" filter, with the reason.

### 6.4 AI Radar

A separate feed. Scored on relevance, recency and source authority (official lab and spec sources rank highest). Each item: summary, "why it matters for your research", and links to related academic gaps. It never enters the academic top N.

## 7. UI

**Style:** Apple-like. System font stack, generous white space, soft cards, one accent color, light and dark mode, subtle motion, accessible contrast and keyboard navigation.

**Navigation:** **top segmented tabs** (user choice): Home · Papers · Gaps · Ideas · Radar · Library · Settings.

- **Home:** theme pills (Urbanism / Orchestration / Both), year range, N selector (5 / **10** / 15 / 20), optional focus field, cost estimate and Run button; live run progress; "What's new" numbers; newest recommendations.
- **Papers:** the ranked list of the latest run, with filters (theme, quartile, full-text status) and download buttons for paywalled papers. "Unmatched PDFs" tray.
- **Gaps:** gap clusters with status (open / being closed / closed) and evidence.
- **Ideas:** Idea Cards, sorted by score.
- **Radar:** the AI Radar feed.
- **Library:** My Library, search, BibTeX export.
- **Settings:** keys (status only), sources on/off, weights, models, budget, profile/keyword editor.

## 8. Cost protection

1. Pre-run estimate; nothing starts without confirmation.
2. Per-run hard cap (default **$5**), checked after every agent call. Over the cap, the run pauses and asks; completed work is kept.
3. Monthly budget (default **$30**): warning at 80%, runs blocked at 100% until raised.
4. Cheap defaults: Haiku screening; each paper read once and cached forever; text-only PDF reading (page images only for relevant tables/figures); prompt caching of stable instructions and profile; `max_tokens` limits per agent; ≤ 300 candidates before any Claude call; Stop button.
5. Optional "Overnight mode" (Message Batches API, ~50% cheaper, results within hours).
6. Setup instructions recommend an account spend limit in the Anthropic console as a last-resort safety net.

Estimated cost: ~$3–4.5 per 10-paper run; ~$0.5–1.5 per weekly digest; ~$15–25 per month for normal use.

## 9. Error handling

| Situation | Behavior |
|---|---|
| Source down or rate-limited | Retry with backoff, then skip it; the run report names it |
| Journal not in JCR | Journal score 0, labeled "not in JCR" |
| No PDF | Abstract-only analysis, labeled; upgraded when the PDF arrives |
| Unmatched PDF in folder | Shown in the "Unmatched PDFs" tray for manual matching |
| Crash or app closed mid-run | Resume from the last completed step; no repeat charges |
| Malformed agent output | Validated against the schema; one retry; then the item is flagged and the run continues |
| Quote not found in PDF text | Claim dropped |
| Refusal from the model | Server-side fallback model; if it still fails, the item is flagged |
| Budget reached | Run paused, user asked |

## 10. Testing

- **Unit (Vitest):** scoring, dedupe, ISSN/JCR matching, PDF↔paper matching, budget/cap logic, quote verification.
- **$0 test mode:** agents replay recorded fixture responses; the full pipeline is tested without API spend.
- **Ranking validation:** papers from `Article_selection.xlsx` and `Literature_review/` must rank in the upper part of candidates for their theme. If not, tune before release.
- **UI (Playwright):** Run flow, Paper detail, Idea Card, Settings.
- Every phase follows the global pipeline: Architect → Developer → Review (≥ 8/10) → QA → Retro.

## 11. Build phases

| Phase | Deliverable |
|---|---|
| 1 | Skeleton, DB, Settings with key status, JCR import, budget meter |
| 2 | Theme profiles from seed papers, keyword editor |
| 3 | Sources, dedupe, enrich, Screener, scoring → Papers tab with real ranked results |
| 4 | PDF fetch, folder watcher, Reader agent, quote verification → Paper detail |
| 5 | Gap Synthesizer, Idea Generator, Contrarian → Gaps and Ideas tabs; Library, BibTeX, LaTeX outline |
| 6 | AI Radar feed, weekly "What's new" digest |
| 7 | UI polish, password lock, upload instead of folder watcher on Vercel, Neon, Vercel Cron, deployment |

## 12. Out of scope (v1)

- Any automated access through the BCU proxy or publisher websites (C1).
- Elsevier/Springer/Wiley TDM integration (planned once tokens are available).
- Multiple users or sharing.
- Writing full article drafts (only the outline export).

## 13. Required setup from the user

1. Anthropic API key (console.anthropic.com/settings/keys), with a spend limit set in the console.
2. OpenAlex API key (openalex.org/settings/api).
3. A contact email for Unpaywall, chosen by the user.
4. Optional: CORE (core.ac.uk/services/api), Semantic Scholar (semanticscholar.org/product/api#api-key-form), Clarivate WoS Starter (developer.clarivate.com/apis/wos-starter).
5. Optional: ask BCU for an Elsevier TDM insttoken.
