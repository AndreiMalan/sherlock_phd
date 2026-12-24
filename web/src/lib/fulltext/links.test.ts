import { describe, it, expect } from "vitest";
import { libraryLink } from "./links";

describe("libraryLink", () => {
  it("goes through the library proxy prefix when one is set, else to the DOI page", () => {
    expect(libraryLink("10.1/x", "https://proxy.example.org/login?url=")).toEqual({
      href: "https://proxy.example.org/login?url=https://doi.org/10.1/x", viaLibrary: true,
    });
    expect(libraryLink("10.1/x", undefined)).toEqual({ href: "https://doi.org/10.1/x", viaLibrary: false });
  });

  it("has no link without a DOI, and ignores a prefix that is not an http(s) URL", () => {
    expect(libraryLink(null, "https://proxy.example.org/login?url=")).toBeNull();
    expect(libraryLink("10.1/x", "javascript:alert(1)//")).toEqual({ href: "https://doi.org/10.1/x", viaLibrary: false });
  });
});
