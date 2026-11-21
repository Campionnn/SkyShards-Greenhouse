import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  buildCatalog,
  cardStock,
  cardTarget,
  confirmPlot,
  createGuideEnv,
  decideLogin,
  describeCardTarget,
  deterministicDelta,
  flowFingerprint,
  guideDefaultSettings,
  initialState,
  lowMedian,
  needRows,
  onPlots,
  parseFlows,
  planNeed,
  rankQuantile,
  runForecast,
  scriptMarks,
  scriptModel,
  setFarm,
  toInput,
  visitView,
  type FlowsFile,
  type GuideState,
  type RunTimeline,
} from "./index";

const guideEnv = createGuideEnv();
const three: FlowsFile = parseFlows(readFileSync("public/greenhouse/flows/rose-dragon.flows.json", "utf8"));
const two: FlowsFile = parseFlows(readFileSync("public/greenhouse/flows/rose-dragon-2plots.flows.json", "utf8"));
const catalog3 = buildCatalog(three, guideEnv.env.resolveLayout);
const catalog2 = buildCatalog(two, guideEnv.env.resolveLayout);
const model2 = scriptModel(two)!;
const model3 = scriptModel(three)!;
/** A mid-game stock (the playtest's "ColdReader" Hypixel import). */
const COLD = { choconut: 65, ashwreath: 41, scourroot: 30, veilshroom: 24, witherbloom: 19, dustgrain: 17, gloomgourd: 14, shadevine: 9, creambloom: 6, chocoberry: 4, duskbloom: 12, thornshade: 5, lonelily: 8, dead_plant: 120, fermento: 18, all_in_aloe_fragment: 3 };
const start = (flow: FlowsFile, inventory: Record<string, number>, farms: Record<number, string> = {}): GuideState =>
  Object.entries(farms).reduce((s, [id, farm]) => setFarm(s, Number(id), farm), initialState(flow, guideDefaultSettings(), inventory));

/** A hand-built run. */
const run = (over: Partial<RunTimeline> = {}): RunTimeline => ({
  seed: 1,
  visits: [],
  farms: {},
  cycles: 100,
  elapsedSeconds: 1000,
  logins: 10,
  done: true,
  debtEvents: 0,
  supplyNeed: {},
  supplyShortAt: {},
  placed: {},
  ...over,
});

