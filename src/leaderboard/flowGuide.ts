import { sanityCheck } from "../simulator/analysis/sanityCheck";
import { SPAWN_POOL_FLOOR } from "../simulator/config";
import { isHarvestableCrop } from "../simulator/data/load";
import type { GameData, ItemId, MutationId } from "../simulator/data/types";
import { fortuneCropOf, toolFortune, type FarmingToolStats, type FortuneCrop } from "../simulator/economy/fortune";
import type { BazaarPricing } from "../simulator/economy/bazaar";
import type { Engine } from "../simulator/engine";
import { layoutSpecOf } from "../simulator/flow/layout";
import { mergePolicies } from "../simulator/flow/policies";
import type { FlowStep, Policies, StepLayout } from "../simulator/flow/types";
import { aloeHarvestStageFor, aloeRow, ALOE_FRAGMENT, FRAGMENTS_PER_ALOE } from "../simulator/growth/aloe";
import { buyPrice, type Quotes } from "./pricing";
import type { RunResult } from "./result";
import { ruleScenario, type Submission } from "./rules";
import { EVERY } from "./tiers";

/**
 * The flow page's "how to run it" facts, read from the submission and the stored counts (no
 * simulation, except one engine set-up for the All-in Aloe respawn chance): what each layout
 * places and plants, what a Normal player buys, which farming tool to hold for each harvest, the
 * stage to break All-in Aloe at for each login frequency, the special chores of the mutations it
 * grows, and what the player does differently in each step. Page-only: never part of the verify
 * bundle (cli.ts and verify.ts don't import it), so changing it never changes ENGINE_VERSION.
 */

export const ALOE: MutationId = "all_in_aloe";
const FIRE = "fire";

// ---- What each layout places -----------------------------------------------------------------

export interface StepMaterials {
  plot: number;
  /** 0-based position in the plot's flow. */
  index: number;
  stepId: string;
  label: string | null;
  /** The plot starts on this step. */
  start: boolean;
  /** Items placed from the inventory (mutation items, Dead Plants, Fermento), one per plant. */
  placed: Record<ItemId, number>;
  /** Base crops planted (free), by plants. */
  crops: Record<ItemId, number>;
  /** Empty target cells by the mutation expected there. */
  targets: Record<MutationId, number>;
  /** Fire cells (free). */
  fire: number;
}

const bump = (rec: Record<string, number>, k: string, n = 1) => {
  rec[k] = (rec[k] ?? 0) + n;
};

function specOf(layout: StepLayout, data: GameData) {
  try {
    return layoutSpecOf(layout, data).layout;
  } catch {
    return { plants: [], slots: [] };
  }
}

/** One step's layout counted: placed items, planted crops, targets. */
export function layoutMaterials(layout: StepLayout, data: GameData): Pick<StepMaterials, "placed" | "crops" | "targets" | "fire"> {
  const spec = specOf(layout, data);
  const out = { placed: {} as Record<string, number>, crops: {} as Record<string, number>, targets: {} as Record<string, number>, fire: 0 };
  for (const p of spec.plants) {
    if (p.kindId === FIRE) out.fire++;
    else if (isHarvestableCrop(data, p.kindId)) bump(out.crops, p.kindId);
    else bump(out.placed, p.kindId);
  }
  for (const s of spec.slots) if (data.mutations[s.mutationId]) bump(out.targets, s.mutationId);
  return out;
}

type PlotLike = { id: number; flow: { steps: readonly FlowStep[]; startIndex: number; loop?: boolean }; policies?: Submission["plots"][number]["policies"]; script?: { source: string } };

/** Every plot's steps with their materials, in flow order. */
export function stepMaterials(plots: readonly PlotLike[], data: GameData): StepMaterials[][] {
  return plots.map((p) =>
    p.flow.steps.map((s, index) => ({
      plot: p.id,
      index,
      stepId: s.id,
      label: s.label?.trim() || null,
      start: index === (p.flow.startIndex ?? 0),
      ...layoutMaterials(s.layout, data),
    })),
  );
}

