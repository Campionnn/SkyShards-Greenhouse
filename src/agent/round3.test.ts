// Tests for behaviours added after the second player-test round: event totals by cause, what a
// sweep row says about stock it missed, one login frequency for every variant of a comparison in
// hours, a harmless warning left out, a receipt instead of the file from "flows make --out", the
// script reference's extra sections, and the owned-items view of the rankings.
import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { tierStats, TIER_STATS } from "../leaderboard/tiers";
import { needLines, rankEntries, readPrep, splitRanked, type ViewSettings } from "../leaderboard/view";
import { normalizeListEntries } from "../services/flowsService";
import { createEngine, DEFAULT_BAZAAR_PRICING, defaultSettings, SCRIPT_PHASES, staticFlow, type Scenario, type TickEvent } from "../simulator";
import { encodeDesign } from "../utilities/designEncoding";
import { DESTROYED_CAUSES } from "./commands/debug";
import { API_URL, data } from "./core";
import { warningsOf } from "./scenario";
import { stuckStepOf } from "./tasks";
import { cli, testCtx } from "./testCtx";

// These tests run real simulations: a few hundred milliseconds each alone, more on a busy machine.
vi.setConfig({ testTimeout: 30_000 });

type J = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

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
// The second step plants wheat on the cells where the first step's Gloomgourds grow.
const WHEAT = encodeDesign(
  [
    { cropId: "wheat", position: [0, 0] },
    { cropId: "wheat", position: [0, 2] },
    { cropId: "wheat", position: [1, 0] },
    { cropId: "wheat", position: [1, 2] },
  ],
  []
);
const bounce = JSON.stringify({
  kind: "skyshards-greenhouse-flows",
  version: 1,
  plots: [{ id: 1, flow: { loop: true, startIndex: 0, steps: [{ id: "a", layout: { code: GLOOM }, exits: [{ when: [{ kind: "cycles", n: 3 }] }] }, { id: "b", layout: { code: WHEAT }, exits: [{ when: [{ kind: "cycles", n: 3 }] }] }] } }],
});

describe("events --count", () => {
  const engine = createEngine();

  it("counts every matching event of the range by kind, plant and cause, as the engine emitted them", async () => {
    const ctx = testCtx({ files: { "bounce.json": bounce } });
    const out = (await cli("events bounce.json --from 0 --cycles 300 --kind destroyed --count", ctx)).json as J;
    const sc: Scenario = JSON.parse(JSON.stringify({ plots: JSON.parse(bounce).plots, startingInventory: {}, settings: defaultSettings() }));
    const run = engine.run(engine.initState(sc).state, 300, { retainEvents: "all" });
    const want: Record<string, number> = {};
    for (const e of run.events as TickEvent[]) if (e.kind === "destroyed") want[`destroyed ${e.kindId} by ${e.by}`] = (want[`destroyed ${e.kindId} by ${e.by}`] ?? 0) + 1;
    expect(Object.keys(want).length).toBeGreaterThan(0);
    expect(out.matchedByKindAndPlant).toEqual(want);
    expect(out.matched).toBe(Object.values(want).reduce((a, b) => a + b, 0));
    expect(out.cycles).toBeUndefined();
    expect(out.shown).toBe(0);
    // Every cause the engine used here is one the help explains.
    for (const key of Object.keys(want)) expect(Object.keys(DESTROYED_CAUSES).some((c) => key.includes(` by ${c}`)), key).toBe(true);
  });

  it("--to and --cycles may be given together when they agree; --first and --count may not", async () => {
    const ctx = testCtx({ files: { "bounce.json": bounce } });
    expect((await cli("events bounce.json --from 0 --to 49 --cycles 50", ctx)).code).toBe(0);
    expect(((await cli("events bounce.json --from 0 --to 80 --cycles 50", ctx)).json as J).error).toMatch(/past the last cycle of --cycles 50/);
    expect(((await cli("events bounce.json --first --count", ctx)).json as J).error).toMatch(/--first or --count/);
  });

  it("run says when a target mutation is destroyed instead of harvested, and names the command that counts why", async () => {
    // A Soggybud needs 10 stages; the plot leaves after 5 cycles for a step that plants wheat on its cell.
    const soggy = encodeDesign(
      [
        { cropId: "melon", position: [0, 0] },
        { cropId: "melon", position: [0, 1] },
        { cropId: "gloomgourd", position: [0, 2] },
        { cropId: "gloomgourd", position: [1, 0] },
      ],
      [{ cropId: "soggybud", position: [1, 1] }]
    );
    const over = encodeDesign([{ cropId: "wheat", position: [1, 1] }], []);
    const file = JSON.stringify({
      kind: "skyshards-greenhouse-flows",
      version: 1,
      plots: [{ id: 1, flow: { loop: true, startIndex: 0, steps: [{ id: "a", layout: { code: soggy }, exits: [{ when: [{ kind: "cycles", n: 5 }] }] }, { id: "b", layout: { code: over }, exits: [{ when: [{ kind: "cycles", n: 1 }] }] }] } }],
    });
    const out = (await cli("run soggy.json --cycles 1200 --stock plenty", testCtx({ files: { "soggy.json": file } }))).json as J;
    expect(out.lossesInTotal.destroyed.soggybud).toBeGreaterThanOrEqual(20);
    expect(out.notes.join(" ")).toMatch(/Soggybud were destroyed without being harvested .* --cycles 1200 --kind destroyed --item soggybud --count/);
    // A plain layout loses none.
    expect((((await cli(["run", GLOOM, "--cycles", "300"])).json as J).notes ?? []).join(" ")).not.toMatch(/destroyed without/);
  });
});

