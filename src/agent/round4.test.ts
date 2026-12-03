// Tests for behaviours added after the third player-test round: the "rank" command, a harvest
// policy that never harvests, which shortages nothing in a flow can make up, mutation items kept
// in the item tables, every stuck plot named, visit lengths per step, a safety exit added by
// "flows make", and an import without temporary buffs.
import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { manualAddAt, normalizeResponse, statsPatchFromImport, type GreenhouseStatsResponse, type ManualChoices } from "../services/playerImport";
import { builderScenario, kitOf, ownsKit } from "../leaderboard/builder/builder";
import { parseSubmission } from "../leaderboard/rules";
import { runOnce, WALL_MS_BACKSTOP } from "../leaderboard/verify";
import { createEngine, DEFAULT_PLAYER_STATS, defaultSettings, parseBazaar, type Scenario } from "../simulator";
import { encodeDesign } from "../utilities/designEncoding";
import { CATALOG_IDS, CATALOG_LAYOUTS } from "./catalog";
import { lowestSetting } from "./commands/network";
import { stuckStepsOf } from "./tasks";
import { cli, testCtx } from "./testCtx";

// These tests run real simulations: a few hundred milliseconds each alone, more on a busy machine.
vi.setConfig({ testTimeout: 30_000 });

type J = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const fixture = (name: string) => JSON.parse(readFileSync(new URL(`./commands/fixtures/${name}`, import.meta.url), "utf8"));
const BAZAAR = fixture("bazaar.json");

const GLOOM = encodeDesign(
  [
    { cropId: "pumpkin", position: [1, 1] },
    { cropId: "melon", position: [0, 1] },
    { cropId: "melon", position: [2, 1] },
  ],
  [
    { cropId: "gloomgourd", position: [0, 0] },
    { cropId: "gloomgourd", position: [0, 2] },
    { cropId: "gloomgourd", position: [1, 0] },
    { cropId: "gloomgourd", position: [1, 2] },
  ]
);
// One Magic Jellybean target with its requirements: 5 Sugar Cane and 3 placed Duskbloom.
const JELLY = encodeDesign(
  [
    { cropId: "sugar_cane", position: [0, 0] },
    { cropId: "sugar_cane", position: [0, 1] },
    { cropId: "sugar_cane", position: [0, 2] },
    { cropId: "sugar_cane", position: [1, 0] },
    { cropId: "sugar_cane", position: [1, 2] },
    { cropId: "duskbloom", position: [2, 0] },
    { cropId: "duskbloom", position: [2, 1] },
    { cropId: "duskbloom", position: [2, 2] },
  ],
  [{ cropId: "magic_jellybean", position: [1, 1] }]
);

describe("rank", () => {
  it("gives each catalog layout the number \"run\" gives it, in order, with what it needs", async () => {
    const ids = ["gloomgourd", "duskbloom", "lonelily"];
    const out = (await cli(["rank", "--only", ids.join(","), "--seeds", "1", "--cycles", "300", "--every", "2"])).json as J;
    expect(out.layoutsRun).toBe(3);
    const want: Record<string, number> = {};
    for (const id of ids) want[id] = ((await cli(["run", CATALOG_LAYOUTS[id], "--plots", "3", "--stock", "plenty", "--every", "2", "--cycles", "300"])).json as J).money.coinsPerDay;
    for (const row of out.rows) expect(row.perDay, row.mutation).toBeCloseTo(want[row.mutation], -2);
    expect(out.rows.map((r: J) => r.mutation)).toEqual([...ids].sort((a, b) => want[b] - want[a]));
    expect(out.rows.map((r: J) => r.rank)).toEqual([1, 2, 3]);
    // Duskbloom places Shadevine and Dustgrain; the commons need nothing.
    expect(Object.keys(out.rows.find((r: J) => r.mutation === "duskbloom").needsPerDay).sort()).toEqual(["dustgrain", "shadevine"]);
    expect(out.rows.find((r: J) => r.mutation === "gloomgourd").needsPerDay).toBeUndefined();
    expect(out.notes.join(" ")).toMatch(/handed its inputs/);
  });

  it("on the normal profile reports the start-up cost and daily purchases, at every frequency asked for", async () => {
    const ctx = testCtx({ files: { "p.json": JSON.stringify(BAZAAR) } });
    const out = (await cli(["rank", "--only", "duskbloom,gloomgourd", "--profile", "normal", "--prices", "p.json", "--every", "4,1", "--seeds", "1", "--cycles", "300"], ctx)).json as J;
    const dusk = out.rows.find((r: J) => r.mutation === "duskbloom");
    const run = (await cli(["run", CATALOG_LAYOUTS.duskbloom, "--plots", "3", "--profile", "normal", "--prices", "p.json", "--every", "4", "--cycles", "300"], ctx)).json as J;
    expect(dusk.perDay).toBeCloseTo(run.money.coinsPerDay, -2);
    expect(dusk.buildCostOnce).toBeCloseTo(run.money.buildCostOnce, -2);
    expect(dusk.boughtPerDay).toBeCloseTo(run.money.boughtPerDay, -2);
    expect(Object.keys(dusk.perDayAtEvery)).toEqual(["1", "4"]);
    expect(dusk.perDayAtEvery["4"]).toBe(dusk.perDay); // ranked by the first frequency given
    expect(Object.keys(parseBazaar(BAZAAR).quotes).length).toBeGreaterThan(0);
  });

  it("runs the whole catalog by default and refuses what it cannot rank", async () => {
    const all = (await cli(["rank", "--seeds", "1", "--cycles", "200", "--top", "3"])).json as J;
    expect(all.layoutsRun).toBe(CATALOG_IDS.length);
    expect(all.rows).toHaveLength(3);
    expect(all.moreRows).toBe(CATALOG_IDS.length - 3);
    expect(((await cli(["rank", GLOOM])).json as J).error).toMatch(/takes no flows file or layout/);
    expect(((await cli(["rank", "--only", "jerryflower"])).json as J).error).toMatch(/No catalog layout for Jerryflower/);
    expect(((await cli(["rank", "--every", "2", "--every-hours", "5"])).json as J).error).toMatch(/not both/);
  }, 60_000);
});

describe("a harvest policy that never harvests", () => {
  it("check warns, and run says the target was never harvested and why", async () => {
    const warned = (await cli(["check", JELLY, "--policy", "spawnedHarvest=beforeDecay"])).json as J;
    expect(warned.warnings.join(" ")).toMatch(/"beforeDecay" .* Magic Jellybean is a target .* never decays/);
    expect((((await cli(["check", JELLY])).json as J).warnings ?? []).join(" ")).not.toMatch(/beforeDecay/);
    // A kind that does decay is harvested before it does: no warning.
    expect((((await cli(["check", GLOOM, "--policy", "spawnedHarvest=beforeDecay"])).json as J).warnings ?? []).join(" ")).not.toMatch(/never decays/);

    const out = (await cli(["run", JELLY, "--stock", "plenty", "--policy", "spawnedHarvest=beforeDecay", "--cycles", "600"])).json as J;
    expect(out.perDay.harvested.magic_jellybean).toBeUndefined();
    expect(out.notes.join(" ")).toMatch(/Nothing harvested Magic Jellybean \(1 spawned, 1 standing fully grown\) in 600 cycles/);
    expect(out.notes.join(" ")).toMatch(/spawnedHarvest "whenFullyGrown"/);
    const fine = (await cli(["run", JELLY, "--stock", "plenty", "--cycles", "600"])).json as J;
    expect(fine.perDay.harvested.magic_jellybean).toBeGreaterThan(0);
    expect((fine.notes ?? []).join(" ")).not.toMatch(/Nothing harvested/);
  });
});

describe("shortages", () => {
  it("run says which missing item nothing in the flow grows, and does not call it watched", async () => {
    // Plot 1 needs Duskbloom and has a "can't build this layout" exit; plot 2 places a Fermento-free layout.
    const file = JSON.stringify({
      kind: "skyshards-greenhouse-flows",
      version: 1,
      plots: [
        { id: 1, flow: { loop: true, startIndex: 0, steps: [{ id: "a", layout: { code: JELLY }, exits: [{ when: [{ kind: "cycles", n: 5000 }] }] }, { id: "b", layout: { code: GLOOM }, exits: [{ when: [{ kind: "layoutShort" }] }] }] } },
      ],
    });
    const out = (await cli("run f.json --cycles 1500", testCtx({ files: { "f.json": file } }))).json as J;
    const note = out.notes.find((n: string) => n.startsWith("The inventory ran out of"));
    expect(out.shortOf.map((s: J) => s.item)).toEqual(["duskbloom"]);
    // The layoutShort exit is on a step that places no Duskbloom, so it does not watch it.
    expect(note).not.toMatch(/has an exit that watches/);
    expect(note).toMatch(/No step of the flow grows Duskbloom and no exit watches it/);
  });

  it("keeps mutation items in the item tables when the crops crowd the top", async () => {
    const out = (await cli(["run", JELLY, "--stock", "plenty", "--cycles", "600", "--top", "1"])).json as J;
    expect(Object.keys(out.perDay.itemsMade)).toContain("magic_jellybean");
    expect(out.perDay.itemsMade["(not shown)"]).toMatch(/smaller rows; --top N lists more/);
    expect(Object.keys(out.perDay.itemsMade).filter((k) => !k.startsWith("(")).length).toBeGreaterThan(1);
  });
});