/** Plots that run the same flow (steps and script), grouped: `[[1, 2, 3]]` when all three match. */
export function samePlotGroups(plots: readonly PlotLike[]): number[][] {
  const groups = new Map<string, number[]>();
  for (const p of plots) {
    const key = JSON.stringify([p.flow.steps.map((s) => ({ ...s, ui: undefined })), p.flow.loop ?? false, p.flow.startIndex ?? 0, p.policies ?? null, p.script?.source ?? null]);
    const g = groups.get(key);
    if (g) g.push(p.id);
    else groups.set(key, [p.id]);
  }
  return [...groups.values()];
}

/** Sum of record maps. */
function addAll(recs: readonly Record<string, number>[]): Record<string, number> {
  const out: Record<string, number> = {};
  for (const r of recs) for (const [k, n] of Object.entries(r)) bump(out, k, n);
  return out;
}

/**
 * Over all plots: what their start layouts place and plant (what building the flow takes), and
 * the most of each item any one step of a plot places, summed over plots (a step change to a
 * bigger layout needs that many at once).
 */
export function layoutTotals(materials: readonly StepMaterials[][]): { start: Record<ItemId, number>; crops: Record<ItemId, number>; peak: Record<ItemId, number> } {
  const starts = materials.map((steps) => steps.find((s) => s.start) ?? steps[0]).filter((s): s is StepMaterials => !!s);
  const peaks = materials.map((steps) => {
    const peak: Record<string, number> = {};
    for (const s of steps) for (const [k, n] of Object.entries(s.placed)) peak[k] = Math.max(peak[k] ?? 0, n);
    return peak;
  });
  return { start: addAll(starts.map((s) => s.placed)), crops: addAll(starts.map((s) => s.crops)), peak: addAll(peaks) };
}

/** Largest first, then by id: `[item, count]` pairs with a positive count. */
export function sortedCounts(rec: Readonly<Record<string, number>> | undefined): [ItemId, number][] {
  return Object.entries(rec ?? {})
    .filter(([, n]) => typeof n === "number" && Number.isFinite(n) && n > 0)
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
}

// ---- What a Normal player buys ---------------------------------------------------------------

export interface BuyLine {
  item: ItemId;
  /** Whole units (once) or units per day. */
  count: number;
  /** Bazaar buy price per unit; null when the item has none. */
  unitPrice: number | null;
  /** count × unit price; null without a price. */
  cost: number | null;
  /** Not in the layouts: something the flow (its script) places and takes back, so it is kept at hand. */
  held?: boolean;
}

export interface ShoppingList {
  /** Building the starting layouts, once (the result's `built`). */
  once: BuyLine[];
  onceTotal: number;
  /** Bought every day because a placement was short (the result's `bought`). */
  daily: BuyLine[];
  dailyTotal: number;
  /** Items with no Bazaar price (counted as 0 in the totals). */
  unpriced: ItemId[];
}

/**
 * The Normal board's shopping list from a result: what to buy once and what every day, at the
 * viewer's buy prices. `held`: items a borrow run needed at hand that no layout places (a script
 * puts them down and picks them back up, e.g. a Blastberry next to each Aloe); they are bought once
 * too, unless the layouts already build them.
 */
export function shoppingList(r: Pick<RunResult, "built" | "bought">, quotes: Quotes, pricing: BazaarPricing, held: Readonly<Record<ItemId, number>> = {}): ShoppingList {
  const unpriced = new Set<ItemId>();
  const line = (item: ItemId, count: number): BuyLine => {
    const unit = buyPrice(item, quotes, pricing);
    if (unit === null) unpriced.add(item);
    return { item, count, unitPrice: unit, cost: unit === null ? null : unit * count };
  };
  const byCost = (a: BuyLine, b: BuyLine) => (b.cost ?? -1) - (a.cost ?? -1) || b.count - a.count || a.item.localeCompare(b.item);
  const built = sortedCounts(r.built);
  const extra = sortedCounts(held).filter(([item]) => !built.some(([b]) => b === item));
  const once = [...built.map(([item, n]) => line(item, Math.ceil(n - 1e-9))), ...extra.map(([item, n]) => ({ ...line(item, Math.ceil(n - 1e-9)), held: true }))].sort(byCost);
  const daily = sortedCounts(r.bought).map(([item, n]) => line(item, n)).sort(byCost);
  const total = (lines: BuyLine[]) => lines.reduce((s, l) => s + (l.cost ?? 0), 0);
  return { once, onceTotal: total(once), daily, dailyTotal: total(daily), unpriced: [...unpriced].sort() };
}

