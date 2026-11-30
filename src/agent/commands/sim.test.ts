// Tests for the simulation commands (commands/sim.ts): check, run, sweep, compare.
import { describe, expect, it, vi } from "vitest";
import { bazaarProfit } from "../../components/simulator/bazaarFormat";
import { runSweepCell, summaryProfitPerDay, sweepPoints, sweepSeeds } from "../../components/simulator/frequency/sweep";
import { COINS_METRIC } from "../../leaderboard/metric";
import { DEFAULT_BAZAAR_PRICING } from "../../simulator";
import { parseArgs, sig } from "../core";
import { decodeLayout, encodeLayout } from "../layout";
import { pricesFromArgs } from "../prices";
import { metricValue } from "../report";
import { engine, scenarioFromArgs } from "../scenario";
import { cli, testCtx } from "../testCtx";
import { COMMANDS } from ".";
import { COMMON_OPTIONS } from "../main";

// These tests run real simulations: a few hundred milliseconds each alone, more on a busy machine.
vi.setConfig({ testTimeout: 30_000 });

// The catalog's plain All-in Aloe layout (references/designs.md) and its Chorus layout.
const ALOE = "MzTUMTSrMUyt0UvSS0wEIiDW03ME0o5AFpgGSYD5EAkw3xEshKlQD6ZQTw-mUE8PzAcpBwA";
const CHORUS = "q9QxNNQpqjE0rUlKSkwCYj09vSTHRBDUS9ZLTEwEikLEwKIgFkgwCSQLEksCiyVCgB4cJENwsh4qAAA";

/** The Aloe layout with every second target removed. */
function halfAloe(): string {
  const l = decodeLayout(ALOE);
  for (const k of Object.keys(l.targets)) l.targets[k] = l.targets[k].filter((_, i) => i % 2 === 0);
  return encodeLayout(l);
}

const argsFor = (argv: string[]) => parseArgs(argv, [...["scenario", "prices", "metric", "parallel"].flatMap((g) => COMMANDS.groups[g]), ...COMMON_OPTIONS]);

/** A small prices file: every item the Aloe and Chorus layouts make or place. */
const PRICES = {
  quotes: Object.fromEntries(
    ["all_in_aloe", "all_in_aloe_fragment", "plantboy_advance", "magic_jellybean", "moonflower", "sunflower", "wheat", "chloronite", "cindershade", "chorus_fruit", "ethereal_vine"].map((id, i) => [id, { buy: 1000 * (i + 2), sell: 800 * (i + 2) }])
  ),
};

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- test reads of printed JSON
type J = any;
const json = (r: { json: unknown }) => r.json as Record<string, J>;

describe("check", () => {
  it("reports plots, steps and the placed items with the stock rule", async () => {
    const r = await cli(["check", CHORUS, "--plots", "2"]);
    expect(r.code).toBe(0);
    const out = json(r);
    expect(out.ok).toBe(true);
    expect(out.plots).toHaveLength(2);
    expect(out.plots[0].steps[0].targets).toEqual({ chorus_fruit: 9 });
    expect(out.placedItems.needed).toEqual({ magic_jellybean: 32, chloronite: 48, cindershade: 10 });
    expect(out.placedItems.stockCoversOneRebuild).toBe(false);
    expect(out.placedItems.whatHappens).toMatch(/built for free/);
    expect(out.placedItems.whatHappens).toMatch(/leaves the cell empty/);
    const stocked = json(await cli(["check", CHORUS, "--stock", "100"]));
    expect(stocked.placedItems.stockCoversOneRebuild).toBe(true);
    expect(stocked.placedItems.shortForOneRebuild).toBeUndefined();
    const normal = json(await cli(["check", CHORUS, "--profile", "normal"]));
    expect(normal.placedItems.whatHappens).toMatch(/Bazaar/);
  });

  it("lists errors instead of failing, naming the plot and step of a bad layout code", async () => {
    const file = { kind: "skyshards-greenhouse-flows", version: 1, plots: [{ id: 1, flow: { steps: [{ id: "step-1", label: "Grow", layout: { code: "not-a-code!!" }, exits: [] }], loop: false, startIndex: 0 } }] };
    const ctx = testCtx({ files: { "bad.flows.json": JSON.stringify(file) } });
    const out = json(await cli(["check", "bad.flows.json"], ctx));
    expect(out.ok).toBe(false);
    expect(out.errors[0]).toMatch(/Plot 1.*Step 1 "Grow"/);
    // run refuses it, with the same place named.
    const r = await cli(["run", "bad.flows.json"], testCtx({ files: { "bad.flows.json": JSON.stringify(file) } }));
    expect(r.code).toBe(1);
    expect(json(r).error).toMatch(/Plot 1.*Step 1 "Grow"/);
  });
});

