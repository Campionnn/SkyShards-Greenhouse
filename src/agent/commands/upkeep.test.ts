// Tests for the upkeep command (commands/upkeep.ts): the plot-day solver, the rules of the method
// (netting, the fragment row, free items), errors, and one real short chain recomputed from runs.
import { describe, expect, it, vi } from "vitest";
import { CATALOG_LAYOUTS } from "../catalog";
import { sig } from "../core";
import { scenarioFromArgs } from "../scenario";
import { runTask, type SimResult } from "../tasks";
import { cli, testCtx } from "../testCtx";
import { solvePlotDays } from "./upkeep";

// These tests run real simulations: a few hundred milliseconds each alone, more on a busy machine.
vi.setConfig({ testTimeout: 30_000 });

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- test reads of printed JSON
type J = any;
const json = (r: { json: unknown }) => r.json as Record<string, J>;

describe("solvePlotDays", () => {
  it("solves a small made-up tree exactly", () => {
    // Main uses 2 A a day; A's producer makes 10 A and uses 5 B; B's producer makes 20 B.
    const sol = solvePlotDays({ a: 2 }, { a: 10, b: 20 }, { a: { b: 5 }, b: {} });
    expect(sol.settled).toBe(true);
    expect(sol.x.a).toBeCloseTo(0.2, 12);
    expect(sol.x.b).toBeCloseTo((0.2 * 5) / 20, 12);
  });

  it("settles a chain where a producer uses an item higher up", () => {
    // A uses 1 B; B uses 2 A. x_a = (4 + 2 x_b) / 10, x_b = x_a / 20 -> x_a = 4 / (10 - 0.1).
    const sol = solvePlotDays({ a: 4 }, { a: 10, b: 20 }, { a: { b: 1 }, b: { a: 2 } });
    expect(sol.settled).toBe(true);
    expect(sol.x.a).toBeCloseTo(4 / 9.9, 10);
    expect(sol.x.b).toBeCloseTo(4 / 9.9 / 20, 10);
  });

  it("says when the loop uses more than it makes, and names items nobody makes", () => {
    const loop = solvePlotDays({ a: 1 }, { a: 1, b: 1 }, { a: { b: 2 }, b: { a: 2 } });
    expect(loop.settled).toBe(false);
    const none = solvePlotDays({ a: 1 }, { a: 0 }, {});
    expect(none.unsolvable).toEqual(["a"]);
    expect(none.x.a).toBeUndefined();
  });
});

describe("upkeep errors", () => {
  it("refuses a mutation without a producer", async () => {
    const r = await cli(["upkeep", "--mutation", "jerryflower"]);
    expect(r.code).toBe(1);
    expect(json(r).error).toMatch(/no catalog producer/);
  });

  it("refuses a --producer for an item that is not a mutation, and an unknown item", async () => {
    const r = await cli(["upkeep", "--mutation", "snoozling", "--producer", "wheat=q8mpcaQDAAA", "--cycles", "200", "--seeds", "1"]);
    expect(r.code).toBe(2);
    expect(json(r).error).toMatch(/not a mutation/);
    const bad = await cli(["upkeep", "--mutation", "snoozling", "--producer", "plantboy_advanc=q8mpcaQDAAA"]);
    expect(bad.code).toBe(2);
    expect(json(bad).hint).toMatch(/plantboy_advance/);
  });

  it("refuses both a layout and --mutation", async () => {
    const r = await cli(["upkeep", "q8mpcaQDAAA", "--mutation", "lonelily"]);
    expect(r.code).toBe(2);
  });
});

/** The engine's own counts per day for a catalog layout on 3 plots, stocked, at every 1. */
function perDay(code: string, cycles: number, seed: number): { made: Record<string, number>; used: Record<string, number>; coins: number } {
  const ctx = testCtx();
  const sc = scenarioFromArgs(ctx, { _: [code], flags: { plots: "3", stock: ["plenty"], every: "1", seed: String(seed) } }, code).scenario;
  const r = runTask({ kind: "sim", scenario: sc, cycles }) as SimResult;
  const days = r.summary!.elapsedSeconds / 86400;
  const div = (rec: Record<string, number>) => Object.fromEntries(Object.entries(rec).map(([k, n]) => [k, n / days]));
  return { made: div(r.made), used: div(r.used), coins: r.summary!.profit / days };
}