// ---- Which farming tool to hold --------------------------------------------------------------

export interface ToolDef {
  name: string;
  crops: readonly FortuneCrop[];
}

/**
 * The game's crop tools and the crops their own fortune (tool level, Turbo, Dedication) counts on
 * (SkyShards-API fortune/gear_data.py FARMING_TOOLS). Used when the viewer hasn't imported their
 * own tools: every tool is taken as equally upgraded, so the best one for a harvest is the one
 * whose crops are worth the most in its drops.
 */
export const STANDARD_TOOLS: readonly ToolDef[] = [
  { name: "Euclid's Wheat Hoe", crops: ["wheat"] },
  { name: "Gauss Carrot Hoe", crops: ["carrot"] },
  { name: "Pythagorean Potato Hoe", crops: ["potato"] },
  { name: "Turing Sugar Cane Hoe", crops: ["sugar_cane"] },
  { name: "Newton Nether Warts Hoe", crops: ["nether_wart"] },
  { name: "Eclipse Hoe", crops: ["sunflower", "moonflower"] },
  { name: "Wild Rose Hoe", crops: ["wild_rose"] },
  { name: "Pumpkin Dicer", crops: ["pumpkin"] },
  { name: "Melon Dicer", crops: ["melon"] },
  { name: "Cactus Knife", crops: ["cactus"] },
  { name: "Cocoa Chopper", crops: ["cocoa_beans"] },
  { name: "Fungi Cutter", crops: ["mushroom"] },
];

/** The standard tools as fortune stats: the same crop fortune on each tool's own crops. */
const STANDARD_TOOL_STATS: readonly FarmingToolStats[] = STANDARD_TOOLS.map((t) => ({ name: t.name, fortune: Object.fromEntries(t.crops.map((c) => [c, 100])) }));

export interface ToolPick {
  /** The harvested plant kind. */
  kind: ItemId;
  /** The tool to hold; null when its drops hold no crop a tool boosts (any tool will do). */
  tool: string | null;
  /** The crops of this plant's drops the tool's own fortune counts on (empty: only its general fortune helps). */
  boosts: FortuneCrop[];
  /** Coins per day this plant's drops earn (for ordering); null when unknown. */
  coinsPerDay: number | null;
}

/**
 * Coins per day of the base-crop part of a plant's drops (what a tool's fortune multiplies), not
 * its own mutation item or rare drops. For the tools' shares.
 */
export function cropCoins(items: Readonly<Record<ItemId, number>>, price: (item: ItemId) => number): number {
  let coins = 0;
  for (const [item, n] of Object.entries(items)) if (fortuneCropOf(item) && n > 0) coins += n * Math.max(0, price(item));
  return coins;
}

/** A kind's crop bundle (data.json drops, the x1 amount; stage multipliers scale it evenly). */
export function cropBundle(data: GameData, kind: ItemId): Record<ItemId, number> {
  return data.mutations[kind]?.drops ?? data.crops[kind]?.drops ?? {};
}

/**
 * For each harvested plant, the tool that adds the most coins to its drops: Σ drops × price ×
 * the tool's fortune on that crop, as the engine picks per harvest (economy/fortune.ts
 * `bestTool`). `tools` are the viewer's own (imported); empty or null = the standard tools.
 */
export function toolPicks(data: GameData, kinds: readonly { kind: ItemId; coinsPerDay: number | null }[], tools: readonly FarmingToolStats[] | null | undefined, price: (item: ItemId) => number): ToolPick[] {
  const own = !!tools && tools.length > 0;
  const list = own ? tools : STANDARD_TOOL_STATS;
  return kinds.map(({ kind, coinsPerDay }) => {
    const bundle = cropBundle(data, kind);
    let best: FarmingToolStats | null = null;
    let bestGain = 0;
    for (const tool of list) {
      let gain = 0;
      for (const [item, qty] of Object.entries(bundle)) {
        const crop = fortuneCropOf(item);
        if (crop) gain += qty * Math.max(0, price(item)) * Math.max(0, toolFortune(tool, crop));
      }
      if (gain > bestGain + 1e-9) {
        best = tool;
        bestGain = gain;
      }
    }
    const crops = [...new Set(Object.keys(bundle).map(fortuneCropOf).filter((c): c is FortuneCrop => !!c))];
    const boosts = best ? crops.filter((c) => (best.fortune[c] ?? 0) > 0) : [];
    return { kind, tool: best?.name ?? null, boosts, coinsPerDay };
  });
}

