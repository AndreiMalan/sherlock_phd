import { describe, it, expect } from "vitest";
import { plural } from "./text";

describe("plural", () => {
  it("uses the singular for exactly one", () => {
    expect(plural(1, "paper")).toBe("1 paper");
    expect(plural(0, "paper")).toBe("0 papers");
    expect(plural(2, "analysis", "analyses")).toBe("2 analyses");
  });
});