describe("statistics", () => {
  it("the lower median is a value a run produced (no averaging of the two middle runs)", () => {
    expect(lowMedian([123, 123, 178, 178])).toBe(123);
    expect(lowMedian([5])).toBe(5);
    expect(lowMedian([])).toBe(0);
    expect(rankQuantile([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 0.9)).toBe(9);
  });
});

describe("needRows", () => {
  it("uses = placed + lost in place + goal; to make = uses − have; the header is the sum of the rows", () => {
    const runs = [
      run({ placed: { choconut: 122, fleshtrap: 1 }, lostInPlace: { chocoberry: 1 } }),
      run({ placed: { choconut: 122, fleshtrap: 1, chocoberry: 40 } }),
      run({ placed: { choconut: 177, fleshtrap: 2, chocoberry: 43 } }),
    ];
    const n = needRows(runs, catalog2, { choconut: 65 });
    expect(n.rows.choconut).toMatchObject({ uses: 123, toMake: 58, upTo: 113, status: "make", usesRange: [123, 178] });
    expect(n.rows.chocoberry.uses).toBe(41);
    expect(n.header.toMake).toBe(Object.values(n.rows).reduce((s, r) => s + r.toMake, 0));
    expect(n.header.uses).toBe(Object.values(n.rows).reduce((s, r) => s + r.uses, 0));
    // Dead Plants, Fermento and Aloe fragments have no row.
    expect(n.rows.dead_plant).toBeUndefined();
    expect(n.rows.all_in_aloe_fragment).toBeUndefined();
  });

  it("Fleshtrap: needs 3 (2 for the Zombud farm + 1 for the goal), 1 usually grows on its spot, make 2", () => {
    // The Zombud farm takes 2 Fleshtraps. Usually one already grows on its cell (kept from the
    // Noctilume + Fleshtrap farm) and only 1 is placed; sometimes both are placed.
    const runs = [1, 1, 2].map((placed) => run({ placed: { fleshtrap: placed }, placedByFarm: { fleshtrap: { zombud: placed } }, standIn: placed === 1 ? { fleshtrap: { zombud: 1 } } : {} }));
    const r = needRows(runs, catalog2, {}).rows.fleshtrap;
    expect(r.needs).toBe(3);
    expect(r.uses).toBe(2);
    expect(r.toMake).toBe(2);
    expect(r.upTo).toBe(3);
    expect(r.grows).toMatchObject({ count: 1, farm: "zombud", share: 2 / 3 });
    expect(r.consumers.map((c) => [c.farm, c.placed, c.perBuild, c.builds])).toEqual([["zombud", 1, 2, 0.5]]);
  });

  it("needs counts every plant that grows on its spot, for any item (none: needs = uses)", () => {
    const r = needRows([run({ placed: { creambloom: 33 }, standIn: { creambloom: { snoozling: 2 } } })], catalog3, { creambloom: 6 }).rows;
    expect(r.creambloom).toMatchObject({ needs: 36, uses: 34, toMake: 28 });
    expect(r.choconut.needs).toBe(r.choconut.uses);
  });

  it("nothing owned means nothing is covered: have 0 and to make = uses on every row", () => {
    const n = needRows([run({ placed: { witherbloom: 26 } }), run({ placed: { witherbloom: 38 } })], catalog2, {});
    for (const r of Object.values(n.rows)) {
      expect(r.have).toBe(0);
      expect(r.toMake).toBe(r.uses);
    }
    expect(n.header.inStock).toBe(0);
  });

  it("enough only when 9 in 10 runs are covered; probably when the median is but not the 90th percentile", () => {
    const runs = Array.from({ length: 10 }, (_, i) => run({ placed: { veilshroom: i < 7 ? 20 : 29 } }));
    expect(needRows(runs, catalog2, { veilshroom: 30 }).rows.veilshroom.status).toBe("enough");
    expect(needRows(runs, catalog2, { veilshroom: 24 }).rows.veilshroom.status).toBe("probably");
    expect(needRows(runs, catalog2, { veilshroom: 10 }).rows.veilshroom.status).toBe("make");
  });

  it("counts every 9 Aloe fragments as one All-in Aloe", () => {
    const r = needRows([run()], catalog2, { all_in_aloe: 1, all_in_aloe_fragment: 9 }).rows.all_in_aloe;
    expect(r.have).toBe(2);
    expect(r.status).toBe("enough");
  });

  it("uses finished runs only when some finished, and is not ready without runs", () => {
    expect(needRows([run({ placed: { choconut: 100 } }), run({ placed: { choconut: 900 }, done: false })], catalog2, {}).rows.choconut.uses).toBe(101);
    expect(needRows(null, catalog2, {}).ready).toBe(false);
    expect(needRows([], catalog2, {}).ready).toBe(false);
  });

  it("is enough everywhere once the goal is owned", () => {
    const goal = Object.fromEntries(catalog3.goal.map((g) => [g.item, g.count]));
    const n = needRows([run()], catalog3, goal);
    expect(n.header.enough).toBe(n.header.items);
    expect(n.header.toMake).toBe(0);
  });
});

describe("onPlots", () => {
  it("lists what already stands on the reported farms, minus cells reported missing", () => {
    const state = start(two, COLD, { 1: "commons" });
    expect(onPlots(catalog2, state.plots).dead_plant).toEqual([{ plotId: 1, farm: "commons", count: 8 }]);
    const cell = catalog2.farms[1].find((f) => f.id === "commons")!.layout.plants.find((p) => p.kindId === "dead_plant")!;
    const plots = { ...state.plots, 1: { farm: "commons", facts: { missing: [{ row: cell.row, col: cell.col }], standing: [], devourerRefresh: false } } };
    expect(onPlots(catalog2, plots).dead_plant[0].count).toBe(7);
  });
});

describe("planNeed (the script's own build-plan walk)", () => {
  it("needs every product from an empty start, and nothing once the goal is owned", () => {
    const net = planNeed(model2, {}, ["hub", "hub"]);
    expect(net.choconut).toBeGreaterThan(100);
    expect(net.glasscorn).toBe(2);
    expect(Object.values(planNeed(model2, model2.goal, ["hub", "hub"])).every((v) => v === 0)).toBe(true);
  });
});

describe("cardTarget: 2 plots, a mid-game stock, Plot 1 on the Commons farm (the reported card)", () => {
  const state = start(two, COLD, { 1: "commons" });
  const input = toInput(state);
  const outcomes = decideLogin(two, input, guideEnv);
  const runs = runForecast(two, input, guideEnv, [1, 2, 3, 4]);
  const view = visitView(state, outcomes, catalog2.plots);
  const rows = needRows(runs, catalog2, input.inventory, view).rows;
  const t = cardTarget({ plotId: 1, farm: "commons", catalog: catalog2, model: model2, view, runs, rows, previous: { ...COLD, choconut: 58 } });

  it("lists every product still holding the farm, the slowest first: Choconut 65/102", () => {
    expect(t.kind).toBe("until");
    expect(t.held.map((h) => h.item)).toHaveLength(8);
    expect(t.binding).toMatchObject({ item: "choconut", have: 65, mark: 102, toGo: 37, spare: 35, sinceLast: 7 });
    for (let i = 1; i < t.held.length; i++) expect(t.held[i].cyclesToGo).toBeLessThanOrEqual(t.held[i - 1].cyclesToGo);
  });

  it("says what Choconut is for: Creambloom 55 and Blast-Cheese 12 a build", () => {
    expect(t.binding!.consumers.map((c) => [c.family, c.perBuild])).toEqual([
      ["cream", 55],
      ["blast-cheese", 12],
    ]);
    expect(t.binding!.usesAfter).toBeGreaterThan(t.binding!.mark - t.binding!.spare);
  });

  it("gives the usual stay from the runs (about 2 days)", () => {
    expect(t.stay!.days).toBeGreaterThan(1.5);
    expect(t.stay!.days).toBeLessThanOrEqual(2.5);
  });

  it("puts it in words, with no buy/Bazaar and no 'ripe'", () => {
    const w = describeCardTarget(t, (id) => id);
    expect(w.headline).toBe("Stays until all 8 reach their marks · slowest choconut 65/102, +7 since last visit");
    expect(w.lines.join(" ")).toMatch(/Creambloom \+ Chocoberry \(55 a build\)/);
    expect(JSON.stringify(w)).not.toMatch(/bazaar|buy|bought|ripe/i);
  });

  it("is the same card before and after the plot is confirmed", () => {
    const after = confirmPlot(state, outcomes.find((o) => o.plotId === 1)!);
    const input2 = toInput(after);
    const view2 = visitView(after, decideLogin(two, input2, guideEnv), catalog2.plots);
    const runs2 = runForecast(two, input2, guideEnv, [1, 2, 3, 4]);
    const rows2 = needRows(runs2, catalog2, input2.inventory, view2).rows;
    const t2 = cardTarget({ plotId: 1, farm: after.plots[1].farm, catalog: catalog2, model: model2, view: view2, runs: runs2, rows: rows2 });
    const line = (x: typeof t) => x.held.map((h) => [h.item, h.have, h.mark]);
    expect(line(t2)).toEqual(line(t));
    expect(view2.visitStart).toEqual(view.visitStart);
  }, 60_000);

  it("has no stop line for empty farmland, and says 'enough' when every mark is reached", () => {
    expect(cardTarget({ plotId: 2, farm: "hub", catalog: catalog2, model: model2, view }).kind).toBe("none");
    const rich = start(two, Object.fromEntries(Object.entries(model2.high).map(([k, v]) => [k, v])), { 1: "commons" });
    const v = visitView(rich, decideLogin(two, toInput(rich), guideEnv), catalog2.plots);
    expect(cardTarget({ plotId: 1, farm: "commons", catalog: catalog2, model: model2, view: v }).kind).toBe("enough");
  });
});

describe("cardStock: counts are after the earlier plots this visit", () => {
  const state = start(three, COLD, { 2: "commons" });
  const outcomes = decideLogin(three, toInput(state), guideEnv);
  const view = visitView(state, outcomes, catalog3.plots);
  const plot1 = outcomes.find((o) => o.plotId === 1)!;

  it("reads Plot 2's stock after Plot 1 placed its Creambloom farm", () => {
    expect(plot1.to).toBe("cream");
    expect(deterministicDelta(plot1)).toEqual({ gloomgourd: -10, choconut: -55 });
    expect(cardStock(view, 2).choconut).toBe(65 - 55);
    expect(cardTarget({ plotId: 2, farm: "commons", catalog: catalog3, model: model3, view }).held.find((h) => h.item === "choconut")?.have).toBe(10);
  });

  it("and confirming Plot 1 doesn't change it", () => {
    const after = confirmPlot(state, plot1);
    const view2 = visitView(after, decideLogin(three, toInput(after), guideEnv), catalog3.plots);
    expect(cardStock(view2, 2)).toEqual(cardStock(view, 2));
    expect(view2.confirmed).toEqual([1]);
  });
});

describe("scriptMarks and flowFingerprint", () => {
  it("reads the script's stock marks and fingerprints the flow", () => {
    expect(scriptMarks(two).choconut).toBe(102);
    expect(scriptMarks(three).choconut).toBe(68);
    expect(scriptMarks({ plots: [] })).toEqual({});
    expect(scriptModel({ plots: [] })).toBeNull();
    expect(flowFingerprint(three)).toBe(flowFingerprint(parseFlows(readFileSync("public/greenhouse/flows/rose-dragon.flows.json", "utf8"))));
    expect(flowFingerprint(three)).not.toBe(flowFingerprint(two));
  });
});