export interface ToolGroup {
  tool: string | null;
  kinds: ItemId[];
  /** The crops the tool boosts over these plants. */
  boosts: FortuneCrop[];
  /** Coins per day of these plants' drops (unknown ones count 0). */
  coinsPerDay: number;
}

/** The picks by tool, the tool whose plants earn the most first; "any tool" last. */
export function toolGroups(picks: readonly ToolPick[]): ToolGroup[] {
  const groups = new Map<string | null, ToolGroup>();
  for (const p of picks) {
    let g = groups.get(p.tool);
    if (!g) {
      g = { tool: p.tool, kinds: [], boosts: [], coinsPerDay: 0 };
      groups.set(p.tool, g);
    }
    g.kinds.push(p.kind);
    for (const c of p.boosts) if (!g.boosts.includes(c)) g.boosts.push(c);
    g.coinsPerDay += p.coinsPerDay ?? 0;
  }
  return [...groups.values()].sort((a, b) => (a.tool === null ? 1 : 0) - (b.tool === null ? 1 : 0) || b.coinsPerDay - a.coinsPerDay || (a.tool ?? "").localeCompare(b.tool ?? ""));
}

// ---- All-in Aloe's harvest stage -------------------------------------------------------------

/**
 * The chance an emptied Aloe cell regrows one per cycle without knowing the layout: the Aloe's
 * spawn weight with Bioanalysis against the pool floor (the simulator's AloeHarvestPreview).
 */
export function defaultAloeRespawn(data: GameData, mutationChanceBonus: number): number {
  const weight = (data.mutations[ALOE]?.spawnWeight ?? SPAWN_POOL_FLOOR) * (1 + Math.max(0, mutationChanceBonus));
  return weight / Math.max(SPAWN_POOL_FLOOR, weight);
}

/**
 * The respawn chance at every All-in Aloe target cell of the flow, as the engine reads it: each
 * plot set up on the step that has Aloe targets (Normal rules: the layout is placed in full), then
 * the Sanity Check's chance for the Aloe at each target. Positive chances only; empty when no step
 * has an Aloe target or nothing can spawn there at set-up (the caller falls back to
 * `defaultAloeRespawn`). Never throws.
 */
export function aloeRespawnChances(engine: Engine, data: GameData, s: Submission, mutationChanceBonus: number): number[] {
  try {
    // Each plot starts on its Aloe step, without scripts (only the set-up is read, nothing runs).
    const plots = s.plots.map((p) => {
      const at = p.flow.steps.findIndex((st) => Object.keys(layoutMaterials(st.layout, data).targets).includes(ALOE));
      const plot = { ...p, flow: { ...p.flow, startIndex: at >= 0 ? at : p.flow.startIndex } };
      delete plot.script;
      return plot;
    });
    const slots = plots.flatMap((p) => {
      const step = p.flow.steps[p.flow.startIndex];
      return step ? specOf(step.layout, data).slots.filter((x) => x.mutationId === ALOE).map((x) => ({ plot: p.id, row: x.row, col: x.col })) : [];
    });
    if (!slots.length) return [];
    const sc = ruleScenario({ plots, policies: s.policies }, { rules: "normal", tier: "max", every: 1, seed: 1 });
    sc.settings.playerStats = { ...sc.settings.playerStats, mutationChanceBonus };
    const { state } = engine.initState(sc);
    const out: number[] = [];
    for (const slot of slots) {
      const chance = sanityCheck(state, data, slot.plot, slot.row, slot.col).entries.find((e) => e.mutationId === ALOE)?.chance ?? 0;
      if (chance > 0) out.push(chance);
    }
    return out;
  } catch {
    return [];
  }
}

export interface AloeStage {
  every: number;
  /** The stage auto harvests at (the lowest over the flow's Aloe cells). */
  stage: number;
  /** The highest over the cells (a slower-regrowing cell waits longer); equal to `stage` when they agree. */
  stageMax: number;
}

