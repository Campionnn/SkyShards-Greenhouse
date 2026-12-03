import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { createEngine } from "../simulator/engine";
import { defaultGameData } from "../simulator/data/default";
import { DEFAULT_BAZAAR_PRICING } from "../simulator/economy/bazaar";
import { DEFAULT_POLICIES, mergePolicies } from "../simulator/flow/policies";
import { defaultNpcPrice } from "../simulator/economy/prices";
import { LAYOUT_A_CODE } from "../simulator/testHelpers";
import {
  aloeDropsAt,
  aloeRespawnChances,
  aloeStages,
  cropCoins,
  defaultAloeRespawn,
  harvestRules,
  layoutMaterials,
  layoutTotals,
  policyNotes,
  samePlotGroups,
  shoppingList,
  stageText,
  stepMaterials,
  toolGroups,
  toolPicks,
} from "./flowGuide";
import { parseSubmission } from "./rules";

const data = defaultGameData();
const npc = (item: string) => defaultNpcPrice(data, item);
const fixture = (file: string) => parseSubmission(JSON.parse(readFileSync(new URL(`./fixtures/${file}`, import.meta.url), "utf8"))).submission!;

describe("layout materials", () => {
  it("counts placed items, planted crops and targets of a layout", () => {
    const m = layoutMaterials({ plants: [{ kindId: "wheat", row: 0, col: 0 }, { kindId: "wheat", row: 0, col: 1 }, { kindId: "magic_jellybean", row: 1, col: 0 }, { kindId: "fire", row: 2, col: 2 }, { kindId: "dead_plant", row: 3, col: 3 }], slots: [{ mutationId: "all_in_aloe", row: 5, col: 5 }] }, data);
    expect(m).toEqual({ placed: { magic_jellybean: 1, dead_plant: 1 }, crops: { wheat: 2 }, targets: { all_in_aloe: 1 }, fire: 1 });
    // A broken share code is an empty layout, not a crash.
    expect(layoutMaterials({ code: "not a code" }, data)).toEqual({ placed: {}, crops: {}, targets: {}, fire: 0 });
    expect(Object.keys(layoutMaterials({ code: LAYOUT_A_CODE }, data).crops).length).toBeGreaterThan(0);
  });

  it("per plot and step, the start layouts' totals and the most any step places; identical plots group", () => {
    const s = fixture("aloe-flow.json");
    const steps = stepMaterials(s.plots, data);
    expect(steps).toHaveLength(3);
    expect(steps[0]).toHaveLength(10);
    expect(steps[0][0]).toMatchObject({ plot: 1, index: 0, label: "Lonelilly", start: true });
    const aloe = steps[0].find((x) => x.label === "Aloe")!;
    expect(aloe.targets.all_in_aloe).toBeGreaterThan(0);
    expect(aloe.placed.magic_jellybean).toBeGreaterThan(0);
    const totals = layoutTotals(steps);
    for (const [k, n] of Object.entries(totals.start)) expect(totals.peak[k]).toBeGreaterThanOrEqual(n);
    // Plots that run the same flow group (editor positions don't count); this file's three differ.
    expect(samePlotGroups(s.plots)).toEqual([[1], [2], [3]]);
    const moved = { ...s.plots[0], id: 2, flow: { ...s.plots[0].flow, steps: s.plots[0].flow.steps.map((st) => ({ ...st, ui: { x: 1, y: 2 } })) } };
    expect(samePlotGroups([s.plots[0], moved])).toEqual([[1, 2]]);
  });
});

