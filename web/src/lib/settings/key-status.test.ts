import { describe, it, expect } from "vitest";
import { loadEnv } from "@/lib/config/env";
import { getKeyStatuses, maskSecret, requiredKeysReady } from "./key-status";

describe("maskSecret", () => {
  it("never reveals short secrets", () => expect(maskSecret("abc")).toBe("••••"));
  it("shows only first and last 4", () => expect(maskSecret("sk-ant-1234567890wxyz")).toBe("sk-a…wxyz"));
});

describe("getKeyStatuses", () => {
  it("reports presence without exposing values", () => {
    const s = getKeyStatuses(loadEnv({ OPENALEX_API_KEY: "openalex-secret-key" }));
    const oa = s.find((k) => k.envVar === "OPENALEX_API_KEY")!;
    expect(oa.present).toBe(true);
    expect(JSON.stringify(s)).not.toContain("openalex-secret-key");
    expect(s.find((k) => k.envVar === "ANTHROPIC_API_KEY")!.present).toBe(false);
  });
  it("flags an invalid email", () => {
    const s = getKeyStatuses(loadEnv({ UNPAYWALL_EMAIL: "not-an-email" }));
    const e = s.find((k) => k.envVar === "UNPAYWALL_EMAIL")!;
    expect(e.present).toBe(true);
    expect(e.valid).toBe(false);
    expect(e.note).toMatch(/email/i);
  });
  it("requiredKeysReady only when all required keys are valid", () => {
    expect(requiredKeysReady(getKeyStatuses(loadEnv({})))).toBe(false);
    const full = loadEnv({
      ANTHROPIC_API_KEY: "a".repeat(20),
      OPENALEX_API_KEY: "b".repeat(20),
      UNPAYWALL_EMAIL: "me@example.org",
    });
    expect(requiredKeysReady(getKeyStatuses(full))).toBe(true);
  });
});
