import type { Env } from "./env";

/** Describes one external credential Sherlock can use. */
export type KeySpec = {
  envVar: keyof Env;
  label: string;
  required: boolean;
  kind: "secret" | "email";
  purpose: string;
  signupUrl: string;
};

/** All credentials, in display order. */
export const KEY_SPECS: KeySpec[] = [
  {
    envVar: "ANTHROPIC_API_KEY", label: "Anthropic (Claude)", required: true, kind: "secret",
    purpose: "Agents: screening, reading, gaps, ideas", signupUrl: "https://console.anthropic.com/settings/keys",
  },
  {
    envVar: "OPENALEX_API_KEY", label: "OpenAlex", required: true, kind: "secret",
    purpose: "Main search, citations, journal ISSNs", signupUrl: "https://openalex.org/settings/api",
  },
  {
    envVar: "UNPAYWALL_EMAIL", label: "Unpaywall contact email", required: true, kind: "email",
    purpose: "Legal open-access PDF links", signupUrl: "https://unpaywall.org/products/api",
  },
  {
    envVar: "CORE_API_KEY", label: "CORE", required: false, kind: "secret",
    purpose: "More open-access full texts", signupUrl: "https://core.ac.uk/services/api",
  },
  {
    envVar: "SEMANTIC_SCHOLAR_API_KEY", label: "Semantic Scholar", required: false, kind: "secret",
    purpose: "Second search source", signupUrl: "https://www.semanticscholar.org/product/api#api-key-form",
  },
  {
    envVar: "WOS_STARTER_API_KEY", label: "Clarivate WoS Starter", required: false, kind: "secret",
    purpose: "WoS times-cited and indexing", signupUrl: "https://developer.clarivate.com/apis/wos-starter",
  },
];
