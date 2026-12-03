import { describe, expect, it } from "vitest";
import { EFFORT_TIERS, effortLevel, effortNumber, effortRows, effortTitle } from "./flowsDisplay";

describe("effort display", () => {
  it("levels are per day, each tier double the last", () => {
    expect([0, 99.9, 100, 199, 200, 399, 400, 799, 800, 5000].map((n) => effortLevel(n).label)).toEqual([
      "Relaxed",
      "Relaxed",
      "Light",
      "Light",
      "Moderate",
      "Moderate",
      "Busy",
      "Busy",
      "Intense",
      "Intense",
    ]);
    expect(effortLevel(null)).toMatchObject({ bars: 0, label: "unknown" });
    expect(EFFORT_TIERS.map((t) => `${t.label} ${t.range}`)).toEqual(["Relaxed under 100 a day", "Light 100–200 a day", "Moderate 200–400 a day", "Busy 400–800 a day", "Intense 800+ a day"]);
    expect(EFFORT_TIERS.map((t) => t.bars)).toEqual([1, 2, 3, 4, 5]);
  });

  it("rows scale to per day; titles name per day first", () => {
    const rows = effortRows({ sessions: 10, avg: 26, peak: 90, byKind: { harvest: 20, place: 2 }, weightedByKind: { harvest: 20, place: 6 } }, 13.5);
    expect(rows).toEqual([
      { k: "harvest", n: 270, w: 270 },
      { k: "place", n: 27, w: 81 },
    ]);
    expect(effortTitle(356.4, 26.2, 290)).toBe("Effort: 356 a day (26 per login, 290 at the heaviest login)");
    expect(effortTitle(null)).toBe("Effort unknown");
    expect(effortNumber(4.26)).toBe("4.3");
    expect(effortNumber(3)).toBe("3");
    expect(effortNumber(1234.4)).toBe("1,234");
  });
});
