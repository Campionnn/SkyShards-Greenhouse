// The Guide rework's state changes (docs/plans/guide-rework.md): setup, the Keep card's "Some missing"
// check, what the player really placed, harvests counted on the card, Zombuds counted once, taking a
// wrong confirmation back on a later visit, and the v3 → v4 migration.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { defaultSettings } from "../simulator";
import {
  buildCatalog,
  confirmPlot,
  createGuideEnv,
  decideLogin,
  finishSetup,
  initialState,
  leavesDeadPlants,
  missingCounts,
  parseFlows,
  reportMissing,
  restoreState,
  setFarm,
  startNewCheckIn,
  takeBackLast,
  toInput,
  undoPlot,
  usualHarvest,
  zombudYield,
  type FlowsFile,
  type GuideState,
} from "./index";

const guideEnv = createGuideEnv();
const flow: FlowsFile = parseFlows(readFileSync("public/greenhouse/flows/rose-dragon-2plots.flows.json", "utf8"));
const catalog = buildCatalog(flow, guideEnv.env.resolveLayout);
/** The user's own case: research/guide-rework/playtest/players/ColdReader. */
const COLD_READER = {
  choconut: 65, ashwreath: 41, scourroot: 30, veilshroom: 24, witherbloom: 19, dustgrain: 17, gloomgourd: 14, shadevine: 9,
  creambloom: 6, chocoberry: 4, duskbloom: 12, thornshade: 5, lonelily: 8, dead_plant: 120, fermento: 18, all_in_aloe_fragment: 3,
};
const start = (inventory: Record<string, number> = COLD_READER): GuideState => initialState(flow, defaultSettings(), inventory);
const onCommons = (state: GuideState) => setFarm(state, 1, "commons");
const plot = (state: GuideState, id: number) => decideLogin(flow, toInput(state), guideEnv).find((o) => o.plotId === id)!;

describe("setup", () => {
  it("a new player is not set up; finishing setup records how they keep their stock and starts visit 1", () => {
    const fresh = start({});
    expect(fresh.setupDone).toBeUndefined();
    const done = finishSetup(onCommons(start()), "import");
    expect(done).toMatchObject({ setupDone: true, stockMode: "import", visit: 1 });
  });

  it("a saved v3 player (before setup existed) restores as set up, importers as importers", () => {
    const v3 = { version: 3, ...onCommons(start()), lastImport: { username: "ColdReader", profileId: "p", profileName: "Apple", fetchedAt: 1, items: {} } };
    const restored = restoreState(JSON.parse(JSON.stringify(v3)), flow, catalog, defaultSettings())!;
    expect(restored).toMatchObject({ setupDone: true, stockMode: "import" });
    const handV3 = restoreState(JSON.parse(JSON.stringify({ version: 3, ...onCommons(start()) })), flow, catalog, defaultSettings())!;
    expect(handV3).toMatchObject({ setupDone: true, stockMode: "hand" });
  });

  it("a v4 save keeps setup, stock mode, the visit counter and the last confirmations", () => {
    const state = finishSetup(onCommons(start()), "hand");
    const confirmed = confirmPlot(state, plot(state, 1));
    const next = startNewCheckIn(confirmed);
    const restored = restoreState(JSON.parse(JSON.stringify({ version: 4, ...next })), flow, catalog, defaultSettings())!;
    expect(restored).toMatchObject({ setupDone: true, stockMode: "hand", visit: 2 });
    expect(restored.lastConfirmations?.[1]).toBeDefined();
    expect(restored.previousVisitStock).toEqual(confirmed.inventory);
  });
});

