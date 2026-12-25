/** UI tunables. */
export const UI_DEFAULTS = {
  /** How often a running run's progress is polled. */
  pollMs: 2_000,
  /** Candidates shown below the top N on the Papers tab. */
  moreCandidates: 40,
  /** How many past years the run form offers. */
  selectableYears: 15,
  /** Runs listed in the Papers tab's run picker. */
  recentRuns: 8,
  /** Finished runs whose actual spend vs. estimate gives the "usually about $X" line on Home. */
  typicalFromRuns: 5,
  /** Longest note a user can keep on a saved Library item. */
  maxNoteChars: 2_000,
  /** Name of the user's university library, on the "Download via …" button (LIBRARY_PROXY_PREFIX). */
  libraryName: "BCU",
  /** Characters of an unmatched PDF's first page shown in the tray, to recognise it. */
  trayPreviewChars: 240,
  /** Ideas listed on the Ideas tab (per status). */
  ideasListed: 50,
} as const;

/**
 * Run report: what each agent's Claude calls are called, in pipeline order (see usage_events.agent).
 * An agent missing here is shown under its own name.
 */
export const COST_LABELS: readonly { agent: string; label: string }[] = [
  { agent: "screener", label: "screening" },
  { agent: "reader", label: "reading" },
  { agent: "gap-synthesizer", label: "gaps" },
  { agent: "idea-generator", label: "writing ideas" },
  { agent: "contrarian", label: "Contrarian" },
  { agent: "idea-reviser", label: "revising ideas" },
  { agent: "radar", label: "AI Radar" },
];