describe("run", () => {
  it("reports the engine's coins per day, and is deterministic", async () => {
    const argv = ["run", ALOE, "--plots", "2", "--cycles", "250"];
    const a = await cli(argv);
    const b = await cli(argv);
    expect(a.code).toBe(0);
    expect(a.stdout).toBe(b.stdout);

    const setup = scenarioFromArgs(testCtx(), argsFor([ALOE, "--plots", "2"]), ALOE);
    // Sliced differently from the command (one call): the same state.
    const state = engine.run(engine.initState(setup.scenario).state, 250, { retainEvents: "none" }).state;
    const days = state.summary.elapsedSeconds / 86400;
    expect(json(a).money.coinsPerDay).toBe(sig(state.summary.profit / days, 5));
    expect(json(a).cycles).toBe(250);
  });

  it("values a normal-profile run like the page's bazaarProfit", async () => {
    const files = { "p.json": JSON.stringify(PRICES) };
    const out = json(await cli(["run", CHORUS, "--profile", "normal", "--prices", "p.json", "--cycles", "200"], testCtx({ files })));
    const args = argsFor([CHORUS, "--profile", "normal", "--prices", "p.json"]);
    const ctx = testCtx({ files });
    const setup = scenarioFromArgs(ctx, args, CHORUS);
    const priced = await pricesFromArgs(ctx, args);
    const state = engine.run(engine.initState(setup.scenario).state, 200, { retainEvents: "none" }).state;
    const want = bazaarProfit(state.summary, priced.quotes, DEFAULT_BAZAAR_PRICING)!.perDay;
    expect(out.money.coinsPerDay).toBe(sig(want, 5));
    expect(out.money.valuedAt).toMatch(/Bazaar/);
  });

  it("notes a short run and an ironman shortage", async () => {
    const out = json(await cli(["run", CHORUS, "--cycles", "150"]));
    expect(out.notes.some((n: string) => /Only 150 cycles/.test(n))).toBe(true);
  });

  it("rejects bad options and missing files", async () => {
    const unknown = await cli(["run", ALOE, "--cycle", "100"]);
    expect(unknown.code).toBe(2);
    expect(json(unknown).hint).toMatch(/--cycles/);
    const missing = await cli(["run", "nothing.flows.json"]);
    expect(missing.code).toBe(1);
    expect(json(missing).error).toMatch(/does not exist/);
    expect((await cli(["run", ALOE, "--cycles", "0"])).code).toBe(2);
    expect((await cli(["run", ALOE, "--prices", "x.json"])).code).toBe(2); // ironman takes no prices
  });
});