/**
 * The stage the simulator breaks All-in Aloe at (`aloeAutoHarvest`, on under the leaderboard
 * rules) for each login frequency: the one that makes the most Aloe per cycle for that gap and the
 * cells' respawn chances (growth/aloe.ts `aloeHarvestStageFor`).
 */
export function aloeStages(chances: readonly number[], everys: readonly number[] = EVERY): AloeStage[] {
  const qs = chances.length ? [Math.min(...chances), Math.max(...chances)] : [1];
  return everys.map((every) => {
    const stages = qs.map((q) => aloeHarvestStageFor(every, q));
    return { every, stage: Math.min(...stages), stageMax: Math.max(...stages) };
  });
}

/** "13" or "12–13". */
export const stageText = (s: Pick<AloeStage, "stage" | "stageMax">): string => (s.stage === s.stageMax ? String(s.stage) : `${s.stage}–${s.stageMax}`);

/** What one Aloe harvest at `stage` drops: the multiplier, and it as whole Aloes plus fragments. */
export function aloeDropsAt(stage: number): { multiplier: number; aloes: number; fragments: number } {
  const multiplier = aloeRow(stage).multiplier;
  return { multiplier, aloes: Math.floor(multiplier / FRAGMENTS_PER_ALOE), fragments: multiplier % FRAGMENTS_PER_ALOE };
}

export { ALOE_FRAGMENT };

// ---- Special chores of the mutations it grows ------------------------------------------------

export interface HarvestRule {
  id: ItemId;
  text: string;
}

/**
 * Plain rules for the mutations a flow grows (or places, for Blastberry), from the simulator's
 * mechanics (greenhouse-simulator mechanics.md). All-in Aloe has its own section.
 */
const RULES: Readonly<Record<string, string>> = {
  magic_jellybean: "Harvest at stage 120 (fully grown) for 10× drops. Every 12 stages adds 1×, so breaking one early throws most of it away.",
  glasscorn: "Harvest at stage 7 or 8: after 8 it goes back to stage 1.",
  snoozling: "Wake it every login: it falls asleep at stages 5, 10 and 15 and stops growing.",
  cheesebite: "Vacuum the rat every login: one appears at stages 4 and 7 and stops it growing.",
  noctilume: "Set the time every login: it only grows on cycles you're online.",
  fleshtrap: "Feed it every login: it needs hunger to grow.",
  thunderling: "Discharge it every login: fully charged at stage 9, it stops growing.",
  devourer: "Break its roots every login: they spread and destroy the plants around it.",
  zombud: "Before harvesting, fill its empty neighbours with Dead Plants: each one becomes 1 Zombud.",
  chorus_fruit: "It teleports every cycle while growing, turning where it lands into End Stone; once no empty cell is left it lands on plants and destroys them. Harvest it once fully grown.",
  soggybud: "Can't be watered: it grows by drinking from watered neighbours.",
  blastberry: "Breaking a primed one explodes it and destroys the plants in the 8 cells around it (other Blastberries survive). A natural one is primed once fully grown, so harvesting it blows up its neighbours; a placed one primes at the next cycle, so it can be picked back up safely before then.",
  turtlellini: "Two Blastberry blasts turn it into a Shellfruit.",
  plantboy_advance: "Harvest minigame: the numbers assume you win it every time.",
  stoplight_petal: "Harvest minigame: the numbers assume you win it every time.",
  phantomleaf: "Harvest minigame: the numbers assume you win it every time.",
  timestalk: "Its clone fight is assumed won: exactly 1 Timestalk per harvest.",
};

/** The rules for what a flow grows, in the order given (Blastberry also when it only places it). */
export function harvestRules(grown: readonly ItemId[], placed: readonly ItemId[] = []): HarvestRule[] {
  const ids = [...new Set([...grown, ...placed.filter((p) => p === "blastberry")])];
  return ids.filter((id) => RULES[id]).map((id) => ({ id, text: RULES[id] }));
}

// ---- What the player does in a step ----------------------------------------------------------

/** A step's policies: the submission's defaults, then the plot's, then the step's. */
export function stepPolicies(s: Pick<Submission, "policies">, plot: Pick<PlotLike, "policies">, step: Pick<FlowStep, "policies">): Policies {
  return mergePolicies(s.policies, plot.policies, step.policies);
}

