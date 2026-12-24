/**
 * "How to use Sherlock": one entry per thing the user wants to do. The page renders these in
 * order, with the live cost for `cost` (see costs.ts). Button and tab names must match the UI.
 */

/** Which cost line a task quotes; "free" means no Claude call. */
export type GuideCostKey = "run" | "digest" | "readPaper" | "gapsAndIdeas" | "radar" | "free" | "setup";

/** One workflow: the goal in the user's words, where to go, and the steps. */
export type GuideTask = {
  id: string;
  goal: string;
  where: { label: string; href: string };
  steps: string[];
  cost: GuideCostKey;
  tip?: string;
};

/** The workflows, in the order a new user meets them. */
export const GUIDE_TASKS: GuideTask[] = [
  {
    id: "setup",
    goal: "Set Sherlock up (once)",
    where: { label: "Settings", href: "/settings" },
    steps: [
      "Add your API keys. Locally they go in web/.env.local; online, in the Vercel project's Environment Variables. Settings shows which are set (masked).",
      "Import the JCR file so journals get their quartile and FSEGA category.",
      "Build your research profile for each theme (Settings → Research profile → Build now). Sherlock learns your topics, methods and gaps from your own papers.",
      "Check the budget: a monthly limit and a per-run cap. Sherlock stops before any call that would cross them.",
    ],
    cost: "setup",
    tip: "Building a profile shows its own estimate on the button before you start.",
  },
  {
    id: "find-papers",
    goal: "Find new, good papers on my themes",
    where: { label: "Home", href: "/" },
    steps: [
      "On Home, choose the theme (or Both), the years and how many papers you want read in depth.",
      "Optionally type a focus (for example \"housing prices\") to narrow the search to one topic.",
      "Press Run. The estimate next to the button is the most it can cost.",
      "Sherlock searches the open databases, sets aside retracted, predatory and off-topic work, ranks the rest (relevance, journal quartile, FSEGA category, citations, recency) and reads the top papers.",
      "Open the Papers tab to see the top papers, then click one for its full analysis.",
    ],
    cost: "run",
    tip: "You can Stop a run and Resume it later; finished work is never paid for twice.",
  },
  {
    id: "teach",
    goal: "Teach Sherlock what I like",
    where: { label: "Papers", href: "/papers" },
    steps: [
      "On any paper, press More like this or Less like this.",
      "Your votes are shown to the screener in the next runs, so rankings follow your taste.",
    ],
    cost: "free",
  },
  {
    id: "full-text",
    goal: "Get the full text of a paywalled paper",
    where: { label: "Library", href: "/library" },
    steps: [
      "Open access papers are downloaded and read in full automatically.",
      "For the others, press Download via BCU on the paper. It opens the library page in your own browser; sign in there yourself and save the PDF.",
      "In Library → Your PDFs, press Add PDFs and pick the file (or, on your computer, copy it into Full_text_articles and press Scan folder).",
      "Sherlock matches the PDF to its paper and reads it again from the full text.",
    ],
    cost: "readPaper",
    tip: "With Add PDFs only the text is sent to Sherlock; the PDF itself stays on your computer.",
  },
  {
    id: "gaps",
    goal: "Find research gaps for an article",
    where: { label: "Gaps", href: "/gaps" },
    steps: [
      "Run a search on the theme first (Home → Run). The run's last steps compare the papers it read.",
      "Open Gaps: each gap shows its status, how many of the analysed papers point to it, and the evidence paper by paper.",
      "Gaps from your own papers are listed separately, so you can see where the literature agrees with you.",
    ],
    cost: "gapsAndIdeas",
  },
  {
    id: "ideas",
    goal: "Get article ideas, and a critic's view of them",
    where: { label: "Ideas", href: "/ideas" },
    steps: [
      "Ideas are written from the gaps in the same run, each with method, data, target venues and a score.",
      "Every idea also gets a Contrarian review: the strongest objection a reviewer could raise.",
      "Each run aims for 2 Easy (≈ 1–3 months, workshops and smaller conferences), 2 Medium (≈ 4–6 months) and 1 Hard (≈ 7–12 months, Q1 journals) idea that survive. If a level ends short, Sherlock writes replacements once.",
      "Filter the Ideas tab by All levels / Easy / Medium / Hard.",
      "A new run on a theme avoids the ideas earlier runs proposed. If its top papers have not changed, it reuses the earlier gaps instead of paying for them again.",
      "Want more? On the Ideas tab, Generate more ideas: choose how many (1–5) and the level. Sherlock writes them from the gaps of your latest run, with no new search or reading, and the Contrarian reviews them like the others. The cost is shown before you press.",
      "Press ☆ Save idea to keep one; open it for the extended pitch and Draft outline (LaTeX).",
      "More ideas like this / Fewer ideas like this steer the next runs.",
    ],
    cost: "gapsAndIdeas",
  },
  {
    id: "radar",
    goal: "Keep up with AI agents and orchestration news",
    where: { label: "Radar", href: "/radar" },
    steps: [
      "Open Radar and press Refresh. Sherlock checks the AI labs' blogs, the MCP specification and new arXiv preprints.",
      "Only new items matching your profiles are analysed, once each; a refresh with nothing new is free.",
      "Each item says why it matters for you and links to your gaps.",
    ],
    cost: "radar",
  },
  {
    id: "digest",
    goal: "See what's new since last week",
    where: { label: "Home", href: "/" },
    steps: [
      "Once a week Home offers Check what's new.",
      "It searches the last two years, keeps only papers published since your last digest and not shown before, reads the best ones and checks the Radar.",
      "It skips gaps and ideas to stay cheap.",
    ],
    cost: "digest",
  },
  {
    id: "library",
    goal: "Build my reading list and references",
    where: { label: "Library", href: "/library" },
    steps: [
      "Press ☆ Save on a paper to keep it in the Library, with a note if you like.",
      "Press Export BibTeX for a .bib file of your saved papers.",
    ],
    cost: "free",
  },
];