// These run whole chains through the engine: a few seconds alone, more when the machine is busy.
describe("upkeep end to end", { timeout: 60_000 }, () => {
  it("All-in Aloe: leaves the fragment row out and stocks every placed item", async () => {
    const r = await cli(["upkeep", "--mutation", "all_in_aloe", "--cycles", "200", "--seeds", "1", "--seed", "1", "--stock", "5"]);
    expect(r.code).toBe(0);
    const out = json(r);
    expect(out.main.item).toBe("all_in_aloe");
    const items = [...(Array.isArray(out.chain) ? out.chain.map((c: J) => c.item) : []), ...(out.leftOut?.items ?? [])];
    expect(items).not.toContain("all_in_aloe_fragment");
    expect(out.setup.stock).toMatch(/^plenty/);
    expect(out.notes.join(" ")).toMatch(/--stock was replaced/);
  });

  it("Magic Jellybean: x_j recomputed from the engine's own runs of the same scenarios", async () => {
    const cycles = 400;
    const r = await cli(["upkeep", "--mutation", "magic_jellybean", "--cycles", String(cycles), "--seeds", "1", "--seed", "7", "--every", "1"]);
    expect(r.code).toBe(0);
    const out = json(r);
    const main = perDay(CATALOG_LAYOUTS.magic_jellybean, cycles, 7);
    const dusk = perDay(CATALOG_LAYOUTS.duskbloom, cycles, 7);
    const c = (main.used.duskbloom ?? 0) - (main.made.duskbloom ?? 0);
    expect(c).toBeGreaterThan(0);
    const p = (dusk.made.duskbloom ?? 0) - (dusk.used.duskbloom ?? 0);
    const xDusk = c / p;
    const row = out.chain.find((x: J) => x.item === "duskbloom");
    expect(row.plotDaysPerMainPlotDay).toBe(sig(xDusk, 3));
    expect(row.producerMakesPerDay).toBe(sig(p, 4));
    // Duskbloom's own inputs, one level down.
    const all: Record<string, number> = { duskbloom: xDusk };
    for (const k of ["shadevine", "dustgrain"]) {
      const prod = perDay(CATALOG_LAYOUTS[k], cycles, 7);
      all[k] = (xDusk * (dusk.used[k] ?? 0)) / ((prod.made[k] ?? 0) - (prod.used[k] ?? 0));
    }
    const s = 1 + Object.values(all).reduce((a, b) => a + b, 0);
    expect(out.scale).toBe(sig(s, 4));
    expect(out.mainMadePerChainPlotDay).toBe(sig(((main.made.magic_jellybean ?? 0) - (main.used.magic_jellybean ?? 0)) / s, 4));
    expect(out.onThreePlots.mainPlotsThatCanBeDedicated).toBe(Math.floor(3 / s - 0.15));
  });

  it("nets out what a plot makes and uses of the same item (the Shellfruit loop's Blastberries)", async () => {
    const r = await cli(["upkeep", "--mutation", "shellfruit", "--cycles", "300", "--seeds", "1", "--every", "2"]);
    expect(r.code).toBe(0);
    const out = json(r);
    // The loop uses Blastberries but grows more of them than it uses: none is left to grow elsewhere.
    expect(out.chain.map((c: J) => c.item)).not.toContain("blastberry");
    expect(out.chain.map((c: J) => c.item)).toContain("turtlellini");
    expect(out.setup.stock).toMatch(/blastberry/);
  });

  it("uses a --producer instead of the catalog's", async () => {
    const r = await cli(["upkeep", "--mutation", "magic_jellybean", "--producer", `duskbloom=${CATALOG_LAYOUTS.duskbloom}`, "--cycles", "400", "--seeds", "1", "--seed", "7"]);
    expect(r.code).toBe(0);
    const row = json(r).chain.find((x: J) => x.item === "duskbloom");
    expect(row.producer).toMatch(/^yours: /);
  });
});
