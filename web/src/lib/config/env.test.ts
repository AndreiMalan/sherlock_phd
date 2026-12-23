import path from "node:path";
import { describe, it, expect } from "vitest";
import { loadEnv, resolveDataPath } from "./env";

describe("loadEnv", () => {
  it("applies defaults and treats empty strings as unset", () => {
    const env = loadEnv({ ANTHROPIC_API_KEY: "", OPENALEX_API_KEY: "abc" });
    expect(env.ANTHROPIC_API_KEY).toBeUndefined();
    expect(env.OPENALEX_API_KEY).toBe("abc");
    expect(env.SHERLOCK_ROOT).toBe("..");
    expect(env.FULLTEXT_DIR).toBe("Full_text_articles");
  });
});

describe("resolveDataPath", () => {
  it("resolves relative paths against SHERLOCK_ROOT", () => {
    const env = loadEnv({ SHERLOCK_ROOT: "/data/root" });
    expect(resolveDataPath(env, "x.xlsx")).toBe(path.resolve("/data/root", "x.xlsx"));
  });
  it("keeps absolute paths", () => {
    const env = loadEnv({});
    const abs = path.resolve("/abs/file.xlsx");
    expect(resolveDataPath(env, abs)).toBe(abs);
  });
});