describe("plots that stop going round, and how long visits last", () => {
  const engine = createEngine();
  const stalling = (n: number) => ({
    id: n,
    flow: {
      loop: true,
      startIndex: 0,
      steps: [
        { id: "a", label: "Grow", layout: { code: GLOOM }, exits: [{ when: [{ kind: "cycles", n: 4 }] }] },
        { id: "b", label: "Wait", layout: { code: GLOOM }, exits: [{ when: [{ kind: "cycles", n: 6 }, { kind: "script", expr: "cycle < 30" }], match: "all" }] },
      ],
    },
  });
  const file = JSON.stringify({ kind: "skyshards-greenhouse-flows", version: 1, plots: [stalling(1), stalling(2)] });

  it("run names every stuck plot and reports the finished visits of each step", async () => {
    const sc = { plots: JSON.parse(file).plots, startingInventory: {}, settings: defaultSettings() } as unknown as Scenario;
    const state = engine.run(engine.initState(sc).state, 400, { retainEvents: "none" }).state;
    expect(stuckStepsOf(state).map((s) => s.plot).sort()).toEqual([1, 2]);
    const out = (await cli("run f.json --cycles 400", testCtx({ files: { "f.json": file } }))).json as J;
    expect(out.notes.join(" ")).toMatch(/Plots 1 and 2 seem to have stopped going round their steps/);
    const visits = state.flows[0].history.filter((h) => !h.skipped && h.endCycle !== null);
    const grow = visits.filter((h) => h.stepId === "a").map((h) => h.endCycle! - h.startCycle).sort((a, b) => a - b);
    expect(out.plots[0].stepVisitCycles.Grow).toEqual({ visits: grow.length, median: grow[Math.floor((grow.length - 1) / 2)], longest: grow[grow.length - 1] });
    expect(out.plots[0].stepVisitCycles.Wait.longest).toBe(6);
  });

  it("flows make --safety-exit adds a cycles exit to the next step, and the flow moves again", async () => {
    const ctx = testCtx({ files: { "f.json": file } });
    const receipt = (await cli("flows make f.json --safety-exit all=20 --safety-exit 1:Wait=9 --flows-only --out safe.json", ctx)).json as J;
    expect(receipt.changed).toEqual(["added a cycles safety exit to 2 steps"]);
    const made = JSON.parse(ctx.readText(ctx.resolve("safe.json"))) as J;
    // "Grow" already leaves on 4 cycles: left alone. "Wait" gets the exit, the narrower one on plot 1.
    expect(made.plots[0].flow.steps[0].exits).toHaveLength(1);
    expect(made.plots[0].flow.steps[1].exits[1]).toEqual({ when: [{ kind: "cycles", n: 9 }], to: "a" });
    expect(made.plots[1].flow.steps[1].exits[1]).toEqual({ when: [{ kind: "cycles", n: 20 }], to: "a" });
    const out = (await cli("run safe.json --cycles 400", ctx)).json as J;
    expect((out.notes ?? []).join(" ")).not.toMatch(/stopped going round/);
    expect(out.plots[0].stepChanges).toBeGreaterThan(20);
    expect(((await cli("flows make f.json --safety-exit 1:Wait=0", ctx)).json as J).error).toMatch(/whole number of 1 or more/);
    // A one-step flow has nowhere to go: nothing is added and the receipt says so.
    const single = (await cli(["flows", "make", GLOOM, "--safety-exit", "all=50", "--out", "one.json"], ctx)).json as J;
    expect(single.changed[0]).toMatch(/no safety exit added/);
  });
});

describe("stats import --no-temporary", () => {
  const STATS = fixture("greenhouse-stats.json") as GreenhouseStatsResponse;
  const url = "https://api.skyshards.com/skyshards/greenhouse-stats/ExamplePlayer";

  it("sets every temporary source to what adds least, as the page's own import would with those choices", async () => {
    const resp = normalizeResponse(STATS, "ExamplePlayer");
    const temporary = (resp.manual ?? []).filter((s) => s.group === "temporary");
    expect(temporary.length).toBeGreaterThan(0);
    const choices: ManualChoices = Object.fromEntries(temporary.map((s) => [s.id, lowestSetting(s)]));
    for (const s of temporary) expect(manualAddAt(s, lowestSetting(s)).farmingFortune ?? 0, s.id).toBeLessThanOrEqual(manualAddAt(s, s.default).farmingFortune ?? 0);
    const want = { ...DEFAULT_PLAYER_STATS, ...statsPatchFromImport(resp, undefined, choices) };

    const off = (await cli("stats import ExamplePlayer --no-temporary", testCtx({ fetch: { [url]: STATS } }))).json as J;
    expect(off.playerStats).toEqual(want);
    expect(off.temporaryBuffs).toMatch(/^Off \(--no-temporary\)/);
    const on = (await cli("stats import ExamplePlayer", testCtx({ fetch: { [url]: STATS } }))).json as J;
    expect(on.playerStats.farmingFortune).toBeGreaterThan(off.playerStats.farmingFortune);
    expect(on.temporaryBuffs).toMatch(new RegExp(`^The ${temporary.length} temporary sources count as always on: `));
    // A --manual for a temporary source still wins.
    const one = temporary.find((s) => s.input === "select" && s.options!.length === 2)!;
    const mixed = (await cli(["stats", "import", "ExamplePlayer", "--no-temporary", "--manual", `${one.id}=${one.default}`], testCtx({ fetch: { [url]: STATS } }))).json as J;
    expect(mixed.manualSources.find((s: J) => s.id === one.id).current).toBe(one.default);
  });
});