const GATE_TEXT: Readonly<Record<keyof Policies["gateInteractions"], string>> = {
  wakeSnoozling: "Don't wake Snoozlings.",
  vacuumRat: "Don't vacuum Cheesebite rats.",
  dischargeThunderling: "Don't discharge Thunderlings.",
  noctilumeTime: "Don't set the time for Noctilume.",
  feedFleshtrap: "Don't feed Fleshtraps.",
  clearRoots: "Don't break Devourer roots.",
};

/** What a step's layout holds, for `policyNotes`. */
export interface StepContents {
  /** The layout has target cells (spawns to harvest). */
  spawns: boolean;
  /** The layout plants base crops. */
  crops: boolean;
  /** The target mutations (All-in Aloe and Magic Jellybean have their own harvest stage). */
  targets?: readonly ItemId[];
  /** The stage All-in Aloe is broken at for the viewer's frequency ("14", "12–13"). */
  aloeStage?: string | null;
}

/**
 * What the player does in a step, in the game's words: how spawns and base crops are harvested
 * and anything that differs from the usual routine (harvest what's fully grown, water, replace
 * what decays). The spawn line comes first when the layout has targets, the base-crop line when
 * it plants crops (`has`; both when omitted). The engine's own stages hold: All-in Aloe goes at
 * its auto stage under any harvest policy but "never" (sim/player.ts `harvestSpawns`), a Magic
 * Jellybean only fully grown, so never under "beforeDecay" (it never decays).
 */
export function policyNotes(p: Policies, step?: Pick<FlowStep, "fullClear">, has: StepContents = { spawns: true, crops: true }): string[] {
  const out: string[] = [];
  if (step?.fullClear) out.push("Break everything on the plot when this step starts.");
  if (has.spawns) {
    const aloe = has.targets?.includes(ALOE) ? `All-in Aloe at stage ${has.aloeStage ?? "14"} or higher` : null;
    const bean = has.targets?.includes("magic_jellybean");
    const others = !!has.targets?.some((t) => t !== ALOE && t !== "magic_jellybean") || !has.targets;
    const sentence = (parts: (string | null)[]) => {
      const s = parts.filter(Boolean).join("; ");
      return s ? `${s[0].toUpperCase()}${s.slice(1)}.` : null;
    };
    if (p.spawnedHarvest === "never") out.push("Leave the spawns standing: don't harvest them in this step.");
    else if (p.spawnedHarvest === "beforeDecay") {
      const s = sentence([others ? "leave spawns until they would decay before your next login, then harvest them" : null, aloe ? `break ${aloe}` : null]);
      if (s) out.push(s);
      if (bean) out.push("Leave the Magic Jellybeans: they never decay, so they aren't harvested in this step.");
    } else {
      const s = sentence([others ? "harvest spawns once fully grown" : null, aloe ? `break ${aloe}` : null, bean ? "harvest Magic Jellybean only at stage 120" : null]);
      if (s) out.push(s);
    }
  }
  if (has.crops)
    out.push(
      p.baseCropUpkeep === "harvestWhenGrown"
        ? "Harvest and replant the base crops once fully grown."
        : p.baseCropUpkeep === "harvestBeforeDecay"
          ? "Harvest and replant the base crops only when they would decay before your next login."
          : "Leave the base crops: replant them only when they decay.",
    );
  if (p.layoutInputSpawns === "harvest") out.push("Harvest spawns that stand on input cells and place the item again.");
  if (p.watering === "never") out.push("Don't water.");
  if (p.placedUpkeep === "replaceBeforeDecay") out.push("Swap placed items for fresh ones right before they would decay.");
  if (!p.replaceDecayed) out.push("Don't replace what decays.");
  if (p.onlyReplaceForEmptyTargets) out.push("Only put an input back while a target it feeds is empty.");
  if (p.clearTargetBlockers === false) out.push("Leave other spawns standing on target cells.");
  if (p.fixGround === false) out.push("Don't fix the ground under target cells.");
  for (const [k, text] of Object.entries(GATE_TEXT)) if (!p.gateInteractions[k as keyof Policies["gateInteractions"]]) out.push(text);
  return out;
}
