import { describe, it, expect } from "vitest";
import { bibEntries, bibKey, toBibtex } from "./bibtex";

const paper = {
  doi: "10.1016/j.cities.2025.1", title: "Street view & housing: 50% {better} prices", year: 2025, venue: "Cities",
  venueType: "journal", type: "article", authors: ["Ana María López", "Wei Chen"], oaUrl: null,
};

describe("BibTeX", () => {
  it("builds a key from the first author's surname, the year and the first title word", () => {
    expect(bibKey(paper)).toBe("lopez2025street");
    expect(bibKey({ ...paper, authors: [], year: null, title: "The 3 cities" })).toBe("anon3");
  });

  it("writes an article entry, escaping LaTeX specials and keeping the title's case", () => {
    expect(toBibtex(paper)).toBe(
      [
        "@article{lopez2025street,",
        "  title = {{Street view \\& housing: 50\\% \\{better\\} prices}},",
        "  author = {Ana María López and Wei Chen},",
        "  journal = {Cities},",
        "  year = {2025},",
        "  doi = {10.1016/j.cities.2025.1},",
        "}",
      ].join("\n"),
    );
  });

  it("uses inproceedings for conference papers and misc otherwise, and adds the PDF url without a DOI", () => {
    const conf = toBibtex({ ...paper, type: "proceedings-article", venue: "CVPR", venueType: "conference" });
    expect(conf).toMatch(/^@inproceedings\{/);
    expect(conf).toContain("booktitle = {CVPR}");
    const misc = toBibtex({ ...paper, type: "dataset", venue: null, venueType: null, doi: null, oaUrl: "https://repo.org/x.pdf", year: null });
    expect(misc).toMatch(/^@misc\{/);
    expect(misc).toContain("url = {https://repo.org/x.pdf}");
    expect(misc).not.toContain("year");
  });
});

describe("bibEntries", () => {
  it("makes repeated keys unique", () => {
    const entries = bibEntries([paper, paper, { ...paper, title: "Other title" }]);
    expect(entries.map((e) => e.key)).toEqual(["lopez2025street", "lopez2025streeta", "lopez2025other"]);
    expect(entries[1].bibtex.startsWith("@article{lopez2025streeta,")).toBe(true);
  });
});