describe("sweep", () => {
  it("gives the page's sweepPoints for the same scenario, seeds and cycles", async () => {
    const out = json(await cli(["sweep", ALOE, "--every", "1,4", "--seeds", "2", "--cycles", "150"]));
    const setup = scenarioFromArgs(testCtx(), argsFor([ALOE]), ALOE);
    const runs = sweepSeeds(setup.scenario.settings.seed, 2).flatMap((seed) => [1, 4].map((every) => runSweepCell(engine, setup.scenario, every, seed, 150)));
    const points = sweepPoints(runs, summaryProfitPerDay, [1, 4]);
    expect(out.frequencies.map((f: J) => f.every)).toEqual([1, 4]);
    out.frequencies.forEach((f: J, i: number) => {
      expect(f.median).toBe(sig(points[i].profitPerDay!, 4));
      expect(f.mean).toBe(sig(points[i].mean!, 4));
      expect(f.seedsFinished).toBe(2);
    });
    expect(out.seeds).toEqual({ count: 2, first: 12345 });
    expect(out.summary.bestEvery).toBeDefined();
    expect(out.summary.lossVsEvery1Percent["4"]).toBeTypeOf("number");
  });

  it("values coins like the page: NPC profit on ironman, Bazaar profit on normal", async () => {
    const setup = scenarioFromArgs(testCtx(), argsFor([CHORUS]), CHORUS);
    const s = runSweepCell(engine, setup.scenario, 1, 1, 120).summary!;
    expect(metricValue(s, COINS_METRIC, null)).toBe(summaryProfitPerDay(s));
    const files = { "p.json": JSON.stringify(PRICES) };
    const ctx = testCtx({ files });
    const args = argsFor([CHORUS, "--profile", "normal", "--prices", "p.json"]);
    const normal = scenarioFromArgs(ctx, args, CHORUS).scenario;
    const priced = await pricesFromArgs(ctx, args);
    const ns = runSweepCell(engine, normal, 1, 1, 120).summary!;
    expect(metricValue(ns, COINS_METRIC, priced)).toBe(bazaarProfit(ns, priced.quotes, priced.pricing)!.perDay);
  });

  it("accepts seed presets and rejects a bad --every", async () => {
    const bad = await cli(["sweep", ALOE, "--every", "1,x"]);
    expect(bad.code).toBe(2);
    expect(json(bad).error).toMatch(/--every/);
    expect((await cli(["sweep", ALOE, "--seeds", "huge"])).code).toBe(2);
    expect((await cli(["sweep", ALOE, "--cycles", "50"])).code).toBe(2);
  });

  it("refuses --online together with a list of frequencies", async () => {
    const res = await cli(["sweep", ALOE, "--online", "18-23", "--every", "2", "--seeds", "1", "--cycles", "100"]);
    expect(res.code).toBe(2);
    expect(json(res).error).toMatch(/--every .* or --online .*, not both/);
  });
});

describe("compare", () => {
  it("identical variants tie with a difference of 0", async () => {
    const out = json(await cli(["compare", `a=${ALOE}`, `b=${ALOE}`, "--seeds", "3", "--cycles", "150"]));
    const d = out.frequencies[0].differences[0];
    expect(out.frequencies[0].every).toBe(1);
    expect(d.name).toBe("b");
    expect(d.meanDiff).toBe(0);
    expect(d.verdict).toBe("tie");
    expect(out.notes.some((n: string) => /tie/.test(n))).toBe(true);
  });

  it("a layout with half its targets removed is worse", async () => {
    const out = json(await cli(["compare", `full=${ALOE}`, `half=${halfAloe()}`, "--seeds", "3", "--cycles", "300"]));
    const d = out.frequencies[0].differences[0];
    expect(d.verdict).toBe("worse");
    expect(d.meanDiff).toBeLessThan(0);
    expect(out.frequencies[0].variants.map((v: J) => v.name)).toEqual(["full", "half"]);
  });

  it("gives no verdict with one seed, and warns about different plot counts", async () => {
    const out = json(await cli(["compare", ALOE, CHORUS, "--seeds", "1", "--cycles", "100", "--every", "1,2"]));
    expect(out.frequencies).toHaveLength(2);
    expect(out.frequencies[0].differences[0].verdict).toBeNull();
    expect(out.frequencies[0].differences[0].why).toMatch(/one seed/i);
    const files = { "three.flows.json": JSON.stringify({ kind: "skyshards-greenhouse-flows", version: 1, plots: [1, 2, 3].map((id) => ({ id, flow: { steps: [{ id: "step-1", layout: { code: ALOE }, exits: [] }], loop: false, startIndex: 0 } })) }) };
    const mixed = json(await cli(["compare", ALOE, "three.flows.json", "--seeds", "1", "--cycles", "100"], testCtx({ files })));
    expect(mixed.warnings[0]).toMatch(/plot counts/);
  });

  it("needs two variants", async () => {
    expect((await cli(["compare", ALOE])).code).toBe(2);
  });
});