describe("the Normal shopping list", () => {
  it("prices what is built once and bought every day; items without a price are listed apart", () => {
    const quotes = { magic_jellybean: { lowestSellOffer: 1000, highestBuyOrder: 900 }, plantboy_advance: { lowestSellOffer: 50000, highestBuyOrder: 45000 } };
    const list = shoppingList({ built: { magic_jellybean: 132, plantboy_advance: 26.4 }, bought: { magic_jellybean: 11.2, jerryflower: 1 } }, quotes, DEFAULT_BAZAAR_PRICING);
    expect(list.once.map((l) => [l.item, l.count])).toEqual([
      ["plantboy_advance", 27],
      ["magic_jellybean", 132],
    ]);
    expect(list.onceTotal).toBeGreaterThan(0);
    expect(list.daily[0].item).toBe("magic_jellybean");
    expect(list.unpriced).toContain("jerryflower");
    expect(list.dailyTotal).toBeCloseTo(list.daily[0].cost!, 6);
    // Items a script keeps at hand (not built by any layout) are bought once too, marked; built ones aren't doubled.
    const held = shoppingList({ built: { magic_jellybean: 132 }, bought: {} }, quotes, DEFAULT_BAZAAR_PRICING, { blastberry: 0.6, magic_jellybean: 134 });
    expect(held.once.map((l) => [l.item, l.count, !!l.held])).toEqual([
      ["magic_jellybean", 132, false],
      ["blastberry", 1, true],
    ]);
  });

  it("crop coins count only the base crops of a plant's drops", () => {
    expect(cropCoins({ wheat: 10, all_in_aloe: 2, ethereal_vine: 1, red_mushroom: 4 }, () => 3)).toBe(42);
  });
});

describe("farming tools", () => {
  it("standard tools: the tool for the most valuable crop in each plant's drops", () => {
    const picks = toolPicks(
      data,
      [
        { kind: "all_in_aloe", coinsPerDay: 100 },
        { kind: "wheat", coinsPerDay: 10 },
        { kind: "veilshroom", coinsPerDay: 5 },
        { kind: "jerryflower", coinsPerDay: null },
      ],
      [],
      npc,
    );
    const by = Object.fromEntries(picks.map((p) => [p.kind, p]));
    // Aloe drops 140 each of Moonflower, Sunflower and Wheat: the Eclipse Hoe covers two of them.
    expect(by.all_in_aloe.tool).toBe("Eclipse Hoe");
    expect(by.all_in_aloe.boosts.sort()).toEqual(["moonflower", "sunflower"]);
    expect(by.wheat.tool).toBe("Euclid's Wheat Hoe");
    expect(by.veilshroom.tool).toBe("Fungi Cutter");
    // Jerryflower drops nothing: any tool.
    expect(by.jerryflower.tool).toBeNull();
    const groups = toolGroups(picks);
    expect(groups.map((g) => g.tool)).toEqual(["Eclipse Hoe", "Euclid's Wheat Hoe", "Fungi Cutter", null]);
  });

  it("imported tools: the one adding the most coins, general fortune included", () => {
    const tools = [
      { name: "Euclid's Wheat Hoe Mk. III", farmingFortune: 100, fortune: { wheat: 200 } },
      { name: "Eclipse Hoe Mk. I", farmingFortune: 10, fortune: { sunflower: 20, moonflower: 20 } },
    ];
    const picks = toolPicks(data, [{ kind: "all_in_aloe", coinsPerDay: 1 }, { kind: "melon", coinsPerDay: 1 }], tools, npc);
    // The strong wheat hoe beats a weak Eclipse Hoe on Aloe (its general fortune counts on every crop).
    expect(picks[0].tool).toBe("Euclid's Wheat Hoe Mk. III");
    expect(picks[0].boosts).toEqual(["wheat"]);
    // Melon: no tool has Melon fortune, the general fortune still decides; nothing of its own boosted.
    expect(picks[1]).toMatchObject({ tool: "Euclid's Wheat Hoe Mk. III", boosts: [] });
  });
});

