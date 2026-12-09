import { describe, expect, it } from "vitest";
import { type Known, matchSummary, possibleDuplicates } from "../src/duplicates";

const KNOWN: Known[] = [
  { id: "ITM-0001", name: "Casio Scientific Calculator", aliases: "fx-991ES", category: "Electronics", model: "fx-991ES", serialNumber: "SN-1001", photoHash: "0000000000000000", status: "ACTIVE" },
  { id: "ITM-0002", name: "Epson Projector", aliases: "EB-X51", category: "AV", model: "EB-X51", serialNumber: "SN-2001", photoHash: "ffffffffffffffff", status: "ACTIVE" },
  { id: "ITM-0003", name: "Whiteboard Marker Black", aliases: null, category: "Supplies", model: null, serialNumber: null, photoHash: "1234567890abcdef", status: "ACTIVE" }
];

describe("possibleDuplicates (Slice 2 recognition)", () => {
  it("matches by visual photoHash even before a name is typed", () => {
    const matches = possibleDuplicates({ name: "", photoHash: "0000000000000001" }, KNOWN);
    expect(matches).toEqual([{ id: "ITM-0001", reason: "Its photo looks the same", strong: false }]);
  });

  it("matches by model even before category is selected", () => {
    const matches = possibleDuplicates({ name: "", model: "EB-X51" }, KNOWN);
    expect(matches).toEqual([{ id: "ITM-0002", reason: "Same model", strong: false }]);
  });

  it("matches by brand + photoName against existing items", () => {
    const matches = possibleDuplicates({ name: "", brand: "Casio", photoName: "Calculator" }, KNOWN);
    expect(matches).toEqual([{ id: "ITM-0001", reason: "Matches brand and item read from the photo", strong: false }]);
  });

  it("still excludes differing serial numbers", () => {
    const matches = possibleDuplicates({ name: "Casio Scientific Calculator", serialNumber: "SN-9999", photoHash: "0000000000000000" }, KNOWN);
    expect(matches).toEqual([]);
  });
});

describe("matchSummary", () => {
  it("returns empty summary for no matches", () => {
    expect(matchSummary([])).toEqual({ heading: "", guidance: "", ambiguous: false });
  });

  it("uses natural-language singular heading for one match", () => {
    const strongSummary = matchSummary([{ id: "ITM-0001", reason: "Same name", strong: true }]);
    expect(strongSummary.heading).toBe("This may already be in the catalog.");
    expect(strongSummary.ambiguous).toBe(false);

    const weakSummary = matchSummary([{ id: "ITM-0001", reason: "Same model", strong: false }]);
    expect(weakSummary.heading).toBe("This might be an existing item.");
    expect(weakSummary.ambiguous).toBe(false);
  });

  it("marks multiple matches as ambiguous", () => {
    const summary = matchSummary([
      { id: "ITM-0001", reason: "Same model", strong: false },
      { id: "ITM-0002", reason: "Its photo looks the same", strong: false }
    ]);
    expect(summary.heading).toBe("This might be one of these existing items.");
    expect(summary.ambiguous).toBe(true);
  });
});