describe("what a sweep row says about missed stock", () => {
  // One Dustgrain target beside two wheat and two placed Fermento (a paid item that decays).
  const jelly = encodeDesign(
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
  const engine = createEngine();

  it("missedPerDay is the ledger's shortfall per day (median over the seeds), next to seedsShortOfStock", async () => {
    const out = (await cli(["sweep", jelly, "--seeds", "1", "--cycles", "1500", "--every", "1"])).json as J;
    const row = out.frequencies[0];
    const sc: Scenario = { plots: [{ id: 1, flow: staticFlow(jelly) }], startingInventory: {}, settings: { ...defaultSettings(), seed: 12345 } };
    const state = engine.run(engine.initState(sc).state, 1500, { retainEvents: "none" }).state;
    const shortfall = state.ledger.duskbloom?.shortfall ?? 0;
    expect(shortfall).toBeGreaterThan(0);
    expect(row.seedsShortOfStock).toBe(1);
    expect(row.missedPerDay.duskbloom).toBeCloseTo((shortfall / state.summary.elapsedSeconds) * 86400, 2);
    // Stocked, nothing is missed and neither key appears.
    const stocked = ((await cli(["sweep", jelly, "--seeds", "1", "--cycles", "1500", "--every", "1", "--stock", "plenty"])).json as J).frequencies[0];
    expect(stocked.seedsShortOfStock).toBeUndefined();
    expect(stocked.missedPerDay).toBeUndefined();
  });
});

describe("compare --every-hours", () => {
  it("puts every variant on one whole number of cycles when their own numbers differ", async () => {
    // Without the Flora shard, each crop kind on the plot shortens the cycle (unique crops), so the same hours round to more cycles.
    const kinds = ["wheat", "carrot", "potato", "pumpkin", "melon", "sugar_cane", "cactus", "cocoa_beans", "nether_wart", "red_mushroom", "sunflower", "wild_rose"];
    const many = encodeDesign(kinds.map((cropId, i) => ({ cropId, position: [0, i % 10] as [number, number] })).map((p, i) => ({ ...p, position: [Math.floor(i / 10), i % 10] as [number, number] })), []);
    const one = encodeDesign([{ cropId: "wheat", position: [0, 0] }], []);
    const hours = async (code: string) => ((await cli(["run", code, "--cycles", "200", "--stat", "floraShard=0"])).json as J).hoursPerCycle as number;
    const [hMany, hOne] = [await hours(many), await hours(one)];
    expect(hMany).toBeLessThan(hOne);
    // Hours for which the two round to different whole numbers of cycles.
    let h = 0;
    for (let x = 2; x < 60 && !h; x += 0.05) if (Math.round(x / hMany) !== Math.round(x / hOne)) h = Number(x.toFixed(2));
    expect(h).toBeGreaterThan(0);
    const out = (await cli(["compare", `many=${many}`, `one=${one}`, "--every-hours", String(h), "--seeds", "2", "--cycles", "300", "--stat", "floraShard=0"])).json as J;
    // One set of frequencies for both variants, from the average cycle length: the two whole
    // numbers of cycles the hours fall between (or the one they are close to).
    const x = h / ((hMany + hOne) / 2);
    const want = Math.abs(x - Math.round(x)) < 0.15 ? [Math.max(1, Math.round(x))] : [...new Set([Math.max(1, Math.floor(x)), Math.ceil(x)])];
    expect(out.frequencies.map((f: J) => f.every)).toEqual(want);
    expect(out.notes.join(" ")).toMatch(/--every-hours/);
    for (const f of out.frequencies as J[]) {
      const rows = f.variants as J[];
      expect(rows[0].hoursBetweenLogins).toBeCloseTo(f.every * hMany, 1);
      expect(rows[1].hoursBetweenLogins).toBeCloseTo(f.every * hOne, 1);
    }
    expect(out.variants[1].setupDiffersFromFirst?.online).toBeUndefined();
  });
});

describe("the requirement warning that is harmless", () => {
  const engine = createEngine();
  const bean = encodeDesign(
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
  // Step 2 places a Magic Jellybean where step 1 grows one, and has no Duskbloom.
  const keep = encodeDesign([{ cropId: "magic_jellybean", position: [1, 1] }, { cropId: "wheat", position: [0, 0] }], []);
  const none = encodeDesign([{ cropId: "wheat", position: [0, 0] }], []);
  const flow = (second: string): Scenario => ({
    plots: [
      {
        id: 1,
        flow: {
          loop: true,
          startIndex: 0,
          steps: [
            { id: "grow", layout: { code: bean }, exits: [{ when: [{ kind: "mutationSpawned", mutationId: "magic_jellybean", count: 1 }] }] },
            { id: "use", layout: { code: second }, exits: [{ when: [{ kind: "mutationHarvested", mutationId: "magic_jellybean", count: 1 }] }] },
          ],
        },
      },
    ],
    startingInventory: {},
    settings: defaultSettings(),
  });

  it("is left out when the step places the mutation another step grows, and kept otherwise", () => {
    const kept = flow(keep);
    const raw = engine.validate(kept).filter((i) => i.level === "warning");
    expect(raw.some((i) => /may never be met/.test(i.message))).toBe(true); // the site's check still raises it
    expect(warningsOf(kept, engine.validate(kept)).join(" ")).not.toMatch(/may never be met/);
    const bare = flow(none);
    expect(warningsOf(bare, engine.validate(bare)).join(" ")).toMatch(/Magic Jellybean needs .*Duskbloom next to it .* may never be met/);
  });
});

describe("flows make --out", () => {
  it("writes the file and prints a receipt; --print prints the file as well; without --out the file is the result", async () => {
    const ctx = testCtx();
    const receipt = (await cli(["flows", "make", GLOOM, "--plots", "2", "--flows-only", "--out", "a.flows.json"], ctx)).json as J;
    expect(receipt.wrote).toBe("a.flows.json");
    expect(receipt.plots).toEqual([{ plot: 1, steps: 1 }, { plot: 2, steps: 1 }]);
    expect(receipt.kind).toBeUndefined();
    const written = JSON.parse(ctx.readText(ctx.resolve("a.flows.json"))) as J;
    expect(written.kind).toBe("skyshards-greenhouse-flows");
    expect(written.plots).toHaveLength(2);
    const plain = (await cli(["flows", "make", GLOOM, "--plots", "2", "--flows-only"], testCtx())).json as J;
    expect(plain).toEqual(written);
    const ctx2 = testCtx();
    const printed = (await cli(["flows", "make", GLOOM, "--plots", "2", "--flows-only", "--out", "b.flows.json", "--print"], ctx2)).json as J;
    expect(printed).toEqual(written);
    expect(JSON.parse(ctx2.readText(ctx2.resolve("b.flows.json")))).toEqual(written);
  });

  it("a step without an exits list is refused with what to write", async () => {
    const bad = JSON.stringify({ plots: [{ id: 1, flow: { loop: false, startIndex: 0, steps: [{ id: "a", layout: { code: GLOOM } }] } }] });
    const out = (await cli("check bad.json", testCtx({ files: { "bad.json": bad } }))).json as J;
    expect(out.error).toMatch(/needs an id, a layout and an exits list/);
    expect(out.hint).toMatch(/"exits": \[\]/);
  });
});

describe("docs scripts", () => {
  it("--section takes the other top-level parts, and the Plant line names readyStage", async () => {
    expect(((await cli(["docs", "scripts", "--section", "sessionPhases"])).json as J).sessionPhases).toEqual([...SCRIPT_PHASES]);
    expect(((await cli(["docs", "scripts", "--section", "limits"])).json as J).limits.length).toBeGreaterThan(0);
    expect(((await cli(["docs", "scripts", "--section", "language"])).json as J).language.length).toBeGreaterThan(0);
    const all = (await cli(["docs", "scripts"])).json as J;
    expect(all.api.Plant).toMatch(/p\.readyStage/);
    expect(((await cli(["docs", "scripts", "--section", "nope"])).json as J).hint).toMatch(/sessionPhases/);
    expect(((await cli(["docs", "events"])).json as J).destroyedCauses).toEqual(DESTROYED_CAUSES);
  });
});

describe("leaderboard list --owned", () => {
  const LIST = JSON.parse(readFileSync(new URL("./commands/fixtures/flows-list-ironman.json", import.meta.url), "utf8")) as { entries: unknown[] };
  const url = `${API_URL}/flows?board=ironman&tier=max&every=1&kit=1`;
  const settings: ViewSettings = { board: "ironman", kit: true, hideStalling: true, quotes: {}, pricing: DEFAULT_BAZAAR_PRICING, viewerStats: null, useMyStats: true, now: 0, metric: { by: "coins", crop: "wheat" } };
  const ranked = splitRanked(rankEntries(data, normalizeListEntries(LIST.entries), { ...settings, viewerStats: tierStats("max") }, 1)).ranked;
  const needsOf = (r: (typeof ranked)[number]): Record<string, number> => {
    const prep = readPrep(r.entry.prep);
    if (prep) return prep.kit;
    return r.entry.cell?.startItems ? Object.fromEntries(needLines(r.entry.cell).map((l) => [l.item, l.needs])) : {};
  };

  it("marks each row by the player's items, and --owned-only keeps the flows they can start", async () => {
    // Own exactly what the first flow with starting items needs.
    const withKit = ranked.find((r) => Object.keys(needsOf(r)).length > 0)!;
    const items = needsOf(withKit);
    const stats = JSON.stringify({ playerStats: tierStats("max"), items });
    const ctx = () => testCtx({ fetch: { [url]: LIST }, files: { "me.json": stats } });
    const out = (await cli("leaderboard list --kit --stats me.json --tier max --owned --top 100", ctx())).json as J;
    const can = (r: (typeof ranked)[number]) => Object.entries(needsOf(r)).every(([item, n]) => (items[item] ?? 0) >= n);
    expect(out.rows.map((r: J) => [r.id, String(r.youOwn).startsWith("yes")])).toEqual(ranked.map((r) => [r.entry.id, can(r)]));
    expect(out.rows.find((r: J) => r.id === withKit.entry.id).youOwn).toMatch(/^yes: every starting item/);
    expect(ranked.some((r) => !can(r))).toBe(true);
    const short = out.rows.find((r: J) => String(r.youOwn).startsWith("no"));
    expect(short.youOwn).toMatch(/short of .+ \d+ of \d+/);
    const only = (await cli("leaderboard list --kit --stats me.json --tier max --owned-only --top 100", ctx())).json as J;
    expect(only.rows.map((r: J) => r.id)).toEqual(ranked.filter(can).map((r) => r.entry.id));
    expect(only.leftOut).toMatch(new RegExp(`^${ranked.filter((r) => !can(r)).length} ranked flows`));
  });

  it("needs a stats file that lists items, and says how the tier differs from the player", async () => {
    expect(((await cli("leaderboard list --owned", testCtx({ fetch: { [url]: LIST } }))).json as J).error).toMatch(/--owned needs --stats/);
    const noItems = testCtx({ fetch: { [url]: LIST }, files: { "me.json": JSON.stringify({ playerStats: tierStats("max") }) } });
    expect(((await cli("leaderboard list --kit --stats me.json --owned", noItems)).json as J).error).toMatch(/has no "items"/);
    const mine = { ...tierStats("max"), mutationSerendipity: 0 };
    const ctx = testCtx({ fetch: { [url]: LIST }, files: { "me.json": JSON.stringify({ playerStats: mine }) } });
    const out = (await cli("leaderboard list --kit --stats me.json", ctx)).json as J;
    expect(out.yourStats.tierUsed).toBe("max");
    expect(out.yourStats.tierDiffersFromPlayer).toEqual({ mutationSerendipity: `tier ${TIER_STATS.max.mutationSerendipity}, the player 0` });
    expect(out.yourStats.note).toMatch(/not a result/);
  });
});

describe("a plot that stops going round its steps", () => {
  const engine = createEngine();
  // Step "a" leaves after 4 cycles; step "b" leaves while fewer than 3 visits were made, then never again.
  const stalls = JSON.stringify({
    kind: "skyshards-greenhouse-flows",
    version: 1,
    plots: [
      {
        id: 1,
        flow: {
          loop: true,
          startIndex: 0,
          steps: [
            { id: "a", label: "Grow", layout: { code: GLOOM }, exits: [{ when: [{ kind: "cycles", n: 4 }] }] },
            { id: "b", label: "Wait", layout: { code: GLOOM }, exits: [{ when: [{ kind: "cycles", n: 4 }, { kind: "script", expr: "cycle < 30" }], match: "all" }] },
          ],
        },
      },
    ],
  });

  it("is found from the flow's own history, and run, sweep and compare say so instead of asking for more cycles", async () => {
    const ctx = testCtx({ files: { "stalls.json": stalls, "bounce.json": bounce } });
    const sc: Scenario = { plots: JSON.parse(stalls).plots, startingInventory: {}, settings: defaultSettings() };
    const state = engine.run(engine.initState(sc).state, 400, { retainEvents: "none" }).state;
    const stuck = stuckStepOf(state)!;
    const visits = state.flows[0].history.filter((h) => !h.skipped);
    const open = visits[visits.length - 1];
    expect(open.endCycle).toBeNull();
    expect(stuck).toEqual({ plot: 1, step: "Wait", cycles: 400 - open.startCycle, longestBefore: Math.max(...visits.filter((h) => h !== open && h.stepId === open.stepId).map((h) => h.endCycle! - h.startCycle)) });
    expect(stuck.cycles).toBeGreaterThan(300);

    const run = (await cli("run stalls.json --cycles 400", ctx)).json as J;
    expect(run.notes.join(" ")).toMatch(/Plot 1 seems to have stopped going round its steps \(it has been on step "Wait" for \d+ cycles/);
    expect(run.notes.join(" ")).not.toMatch(/Run long enough for/);
    const sweep = (await cli("sweep stalls.json --seeds 2 --cycles 400 --every 1", ctx)).json as J;
    expect(sweep.frequencies[0].seedsStuckOnAStep).toBe(2);
    expect(sweep.notes.join(" ")).toMatch(/In 2 of 2 seeds a plot seems to have stopped going round its steps/);
    const cmp = (await cli("compare ok=bounce.json bad=stalls.json --seeds 2 --cycles 400", ctx)).json as J;
    expect(cmp.frequencies[0].variants.map((v: J) => v.seedsStuckOnAStep)).toEqual([undefined, 2]);
    expect(cmp.notes.join(" ")).toMatch(/Variant "bad": In 2 of 2 seeds/);
    // A flow that keeps going round is never called stuck.
    const fine = engine.run(engine.initState({ plots: JSON.parse(bounce).plots, startingInventory: {}, settings: defaultSettings() }).state, 400, { retainEvents: "none" }).state;
    expect(stuckStepOf(fine)).toBeNull();
  });
});
describe("a plot that never leaves its first step", () => {
  it("run says so and does not ask for a longer run", async () => {
    // The exit waits for 9 fully grown Gloomgourds on a layout with 4 targets, harvested as they grow.
    const never = JSON.stringify({
      kind: "skyshards-greenhouse-flows",
      version: 1,
      plots: [
        {
          id: 1,
          flow: {
            loop: true,
            startIndex: 0,
            steps: [
              { id: "a", label: "Grow", layout: { code: GLOOM }, exits: [{ when: [{ kind: "fullyGrown", mutationId: "gloomgourd", count: 4 }] }] },
              { id: "b", label: "Rest", layout: { code: WHEAT }, exits: [{ when: [{ kind: "cycles", n: 3 }] }] },
            ],
          },
        },
      ],
    });
    const ctx = testCtx({ files: { "never.json": never, "bounce.json": bounce } });
    const out = (await cli("run never.json --cycles 600", ctx)).json as J;
    expect(out.plots[0].stepChanges).toBe(0);
    expect(out.notes.join(" ")).toMatch(/Plot 1 never left its first step \("Grow"\) in 600 cycles/);
    expect(out.notes.join(" ")).not.toMatch(/Run long enough for/);
    expect((((await cli("run bounce.json --cycles 600", ctx)).json as J).notes ?? []).join(" ")).not.toMatch(/never left/);
  });
});
describe("leaderboard test and a stuck plot", () => {
  it("names the plot and step per frequency, with one explanation, and says nothing for a flow that keeps moving", async () => {
    const stalls = JSON.stringify({
      kind: "skyshards-greenhouse-flows",
      version: 1,
      plots: [
        {
          id: 1,
          flow: {
            loop: true,
            startIndex: 0,
            steps: [
              { id: "a", label: "Grow", layout: { code: GLOOM }, exits: [{ when: [{ kind: "cycles", n: 4 }] }] },
              { id: "b", label: "Wait", layout: { code: GLOOM }, exits: [{ when: [{ kind: "cycles", n: 4 }, { kind: "script", expr: "cycle < 30" }], match: "all" }] },
            ],
          },
        },
      ],
    });
    const ctx = testCtx({ files: { "stalls.json": stalls, "bounce.json": bounce } });
    const out = (await cli("leaderboard test stalls.json --seeds 1 --boards ironman", ctx)).json as J;
    expect(out.results[0].stuck).toMatch(/^plot 1 has been on step "Wait" for \d+ cycles, where its earlier visits lasted 4 at most \(seed 1, with the starting items\)$/);
    expect(out.stuckNote).toMatch(/seems to have stopped going round its steps/);
    const fine = (await cli("leaderboard test bounce.json --seeds 1 --boards ironman", ctx)).json as J;
    expect(fine.results[0].stuck).toBeUndefined();
    expect(fine.stuckNote).toBeUndefined();
  });
});