describe("the Keep card's 'Some missing' check", () => {
  it("8 Dead Plants reported missing on Commons: the card re-places them, and confirming takes them off", () => {
    const state = onCommons(start());
    expect(plot(state, 1)).toMatchObject({ from: "commons", to: "commons", spent: [] });
    const reported = reportMissing(state, catalog, 1, { dead_plant: 8 });
    expect(missingCounts(catalog, 1, reported.plots[1])).toEqual({ dead_plant: 8 });
    const card = plot(reported, 1);
    expect(card.to).toBe("commons");
    expect(card.spent).toEqual([{ item: "dead_plant", count: 8 }]);
    const after = confirmPlot(reported, card);
    expect(after.inventory.dead_plant).toBe(112);
    // Re-placed: nothing is missing any more.
    expect(after.plots[1].facts?.missing ?? []).toEqual([]);
  });

  it("re-placing rotted inputs gives back the Dead Plants cleared from their cells", () => {
    // Commons' 8 Dead Plant inputs leave nothing behind when they go; a Gloomgourd-type input leaves a Dead Plant.
    const soggy = setFarm(start({ ...COLD_READER, gloomgourd: 20 }), 1, "soggybud");
    const reported = reportMissing(soggy, catalog, 1, { gloomgourd: 6 });
    const card = plot(reported, 1);
    if (card.to === "soggybud" && card.spent.some((s) => s.item === "gloomgourd")) {
      const after = confirmPlot(reported, card);
      expect(after.inventory.gloomgourd).toBe(20 - 6);
      expect(after.inventory.dead_plant).toBe(120 + 6);
      expect(undoPlot(after, 1).inventory).toEqual(reported.inventory);
    }
    // Missing Dead Plant inputs give nothing back.
    const commons = reportMissing(onCommons(start()), catalog, 1, { dead_plant: 8 });
    expect(confirmPlot(commons, plot(commons, 1)).inventory.dead_plant).toBe(112);
  });

  it("inputs lost to Blastberry blasts or Devourer roots leave no Dead Plant: no credit there (autoplay2 P0)", () => {
    expect(leavesDeadPlants("commons")).toBe(true);
    expect(leavesDeadPlants("soggybud")).toBe(true);
    for (const farm of ["blast-cheese", "blast-cheese-cheese", "shellfruit", "shellfruit-cheese", "devourer"]) expect(leavesDeadPlants(farm)).toBe(false);
    const rich = { ...COLD_READER, chocoberry: 40, creambloom: 40, soggybud: 20, ashwreath: 60, choconut: 120 };
    const blast = setFarm(start(rich), 1, "blast-cheese");
    const farm = catalog.farms[1].find((f) => f.id === "blast-cheese")!;
    const item = farm.cost.find((c) => c.item !== "dead_plant" && c.item !== "fermento")!;
    const reported = reportMissing(blast, catalog, 1, { [item.item]: 3 });
    const card = plot(reported, 1);
    const after = confirmPlot(reported, card);
    expect(after.inventory.dead_plant).toBe(reported.inventory.dead_plant);
  });

  it("caps the count at what the layout has, and clearing the report clears the facts", () => {
    const state = reportMissing(onCommons(start()), catalog, 1, { dead_plant: 99 });
    expect(missingCounts(catalog, 1, state.plots[1])).toEqual({ dead_plant: 8 });
    expect(reportMissing(state, catalog, 1, {}).plots[1].facts).toBeUndefined();
  });

  it("missing inputs the stock can't replace move the plot on (today's Guide kept it forever)", () => {
    const state = reportMissing(onCommons(start({ ...COLD_READER, dead_plant: 3 })), catalog, 1, { dead_plant: 8 });
    const card = plot(state, 1);
    expect(card).toMatchObject({ from: "commons", why: "short commons" });
    expect(card.to).not.toBe("commons");
  });

  it("a report from last visit is forgotten at Start visit: the player re-placed or reports again", () => {
    const state = reportMissing(onCommons(start()), catalog, 1, { dead_plant: 8 });
    const after = confirmPlot(state, plot(state, 1));
    expect(startNewCheckIn(after).plots[1].facts).toBeUndefined();
  });
});

describe("confirming what really happened", () => {
  it("takes off only what the player placed when a grown spawn already stood in a cell", () => {
    const state = setFarm(start({ ...COLD_READER, duskbloom: 40 }), 2, "hub");
    const card = plot(state, 1);
    const item = card.spent[0];
    expect(item).toBeDefined();
    const after = confirmPlot(state, card, { placed: { [item.item]: item.count - 1 } });
    expect(after.inventory[item.item] ?? 0).toBe((state.inventory[item.item] ?? 0) - (item.count - 1));
    // Never more than the card asked for.
    const capped = confirmPlot(state, card, { placed: { [item.item]: item.count + 5 } });
    expect(capped.inventory[item.item] ?? 0).toBe((state.inventory[item.item] ?? 0) - item.count);
  });

  it("adds what the player harvested on the card (Jellybeans broken), and undo removes it", () => {
    const state = onCommons(start());
    const after = confirmPlot(state, plot(state, 1), { harvested: { magic_jellybean: 4 } });
    expect(after.inventory.magic_jellybean).toBe(4);
    expect(undoPlot(after, 1).inventory).toEqual(state.inventory);
  });

  it("counts Zombuds once: an importer's card only takes off the Dead Plants put back", () => {
    const perHarvest = zombudYield(catalog, 2, "zombud");
    const state = setFarm(start({ ...COLD_READER, cindershade: 10, fleshtrap: 4 }), 2, "zombud");
    const card = plot(state, 2);
    const hand = confirmPlot(state, card, { zombudHarvests: 1, zombudPerHarvest: perHarvest });
    const imported = confirmPlot(state, card, { zombudHarvests: 1, zombudPerHarvest: perHarvest, zombudsCounted: true });
    expect(hand.inventory.zombud).toBe(perHarvest);
    expect(imported.inventory.zombud ?? 0).toBe(0);
    expect(imported.inventory.dead_plant).toBe(hand.inventory.dead_plant);
  });
});

describe("taking back a wrong confirmation on a later visit", () => {
  it("gives back what it took and puts the plot on the farm that is really there", () => {
    const state = startNewCheckIn(finishSetup(setFarm(start({ ...COLD_READER, duskbloom: 40 }), 2, "hub"), "hand"));
    const card = plot(state, 1);
    expect(card.spent.length).toBeGreaterThan(0);
    const pressed = confirmPlot(state, card);
    // The visit ends; the next one starts. Undo is gone, but the last confirmation is remembered.
    const next = startNewCheckIn(pressed);
    expect(next.confirmations[1]).toBeUndefined();
    const back = takeBackLast(next, 1, state.plots[1].farm);
    expect(back.inventory).toEqual(state.inventory);
    expect(back.plots[1].farm).toBe(state.plots[1].farm);
    expect(back.lastConfirmations?.[1]).toBeUndefined();
  });

  it("with nothing to take back it only changes the farm", () => {
    const state = start();
    expect(takeBackLast(state, 1, "commons").plots[1]).toEqual({ farm: "commons" });
    expect(takeBackLast(state, 1, "commons").inventory).toEqual(state.inventory);
  });
});

describe("harvest plausibility", () => {
  it("scales a farm's per-visit plan yield to the player's visit interval", () => {
    // Commons: ~247 items over an 8.1-cycle farm visit; a check-in every 3 cycles gives about 91.
    expect(usualHarvest(247, 8.1, 3)).toBe(91);
    expect(usualHarvest(0, 8, 3)).toBeNull();
  });
});
