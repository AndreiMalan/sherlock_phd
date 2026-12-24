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
  /** Longest note a user can keep on a saved Library item. */
  maxNoteChars: 2_000,
} as const;