describe("All-in Aloe's harvest stage", () => {
  it("14 when online every cycle, lower for longer gaps; a slow respawn raises it", () => {
    const fast = aloeStages([1]);
    expect(fast[0]).toEqual({ every: 1, stage: 14, stageMax: 14 });
    for (let i = 1; i < fast.length; i++) expect(fast[i].stage).toBeLessThanOrEqual(fast[i - 1].stage);
    const slow = aloeStages([0.05]);
    expect(slow.every((r, i) => r.stage >= fast[i].stage)).toBe(true);
    // Cells that regrow at different speeds give a range.
    const both = aloeStages([0.05, 1]);
    expect(both.some((r) => r.stage < r.stageMax)).toBe(true);
    expect(stageText({ stage: 12, stageMax: 13 })).toBe("12–13");
    expect(stageText({ stage: 13, stageMax: 13 })).toBe("13");
    expect(aloeDropsAt(14)).toEqual({ multiplier: 60, aloes: 6, fragments: 6 });
  });

  it("reads each Aloe target's respawn chance from the layout set up under the rules", () => {
    const s = fixture("aloe-flow.json");
    const chances = aloeRespawnChances(createEngine(data), data, s, 0.15);
    expect(chances.length).toBeGreaterThan(0);
    for (const c of chances) {
      expect(c).toBeGreaterThan(0);
      expect(c).toBeLessThanOrEqual(1);
    }
    // No Aloe target: nothing to read.
    expect(aloeRespawnChances(createEngine(data), data, fixture("chorus-test.json"), 0.15)).toEqual([]);
    // The fallback: the Aloe's weight with Bioanalysis against the floor.
    expect(defaultAloeRespawn(data, 0)).toBeCloseTo(data.mutations.all_in_aloe.spawnWeight / 100, 6);
  });
});

describe("chores and step notes", () => {
  it("rules only for mutations that have one; Blastberry also when only placed", () => {
    expect(harvestRules(["magic_jellybean", "wheat", "snoozling"]).map((r) => r.id)).toEqual(["magic_jellybean", "snoozling"]);
    expect(harvestRules([], ["blastberry", "magic_jellybean"]).map((r) => r.id)).toEqual(["blastberry"]);
  });

  it("policy notes: the spawn and base-crop lines always, the rest only when they differ", () => {
    expect(policyNotes(DEFAULT_POLICIES)).toEqual(["Harvest spawns once fully grown.", "Leave the base crops: replant them only when they decay."]);
    const notes = policyNotes(mergePolicies(DEFAULT_POLICIES, { spawnedHarvest: "never", baseCropUpkeep: "harvestWhenGrown", watering: "never", gateInteractions: { wakeSnoozling: false } }), { fullClear: true });
    expect(notes).toEqual([
      "Break everything on the plot when this step starts.",
      "Leave the spawns standing: don't harvest them in this step.",
      "Harvest and replant the base crops once fully grown.",
      "Don't water.",
      "Don't wake Snoozlings.",
    ]);
    // All-in Aloe goes at its own stage, a Jellybean only at 120 (never under beforeDecay: it never decays).
    expect(policyNotes(DEFAULT_POLICIES, undefined, { spawns: true, crops: false, targets: ["all_in_aloe"], aloeStage: "13" })).toEqual(["Break All-in Aloe at stage 13 or higher."]);
    expect(policyNotes(DEFAULT_POLICIES, undefined, { spawns: true, crops: false, targets: ["chorus_fruit", "all_in_aloe", "magic_jellybean"], aloeStage: "12–13" })).toEqual([
      "Harvest spawns once fully grown; break All-in Aloe at stage 12–13 or higher; harvest Magic Jellybean only at stage 120.",
    ]);
    expect(policyNotes(mergePolicies(DEFAULT_POLICIES, { spawnedHarvest: "beforeDecay" }), undefined, { spawns: true, crops: false, targets: ["all_in_aloe", "magic_jellybean"], aloeStage: "14" })).toEqual([
      "Break All-in Aloe at stage 14 or higher.",
      "Leave the Magic Jellybeans: they never decay, so they aren't harvested in this step.",
    ]);
    expect(policyNotes(mergePolicies(DEFAULT_POLICIES, { fixGround: false }), undefined, { spawns: false, crops: false })).toEqual(["Don't fix the ground under target cells."]);
    // A layout without targets or base crops gets neither line.
    expect(policyNotes(DEFAULT_POLICIES, undefined, { spawns: false, crops: false })).toEqual([]);
    expect(policyNotes(DEFAULT_POLICIES, undefined, { spawns: true, crops: false })).toEqual(["Harvest spawns once fully grown."]);
  });
});