describe("small helpers added after the fourth round", () => {
  it("flows make --script all=none removes every plot's script, and one plot's own --script wins over all", async () => {
    const withScripts = JSON.stringify({
      kind: "skyshards-greenhouse-flows",
      version: 1,
      plots: [1, 2, 3].map((id) => ({ id, flow: { loop: false, startIndex: 0, steps: [{ id: "a", layout: { code: GLOOM }, exits: [] }] }, script: { source: "function onTick() {}\n" } })),
    });
    const ctx = testCtx({ files: { "s.json": withScripts, "other.js": "function onSession() {}\n" } });
    const receipt = (await cli("flows make s.json --script all=none --flows-only --out none.json", ctx)).json as J;
    expect(receipt.changed).toEqual(["removed plot 1's script", "removed plot 2's script", "removed plot 3's script"]);
    expect((JSON.parse(ctx.readText(ctx.resolve("none.json"))) as J).plots.every((p: J) => p.script === undefined)).toBe(true);
    await cli("flows make s.json --script 2=other.js --script all=none --flows-only --out mixed.json", ctx);
    const mixed = JSON.parse(ctx.readText(ctx.resolve("mixed.json"))) as J;
    expect(mixed.plots.map((p: J) => p.script?.source ?? null)).toEqual([null, "function onSession() {}\n", null]);
  });

  it("docs --find searches every topic, and one topic when a topic is given", async () => {
    const all = (await cli(["docs", "--find", "clearTargetBlockers"])).json as J;
    expect(Object.keys(all.matchesByTopic)).toContain("policies");
    expect(all.matchesByTopic.policies.join(" ")).toMatch(/Break natural spawns of another kind standing on a target cell/);
    const one = (await cli(["docs", "policies", "--find", "beforeDecay"])).json as J;
    expect(one.topic).toBe("policies");
    expect(one.matches.join(" ")).toMatch(/last online cycle before it would decay/);
    expect(((await cli(["docs", "--find", "zzzznothing"])).json as J).error).toMatch(/Nothing in the reference or the commands' help mentions/);
    // The script reference keeps its own search.
    expect(((await cli(["docs", "scripts", "--find", "nextSessionIn"])).json as J).entries.length).toBeGreaterThan(0);
  });

  it("prices --prices FILE reads a saved snapshot without the network", async () => {
    const ctx = testCtx({ files: { "p.json": JSON.stringify(BAZAAR) } });
    const out = (await cli("prices --prices p.json --items chorus_fruit", ctx)).json as J;
    expect(ctx.fetched).toEqual([]);
    expect(out.source).toBe("file p.json");
    const quote = parseBazaar(BAZAAR).quotes.chorus_fruit;
    expect(out.items.chorus_fruit.buy).toBeCloseTo(quote.lowestSellOffer!, -2);
  });
});
describe("plan", () => {
  const engine = createEngine();
  // A flow that places Duskbloom (which it does not grow) around one Magic Jellybean target, on one plot.
  const file = JSON.stringify({ kind: "skyshards-greenhouse-flows", version: 1, plots: [{ id: 1, flow: { loop: false, startIndex: 0, steps: [{ id: "a", layout: { code: JELLY }, exits: [] }] } }] });

  it("runs the leaderboard's own builder for the flow's starting items and reports when it owned them", async () => {
    const ctx = testCtx({ files: { "f.json": file } });
    const out = (await cli("plan f.json --every 2 --seeds 1 --seed 3 --cycles 2000 --save builder.json", ctx)).json as J;
    // The starting items are those of the leaderboard's with-starting-items run of the same seed.
    const sub = parseSubmission(JSON.parse(file)).submission!;
    const borrow = runOnce(engine, sub, "borrow", "max", 2, 3, 2000, { wallMs: WALL_MS_BACKSTOP });
    const kit = kitOf(borrow.result!.startItems);
    expect(out.startingItems).toEqual(kit);
    expect(Object.keys(kit)).toContain("duskbloom");
    // And the day it owned them is the builder's own.
    let state = engine.initState(builderScenario(kit, { tier: "max", every: 2, seed: 3 })).state;
    let owned: number | null = null;
    while (owned === null && state.cycle < 5000) {
      state = engine.run(state, 1, { retainEvents: "none" }).state;
      if (ownsKit(state.inventory, kit)) owned = state.cycle;
    }
    expect(out.owned.afterCycles).toBe(owned);
    expect(out.owned.logins).toBe(Math.ceil(owned! / 2));
    expect(out.plots).toHaveLength(3);
    expect(out.plots.flatMap((p: J) => p.farms).join(" ")).toMatch(/day 0: .+ cycles \(/);
    expect(Object.values(out.layouts).every((l) => String(l).startsWith("https://greenhouse.skyshards.com/designer?layout="))).toBe(true);
    // The saved builder is a flows file the tool can read back.
    const check = (await cli("check builder.json", ctx)).json as J;
    expect(check.ok).toBe(true);
    expect(check.plots).toHaveLength(3);
  }, 60_000);

  it("takes items instead of a file, says when nothing is needed, and refuses what is not a mutation", async () => {
    const items = (await cli(["plan", "--items", "dustgrain=5", "--seeds", "1"])).json as J;
    expect(items.startingItems).toEqual({ dustgrain: 5 });
    expect(items.owned.afterCycles).toBeGreaterThan(0);
    const none = JSON.stringify({ kind: "skyshards-greenhouse-flows", version: 1, plots: [{ id: 1, flow: { loop: false, startIndex: 0, steps: [{ id: "a", layout: { code: GLOOM }, exits: [] }] } }] });
    const free = (await cli("plan g.json --seeds 1", testCtx({ files: { "g.json": none } }))).json as J;
    expect(free.startingItems).toBe("none");
    expect(free.answer).toMatch(/can start it today/);
    expect(((await cli(["plan", "--items", "wheat=5"])).json as J).error).toMatch(/Wheat is not a mutation item/);
    expect(((await cli(["plan"])).json as J).error).toMatch(/takes one flows file/);
  }, 60_000);
});

describe("ironman builds the starting layouts for free", () => {
  it("run, sweep and compare say so when the stock does not cover what the layouts hold", async () => {
    const out = (await cli(["run", JELLY, "--cycles", "300"])).json as J;
    expect(out.notes.join(" ")).toMatch(/The starting layouts hold 3 Duskbloom that the starting stock does not cover/);
    expect(out.notes.join(" ")).toMatch(/"plan <flows>"/);
    // Stocked, on the normal profile, or under the leaderboard's rules there is nothing to say.
    for (const extra of [["--stock", "plenty"], ["--profile", "normal", "--prices", "p.json"], ["--rules", "ironman"]]) {
      const r = (await cli(["run", JELLY, "--cycles", "300", ...extra], testCtx({ files: { "p.json": JSON.stringify(BAZAAR) } }))).json as J;
      expect((r.notes ?? []).join(" "), extra.join(" ")).not.toMatch(/starting layouts hold/);
    }
    expect((((await cli(["run", GLOOM, "--cycles", "300"])).json as J).notes ?? []).join(" ")).not.toMatch(/starting layouts hold/);
    const cmp = (await cli(["compare", `a=${GLOOM}`, `b=${JELLY}`, "--seeds", "2", "--cycles", "300"])).json as J;
    expect(cmp.notes.join(" ")).toMatch(/Variant "b": The starting layouts hold 3 Duskbloom/);
  });
});

describe("flows make --flows-only and default actions", () => {
  it("keeps a default action that differs from the site's as each plot's policy, so the flow runs the same", async () => {
    const ctx = testCtx();
    const receipt = (await cli(["flows", "make", JELLY, "--plots", "2", "--policy", "placedUpkeep=replaceBeforeDecay", "--flows-only", "--out", "only.json"], ctx)).json as J;
    expect(receipt.changed.join(" ")).toMatch(/kept the default actions that differ from the site's \(placedUpkeep\)/);
    const made = JSON.parse(ctx.readText(ctx.resolve("only.json"))) as J;
    expect(made.settings).toBeUndefined();
    expect(made.plots.map((p: J) => p.policies)).toEqual([{ placedUpkeep: "replaceBeforeDecay" }, { placedUpkeep: "replaceBeforeDecay" }]);
    const viaOption = (await cli(["run", JELLY, "--plots", "2", "--stock", "plenty", "--policy", "placedUpkeep=replaceBeforeDecay", "--cycles", "600"], ctx)).json as J;
    const viaFile = (await cli("run only.json --stock plenty --cycles 600", ctx)).json as J;
    expect(viaFile.money.coinsPerDay).toBe(viaOption.money.coinsPerDay);
    // Nothing to keep: nothing is added.
    await cli(["flows", "make", JELLY, "--flows-only", "--out", "plain.json"], ctx);
    expect((JSON.parse(ctx.readText(ctx.resolve("plain.json"))) as J).plots[0].policies).toBeUndefined();
  });
});

describe("upkeep --by", () => {
  it("adds the measure per chain plot-day, weighted like the coins", async () => {
    const out = (await cli(["upkeep", "--mutation", "magic_jellybean", "--by", "xp", "--seeds", "1", "--cycles", "400"])).json as J;
    expect(out.measured.what).toBe("Farming XP per day");
    const main = (await cli(["run", CATALOG_LAYOUTS.magic_jellybean, "--plots", "3", "--stock", "plenty", "--cycles", "400"])).json as J;
    expect(out.measured.mainPlotsStocked).toBeCloseTo(main.perDay.farmingXp, -2);
    // The chain grows Duskbloom, which earns Farming XP too: the chain figure is a share-weighted mix.
    expect(out.measured.perChainPlotDay).toBeGreaterThan(0);
    expect(out.measured.perChainPlotDay).not.toBe(out.measured.mainPlotsStocked);
    expect(((await cli(["upkeep", "--mutation", "magic_jellybean", "--seeds", "1", "--cycles", "400"])).json as J).measured).toBeUndefined();
  }, 60_000);
});
describe("an option that belongs to another command", () => {
  it("is named as such, with the commands that take it", async () => {
    const out = (await cli(["compare", GLOOM, GLOOM, "--no-contribute"])).json as J;
    expect(out.error).toBe(`--no-contribute is not an option of "compare".`);
    expect(out.hint).toMatch(/It belongs to: solve\./);
    // A plain typo keeps the nearest-name hint.
    expect(((await cli(["compare", GLOOM, GLOOM, "--seedz", "3"])).json as J).error).toBe("Unknown option --seedz.");
  });
});
describe("an exit that waits for fully grown plants the step itself harvests", () => {
  // Step 1 wants 4 Gloomgourds standing fully grown, with the default harvest that picks each as it grows.
  const file = (policies?: Record<string, unknown>) =>
    JSON.stringify({
      kind: "skyshards-greenhouse-flows",
      version: 1,
      plots: [
        {
          id: 1,
          flow: {
            loop: true,
            startIndex: 0,
            steps: [
              { id: "grow", label: "Grow", layout: { code: GLOOM }, exits: [{ when: [{ kind: "fullyGrown", mutationId: "gloomgourd", count: 4 }] }], ...(policies ? { policies } : {}) },
              { id: "rest", label: "Rest", layout: { code: GLOOM }, exits: [{ when: [{ kind: "cycles", n: 2 }] }] },
            ],
          },
        },
      ],
    });

  it("check warns, run and compare name the cause, and --step-policy fixes it", async () => {
    const ctx = testCtx({ files: { "f.json": file() } });
    const check = (await cli("check f.json", ctx)).json as J;
    expect(check.warnings.join(" ")).toMatch(/Step "Grow" \(plot 1\) leaves when 4 Gloomgourd stand fully grown, but its harvest policy is "whenFullyGrown"/);
    expect(check.warnings.join(" ")).toMatch(/--step-policy all:1:spawnedHarvest=never/);
    const run = (await cli("run f.json --cycles 600", ctx)).json as J;
    expect(run.plots[0].stepChanges).toBe(0);
    expect(run.notes.join(" ")).toMatch(/never left its first step \("Grow"\).* so 4 never stand together/);

    const receipt = (await cli("flows make f.json --step-policy 1:grow:spawnedHarvest=never --flows-only --out fixed.json", ctx)).json as J;
    expect(receipt.changed).toEqual(["spawnedHarvest=never on step grow of plot 1"]);
    expect((JSON.parse(ctx.readText(ctx.resolve("fixed.json"))) as J).plots[0].flow.steps[0].policies).toEqual({ spawnedHarvest: "never" });
    expect((((await cli("check fixed.json", ctx)).json as J).warnings ?? []).join(" ")).not.toMatch(/never stand together/);
    const fixed = (await cli("run fixed.json --cycles 600", ctx)).json as J;
    expect(fixed.plots[0].stepChanges).toBeGreaterThan(10);

    const cmp = (await cli("compare broken=f.json fixed=fixed.json --seeds 2 --cycles 600", ctx)).json as J;
    expect(cmp.frequencies[0].variants[0].seedsNeverLeftFirstStep).toBe(2);
    expect(cmp.notes.join(" ")).toMatch(/Variant "broken": a plot never left its first step in 600 cycles \(2 seeds\)/);
    expect(cmp.notes.join(" ")).not.toMatch(/Run long enough for/);
    expect(((await cli("flows make f.json --step-policy 1:grow:nonsense=1", ctx)).json as J).error).toMatch(/unknown policy "nonsense"/);
  });
});

describe("plan and a flow that does not keep itself fed", () => {
  it("--every-hours becomes whole cycles, and afterThat warns when the flow uses what it does not grow", async () => {
    // One Magic Jellybean target with three placed Duskbloom that decay and are never regrown.
    const file = JSON.stringify({ kind: "skyshards-greenhouse-flows", version: 1, plots: [{ id: 1, flow: { loop: false, startIndex: 0, steps: [{ id: "a", layout: { code: JELLY }, exits: [] }] } }] });
    const ctx = testCtx({ files: { "f.json": file } });
    const out = (await cli("plan f.json --every-hours 7 --seeds 1", ctx)).json as J;
    expect(out.setup.everyHours).toMatch(/^asked for every 7 h; a cycle of the builder's plots is [\d.]+ h, so every \d+ cycles?/);
    expect(out.setup.online).toMatch(/^every (\d+ cycles|cycle)$/);
    expect(Object.keys(out.afterThat.flowKeepsUsingPerDay)).toEqual(["duskbloom"]);
    expect(out.afterThat.startingItemsLastDays).toBeGreaterThan(0);
    expect(`${out.afterThat.warning ?? ""}${out.afterThat.note ?? ""}`).toMatch(/Duskbloom a day more than it grows/);
    expect(((await cli("plan f.json --every 2 --every-hours 7", ctx)).json as J).error).toMatch(/--every or --every-hours, not both/);
    // Items only: nothing to say about a flow.
    expect(((await cli(["plan", "--items", "dustgrain=3", "--seeds", "1"])).json as J).afterThat).toBeUndefined();
  }, 60_000);
});

describe("a collection measure and base crops left standing", () => {
  const wheatField = encodeDesign(
    [
      { cropId: "wheat", position: [0, 0] },
      { cropId: "wheat", position: [0, 1] },
    ],
    []
  );

  it("sweep, compare and rank say the planted crop is not harvested by default, and say nothing once it is", async () => {
    const plain = (await cli(["sweep", wheatField, "--by", "collection", "--crop", "wheat", "--seeds", "1", "--cycles", "300", "--every", "1"])).json as J;
    expect(plain.frequencies[0].median).toBe(0);
    expect(plain.notes.join(" ")).toMatch(/The layouts plant Wheat, and base crops are left standing by default/);
    const harvested = (await cli(["sweep", wheatField, "--by", "collection", "--crop", "wheat", "--seeds", "1", "--cycles", "300", "--every", "1", "--policy", "baseCropUpkeep=harvestWhenGrown"])).json as J;
    expect(harvested.frequencies[0].median).toBeGreaterThan(0);
    expect((harvested.notes ?? []).join(" ")).not.toMatch(/left standing by default/);
    // Coins, or a crop the layout does not plant: no note.
    expect((((await cli(["sweep", wheatField, "--seeds", "1", "--cycles", "300", "--every", "1"])).json as J).notes ?? []).join(" ")).not.toMatch(/left standing/);
    expect((((await cli(["sweep", wheatField, "--by", "collection", "--crop", "carrot", "--seeds", "1", "--cycles", "300", "--every", "1"])).json as J).notes ?? []).join(" ")).not.toMatch(/left standing/);
    const ranked = (await cli(["rank", "--only", "dustgrain", "--by", "collection", "--crop", "wheat", "--seeds", "1", "--cycles", "300"])).json as J;
    expect(ranked.notes.join(" ")).toMatch(/The layouts plant Wheat/);
  });
});

describe("rank --out and upkeep on three plots", () => {
  it("the file holds every row with the setup and notes; upkeep gives the 3-plot coins both ways", async () => {
    const ctx = testCtx();
    const printed = (await cli(["rank", "--only", "gloomgourd,dustgrain,scourroot", "--seeds", "1", "--cycles", "300", "--top", "1", "--out", "r.json"], ctx)).json as J;
    const saved = JSON.parse(ctx.readText(ctx.resolve("r.json"))) as J;
    expect(printed.rows).toHaveLength(1);
    expect(saved.rows).toHaveLength(3);
    expect(saved.setup).toEqual(printed.setup);
    expect(saved.notes).toEqual(printed.notes);
    expect(saved.moreRows).toBeUndefined();

    const up = (await cli(["upkeep", "--mutation", "magic_jellybean", "--seeds", "1", "--cycles", "400"])).json as J;
    expect(up.plotsPerRun).toBe(3);
    expect(up.onThreePlots.coinsPerDay).toBe(up.coinsPerChainPlotDay);
    expect(up.onThreePlots.coinsPerDayIfHandedTheInputs).toBe(up.main.coinsPerDay);
  }, 60_000);
});

describe("leaderboard test --rank and a copy of a live flow", () => {
  it("says when a live flow has the same plots", async () => {
    const list = fixture("flows-list-ironman.json") as { entries: J[] };
    const live = list.entries.find((e) => e.summary?.plots?.length === 1 && e.summary.plots[0].steps === 1 && e.summary.plots[0].thumb);
    if (!live) return; // the fixture has no one-plot static flow to copy
    const file = JSON.stringify({ kind: "skyshards-greenhouse-flows", version: 1, plots: [{ id: 1, flow: { loop: false, startIndex: 0, steps: [{ id: "a", layout: { code: live.summary.plots[0].thumb }, exits: [] }] } }] });
    const base = "https://api.skyshards.com/flows?board=ironman&tier=max&every=1";
    const ctx = testCtx({ files: { "f.json": file }, fetch: { [base]: list, [`${base}&kit=1`]: list } });
    const out = (await cli("leaderboard test f.json --seeds 1 --boards ironman --rank", ctx)).json as J;
    expect(out.sameAsLiveFlow).toContain(`(${live.id})`);
    // A flow of its own shape is not flagged.
    const own = JSON.stringify({ kind: "skyshards-greenhouse-flows", version: 1, plots: [{ id: 1, flow: { loop: false, startIndex: 0, steps: [{ id: "a", layout: { code: GLOOM }, exits: [] }] } }] });
    const ctx2 = testCtx({ files: { "g.json": own }, fetch: { [base]: list, [`${base}&kit=1`]: list } });
    expect(((await cli("leaderboard test g.json --seeds 1 --boards ironman --rank", ctx2)).json as J).sameAsLiveFlow).toBeUndefined();
  });
});
describe("after the sixth round", () => {
  it("a stats file with only some stats says which ones stayed at the maximum", async () => {
    const ctx = testCtx({ files: { "part.json": JSON.stringify({ cropGrowth: 60, farmingFortune: 500 }), "full.json": JSON.stringify({ playerStats: { ...DEFAULT_PLAYER_STATS, cropGrowth: 60 } }) } });
    const part = (await cli(["run", GLOOM, "--stats", "part.json", "--cycles", "300"], ctx)).json as J;
    expect(part.setup.statsNotInTheFile).toMatch(/miningFortune 2000/);
    expect(part.setup.statsNotInTheFile).toMatch(/mutationSerendipity 10/);
    expect(part.setup.statsNotInTheFile).not.toMatch(/cropGrowth|farmingFortune|farmingWisdom/);
    // A stat given with --stat is not listed; a complete file says nothing.
    const withStat = (await cli(["run", GLOOM, "--stats", "part.json", "--stat", "miningFortune=0", "--cycles", "300"], ctx)).json as J;
    expect(withStat.setup.statsNotInTheFile).not.toMatch(/miningFortune/);
    expect(((await cli(["run", GLOOM, "--stats", "full.json", "--cycles", "300"], ctx)).json as J).setup.statsNotInTheFile).toBeUndefined();
    expect(((await cli(["run", GLOOM, "--cycles", "300"], ctx)).json as J).setup.statsNotInTheFile).toBeUndefined();
  });

  it("a Chloronite flow below maximum Mining Fortune says what a harvest gives, and plan says why none was made", async () => {
    const chl = CATALOG_LAYOUTS.chloronite;
    const low = (await cli(["run", chl, "--stock", "plenty", "--stat", "miningFortune=500", "--cycles", "400"])).json as J;
    expect(low.notes.join(" ")).toMatch(/Mining Fortune is 500: a Chloronite harvest gives 2 items on average/);
    expect((((await cli(["run", chl, "--stock", "plenty", "--cycles", "400"])).json as J).notes ?? []).join(" ")).not.toMatch(/Mining Fortune is/);
    expect((((await cli(["run", GLOOM, "--stat", "miningFortune=0", "--cycles", "300"])).json as J).notes ?? []).join(" ")).not.toMatch(/Mining Fortune is/);
    const plan = (await cli(["plan", "--items", "chloronite=4", "--stat", "miningFortune=0", "--seeds", "1", "--limit", "300"])).json as J;
    expect(plan.notOwned).toBeDefined();
    expect(plan.hint).toMatch(/No Chloronite was made at all: Mining Fortune is 0/);
  }, 60_000);

  it("a finite stock that runs out part-way is dated, and missedPerDay is always there with seedsShortOfStock", async () => {
    // The catalog's 16-spot Jellybean layout re-places a Duskbloom every few days: 6 in stock last a few weeks.
    const jelly = CATALOG_LAYOUTS.magic_jellybean;
    const out = (await cli(["sweep", jelly, "--stock", "duskbloom=6", "--seeds", "2", "--cycles", "2000", "--every", "1"])).json as J;
    const rowAt = out.frequencies[0];
    expect(rowAt.seedsShortOfStock).toBe(2);
    expect(rowAt.missedPerDay).toBeDefined();
    expect(rowAt.firstShortOf.item).toBe("duskbloom");
    expect(rowAt.firstShortOf.cycle).toBeGreaterThanOrEqual(20);
    expect(out.notes.join(" ")).toMatch(/had what it needed until about cycle \d+ \(day [\d.]+\), when the stock of Duskbloom ran out/);
    const plenty = (await cli(["sweep", jelly, "--stock", "plenty", "--seeds", "2", "--cycles", "600", "--every", "1"])).json as J;
    expect(plenty.frequencies[0].firstShortOf).toBeUndefined();
    expect((plenty.notes ?? []).join(" ")).not.toMatch(/ran out/);
  });

  it("--plots N runs a file that already has N plots as it is, beside a layout copied onto N", async () => {
    const three = JSON.stringify({ kind: "skyshards-greenhouse-flows", version: 1, plots: [1, 2, 3].map((id) => ({ id, flow: { loop: false, startIndex: 0, steps: [{ id: "a", layout: { code: GLOOM }, exits: [] }] } })) });
    const ctx = testCtx({ files: { "three.json": three } });
    const cmp = (await cli(["compare", `layout=${GLOOM}`, "file=three.json", "--plots", "3", "--seeds", "2", "--cycles", "300"], ctx)).json as J;
    expect(cmp.error).toBeUndefined();
    // The same layout on the same three plots, the same seeds: the same number.
    expect(cmp.frequencies[0].variants[1].median).toBe(cmp.frequencies[0].variants[0].median);
    const bad = (await cli(["run", "three.json", "--plots", "2", "--cycles", "300"], ctx)).json as J;
    expect(bad.error).toMatch(/--plots 2 copies a one-plot flows file onto 2 plots; three.json has 3 plots already/);
    expect(bad.hint).toMatch(/--plots 3/);
  });

  it("a measure other than coins comes with the coins, in sweep, compare and rank", async () => {
    const sweep = (await cli(["sweep", GLOOM, "--by", "xp", "--seeds", "1", "--cycles", "300", "--every", "1"])).json as J;
    const coins = (await cli(["sweep", GLOOM, "--seeds", "1", "--cycles", "300", "--every", "1"])).json as J;
    expect(sweep.frequencies[0].coinsPerDay).toBe(coins.frequencies[0].median);
    expect(coins.frequencies[0].coinsPerDay).toBeUndefined();
    const rank = (await cli(["rank", "--only", "gloomgourd", "--by", "sowdust", "--seeds", "1", "--cycles", "300"])).json as J;
    expect(rank.rows[0].coinsPerDay).toBeGreaterThan(0);
    expect(rank.notes.join(" ")).toMatch(/These are the catalog's layouts only/);
    expect(rank.notes.join(" ")).toMatch(/leaderboard list --board ironman --kit --by sowdust/);
  });

  it("docs has a measures topic that --find reaches, layout show names a catalog layout, plan takes a layout", async () => {
    const found = (await cli(["docs", "--find", "sowdust"])).json as J;
    expect(found.matchesByTopic.measures.join(" ")).toMatch(/Only Farming Fortune scales it/);
    expect(((await cli(["docs", "measures"])).json as J).measures.xp).toMatch(/1600 x the kind's loot multiplier/);
    const cat = CATALOG_LAYOUTS.duskbloom;
    expect(((await cli(["layout", "show", cat])).json as J).catalog).toMatch(/catalog's layout for Duskbloom/);
    const turned = ((await cli(["layout", "edit", cat, "--rotate", "cw"])).json as J).code;
    expect(((await cli(["layout", "show", turned])).json as J).catalog).toMatch(/Duskbloom/);
    expect(((await cli(["layout", "show", JELLY])).json as J).catalog).toBeUndefined();
    const plan = (await cli(["plan", JELLY, "--plots", "2", "--seeds", "1"])).json as J;
    expect(plan.startingItems.duskbloom).toBeGreaterThanOrEqual(6);
  }, 60_000);

  it("upkeep says when no plot can stay on the main item", async () => {
    const out = (await cli(["upkeep", "--mutation", "devourer", "--seeds", "1", "--cycles", "400"])).json as J;
    expect(out.onThreePlots.mainPlotsThatCanBeDedicated).toBe(0);
    expect(out.notes.join(" ")).toMatch(/No plot can stay on Devourer/);
    expect(out.notes.join(" ")).toMatch(/Dead Plants: a 3-plot greenhouse split this way uses about/);
  }, 120_000);
});
describe("after the seventh round", () => {
  it("--every-hours between two whole numbers of cycles runs both, and a single run says which it took", async () => {
    const perCycle = ((await cli(["run", GLOOM, "--cycles", "200"])).json as J).hoursPerCycle as number;
    const hours = Number((4.5 * perCycle).toFixed(3)); // half-way between 4 and 5 cycles
    const sweep = (await cli(["sweep", GLOOM, "--every-hours", String(hours), "--seeds", "1", "--cycles", "300"])).json as J;
    expect(sweep.frequencies.map((f: J) => f.every)).toEqual([4, 5]);
    expect(sweep.notes[0]).toMatch(/falls between two whole numbers of cycles .* so both were run: every 4 .* and every 5/);
    // Each row is the plain every-N run.
    const four = (await cli(["sweep", GLOOM, "--every", "4", "--seeds", "1", "--cycles", "300"])).json as J;
    expect(sweep.frequencies[0].median).toBe(four.frequencies[0].median);
    // Hours on a whole number of cycles: one frequency.
    const exact = (await cli(["sweep", GLOOM, "--every-hours", String(Number((3 * perCycle).toFixed(3))), "--seeds", "1", "--cycles", "300"])).json as J;
    expect(exact.frequencies.map((f: J) => f.every)).toEqual([3]);
    const run = (await cli(["run", GLOOM, "--every-hours", String(hours), "--cycles", "300"])).json as J;
    expect(run.setup.everyHours).toMatch(/lies between every 4 .* and every 5 .*a single "run" only the nearer one/);
  });

  it("--online-at gives one login per visit; --online with ranges shorter than a cycle says logins are missed", async () => {
    const at = (await cli(["run", GLOOM, "--online-at", "7,18,23", "--cycles", "2000"])).json as J;
    const perDayAt = at.effort.logins / at.days;
    expect(perDayAt).toBeGreaterThan(2.9);
    expect(perDayAt).toBeLessThan(3.1);
    expect(at.setup.onlineAt).toMatch(/looks in at 07:00, 18:00, 23:00/);
    const short = (await cli(["run", GLOOM, "--online", "7-8,18-19,23-24", "--cycles", "2000"])).json as J;
    expect(short.effort.logins).toBeLessThan(at.effort.logins * 0.8);
    expect(short.setup.onlineNote).toMatch(/shorter than that, so on some days no cycle ends inside/);
    expect(short.setup.onlineNote).toMatch(/--online-at 7,18,23/);
    // Ranges at least a cycle long: nothing to say.
    expect(((await cli(["run", GLOOM, "--online", "7-9,18-23", "--cycles", "300"])).json as J).setup.onlineNote).toBeUndefined();
    expect(((await cli(["run", GLOOM, "--online-at", "7", "--every", "2"])).json as J).error).toMatch(/one of --every, --every-hours and --online/);
    expect(((await cli(["run", GLOOM, "--online-at", "25"])).json as J).error).toMatch(/times of day from 0 to 24/);
    const sweep = (await cli(["sweep", GLOOM, "--online-at", "7,18,23", "--seeds", "1", "--cycles", "600"])).json as J;
    expect(sweep.frequencies).toHaveLength(1);
    expect(sweep.frequencies[0].hoursBetweenLogins).toBeCloseTo(8, 0);
  });

  it("a normal-profile run says what the player must have in hand, which a build cost alone understates", async () => {
    // Step 1 is cheap; step 2 places Jellybeans around a target, bought before anything sells.
    const two = JSON.stringify({
      kind: "skyshards-greenhouse-flows",
      version: 1,
      plots: [{ id: 1, flow: { loop: true, startIndex: 0, steps: [{ id: "a", layout: { code: GLOOM }, exits: [{ when: [{ kind: "cycles", n: 3 }] }] }, { id: "b", layout: { code: JELLY }, exits: [{ when: [{ kind: "cycles", n: 3 }] }] }] } }],
    });
    const ctx = testCtx({ files: { "p.json": JSON.stringify(BAZAAR), "two.json": two } });
    const out = (await cli("run two.json --profile normal --prices p.json --cycles 400", ctx)).json as J;
    expect(out.money.cash.neededToStart).toBeGreaterThan(out.money.buildCostOnce);
    expect(out.money.cash.what).toMatch(/Items still held count for nothing/);
    // A static layout: the deepest point is the build itself.
    const one = (await cli(["run", JELLY, "--profile", "normal", "--prices", "p.json", "--cycles", "400"], ctx)).json as J;
    expect(one.money.cash.neededToStart).toBeGreaterThanOrEqual(one.money.buildCostOnce);
    // Ironman has no cash block.
    expect(((await cli(["run", JELLY, "--cycles", "300"], ctx)).json as J).money.cash).toBeUndefined();
  });

  it("smaller things: an items-only stats file, a mutation id for a layout, a borderline verdict, help in docs --find", async () => {
    const ctx = testCtx({ files: { "items.json": JSON.stringify({ items: { duskbloom: 40 } }), "bad.json": JSON.stringify({ nothing: 1 }) } });
    const owned = (await cli(["run", JELLY, "--stats", "items.json", "--stock", "owned", "--cycles", "300"], ctx)).json as J;
    expect(owned.error).toBeUndefined();
    expect(owned.setup.stock).toEqual({ duskbloom: 40 });
    expect(owned.setup.stats).toBe("max (the site's defaults)");
    expect(((await cli(["run", JELLY, "--stats", "bad.json"], ctx)).json as J).hint).toMatch(/"items": \{ "duskbloom": 300/);
    // A catalog mutation id stands for its catalog layout; one without a catalog layout says what to do.
    const id = (await cli(["sweep", "glasscorn", "--seeds", "1", "--cycles", "200", "--every", "1"])).json as J;
    expect(id.error).toBeUndefined();
    expect(id.frequencies[0].every).toBe(1);
    const sameAsCode = (await cli(["sweep", CATALOG_LAYOUTS.glasscorn, "--seeds", "1", "--cycles", "200", "--every", "1"])).json as J;
    expect(id.frequencies[0].median).toBe(sameAsCode.frequencies[0].median);
    expect(((await cli(["run", "catalog:chorus_fruit", "--plots", "3", "--cycles", "100"])).json as J).plots).toHaveLength(3);
    // Blastberry's catalog entry is a flows file, not a layout.
    const none = (await cli(["run", "blastberry"])).json as J;
    expect(none.error).toBe(`"blastberry" is a mutation, not a layout.`);
    expect(none.hint).toMatch(/data layouts --save blastberry=blastberry.flows.json/);
    const found = (await cli(["docs", "--find", "buildCostOnce"])).json as J;
    expect(Object.keys(found.inCommandHelp).join(" ")).toMatch(/help run/);
    // The same layout against itself is an exact tie, never borderline.
    const same = (await cli(["compare", GLOOM, GLOOM, "--seeds", "3", "--cycles", "300"])).json as J;
    expect(same.frequencies[0].differences[0].borderline).toBeUndefined();
  });

  it("a stock that does not cover the flow from the start, or plenty that misses an item, gets its own note", async () => {
    const jelly = CATALOG_LAYOUTS.magic_jellybean;
    const early = (await cli(["sweep", JELLY, "--stock", "none", "--seeds", "2", "--cycles", "600", "--every", "1"])).json as J;
    if (early.frequencies[0].firstShortOf && early.frequencies[0].firstShortOf.cycle < 20) expect(early.notes.join(" ")).toMatch(/almost from the start/);
    const dated = (await cli(["sweep", jelly, "--stock", "duskbloom=6", "--seeds", "2", "--cycles", "2000", "--every", "1"])).json as J;
    expect(dated.notes.join(" ")).toMatch(/had what it needed until about cycle/);
  });
});
describe("after the eighth round", () => {
  it("sweep and compare on the normal profile carry the cash needed to start, the same figure a run gives", async () => {
    const ctx = testCtx({ files: { "p.json": JSON.stringify(BAZAAR) } });
    const run = (await cli(["run", JELLY, "--profile", "normal", "--prices", "p.json", "--cycles", "400"], ctx)).json as J;
    const cmp = (await cli(["compare", `a=${JELLY}`, `b=${GLOOM}`, "--profile", "normal", "--prices", "p.json", "--seeds", "1", "--cycles", "400"], ctx)).json as J;
    const rowA = cmp.frequencies[0].variants[0];
    expect(rowA.cashNeededToStart).toBe(run.money.cash.neededToStart);
    if (run.money.cash.backAboveZeroOnDay !== undefined) expect(rowA.backAboveZeroOnDay).toBe(run.money.cash.backAboveZeroOnDay);
    const sweep = (await cli(["sweep", JELLY, "--profile", "normal", "--prices", "p.json", "--seeds", "1", "--cycles", "400", "--every", "1"], ctx)).json as J;
    expect(sweep.frequencies[0].cashNeededToStart).toBe(run.money.cash.neededToStart);
    // Ironman rows have no cash figures.
    expect(((await cli(["sweep", JELLY, "--seeds", "1", "--cycles", "300", "--every", "1"], ctx)).json as J).frequencies[0].cashNeededToStart).toBeUndefined();
  });

  it("a run at 97% uptime or more gets no uptime note", async () => {
    const out = (await cli(["run", GLOOM, "--cycles", "600"])).json as J;
    if (out.uptime.percent >= 97) expect((out.notes ?? []).join(" ")).not.toMatch(/Uptime was/);
  });
});
describe("after the eighth round: prices, drifting logins, mixed settings", () => {
  it("--price sets or scales one item's price; a thin order book shows the instant-sell figure", async () => {
    // A book with a wide gap for Gloomgourd, which this plot makes and sells.
    const thin = { kind: "skyshards-bazaar-snapshot", lastUpdated: 1, quotes: { gloomgourd: { lowestSellOffer: 400000, highestBuyOrder: 40000 } } };
    const ctx = testCtx({ files: { "thin.json": JSON.stringify(thin) } });
    const base = (await cli(["run", GLOOM, "--profile", "normal", "--prices", "thin.json", "--cycles", "400"], ctx)).json as J;
    const instant = (await cli(["run", GLOOM, "--profile", "normal", "--prices", "thin.json", "--sell", "instant", "--cycles", "400"], ctx)).json as J;
    expect(base.money.coinsPerDayIfInstantSell).toBe(instant.money.coinsPerDay);
    expect(base.notes.join(" ")).toMatch(/assumes every sale fills at the sell-offer price.*Most of the gap is Gloomgourd/);
    // Selling instantly already: nothing to add.
    expect(instant.money.coinsPerDayIfInstantSell).toBeUndefined();
    // A scaled price moves the coins by what the item sells for.
    const cut = (await cli(["run", GLOOM, "--profile", "normal", "--prices", "thin.json", "--price", "gloomgourd=x0.5", "--cycles", "400"], ctx)).json as J;
    expect(cut.money.revenuePerDay.mutationItems).toBeCloseTo(base.money.revenuePerDay.mutationItems / 2, -2);
    expect(cut.money.prices.whatIf).toEqual({ gloomgourd: "today's price x 0.5" });
    // A fixed price is both sides of the book, so the gap goes.
    const fixed = (await cli(["run", GLOOM, "--profile", "normal", "--prices", "thin.json", "--price", "gloomgourd=100000", "--cycles", "400"], ctx)).json as J;
    expect(fixed.money.coinsPerDayIfInstantSell).toBeUndefined();
    expect(((await cli(["run", GLOOM, "--profile", "normal", "--prices", "thin.json", "--price", "gloomgourd=cheap"], ctx)).json as J).error).toMatch(/give coins .* or a factor/);
    expect(((await cli(["run", GLOOM, "--price", "gloomgourd=5"], ctx)).json as J).error).toMatch(/only applies on the normal profile/);
    const cmp = (await cli(["compare", GLOOM, GLOOM, "--profile", "normal", "--prices", "thin.json", "--seeds", "2", "--cycles", "400"], ctx)).json as J;
    expect(cmp.frequencies[0].variants[0].coinsPerDayIfInstantSell).toBeGreaterThan(0);
  });

  it("--give-or-take runs every whole number of cycles in the range, and rank orders by the worst", async () => {
    const perCycle = ((await cli(["run", GLOOM, "--cycles", "200"])).json as J).hoursPerCycle as number;
    const hours = Number((3 * perCycle).toFixed(3));
    const sweep = (await cli(["sweep", GLOOM, "--every-hours", String(hours), "--give-or-take", String(Number(perCycle.toFixed(3))), "--seeds", "1", "--cycles", "300"])).json as J;
    expect(sweep.frequencies.map((f: J) => f.every)).toEqual([2, 3, 4]);
    expect(sweep.notes[0]).toMatch(/--give-or-take .*judge a pick by its worst row/);
    const rank = (await cli(["rank", "--only", "gloomgourd,dustgrain", "--every-hours", String(hours), "--give-or-take", String(Number(perCycle.toFixed(3))), "--seeds", "1", "--cycles", "300", "--plots", "1"])).json as J;
    for (const r of rank.rows as J[]) expect(r.worstPerDay).toBe(Math.min(...(Object.values(r.perDayAtEvery) as number[])));
    expect(rank.rows[0].worstPerDay).toBeGreaterThanOrEqual(rank.rows[1].worstPerDay);
    expect(((await cli(["sweep", GLOOM, "--every-hours", "5", "--give-or-take", "9"])).json as J).error).toMatch(/--give-or-take must be/);
  });

  it("compare says when its variants run under different stats, and not when they share them", async () => {
    const withStats = JSON.stringify({
      kind: "skyshards-greenhouse-flows",
      version: 2,
      plots: [{ id: 1, flow: { loop: false, startIndex: 0, steps: [{ id: "a", layout: { code: GLOOM }, exits: [] }] } }],
      settings: { playerStats: { cropGrowth: 100 } },
    });
    const ctx = testCtx({ files: { "slow.json": withStats } });
    const mixed = (await cli(["compare", "file=slow.json", `layout=${GLOOM}`, "--seeds", "2", "--cycles", "300"], ctx)).json as J;
    expect(mixed.notes.join(" ")).toMatch(/The variants do not run under the same stats/);
    const same = (await cli(["compare", "file=slow.json", `layout=${GLOOM}`, "--stat", "cropGrowth=100", "--seeds", "2", "--cycles", "300"], ctx)).json as J;
    expect((same.notes ?? []).join(" ")).not.toMatch(/do not run under the same/);
    expect(same.frequencies[0].variants[1].median).toBe(same.frequencies[0].variants[0].median);
  });

  it("a first step that waits for stock to run low is expected to stay put under --stock plenty", async () => {
    const file = JSON.stringify({
      kind: "skyshards-greenhouse-flows",
      version: 1,
      plots: [{ id: 1, flow: { loop: true, startIndex: 0, steps: [{ id: "main", label: "Main", layout: { code: JELLY }, exits: [{ when: [{ kind: "layoutShort" }] }] }, { id: "grow", label: "Regrow", layout: { code: GLOOM }, exits: [{ when: [{ kind: "cycles", n: 5 }] }] }] } }],
    });
    const ctx = testCtx({ files: { "f.json": file } });
    const out = (await cli("run f.json --stock plenty --cycles 600", ctx)).json as J;
    expect(out.notes.join(" ")).toMatch(/never left its first step \("Main"\).*That is expected with --stock plenty/);
  });
});
describe("after the ninth round", () => {
  it("away: an absence as long as the routine's own gap loses nothing, a long one loses coins, and the routine figure is the run's", async () => {
    const perCycle = ((await cli(["run", JELLY, "--stock", "plenty", "--cycles", "200"])).json as J).hoursPerCycle as number;
    const same = (await cli(["away", JELLY, "--stock", "plenty", "--every", "3", "--hours", String(Number((3 * perCycle).toFixed(3))), "--seeds", "2", "--warmup", "300", "--recover", "60"])).json as J;
    expect(same.absence.cycles).toBe(3);
    expect(same.lost).toBe(0);
    expect(same.earnedOverWindow.withAbsence).toBe(same.earnedOverWindow.ifNeverAway);
    // The catalog's 16-spot layout: with nobody watering for four days its Jellybeans dry out and start again.
    const jelly = CATALOG_LAYOUTS.magic_jellybean;
    const long = (await cli(["away", jelly, "--stock", "plenty", "--every", "3", "--hours", "96", "--seeds", "3", "--warmup", "300", "--recover", "60"])).json as J;
    expect(long.absence.cycles).toBeGreaterThan(30);
    expect(long.plantsLostBeyondTheRoutine.driedOut.magic_jellybean).toBeGreaterThan(0);
    expect(long.lost).toBeGreaterThan(0);
    expect(long.lostAsDaysOfRoutine).toBeGreaterThan(0);
    expect(long.earnedOverWindow.withAbsence).toBeLessThan(long.earnedOverWindow.ifNeverAway);
    expect(long.routine.online).toBe("every 3 cycles");
    expect(((await cli(["away", JELLY])).json as J).error).toMatch(/needs --hours H/);
  });

  it("flows make --keep-plots keeps and renumbers plots", async () => {
    const three = JSON.stringify({
      kind: "skyshards-greenhouse-flows",
      version: 1,
      plots: [GLOOM, JELLY, GLOOM].map((code, i) => ({ id: i + 1, flow: { loop: false, startIndex: 0, steps: [{ id: `p${i + 1}`, layout: { code }, exits: [] }] } })),
    });
    const ctx = testCtx({ files: { "three.json": three } });
    const receipt = (await cli("flows make three.json --keep-plots 2,3 --flows-only --out two.json", ctx)).json as J;
    expect(receipt.changed.join(" ")).toMatch(/kept plots 2, 3 as plots 1, 2/);
    const made = JSON.parse(ctx.readText(ctx.resolve("two.json"))) as J;
    expect(made.plots.map((p: J) => [p.id, p.flow.steps[0].id])).toEqual([[1, "p2"], [2, "p3"]]);
    expect(((await cli("check two.json", ctx)).json as J).ok).toBe(true);
    expect(((await cli("flows make three.json --keep-plots 4", ctx)).json as J).error).toMatch(/the file has no plot 4/);
    expect(((await cli("flows make three.json --keep-plots 1,1", ctx)).json as J).error).toMatch(/without repeats/);
  });

  it("script check flags a property the reference does not have, and leaves the script's own fields alone", async () => {
    const bad = "function onSession() {\n  for (const p of plot.spawns()) {\n    if (p.age > 3) p.harvest();\n  }\n}\n";
    const own = "let seen = { count: 0 };\nfunction onSession() {\n  seen.count += plot.spawns().length;\n  const rec = { plantId: 1 };\n  metric('n', seen.count + rec.plantId + Math.floor(2.5) + config.aloeHarvestStage);\n}\n";
    const ctx = testCtx({ files: { "bad.js": bad, "own.js": own } });
    const a = (await cli("script check bad.js", ctx)).json as J;
    expect(a.ok).toBe(true);
    expect(a.notes.join(" ")).toMatch(/line 3: "\.age" is not in the script reference/);
    const b = (await cli("script check own.js", ctx)).json as J;
    expect((b.notes ?? []).join(" ")).not.toMatch(/not in the script reference/);
  });

  it("a harvest that gives several items says so, and leaderboard list --plots with nothing explains", async () => {
    const zombud = CATALOG_LAYOUTS.zombud;
    const out = (await cli(["run", zombud, "--stock", "plenty", "--cycles", "800"])).json as J;
    expect(out.notes.join(" ")).toMatch(/Zombud: [\d.]+ plants harvested a day gave [\d.]+ items a day, [\d.]+ per harvest \(one Zombud item for every Dead Plant in its ring/);
    expect((((await cli(["run", GLOOM, "--cycles", "300"])).json as J).notes ?? []).join(" ")).not.toMatch(/plants harvested a day gave/);
  });
});
describe("after the tenth round", () => {
  it("two layouts that place the same items in a different order have the same stock, so compare says nothing about stock", async () => {
    // The same two inputs, listed in opposite orders by the two layouts.
    const a = encodeDesign([{ cropId: "shadevine", position: [0, 0] }, { cropId: "dustgrain", position: [0, 1] }], []);
    const b = encodeDesign([{ cropId: "dustgrain", position: [0, 0] }, { cropId: "shadevine", position: [0, 1] }], []);
    const out = (await cli(["compare", `a=${a}`, `b=${b}`, "--stock", "plenty", "--seeds", "2", "--cycles", "300"])).json as J;
    expect((out.notes ?? []).join(" ")).not.toMatch(/different stock/);
    expect(out.variants[1].setupDiffersFromFirst?.stock).toBeUndefined();
  });
});
describe("after the tenth round: time to an amount, paying for the start, items a script places", () => {
  it("run --until stops when the inventory first holds the amount", async () => {
    const out = (await cli(["run", GLOOM, "--until", "gloomgourd=20", "--seed", "4"])).json as J;
    expect(out.reached.item).toBe("gloomgourd");
    expect(out.cycles).toBe(out.reached.cycle);
    expect(out.inventoryNow.gloomgourd).toBeGreaterThanOrEqual(20);
    // One cycle earlier it was not there yet.
    const before = (await cli(["run", GLOOM, "--cycles", String(out.reached.cycle - 1), "--seed", "4"])).json as J;
    expect(before.inventoryNow?.gloomgourd ?? 0).toBeLessThan(20);
    const never = (await cli(["run", GLOOM, "--until", "chorus_fruit=1", "--cycles", "60"])).json as J;
    expect(never.reached.notReached).toMatch(/after 60 cycles the inventory holds 0/);
    expect(((await cli(["run", GLOOM, "--stock", "gloomgourd=50", "--until", "gloomgourd=20"])).json as J).error).toMatch(/already holds 50/);
    expect(((await cli(["run", GLOOM, "--until", "gloomgourd"])).json as J).error).toBeDefined();
  });

  it("--start-from-stock pays for the starting layouts: with nothing in stock the paid cells start empty", async () => {
    const free = (await cli(["run", JELLY, "--cycles", "300"])).json as J;
    const paid = (await cli(["run", JELLY, "--start-from-stock", "--cycles", "300"])).json as J;
    expect(free.notes.join(" ")).toMatch(/Add --start-from-stock/);
    expect((paid.notes ?? []).join(" ")).not.toMatch(/builds the starting layouts for free/);
    expect(paid.setup.startingLayouts).toMatch(/paid from the starting stock/);
    // The Jellybean target needs its three Duskbloom: none placed, none spawned.
    expect(free.perDay.spawned?.magic_jellybean ?? 0).toBeGreaterThan(0);
    expect(paid.perDay.spawned?.magic_jellybean ?? 0).toBe(0);
    // With the items in stock the result is the free build's, minus what the build spent.
    const stocked = (await cli(["run", JELLY, "--start-from-stock", "--stock", "duskbloom=3", "--cycles", "300"])).json as J;
    expect(stocked.perDay.spawned?.magic_jellybean ?? 0).toBeGreaterThan(0);
    expect(((await cli(["run", JELLY, "--start-from-stock", "--rules", "ironman"])).json as J).error).toMatch(/cannot be combined with --rules/);
    expect(((await cli(["run", JELLY, "--start-from-stock", "--profile", "normal", "--prices", "p.json"], testCtx({ files: { "p.json": JSON.stringify(BAZAAR) } }))).json as J).error).toMatch(/is for ironman/);
  });

  it("--stock plenty also stocks an item a script names", async () => {
    const withScript = JSON.stringify({
      kind: "skyshards-greenhouse-flows",
      version: 1,
      plots: [{ id: 1, flow: { loop: false, startIndex: 0, steps: [{ id: "a", layout: { code: GLOOM }, exits: [] }] }, script: { source: "function onSession() {\n  if (plot.isEmpty(9, 9)) plot.place(\"blastberry\", 9, 9);\n}\n" } }],
    });
    const ctx = testCtx({ files: { "s.json": withScript } });
    const out = (await cli("run s.json --stock plenty --cycles 200", ctx)).json as J;
    expect(out.setup.stock).toMatch(/blastberry/);
    const plain = (await cli(["run", GLOOM, "--stock", "plenty", "--cycles", "200"])).json as J;
    expect(JSON.stringify(plain.setup.stock)).not.toMatch(/blastberry/);
  });

  it("rank takes --by made --item, plan starts from --have, flows show always prints the code", async () => {
    const rank = (await cli(["rank", "--only", "gloomgourd,dustgrain", "--by", "made", "--item", "gloomgourd", "--seeds", "1", "--cycles", "300"])).json as J;
    expect(rank.measure).toBe("Gloomgourd made per day");
    expect(rank.rows.map((r: J) => r.mutation)).toEqual(["gloomgourd"]);
    expect(rank.rows[0].coinsPerDay).toBeGreaterThan(0);
    const nothing = (await cli(["plan", "--items", "duskbloom=6", "--seeds", "1"])).json as J;
    const some = (await cli(["plan", "--items", "duskbloom=6", "--seeds", "1", "--have", "duskbloom=4,dustgrain=50,shadevine=50"])).json as J;
    expect(nothing.setup.startsFrom).toBe("an empty inventory");
    expect(some.setup.startsFrom).toMatch(/the player's items/);
    expect(some.owned.afterCycles).toBeLessThanOrEqual(nothing.owned.afterCycles);
    const ctx = testCtx({ files: { "me.json": JSON.stringify({ items: { duskbloom: 4 } }) } });
    expect(((await cli("plan --items duskbloom=6 --seeds 1 --stats me.json", ctx)).json as J).itemsNotUsed).toMatch(/Add --owned/);
    expect(((await cli("plan --items duskbloom=6 --seeds 1 --stats me.json --owned", ctx)).json as J).itemsNotUsed).toBeUndefined();
    const file = JSON.stringify({ kind: "skyshards-greenhouse-flows", version: 1, plots: [{ id: 1, flow: { loop: false, startIndex: 0, steps: [{ id: "a", layout: { code: GLOOM }, exits: [] }] } }] });
    const shown = (await cli("flows show f.json", testCtx({ files: { "f.json": file } }))).json as J;
    expect(shown.plots[0].steps[0].code).toBe(GLOOM);
    expect(shown.plots[0].steps[0].picture).toBeUndefined();
  }, 60_000);
});
describe("after the eleventh round", () => {
  const twoStep = (third: Record<string, unknown>[]) =>
    JSON.stringify({
      kind: "skyshards-greenhouse-flows",
      version: 1,
      plots: [
        {
          id: 1,
          flow: {
            loop: false,
            startIndex: 0,
            steps: [
              { id: "grow", label: "Grow", layout: { code: GLOOM }, exits: [{ when: [{ kind: "inventoryAtLeast", item: "gloomgourd", qty: 30 }] }] },
              { id: "main", label: "Main", layout: { code: JELLY }, exits: third },
            ],
          },
        },
      ],
    });

  it("flows make --drop-exit and --add-exit replace an exit, and flows diff says the result matches a hand-written fix", async () => {
    const broken = twoStep([{ when: [{ kind: "inventoryAtLeast", item: "gloomgourd", qty: 10 }], to: "grow" }]);
    const fixed = twoStep([{ when: [{ kind: "inventoryBelow", item: "gloomgourd", qty: 10 }], to: "grow" }]);
    const ctx = testCtx({ files: { "broken.json": broken, "fixed.json": fixed } });
    const receipt = (await cli(["flows", "make", "broken.json", "--drop-exit", "1:main:1", "--add-exit", "1:main=inventoryBelow,gloomgourd,10,to=grow", "--flows-only", "--out", "made.json"], ctx)).json as J;
    expect(receipt.changed).toEqual(["removed exit 1 of step main on plot 1", 'added an exit to step main on plot 1: when inventory gloomgourd < 10 -> step 1 "Grow"']);
    expect(((await cli("flows diff made.json fixed.json", ctx)).json as J).flows).toMatch(/^the same/);
    const d = (await cli("flows diff broken.json fixed.json", ctx)).json as J;
    expect(d.flows).toBe("different (see plots)");
    expect(d.plots[0].steps).toEqual([{ step: 2, id: "main", exits: { onlyInFirst: ['when inventory gloomgourd >= 10 -> step 1 "Grow"'], onlyInSecond: ['when inventory gloomgourd < 10 -> step 1 "Grow"'] } }]);
    // Several conditions, an entry check, and the refusals.
    await cli(["flows", "make", "broken.json", "--add-exit", "1:grow=cycles,40+fullyGrown,gloomgourd,3,onEntry", "--flows-only", "--out", "two.json"], ctx);
    const added = (JSON.parse(ctx.readText(ctx.resolve("two.json"))) as J).plots[0].flow.steps[0].exits[1];
    expect(added).toEqual({ when: [{ kind: "cycles", n: 40 }, { kind: "fullyGrown", mutationId: "gloomgourd", count: 3 }], checkOnEntry: true });
    expect(((await cli(["flows", "make", "broken.json", "--add-exit", "1:grow=nonsense,3"], ctx)).json as J).error).toMatch(/unknown condition "nonsense"/);
    expect(((await cli(["flows", "make", "broken.json", "--add-exit", "1:grow=cycles"], ctx)).json as J).error).toMatch(/"cycles" takes n/);
    expect(((await cli(["flows", "make", "broken.json", "--add-exit", "1:main=cycles,5"], ctx)).json as J).error).toMatch(/does not loop, so say where the exit goes/);
    expect(((await cli(["flows", "make", "broken.json", "--drop-exit", "1:main:4"], ctx)).json as J).error).toMatch(/has 1 exit/);
  });

  it("flows diff compares policies as they take effect, wherever they are written, and reports layouts and scripts", async () => {
    const one = (extra: Record<string, unknown>, code = GLOOM) => JSON.stringify({ kind: "skyshards-greenhouse-flows", version: 2, plots: [{ id: 1, flow: { loop: false, startIndex: 0, steps: [{ id: "a", layout: { code }, exits: [] }] }, ...((extra.plot as object) ?? {}) }], ...((extra.file as object) ?? {}) });
    const ctx = testCtx({
      files: {
        "inSettings.json": one({ file: { settings: { policies: { placedUpkeep: "replaceBeforeDecay" } } } }),
        "onPlot.json": one({ plot: { policies: { placedUpkeep: "replaceBeforeDecay" } } }),
        "plain.json": one({}),
        "other.json": one({ plot: { script: { source: "function onTick() {}\n" } } }, JELLY),
      },
    });
    expect(((await cli("flows diff inSettings.json onPlot.json", ctx)).json as J).flows).toMatch(/^the same/);
    const pol = (await cli("flows diff onPlot.json plain.json", ctx)).json as J;
    expect(pol.plots[0].steps[0].policies).toEqual({ placedUpkeep: { first: "replaceBeforeDecay", second: "leaveUntilDecay" } });
    const lay = (await cli("flows diff plain.json other.json", ctx)).json as J;
    expect(lay.plots[0].script).toBe("only the second has one");
    expect(lay.plots[0].steps[0].layout.first).toContain(GLOOM);
    expect(lay.plots[0].steps[0].layout.second).toContain(JELLY);
    expect(((await cli("flows diff plain.json", ctx)).json as J).error).toMatch(/takes two flows files/);
  });

  it("run --until with several items stops when all are held, whatever order they are given in", async () => {
    const a = (await cli(["run", GLOOM, "--until", "gloomgourd=30,pumpkin=1"])).json as J;
    const b = (await cli(["run", GLOOM, "--until", "pumpkin=1", "--until", "gloomgourd=30"])).json as J;
    expect(a.reached.all.cycle).toBe(b.reached.all.cycle);
    expect(a.reached.each.map((e: J) => e.item).sort()).toEqual(["gloomgourd", "pumpkin"]);
    expect(a.inventoryNow.gloomgourd).toBeGreaterThanOrEqual(30);
    const single = (await cli(["run", GLOOM, "--until", "gloomgourd=30"])).json as J;
    expect(single.reached.cycle).toBeLessThanOrEqual(a.reached.all.cycle);
    const never = (await cli(["run", GLOOM, "--until", "gloomgourd=5,chorus_fruit=1", "--cycles", "80"])).json as J;
    expect(never.reached.all).toBe("not within 80 cycles");
    expect(never.reached.each.find((e: J) => e.item === "gloomgourd").cycle).toBeGreaterThan(0);
  });

  it("compare under --every-hours does not claim it compared at every 1", async () => {
    const withSchedule = JSON.stringify({ kind: "skyshards-greenhouse-flows", version: 2, plots: [{ id: 1, flow: { loop: false, startIndex: 0, steps: [{ id: "a", layout: { code: GLOOM }, exits: [] }] } }], settings: { activity: { kind: "everyN", n: 3, offset: 0 } } });
    const ctx = testCtx({ files: { "s.json": withSchedule } });
    const hours = (await cli(["compare", "a=s.json", `b=${GLOOM}`, "--every-hours", "5", "--seeds", "2", "--cycles", "300"], ctx)).json as J;
    expect(hours.notes.join(" ")).not.toMatch(/Compared at every 1 cycle/);
    const plain = (await cli(["compare", "a=s.json", `b=${GLOOM}`, "--seeds", "2", "--cycles", "300"], ctx)).json as J;
    expect(plain.notes.join(" ")).toMatch(/Compared at every 1 cycle/);
  });
});
describe("a growth chore switched off", () => {
  it("check and run say that the mutation will never finish growing", async () => {
    const th = CATALOG_LAYOUTS.thunderling;
    const off = (await cli(["check", th, "--policy", "gate.dischargeThunderling=false"])).json as J;
    expect(off.warnings.join(" ")).toMatch(/The policy gate\.dischargeThunderling is off where Thunderling is a target \(plot 1\)/);
    expect((((await cli(["check", th])).json as J).warnings ?? []).join(" ")).not.toMatch(/gate\./);
    // A gate that has nothing to do with the layout's targets is not mentioned.
    expect((((await cli(["check", th, "--policy", "gate.wakeSnoozling=false"])).json as J).warnings ?? []).join(" ")).not.toMatch(/gate\.wakeSnoozling is off/);
    const run = (await cli(["run", th, "--stock", "plenty", "--policy", "gate.dischargeThunderling=false", "--cycles", "600"])).json as J;
    expect(run.notes.join(" ")).toMatch(/never finishes growing and is never harvested/);
    expect(run.perDay.harvested?.thunderling ?? 0).toBe(0);
  });
});
describe("downtime from inputs that decay between logins", () => {
  it("a run suggests replaceBeforeDecay when that is the cause, and not when the policy is on or nothing decays", async () => {
    const chorus = CATALOG_LAYOUTS.chorus_fruit;
    const base = (await cli(["run", chorus, "--plots", "3", "--stock", "plenty", "--every", "4"])).json as J;
    expect(base.uptime.downtimeCellCycles.missingRequirements).toBeGreaterThan(0);
    expect(base.lossesInTotal.decayed.chloronite).toBeGreaterThan(0);
    expect(base.notes.join(" ")).toMatch(/placed Chloronite decayed between logins .* placedUpkeep=replaceBeforeDecay re-places an input/);
    const on = (await cli(["run", chorus, "--plots", "3", "--stock", "plenty", "--every", "4", "--policy", "placedUpkeep=replaceBeforeDecay"])).json as J;
    expect((on.notes ?? []).join(" ")).not.toMatch(/re-places an input at the last login/);
    expect(on.uptime.percent).toBeGreaterThan(base.uptime.percent);
    expect((((await cli(["run", GLOOM, "--every", "4", "--cycles", "600"])).json as J).notes ?? []).join(" ")).not.toMatch(/re-places an input at the last login/);
  });
});
describe("All-in Aloe's auto harvest stage", () => {
  it("a run names the stage, and fixing that stage gives the same run", async () => {
    const aloe = CATALOG_LAYOUTS.all_in_aloe;
    for (const every of ["1", "6"]) {
      const auto = (await cli(["run", aloe, "--stock", "plenty", "--every", every, "--cycles", "1000"])).json as J;
      const m = /All-in Aloe is harvested at about stage (\d+) here/.exec(auto.notes.join(" "));
      expect(m, `every ${every}`).not.toBeNull();
      const fixed = (await cli(["run", aloe, "--stock", "plenty", "--every", every, "--cycles", "1000", "--config", "aloeAutoHarvest=false", "--config", `aloeHarvestStage=${m![1]}`])).json as J;
      expect(fixed.money.coinsPerDay, `every ${every}`).toBe(auto.money.coinsPerDay);
      expect(fixed.notes.join(" ")).toMatch(new RegExp(`harvested at the fixed stage ${m![1]}`));
    }
    expect((((await cli(["run", GLOOM, "--cycles", "300"])).json as J).notes ?? []).join(" ")).not.toMatch(/All-in Aloe/);
  });
});
describe("after the twelfth round", () => {
  it("--layout takes one plot of a flows file, so plots from different files go into one", async () => {
    const stepped = JSON.stringify({
      kind: "skyshards-greenhouse-flows",
      version: 1,
      plots: [
        { id: 1, flow: { loop: false, startIndex: 0, steps: [{ id: "x", layout: { code: GLOOM }, exits: [] }] } },
        { id: 2, flow: { loop: true, startIndex: 0, steps: [{ id: "a", layout: { code: GLOOM }, exits: [{ when: [{ kind: "cycles", n: 5 }] }] }, { id: "b", layout: { code: JELLY }, exits: [{ when: [{ kind: "cycles", n: 5 }] }] }] }, policies: { placedUpkeep: "replaceBeforeDecay" }, script: { source: "function onTick() {}\n" } },
      ],
    });
    const single = JSON.stringify({ kind: "skyshards-greenhouse-flows", version: 1, plots: [{ id: 1, flow: { loop: false, startIndex: 0, steps: [{ id: "only", layout: { code: JELLY }, exits: [] }] } }] });
    const ctx = testCtx({ files: { "stepped.flows.json": stepped, "single.flows.json": single } });
    const receipt = (await cli(["flows", "make", "--layout", "stepped.flows.json:2", "--layout", "single.flows.json", "--layout", GLOOM, "--flows-only", "--out", "mix.json"], ctx)).json as J;
    expect(receipt.changed.join(" ")).toMatch(/3 plots put together \(2 from flows files/);
    // A full file's own default actions come along as the plot's policies; the plot's own value wins.
    const full = JSON.stringify({ kind: "skyshards-greenhouse-flows", version: 2, plots: [{ id: 1, flow: { loop: false, startIndex: 0, steps: [{ id: "f", layout: { code: GLOOM }, exits: [] }] } }, { id: 2, flow: { loop: false, startIndex: 0, steps: [{ id: "g", layout: { code: GLOOM }, exits: [] }] }, policies: { baseCropUpkeep: "leaveUntilDecay" } }], settings: { policies: { baseCropUpkeep: "harvestWhenGrown", gateInteractions: { wakeSnoozling: false } } } });
    const ctx2 = testCtx({ files: { "full.flows.json": full } });
    await cli(["flows", "make", "--layout", "full.flows.json:1", "--layout", "full.flows.json:2", "--flows-only", "--out", "m.json"], ctx2);
    const carried = JSON.parse(ctx2.readText(ctx2.resolve("m.json"))) as J;
    expect(carried.plots[0].policies).toEqual({ baseCropUpkeep: "harvestWhenGrown", gateInteractions: { wakeSnoozling: false } });
    expect(carried.plots[1].policies.baseCropUpkeep).toBe("leaveUntilDecay");
    expect(((await cli("flows diff full.flows.json m.json", ctx2)).json as J).flows).toMatch(/^the same/);
    const made = JSON.parse(ctx.readText(ctx.resolve("mix.json"))) as J;
    expect(made.plots.map((p: J) => [p.id, p.flow.steps.map((s: J) => s.id).join("+")])).toEqual([[1, "a+b"], [2, "only"], [3, "step-1"]].map(([id, s], i) => (i === 2 ? [id, made.plots[2].flow.steps[0].id] : [id, s])));
    expect(made.plots[0].policies).toEqual({ placedUpkeep: "replaceBeforeDecay" });
    expect(made.plots[0].script.source).toBe("function onTick() {}\n");
    expect(((await cli("check mix.json", ctx)).json as J).ok).toBe(true);
    expect(((await cli(["flows", "make", "--layout", "stepped.flows.json", "--layout", GLOOM], ctx)).json as J).error).toMatch(/has 2 plots; say which one/);
    expect(((await cli(["flows", "make", "--layout", "stepped.flows.json:3", "--layout", GLOOM], ctx)).json as J).error).toMatch(/has no plot 3/);
  });

  it("run takes --by and adds the one figure asked for", async () => {
    const out = (await cli(["run", GLOOM, "--by", "xp", "--cycles", "300"])).json as J;
    expect(out.measured).toEqual({ what: "Farming XP per day", perDay: out.perDay.farmingXp });
    const made = (await cli(["run", GLOOM, "--by", "made", "--item", "gloomgourd", "--cycles", "300"])).json as J;
    expect(made.measured.perDay).toBe(made.perDay.itemsMade.gloomgourd);
    expect(((await cli(["run", GLOOM, "--cycles", "300"])).json as J).measured).toBeUndefined();
  });
});
describe("after the thirteenth round", () => {
  it("sweep and compare carry the setting warnings check gives", async () => {
    const th = CATALOG_LAYOUTS.thunderling;
    const sweep = (await cli(["sweep", th, "--stock", "plenty", "--policy", "gate.dischargeThunderling=false", "--seeds", "1", "--cycles", "300", "--every", "1"])).json as J;
    expect(sweep.warnings.join(" ")).toMatch(/gate\.dischargeThunderling is off where Thunderling is a target/);
    const ctx = testCtx();
    await cli(["flows", "make", th, "--policy", "gate.dischargeThunderling=false", "--out", "off.json"], ctx);
    const cmp = (await cli(["compare", "off=off.json", `on=${th}`, "--stock", "plenty", "--seeds", "2", "--cycles", "300"], ctx)).json as J;
    expect(cmp.warnings.join(" ")).toMatch(/^off: The policy gate\.dischargeThunderling is off/);
    expect(cmp.warnings.join(" ")).not.toMatch(/on: The policy gate/);
  });

  it("--stock plenty on layouts that place nothing paid says there is nothing to stock", async () => {
    const out = (await cli(["run", GLOOM, "--stock", "plenty", "--cycles", "200"])).json as J;
    expect(out.setup.stock).toMatch(/nothing to stock: these layouts place only base crops/);
    expect(((await cli(["run", GLOOM, "--cycles", "200"])).json as J).setup.stock).toBe("empty");
    expect(((await cli(["run", JELLY, "--stock", "plenty", "--cycles", "200"])).json as J).setup.stock).toMatch(/^plenty of/);
  });
});
describe("after the thirteenth round: rotting base crops, clock labels", () => {
  it("a run suggests harvestWhenGrown when base crops that targets need rot between logins", async () => {
    const gloom = CATALOG_LAYOUTS.gloomgourd;
    const slow = ["--stat", "cropGrowth=40", "--online-at", "8,20"];
    const base = (await cli(["run", gloom, ...slow])).json as J;
    expect(base.uptime.percent).toBeLessThan(97);
    expect(base.notes.join(" ")).toMatch(/rotted where they stood: base crops are left until they decay by default/);
    const on = (await cli(["run", gloom, ...slow, "--policy", "baseCropUpkeep=harvestWhenGrown"])).json as J;
    expect((on.notes ?? []).join(" ")).not.toMatch(/rotted where they stood/);
    expect(on.uptime.percent).toBeGreaterThan(base.uptime.percent);
    expect(on.money.coinsPerDay).toBeGreaterThan(base.money.coinsPerDay);
  });

  it("an online time is never printed with 60 minutes", async () => {
    for (const at of ["13.999", "5.25,10.5,15.75", "23.9999"]) {
      const out = (await cli(["run", GLOOM, "--online-at", at, "--cycles", "50"])).json as J;
      expect(`${out.setup.online} ${out.setup.onlineAt}`, at).not.toMatch(/:60/);
    }
  });
});