import { describe, it, expect } from "vitest";
import { parseBibEntries } from "./bib";

const BIB = String.raw`
@comment{ignored}
@misc{astruc2024,
	title={OpenStreetView-5M: The Many Roads to Global Visual Geolocation},
	year={2024},
	url={https://arxiv.org/abs/2404.18873},
}

@article{Biljecki2021,
	author = {Filip Biljecki and Koichi Ito},
	doi = {10.1016/j.landurbplan.2021.104217},
	journal = {Landscape and Urban Planning},
	title = {Street view imagery in urban analytics and {GIS}: A review},
	year = 2021
}
@string{foo = "bar"}
@ARTICLE{quoted,
  title = "Deep Learning the City",
  booktitle = {Proc. ECCV}
}
`;

describe("parseBibEntries", () => {
  const entries = parseBibEntries(BIB);

  it("skips @comment and @string", () => {
    expect(entries.map((e) => e.key)).toEqual(["astruc2024", "Biljecki2021", "quoted"]);
  });
  it("reads braced, nested and quoted values", () => {
    expect(entries[1]).toEqual({
      key: "Biljecki2021",
      title: "Street view imagery in urban analytics and GIS: A review",
      year: 2021,
      doi: "10.1016/j.landurbplan.2021.104217",
      venue: "Landscape and Urban Planning",
    });
    expect(entries[2].title).toBe("Deep Learning the City");
    expect(entries[2].venue).toBe("Proc. ECCV");
  });
  it("leaves missing fields null", () => {
    expect(entries[0]).toMatchObject({ doi: null, venue: null, year: 2024 });
  });
});
