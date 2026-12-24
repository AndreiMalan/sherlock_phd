/** Research themes Sherlock tracks (spec §2). */
export type ThemeId = "urbanism" | "orchestration";

/** Static description of one theme plus vocabulary the profile must consider. */
export type ThemeConfig = {
  id: ThemeId;
  label: string;
  description: string;
  /** Terms the Profile Builder must consider even if the seed papers rarely use them. */
  baseline: string[];
};

/** All themes, in display order. */
export const THEMES: ThemeConfig[] = [
  {
    id: "urbanism",
    label: "Computational urbanism",
    description:
      "ML/DL on street-level and satellite imagery to measure and predict socio-economic and urban metrics in cities.",
    baseline: [
      "street view imagery", "SVI", "streetscape", "Google Street View", "Mapillary", "KartaView",
      "satellite imagery", "remote sensing", "aerial imagery", "very high resolution satellite imagery",
      "Sentinel-2", "Landsat", "night-time lights", "land cover classification", "building extraction",
      "street view and satellite fusion", "cross-view learning",
      "semantic segmentation", "panoptic segmentation", "PSPNet", "DeepLabV3+", "Mask2Former", "SegFormer",
      "vision transformer", "ViT", "CLIP", "vision-language model", "multimodal large language model",
      "urban perception", "Place Pulse", "perceived safety", "green view index", "urban greenery", "walkability",
      "urban vitality", "socio-economic prediction", "income", "poverty", "deprivation", "housing prices",
      "hedonic pricing", "land use classification", "urban morphology", "urban analytics", "GeoAI",
      "computational urbanism", "smart city", "Global Streetscapes", "coverage bias", "temporal bias",
      "seasonal bias", "reproducibility",
    ],
  },
  {
    id: "orchestration",
    label: "AI orchestration",
    description:
      "Orchestrating AI agents to build systems and run business processes: agentic workflows, protocols, evaluation and the AI-driven development lifecycle.",
    baseline: [
      "agentic workflows", "AI agents", "LLM agents", "multi-agent systems", "orchestrator-worker pattern",
      "agent orchestration", "Model Context Protocol", "MCP", "agent skills", "tool use", "function calling",
      "agent SDK", "Claude Agent SDK", "OpenAI Agents SDK", "agent-to-agent protocol", "A2A", "computer use",
      "context engineering", "prompt engineering", "retrieval-augmented generation", "LLM-as-a-judge",
      "agent evaluation", "contrarian agents", "multi-agent debate", "red-team agents", "critic agent",
      "verifier agent", "devil's advocate prompting", "self-critique", "reflection", "human-in-the-loop",
      "AI-driven development lifecycle", "AI-DLC", "agentic coding", "AI-assisted software engineering",
      "business process automation", "business informatics", "LLMOps", "guardrails",
    ],
  },
];

/** All theme ids. */
export const THEME_IDS = THEMES.map((t) => t.id) as [ThemeId, ...ThemeId[]];

/** Look up a theme's config; throws for an unknown id. */
export function getTheme(id: ThemeId): ThemeConfig {
  const theme = THEMES.find((t) => t.id === id);
  if (!theme) throw new Error(`Unknown theme: ${id}`);
  return theme;
}
