/**
 * Simulation commands: is a scenario ready to run ("check"), one run of one seed ("run"), the
 * page's "profit by online frequency" Monte Carlo sweep ("sweep"), and the same sweep over two or
 * more variants under identical settings ("compare").
 *
 * The sweep reuses the Simulator page's own helpers (components/simulator/frequency/sweep.ts and
 * leaderboard/montecarlo.ts), so a median here is the median the page's chart shows.
 */
import {
  DEFAULT_SWEEP_CYCLES,
  DEFAULT_SWEEP_SEEDS,
  MAX_SWEEP_CYCLES,
  MAX_SWEEP_SEEDS,
  MIN_SWEEP_CYCLES,
  MIN_SWEEP_SEEDS,
  SWEEP_EVERY,
  sweepHoursPerCycle,
  sweepPoints,
  sweepScenario,
  sweepSeeds,
  type SweepPoint,
  type SweepRun,
} from "../../components/simulator/frequency/sweep";
import { cashTracker, type CashResult } from "../cash";
import { quantile, SEED_PRESETS } from "../../leaderboard/montecarlo";
import { aloeHarvestStageFor, decayDaysOf, mergePolicies, minimumMutationsOf, resolveLayout, sanityCheck, unitPrices, type Condition, type RunSummary, type Scenario, type SimulationState } from "../../simulator";
import { CliError, data, dp, flag, flagList, flagOn, intFlag, intListFlag, isRecord, itemId, jobsFlag, pairs, progressNotes, sig, usage, type Args, type Command, type Ctx, percentFloor } from "../core";
import type { Priced } from "../prices";
import { pricedFor } from "../prices";
import { measureFromArgs, measureLabel, measureValue, profitPerDay, runReport, uptimeOf, type Measure } from "../report";
import { engine, placedItemsOf, scenarioFromArgs, startingCycleHours, type Setup } from "../scenario";
import { roundTripsOf, stuckStepsOf, type SimResult, type SimTask, type StuckStep } from "../tasks";

const SLICE = 100;
const RUN_DEFAULT_CYCLES = 2000;
const SHORT_RUN = 200;

const nameOf = (id: string): string => data.crops[id]?.name ?? data.mutations[id]?.name ?? id;

/** Args without one flag (the sweep commands read --every as a list, not as the schedule). */
function without(args: Args, ...names: string[]): Args {
  const flags = { ...args.flags };
  for (const n of names) delete flags[n];
  return { _: [...args._], flags };
}

/** A missing *.json path is named as a flows file (scenario.ts would call it a layout file). */
function mustExist(ctx: Ctx, path: string | undefined): void {
  if (path && path !== "-" && /\.json$/i.test(path) && !ctx.exists(ctx.resolve(path))) {
    throw new CliError(`The file ${path} does not exist.`, { hint: `Looked at ${ctx.resolve(path)}. Give a flows file (what the Simulator's Flows > Save flows writes), a layout JSON file, or a layout code.` });
  }
}

function onePositional(ctx: Ctx, args: Args, command: string): string | undefined {
  if (args._.length > 1) throw usage(`"${command}" takes one flows file or layout (got ${args._.length}).`, `To compare several, use "compare A B".`);
  mustExist(ctx, args._[0]);
  return args._[0];
}

// ---- check -----------------------------------------------------------------------------------------

/** Kind -> count of what a step's layout holds. */
function stepContents(layout: Scenario["plots"][number]["flow"]["steps"][number]["layout"]): { targets: Record<string, number>; inputs: Record<string, number> } {
  const { resolved } = resolveLayout(layout, data);
  const targets: Record<string, number> = {};
  const inputs: Record<string, number> = {};
  for (const s of resolved.slots) targets[s.mutationId] = (targets[s.mutationId] ?? 0) + 1;
  for (const p of resolved.plants) inputs[p.kindId] = (inputs[p.kindId] ?? 0) + 1;
  return { targets, inputs };
}

/** What happens to placed items in this scenario, in one sentence (checked against sim/placement.ts and sim/inventory.ts). */
function placementRule(sc: Scenario): string {
  const cfg = sc.settings.config;
  if (sc.settings.profile === "normal") {
    return "Normal profile: the starting layouts are built for free; every later placement (after decay, destruction or a step change) takes the item from the starting inventory first and buys what is missing from the Bazaar. Base crops and fire are always free.";
  }
  const later = cfg.allowMutationDebt
    ? "every later re-placement (after decay, destruction or a step change) takes the item from the inventory, and a missing mutation item is borrowed (the stock goes below 0); a missing Fermento or Dead Plant leaves the cell empty."
    : "every later re-placement (after decay, destruction or a step change) needs the item in the inventory, and a missing item leaves the cell empty.";
  const setup = cfg.bootstrapDebt
    ? "the starting layouts are bought on credit (the leaderboard's ironman rule): their items are borrowed until the stock is back at 0"
    : cfg.setupFromStock
      ? "the starting layouts are paid from the starting inventory, and a missing item leaves its cell empty"
      : "the starting layouts are built for free (setup does not spend the inventory)";
  return `Ironman: ${setup}; ${later} Base crops and fire are always free.`;
}

const check: Command = {
  name: "check",
  summary: "Is a flows file or layout ready to simulate? Errors, warnings, each plot's steps, the items it places and whether the stock covers them.",
  usage: ["check <flows-file|layout>", "check flows.json --stock 200", "check <layout> --plots 3"],
  groups: ["scenario"],
  notes: [
    "\"placedItems.needed\" counts the paid items (mutation items, Fermento, Dead Plants) the layouts place: per plot the most any one step places, summed over the plots. It is what one full rebuild of every plot needs, and so the least an ironman player should own; what a run really goes through is \"perDay.itemsUsed\" of \"run\". On the normal profile the items are bought as needed (\"money.buildCostOnce\" of \"run\" is the first build).",
    "Nothing is simulated: \"run\" simulates one seed, \"sweep\" many seeds at several online frequencies.",
  ],
  run(ctx, args) {
    const setup = scenarioFromArgs(ctx, args, onePositional(ctx, args, "check"), { allowErrors: true });
    const sc = setup.scenario;
    const errors = setup.issues.filter((i) => i.level === "error").map((i) => `${i.path}: ${i.message}`);
    const warnings = [...setup.warnings, ...settingWarnings(sc)];
    const plots = sc.plots.map((p) => {
      const steps = p.flow.steps.map((st, i) => ({ step: st.label?.trim() || st.id || `Step ${i + 1}`, ...stepContents(st.layout), ...(st.exits.length ? { exits: st.exits.length } : {}) }));
      return {
        plot: p.id,
        ...(p.flow.steps.length > 1 ? { loops: p.flow.loop, startsAt: steps[p.flow.startIndex]?.step } : {}),
        ...(p.script?.source.trim() && p.script.enabled !== false ? { script: true } : {}),
        steps,
      };
    });
    const needed = placedItemsOf(sc);
    const out: Record<string, unknown> = { ok: errors.length === 0 };
    if (errors.length) out.errors = errors;
    if (warnings.length) out.warnings = warnings;
    if (sc.script?.source.trim() && sc.script.enabled !== false) out.controllerScript = true;
    out.plots = plots;
    if (Object.keys(needed).length) {
      const block: Record<string, unknown> = { needed };
      if (sc.settings.profile !== "normal") {
        const short: Record<string, number> = {};
        for (const [item, n] of Object.entries(needed)) {
          const have = sc.startingInventory[item] ?? 0;
          if (have < n) short[item] = n - have;
        }
        block.stockCoversOneRebuild = Object.keys(short).length === 0;
        if (Object.keys(short).length) block.shortForOneRebuild = short;
      }
      block.whatHappens = placementRule(sc);
      out.placedItems = block;
    } else {
      out.placedItems = "none: the layouts place only base crops and free items";
    }
    out.setup = setup.describe;
    return out;
  },
};

// ---- run -------------------------------------------------------------------------------------------

function haltText(state: SimulationState): string | null {
  const h = state.scripts?.halt;
  if (!h) return null;
  const who = h.script === "global" ? "The controller script" : `The ${String(h.script).replace("plot:", "plot ")} script`;
  const where = h.line ? ` (line ${h.line}${h.hook ? `, in ${h.hook}` : ""})` : h.hook ? ` (in ${h.hook})` : "";
  return h.kind === "pause"
    ? `${who} called pause() at cycle ${h.cycle}${where}: the run stopped there, and every number covers only the cycles before it.${h.message ? ` Its message: ${h.message}` : ""}`
    : `${who} stopped with an error at cycle ${h.cycle}${where}: ${h.message}. Every number covers only the cycles before it.`;
}

/** Simulate in slices of 100 cycles (the same state however it is sliced), stopping when a script halts. */
function simulate(ctx: Ctx, sc: Scenario, cycles: number, onCycle?: (s: SimulationState) => boolean | void): SimulationState {
  let state: SimulationState;
  try {
    state = engine.initState(sc).state;
  } catch (e) {
    throw new CliError(`The simulator could not start this scenario: ${e instanceof Error ? e.message : String(e)}`, { hint: `"check" lists every problem.` });
  }
  const started = ctx.now();
  let last = started;
  let done = 0;
  onCycle?.(state); // the moment the starting layouts are built
  while (done < cycles) {
    let stop = false;
    const r = engine.run(state, Math.min(SLICE, cycles - done), { retainEvents: "none", ...(onCycle ? { onCycle: (s: SimulationState) => (stop = onCycle(s) === true) } : {}) });
    state = r.state;
    done += r.cyclesRun;
    if (stop || state.scripts?.halt || r.truncated || r.cyclesRun === 0) break;
    const now = ctx.now();
    if (now - last >= 2000 && done < cycles) {
      last = now;
      ctx.note(`run: cycle ${done} of ${cycles} (${Math.round((now - started) / 1000)} s)`);
    }
  }
  return state;
}

/** The "money.cash" block of a run, from the tracked balance. */
function cashBlock(c: CashResult, days: number): Record<string, unknown> {
  return {
    neededToStart: sig(c.needed, 4),
    lowestOnDay: dp(c.lowestDay, 1),
    ...(c.needed > 0 ? (c.backDay !== null ? { backAboveZeroOnDay: dp(c.backDay, 1) } : { backAboveZero: `not within the ${dp(days, 0)} days of this run (it ends at ${sig(c.end, 4)})` }) : {}),
    what: "Coins in hand against the start, cycle by cycle: sales of crops, drops and mutation items, minus the first layouts and every input bought. Items still held count for nothing. \"neededToStart\" is the deepest point, which can be far more than \"buildCostOnce\" when a flow buys for its later steps before anything sells.",
  };
}
/** A plot with several steps still on its first one after this many cycles gets a note. */
const NEVER_LEFT_CYCLES = 500;

/** Below this many round trips of a flow that goes round, a rate per day depends on where the run stopped. */
const MIN_ROUND_TRIPS = 10;

/** `most` is the command's largest --cycles (run 100000; sweep and compare 20000). */
function fewTripsNote(trips: number, cycles: number, most = 100000): string {
  const wanted = trips > 0 ? Math.ceil(((cycles / trips) * MIN_ROUND_TRIPS) / 1000) * 1000 : 10000;
  const how = cycles >= most ? `this is already the longest run the command allows, so read the figures as rough, or measure with "run --cycles ${Math.min(100000, wanted)}" for a few --seed values` : wanted > most ? `--cycles ${most}, the most this command allows, gets closer` : `about --cycles ${wanted}`;
  return (
    `The flow went round its steps only ${trips === 0 ? "0 times (it never came back to a step)" : `${trips} time${trips === 1 ? "" : "s"}`} in ${cycles} cycles, so the per-day figures depend on where the run happened to stop and can rank two variants the wrong way round. ` +
    `Run long enough for ${MIN_ROUND_TRIPS} or more round trips (${how}).`
  );
}

/**
 * Ironman without the leaderboard's rules builds the starting layouts for free. When they hold paid
 * items the starting stock does not cover, the run is that of a player who already has them in the
 * ground: say so, because an empty-stock run otherwise reads as "works from nothing".
 */
export function freeStartNote(sc: Scenario): string | null {
  const cfg = sc.settings.config;
  if (sc.settings.profile === "normal" || cfg.setupFromStock || cfg.bootstrapDebt) return null;
  const start: Record<string, number> = {};
  for (const p of sc.plots) {
    const step = p.flow.steps[p.flow.startIndex] ?? p.flow.steps[0];
    if (!step) continue;
    for (const pl of resolveLayout(step.layout, data).resolved.plants) {
      if (pl.origin === "placed" && !!data.mutations[pl.kindId]) start[pl.kindId] = (start[pl.kindId] ?? 0) + 1;
    }
  }
  const short = Object.entries(start).filter(([item, n]) => (sc.startingInventory[item] ?? 0) < n).sort((a, b) => b[1] - a[1]);
  if (!short.length) return null;
  const list = short.slice(0, 4).map(([item, n]) => `${n} ${nameOf(item)}`).join(", ") + (short.length > 4 ? ` and ${short.length - 4} more kinds` : "");
  return `The starting layouts hold ${list} that the starting stock does not cover. On ironman the simulator builds the starting layouts for free, so this is the result for a player who already has them placed; a player who owns none cannot start this way. Add --start-from-stock to have the run pay for them out of the stock (what is missing then starts empty). "plan <flows>" says how to get them from nothing, and "leaderboard test" gives the number with that time counted.`;
}

/**
 * Measuring one crop's collection while the layouts plant that crop and the default policy leaves
 * base crops standing: the planted crop is never harvested, so the figure counts only what mutations
 * drop. A player after a collection would harvest it; say how to count it.
 */
export function baseCropNote(sc: Scenario, measure: { by: string; crop?: string }): string | null {
  if (measure.by !== "collection" || !measure.crop) return null;
  const crop = measure.crop;
  const planted = sc.plots.some((p) =>
    p.flow.steps.some((st) => mergePolicies(sc.settings.policies, p.policies, st.policies).baseCropUpkeep === "leaveUntilDecay" && resolveLayout(st.layout, data).resolved.plants.some((pl) => pl.kindId === crop && pl.origin !== "placed"))
  );
  if (!planted) return null;
  return `The layouts plant ${nameOf(crop)}, and base crops are left standing by default (baseCropUpkeep "leaveUntilDecay"), so this figure counts only the ${nameOf(crop)} that mutations drop: the planted ${nameOf(crop)} is not harvested. For a player who harvests base crops at each login, add --policy baseCropUpkeep=harvestWhenGrown (more ${nameOf(crop)}, more effort).`;
}

/**
 * Normal profile, selling by sell order (the default): the figure assumes every sale fills at the
 * lowest sell offer. When buy orders sit far below that, the coins rest on a thin order book. This
 * gives the coins a day if sales only got the buy-order price, when that is at least 15% less, and
 * the item most of the gap comes from.
 */
export function instantSellGap(summaries: readonly RunSummary[], priced: Priced | null): { perDay: number; base: number; item: string; offer: number; order: number; madePerDay: number } | null {
  if (!priced || priced.pricing.sell !== "order" || !summaries.length) return null;
  const instant: Priced = { ...priced, pricing: { ...priced.pricing, sell: "instant" } };
  const base = medianOf(summaries.map((s) => profitPerDay(s, priced)));
  const alt = medianOf(summaries.map((s) => profitPerDay(s, instant)));
  if (base === null || alt === null || base <= 0 || alt > base * 0.85) return null;
  const s = summaries[0];
  const days = s.elapsedSeconds / 86400;
  let top: { item: string; loss: number; offer: number; order: number; n: number } | null = null;
  for (const [item, n] of Object.entries(s.market?.produced ?? {})) {
    const offer = unitPrices(data, item, priced.quotes, priced.pricing).sell;
    const order = unitPrices(data, item, priced.quotes, instant.pricing).sell;
    const loss = n * (offer - order);
    if (loss > 0 && (!top || loss > top.loss)) top = { item, loss, offer, order, n };
  }
  if (!top) return null;
  return { perDay: alt, base, item: top.item, offer: top.offer, order: top.order, madePerDay: days > 0 ? top.n / days : 0 };
}

const instantSellText = (g: NonNullable<ReturnType<typeof instantSellGap>>, who = ""): string =>
  `${who}${sig(g.base, 3)} coins a day assumes every sale fills at the sell-offer price. If sales only get the buy-order price (--sell instant) it is ${sig(g.perDay, 3)}. Most of the gap is ${nameOf(g.item)}: sell offers at ${sig(g.offer, 3)}, buy orders at ${sig(g.order, 3)}, and this makes ${sig(g.madePerDay, 2)} a day. A book that wide is thin, so the higher figure holds only if that many really sell near the offer price: give the player both figures.`;

/** Chloronite items per harvest at a Mining Fortune (the engine's ladder). */
export const chloronitePerHarvest = (mf: number): number => {
  const m = Math.max(0, mf);
  return m >= 2000 ? 4 : m >= 1000 ? 3 + (m - 1000) / 1000 : m >= 500 ? 2 + (m - 500) / 500 : m >= 100 ? 1 + (m - 100) / 400 : m / 100;
};

/** A flow that grows Chloronite at less than the maximum Mining Fortune: say what a harvest gives. */
export function miningFortuneNote(sc: Scenario): string | null {
  const mf = sc.settings.playerStats.miningFortune;
  if (mf >= 2000 || !flowGrows(sc, "chloronite")) return null;
  const n = chloronitePerHarvest(mf);
  return `Mining Fortune is ${mf}: a Chloronite harvest gives ${dp(n, 2)} item${n === 1 ? "" : "s"} on average (4 at 2,000 or more; 3 at 1,000, 2 at 500, 1 at 100, and under 100 only a chance of one${mf < 1 ? ", none at 0" : ""}). Everything that uses Chloronite (Chorus Fruit, Glasscorn, Startlevine) depends on this stat, so ask the player for it before quoting such a flow.`;
}

/** What to say about a plot that stopped going round its steps. */
export function stuckText(s: StuckStep, seeds?: { stuck: number; of: number }, others: readonly StuckStep[] = []): string {
  const also = others.length ? `; so ${others.length === 1 ? "has" : "have"} ${others.map((o) => `plot ${o.plot}, on "${o.step}" for ${o.cycles} cycles`).join(" and ")}` : "";
  const who = seeds
    ? `In ${seeds.stuck} of ${seeds.of} seeds a plot seems to have stopped going round its steps (for example plot ${s.plot}`
    : others.length
      ? `Plots ${[s, ...others].map((o) => o.plot).sort((a, b) => a - b).join(" and ")} seem to have stopped going round their steps (plot ${s.plot}`
      : `Plot ${s.plot} seems to have stopped going round its steps (it`;
  return (
    `${who} has been on step "${s.step}" for ${s.cycles} cycles, where its earlier visits lasted ${s.longestBefore} at most${also}). If an exit that used to fire no longer can, the figures are those of a flow stuck on that step and a longer run will not change them; if the step is only waiting longer for a stock threshold, it is not stuck. ` +
    `"flows show" prints the step's exits and "inspect --cycle N --plot ${s.plot}" the plot. The usual cause of a stuck step is an exit that counts exactly as many spawns or harvests as the step has targets: one plant lost, or one re-mutated in place by Mutation Serendipity (level 10 at the default stats), leaves the count one short for good. A cycles exit beside it as a safety net keeps the flow moving.`
  );
}

/**
 * Does some exit of the scenario read this item's stock? An inventory condition naming the item,
 * or "can't build this layout" on a step whose own layout places the item (that condition reads
 * only what its step places).
 */
function exitsWatch(sc: Scenario, item: string): boolean {
  const reads = (list: readonly Condition[], placesIt: boolean): boolean =>
    list.some((c) => (c.kind === "group" ? reads(c.of, placesIt) : ((c.kind === "inventoryAtLeast" || c.kind === "inventoryBelow") && c.item === item) || (c.kind === "layoutShort" && placesIt)));
  return sc.plots.some((p) =>
    p.flow.steps.some((s) => {
      const placesIt = resolveLayout(s.layout, data).resolved.plants.some((pl) => pl.kindId === item);
      return s.exits.some((e) => reads(e.when, placesIt));
    })
  );
}

/** Is the item a target of some step (so the flow can grow it)? */
function flowGrows(sc: Scenario, item: string): boolean {
  return sc.plots.some((p) => p.flow.steps.some((s) => resolveLayout(s.layout, data).resolved.slots.some((slot) => slot.mutationId === item)));
}

const neverDecays = (id: string): boolean => {
  const def = data.mutations[id];
  return !!def && (decayDaysOf(def) === 0 || minimumMutationsOf(id, data) === "infinite");
};

/** Steps whose harvest policy waits for a decay that never comes: "beforeDecay" on a target that never decays. */
function harvestNeverComes(sc: Scenario): { plot: number; step: string; mutation: string }[] {
  const out: { plot: number; step: string; mutation: string }[] = [];
  for (const p of sc.plots) {
    if (p.script?.source.trim() && p.script.enabled !== false) continue; // a script may harvest by hand
    for (const st of p.flow.steps) {
      if (mergePolicies(sc.settings.policies, p.policies, st.policies).spawnedHarvest !== "beforeDecay") continue;
      const kinds = new Set(resolveLayout(st.layout, data).resolved.slots.map((s) => s.mutationId));
      for (const id of kinds) if (neverDecays(id)) out.push({ plot: p.id, step: st.label?.trim() || st.id, mutation: id });
    }
  }
  return out;
}

/**
 * Exits that wait for several fully grown spawns of a mutation on a step whose harvest policy picks
 * each one as it finishes growing: the count is never reached, so the exit never fires (a script
 * that harvests by hand may change that, so scripted plots are left out).
 */
export function harvestedBeforeCount(sc: Scenario): { plot: number; stepIndex: number; step: string; mutation: string; count: number }[] {
  const out: { plot: number; stepIndex: number; step: string; mutation: string; count: number }[] = [];
  const counts = (list: readonly Condition[]): { mutation: string; count: number }[] =>
    list.flatMap((c) => (c.kind === "group" ? counts(c.of) : c.kind === "fullyGrown" && (c.count ?? 1) >= 2 ? [{ mutation: c.mutationId, count: c.count ?? 1 }] : []));
  for (const p of sc.plots) {
    if (p.script?.source.trim() && p.script.enabled !== false) continue;
    p.flow.steps.forEach((st, i) => {
      if (mergePolicies(sc.settings.policies, p.policies, st.policies).spawnedHarvest !== "whenFullyGrown") return;
      for (const e of st.exits) for (const c of counts(e.when)) if (!out.some((o) => o.plot === p.id && o.stepIndex === i && o.mutation === c.mutation)) out.push({ plot: p.id, stepIndex: i, step: st.label?.trim() || st.id, ...c });
    });
  }
  return out;
}

/** The warning text for `harvestedBeforeCount`, or null. */
function harvestedBeforeCountText(sc: Scenario): string | null {
  const hits = harvestedBeforeCount(sc);
  if (!hits.length) return null;
  const h = hits[0];
  const plots = [...new Set(hits.filter((x) => x.step === h.step && x.mutation === h.mutation).map((x) => x.plot))];
  return `Step "${h.step}" (plot${plots.length === 1 ? "" : "s"} ${plots.join(", ")}) leaves when ${h.count} ${nameOf(h.mutation)} stand fully grown, but its harvest policy is "whenFullyGrown": each one is harvested as it finishes growing, so ${h.count} never stand together and that exit never fires. Give the step "policies": { "spawnedHarvest": "never" } ("flows make FILE --step-policy ${plots.length === sc.plots.length ? "all" : plots[0]}:${h.stepIndex + 1}:spawnedHarvest=never"). A cycles exit alone would move the flow on without the batch it was built for.`;
}

/**
 * All-in Aloe with the auto harvest stage on (the default): say which stage that comes to for this
 * login gap, since nothing else in the result shows it. The stage depends on the gap between logins
 * and on how fast an emptied cell regrows an Aloe, read here from the first Aloe target cell.
 */
function aloeStageNote(state: SimulationState, sc: Scenario): string | null {
  const cfg = sc.settings.config;
  if (!flowGrows(sc, "all_in_aloe")) return null;
  if (!cfg.aloeAutoHarvest) return `All-in Aloe is harvested at the fixed stage ${cfg.aloeHarvestStage} (aloeAutoHarvest is off).`;
  const a = sc.settings.activity;
  if (a.kind !== "everyN") return `All-in Aloe is harvested at the stage the auto setting picks at each login for the gap to the next one (--config aloeAutoHarvest=false --config aloeHarvestStage=N fixes it).`;
  let chance = 0;
  for (const p of sc.plots) {
    const step = p.flow.steps[state.flows.find((f) => f.plotId === p.id)?.stepIndex ?? p.flow.startIndex] ?? p.flow.steps[0];
    const slot = step ? resolveLayout(step.layout, data).resolved.slots.find((s) => s.mutationId === "all_in_aloe") : undefined;
    if (!slot) continue;
    try {
      chance = sanityCheck(state, data, p.id, slot.row, slot.col).entries.find((e) => e.mutationId === "all_in_aloe")?.chance ?? 0;
    } catch {
      chance = 0;
    }
    if (chance > 0) break;
  }
  const stage = aloeHarvestStageFor(Math.max(1, Math.floor(a.n)), chance);
  return `All-in Aloe is harvested at about stage ${stage} here: the auto setting (on by default) picks, for each Aloe at each login, the stage that makes the most for a login every ${a.n} cycle${a.n === 1 ? "" : "s"} and for how fast its cell regrows one, so single Aloes can be taken a stage or two apart. To try a fixed stage, use --config aloeAutoHarvest=false --config aloeHarvestStage=N and "compare".`;
}

/**
 * Settings that cannot work as written, found without running: a harvest that never comes, an exit
 * that waits for plants its own step harvests, a growth chore switched off. "check" lists them;
 * "sweep" and "compare" do too, since a comparison of a file with such a fault measures the fault.
 */
function settingWarnings(sc: Scenario): string[] {
  return [harvestNeverComesText(sc), harvestedBeforeCountText(sc), gateOffText(sc)].filter((w): w is string => !!w);
}

/** The chore each gate switch does, and the mutation that stops growing without it. */
const GATE_CHORES: Record<string, { mutation: string; chore: string; stops: string }> = {
  wakeSnoozling: { mutation: "snoozling", chore: "wake the Snoozling", stops: "it falls asleep at stages 5, 10 and 15 and stops growing until woken" },
  vacuumRat: { mutation: "cheesebite", chore: "vacuum the rat", stops: "a rat stops it at stages 4 and 7 until vacuumed" },
  dischargeThunderling: { mutation: "thunderling", chore: "discharge the Thunderling", stops: "it stops growing at full charge until discharged" },
  noctilumeTime: { mutation: "noctilume", chore: "set the time for the Noctilume", stops: "it grows only on logins where the player sets the time" },
  feedFleshtrap: { mutation: "fleshtrap", chore: "feed the Fleshtrap", stops: "it stops growing when hungry" },
};

/**
 * A growth chore switched off (policy gate.X = false) on a step that grows the mutation needing
 * it: the plant stops part-way and is never harvested. A plot script may do the chore itself, so
 * scripted plots are left out.
 */
export function gateOffText(sc: Scenario): string | null {
  for (const p of sc.plots) {
    if (p.script?.source.trim() && p.script.enabled !== false) continue;
    for (let i = 0; i < p.flow.steps.length; i++) {
      const st = p.flow.steps[i];
      const gates = mergePolicies(sc.settings.policies, p.policies, st.policies).gateInteractions as unknown as Record<string, boolean>;
      const targets = new Set(resolveLayout(st.layout, data).resolved.slots.map((slot) => slot.mutationId));
      for (const [gate, info] of Object.entries(GATE_CHORES)) {
        if (gates[gate] !== false || !targets.has(info.mutation)) continue;
        const plots = sc.plots.filter((q) => q.flow.steps.some((s2) => (mergePolicies(sc.settings.policies, q.policies, s2.policies).gateInteractions as unknown as Record<string, boolean>)[gate] === false && resolveLayout(s2.layout, data).resolved.slots.some((slot) => slot.mutationId === info.mutation))).map((q) => q.id);
        return `The policy gate.${gate} is off where ${nameOf(info.mutation)} is a target (plot${plots.length === 1 ? "" : "s"} ${plots.join(", ")}): the player does not ${info.chore}, and ${info.stops}. So it never finishes growing and is never harvested, while its cell still counts as up. Turn it back on (--policy gate.${gate}=true, or remove it from the file's policies) unless a script does the chore.`;
      }
    }
  }
  return null;
}

/** The warning text for `harvestNeverComes` (one sentence for the scenario), or null. */
function harvestNeverComesText(sc: Scenario): string | null {
  const hits = harvestNeverComes(sc);
  if (!hits.length) return null;
  const kinds = [...new Set(hits.map((h) => nameOf(h.mutation)))];
  const plots = [...new Set(hits.map((h) => h.plot))];
  return `The harvest policy for natural spawns is "beforeDecay" (harvest in the last login before it would decay) where ${kinds.join(" and ")} ${kinds.length === 1 ? "is a target" : "are targets"} (plot${plots.length === 1 ? "" : "s"} ${plots.join(", ")}), and ${kinds.length === 1 ? "it never decays" : "they never decay"}: ${kinds.length === 1 ? "it is" : "they are"} never harvested, the target cells stay full and nothing new spawns. Use spawnedHarvest "whenFullyGrown" (the default), e.g. --policy spawnedHarvest=whenFullyGrown.`;
}

/** A target mutation that spawned, stands fully grown and was never harvested in a long run: say so. */
function neverHarvested(state: SimulationState, sc: Scenario): string | null {
  if (state.cycle < NEVER_LEFT_CYCLES) return null;
  const policy = harvestNeverComesText(sc);
  const s = state.summary;
  const targets = new Set<string>();
  for (const p of sc.plots) for (const st of p.flow.steps) for (const slot of resolveLayout(st.layout, data).resolved.slots) targets.add(slot.mutationId);
  const standing = (id: string) => state.plots.reduce((n, pl) => n + pl.plants.filter((q) => q.kindId === id && q.origin === "spawned" && q.stage >= q.readyStage).length, 0);
  // Spawned, never harvested, and still standing fully grown. (One that is destroyed instead has its own note.)
  const idle = [...targets].filter((id) => (s.spawned[id] ?? 0) > 0 && !(s.harvested[id] ?? 0) && standing(id) > 0);
  if (!idle.length) return null;
  const what = idle.map((id) => `${nameOf(id)} (${s.spawned[id]} spawned, ${standing(id)} standing fully grown)`).join(", ");
  return `Nothing harvested ${what} in ${state.cycle} cycles, so ${idle.length === 1 ? "it earns" : "they earn"} nothing and ${idle.length === 1 ? "its" : "their"} cells stay full; uptime still reads high, because a target cell holding its mutation counts as up. ${policy ?? `Look at the harvest policy ("flows show" prints "defaultActions" and each step's policies; "docs policies" explains them) and at any script that turns the harvest off.`}`;
}

/** A target mutation destroyed (not harvested) a tenth as often as it was harvested, or more: say so and how to find the cause. */
function destroyedTargets(state: SimulationState, sc: Scenario): string | null {
  const targets = new Set<string>();
  for (const p of sc.plots) for (const st of p.flow.steps) for (const s of resolveLayout(st.layout, data).resolved.slots) targets.add(s.mutationId);
  const s = state.summary;
  const hit = [...targets]
    .map((id) => ({ id, destroyed: s.destroyed[id] ?? 0, harvested: s.harvested[id] ?? 0 }))
    .filter((r) => r.destroyed >= 20 && r.destroyed >= 0.1 * r.harvested)
    .sort((a, b) => b.destroyed - a.destroyed)[0];
  if (!hit) return null;
  return `${hit.destroyed.toLocaleString("en-US")} ${nameOf(hit.id)} were destroyed without being harvested (${hit.harvested.toLocaleString("en-US")} were harvested). "events <same arguments> --from 0 --cycles ${state.cycle} --kind destroyed --item ${hit.id} --count" counts them by cause; a step change breaks whatever is still growing on the cells the next step uses.`;
}

function runNotes(state: SimulationState, report: Record<string, unknown>, sc: Scenario): string[] {
  const notes: string[] = [];
  const halt = state.scripts?.halt;
  if (halt) notes.push(halt.kind === "error" ? `A script error stopped the run at cycle ${halt.cycle} (see "stoppedEarly"): fix the script ("script check" reads it) and run again.` : `The run stopped at cycle ${halt.cycle} because a script called pause() (see "stoppedEarly").`);
  const uptime = report.uptime as { percent: number; firstFailure?: string };
  // Under 97% is worth a look; from 97% up a target cell is only briefly empty between a harvest and the next spawn, which is normal.
  if (uptime.percent < 97) notes.push(`Uptime was ${uptime.percent}%: target cells sat empty or blocked part of the time.${uptime.firstFailure ? ` "uptime.firstFailure" says where it started.` : ""} --detail lists every target cell.`);
  // Downtime from placed inputs that decayed while the player was away: the policy that re-places them early may help.
  const down = (report.uptime as { downtimeCellCycles?: Record<string, number> }).downtimeCellCycles;
  const decayedInputs = Object.entries(state.summary.decayed ?? {}).filter(([id, n]) => n > 0 && !!data.mutations[id]).sort((a, b) => b[1] - a[1]);
  const leavesInputs = sc.plots.some((p) => p.flow.steps.some((st) => mergePolicies(sc.settings.policies, p.policies, st.policies).placedUpkeep === "leaveUntilDecay"));
  const everyN = sc.settings.activity.kind === "everyN" ? sc.settings.activity.n : 2;
  // Only when missing neighbours really are most of the downtime (the sentence below says so).
  const downTotal = Object.values(down ?? {}).reduce((a, b) => a + (b ?? 0), 0);
  if (uptime.percent < 99 && down && downTotal > 0 && (down.missingRequirements ?? 0) > downTotal / 2 && decayedInputs.length && leavesInputs && everyN > 1 && !(report.shortOf as unknown[] | undefined)?.length) {
    const [item, n] = decayedInputs[0];
    notes.push(
      `Most of the downtime is targets without their neighbours ("missingRequirements"), and ${n.toLocaleString("en-US")} placed ${nameOf(item)} decayed between logins and were re-placed at the next one. The policy placedUpkeep=replaceBeforeDecay re-places an input at the last login before it would decay, so the gap does not open. It costs a little more effort and inputs; measure it with "compare" (--policy applies to every variant, so write one file with it: "flows make FILE --policy placedUpkeep=replaceBeforeDecay --out with.flows.json"). Inputs destroyed by explosions or overflow are a separate loss the policy does not touch ("lossesInTotal.destroyed").`
    );
  }
  // The same for base crops a target needs: left standing, they rot between logins and the targets beside them wait.
  const decayedCrops = Object.entries(state.summary.decayed ?? {}).filter(([id, n]) => n > 0 && !data.mutations[id] && !!data.crops[id]).sort((a, b) => b[1] - a[1]);
  const leavesCrops = sc.plots.some((p) => p.flow.steps.some((st) => mergePolicies(sc.settings.policies, p.policies, st.policies).baseCropUpkeep === "leaveUntilDecay"));
  if (uptime.percent < 97 && down && downTotal > 0 && (down.missingRequirements ?? 0) > downTotal / 2 && decayedCrops.length && !decayedInputs.length && leavesCrops) {
    const [crop, n] = decayedCrops[0];
    notes.push(
      `Most of the downtime is targets without their neighbours ("missingRequirements"), and ${n.toLocaleString("en-US")} ${nameOf(crop)} rotted where they stood: base crops are left until they decay by default, and a target beside a rotted one waits for the re-plant. The policy baseCropUpkeep=harvestWhenGrown harvests and re-plants them at each login, which keeps the requirement standing and adds their crops; it costs more actions per login. Measure it with "compare" on a file made with "flows make FILE --policy baseCropUpkeep=harvestWhenGrown --out with.flows.json".`
    );
  }
  const short = report.shortOf as { item: string; firstShortAtCycle: number | null }[] | undefined;
  if (short?.length && sc.settings.profile !== "normal") {
    const items = short.slice(0, 3).map((s) => {
      const row = state.ledger[s.item];
      const wanted = (row?.consumed ?? 0) + (row?.shortfall ?? 0);
      return `${nameOf(s.item)} (from cycle ${s.firstShortAtCycle ?? "?"}, about ${Math.ceil(wanted)} placements wanted)`;
    }).join(", ");
    const watched = short.filter((s) => exitsWatch(sc, s.item)).map((s) => nameOf(s.item));
    // Nothing in the flow grows it and no exit reacts to it: once the stock is gone it stays gone.
    const neverGrown = short.filter((s) => !exitsWatch(sc, s.item) && !flowGrows(sc, s.item) && !!data.mutations[s.item]).map((s) => nameOf(s.item));
    notes.push(
      `The inventory ran out of ${items}${short.length > 3 ? ` and ${short.length - 3} more` : ""}, so those cells stayed empty. ` +
        (watched.length ? `The flow has an exit that watches the stock of ${watched.join(", ")}, so running that low may be what it is built to do. ` : "") +
        (neverGrown.length ? `No step of the flow grows ${neverGrown.join(", ")} and no exit watches ${neverGrown.length === 1 ? "it" : "them"}, so a cell that loses one stays empty for good: add a step that grows ${neverGrown.length === 1 ? "it" : "them"}, or stock ${neverGrown.length === 1 ? "it" : "them"}. ` : "") +
        `${watched.length || neverGrown.length ? "Otherwise give" : "Give"} a larger starting stock (--stock N for every placed item, or --stock ITEM=N), or use --profile normal to buy what is missing.`
    );
  }
  const free = freeStartNote(sc);
  if (free) notes.push(free);
  // A harvest that gives several items: "harvested" counts plants, "itemsMade" items.
  const perDayOut = report.perDay as { harvested?: Record<string, unknown>; itemsMade?: Record<string, unknown> } | undefined;
  for (const [id, h] of Object.entries(perDayOut?.harvested ?? {})) {
    const made = perDayOut?.itemsMade?.[id];
    if (typeof h !== "number" || typeof made !== "number" || !data.mutations[id] || h <= 0 || made / h < 1.5) continue;
    const why: Record<string, string> = {
      zombud: "one Zombud item for every Dead Plant in its ring, so items made are close to Dead Plants used",
      magic_jellybean: "one more item for every 12 stages it has grown, up to 10",
      chloronite: "by Mining Fortune, up to 4",
      all_in_aloe: "fragments by stage, 9 to an Aloe",
    };
    notes.push(`${nameOf(id)}: ${sig(h, 3)} plants harvested a day gave ${sig(made, 3)} items a day, ${sig(made / h, 3)} per harvest${why[id] ? ` (${why[id]})` : ""}. "harvested" counts plants; "itemsMade" is what the player ends up with.`);
    break;
  }
  const mining = miningFortuneNote(sc);
  if (mining) notes.push(mining);
  const gateOff = gateOffText(sc);
  if (gateOff) notes.push(gateOff);
  const aloe = aloeStageNote(state, sc);
  if (aloe) notes.push(aloe);
  const lostTargets = destroyedTargets(state, sc);
  if (lostTargets) notes.push(lostTargets);
  if (state.cycle < SHORT_RUN) notes.push(`Only ${state.cycle} cycles were simulated: too short for a steady rate per day. Use --cycles 2000 or more.`);
  const allStuck = halt ? [] : stuckStepsOf(state);
  const stuck = allStuck[0] ?? null;
  if (stuck) notes.push(stuckText(stuck, undefined, allStuck.slice(1)));
  const unharvested = halt ? null : neverHarvested(state, sc);
  if (unharvested) notes.push(unharvested);
  // A plot with several steps that is still on the one it started on, after a long run.
  let neverLeft = false;
  if (!halt && state.cycle >= NEVER_LEFT_CYCLES) {
    const never = sc.plots.filter((p) => {
      const runner = state.flows.find((f) => f.plotId === p.id);
      const start = p.flow.steps[p.flow.startIndex];
      return p.flow.steps.length > 1 && !!start?.exits.length && !!runner && runner.history.filter((h) => !h.skipped).length === 1;
    });
    if (never.length) {
      neverLeft = true;
      const p = never[0];
      const start = p.flow.steps[p.flow.startIndex];
      const stockKinds = (list: readonly Condition[]): boolean => list.length > 0 && list.every((c) => (c.kind === "group" ? stockKinds(c.of) : c.kind === "layoutShort" || c.kind === "inventoryBelow"));
      const waitsForLowStock = start.exits.every((e) => stockKinds(e.when)) && Object.values(sc.startingInventory).some((n) => n >= 1_000_000);
      const early = waitsForLowStock
        ? `That is expected with --stock plenty: the step leaves when its stock runs low, which never happens with a million of everything. The later steps are the flow's way of restocking; to see them run, give a real stock (--stock N or --stock ITEM=N).`
        : harvestedBeforeCount(sc).some((h) => h.plot === p.id && h.stepIndex === p.flow.startIndex) ? harvestedBeforeCountText(sc) : null;
      notes.push(
        `Plot${never.length === 1 ? ` ${p.id}` : `s ${never.map((q) => q.id).join(", ")}`} never left ${never.length === 1 ? "its" : "their"} first step ("${start.label?.trim() || start.id}") in ${state.cycle} cycles, so the later steps never ran. ` +
          (early ?? `If that is not intended, its exit never held: "flows show <file> --step ${p.id}:${p.flow.startIndex + 1}" prints the exit in words, and "inspect --cycle ${state.cycle} --plot ${p.id}" shows what the plot holds against it.`)
      );
    }
  }
  const trips = roundTripsOf(state);
  // Neither a stuck plot nor one that never left its first step is helped by a longer run.
  if (trips !== null && trips < MIN_ROUND_TRIPS && !halt && !stuck && !(neverLeft && trips === 0)) notes.push(fewTripsNote(trips, state.cycle));
  return notes;
}

const runCmd: Command = {
  name: "run",
  summary: "Simulate one seed of a flows file or layout: coins per day, uptime, what was spawned, harvested, made and used.",
  usage: ["run <flows-file|layout>", "run <layout> --plots 3 --stock 500 --every 4", "run flows.json --profile normal --cycles 5000 --detail"],
  options: [
    { flag: "--cycles N", help: `Cycles to simulate, 1 to 100000 (default ${RUN_DEFAULT_CYCLES}).` },
    { flag: "--detail", help: "Also list every target cell with its uptime and why it was down." },
    { flag: "--until ITEM=N ...", help: "Stop as soon as the inventory holds N of ITEM and say when (\"reached\": cycle, day, logins). Several items (comma-separated or repeated) stop when all are held at once, with each one's own first time under \"each\". For \"how long until I have 300 Chloronite\": run the item's layout with the stock the player has (add --start-from-stock when they still have to place the layouts). --cycles is then the longest it may take (default 20000)." },
    { flag: "--top N", help: "Items listed per table (default 12)." },
  ],
  groups: ["scenario", "prices", "measure"],
  notes: [
    "Every measure is printed (coins under \"money\", XP, Sowdust, items made and used under \"perDay\"); --by adds \"measured\", the one asked for.",
    "\"money.coinsPerDay\" is profit per simulated day (24 hours of greenhouse time): on ironman crops at NPC prices minus replaced supplies, mutation items worth 0; on the normal profile everything at Bazaar prices, purchases subtracted. It is the number the Simulator page shows for the same run.",
    "Normal profile: \"money.cash.neededToStart\" is the coins the player must have: the deepest their balance falls before sales catch up, which can be several times \"buildCostOnce\". \"backAboveZeroOnDay\" is the payback time.",
    "Normal profile: \"boughtPerDay\" (inputs bought) and \"placedFromOwnStockPerDay\" (own-made inputs placed instead of sold, at sell price) are already taken off coinsPerDay; \"buildCostOnce\" (the first layouts) is not.",
    "\"inventoryNow\" is what the player holds at the end. With --until, \"reached\" gives the cycle, day and logins it took, for one seed; try two or three --seed values.",
    "\"uptime.percent\" is the share of cycles the target cells held (or could spawn) their mutation. \"sustainable\": false means a target cell was at some point without the neighbours it needs; that happens briefly whenever a placed input decays and is re-placed at the next login, so with uptime near 100% it is not an alarm. \"shortOf\" is the alarm: a placement found the inventory empty.",
    "One seed is one sample: to know how much a number varies, or how it changes with the online frequency, use \"sweep\"; to decide between two set-ups a few percent apart, use \"compare\", because one seed can point the wrong way.",
  ],
  async run(ctx, args) {
    // --until ITEM=N, or several (comma-separated or repeated): the run goes on until every one is held.
    const until: { item: string; n: number }[] = [];
    for (const [k, v] of pairs(flagList(args, "until").flatMap((s) => s.split(",")).map((s) => s.trim()).filter(Boolean), "until")) {
      const n = Number(v);
      if (!(Number.isFinite(n) && n > 0)) throw usage(`--until ${k}=${v}: give ITEM=N with N above 0, e.g. --until chloronite=300.`);
      until.push({ item: itemId(k), n });
    }
    const cycles = intFlag(args, "cycles", until.length ? 20000 : RUN_DEFAULT_CYCLES, 1, 100000);
    const top = intFlag(args, "top", 12, 1, 200);
    const setup = scenarioFromArgs(ctx, args, onePositional(ctx, args, "run"));
    const priced = await pricedFor(ctx, args, setup.scenario.settings.profile);
    const cash = priced ? cashTracker(priced) : null;
    const hits = new Map<string, Record<string, unknown>>();
    const startsFromStock = setup.scenario.settings.config.setupFromStock === true;
    for (const u of until) {
      const had = setup.scenario.startingInventory[u.item] ?? 0;
      // With the start paid from stock the build may spend it, so only refuse when nothing can spend it.
      if (had >= u.n && !startsFromStock) throw usage(`--until ${u.item}=${u.n}: the starting stock already holds ${had} ${nameOf(u.item)}.`, "Give the amount to reach in total, or leave that item out of --stock.");
    }
    const state = simulate(ctx, setup.scenario, cycles, (s) => {
      cash?.onCycle(s);
      if (!until.length || s.cycle === 0) return;
      for (const u of until) {
        if (!hits.has(u.item) && (s.inventory[u.item] ?? 0) >= u.n) hits.set(u.item, { item: u.item, amount: u.n, cycle: s.cycle, day: dp(s.elapsedSeconds / 86400, 1), logins: s.summary.effort?.sessions ?? null });
      }
      // Every amount held at this moment (an item reached earlier may have been spent since).
      return until.every((u) => (s.inventory[u.item] ?? 0) >= u.n);
    });
    const report = runReport(state, priced, { top, detail: flagOn(args, "detail") });
    if (until.length) {
      const allHeld = until.every((u) => (state.inventory[u.item] ?? 0) >= u.n);
      const each = until.map((u) => hits.get(u.item) ?? { item: u.item, amount: u.n, notReached: `after ${state.cycle} cycles the inventory holds ${Math.floor(state.inventory[u.item] ?? 0)}` });
      (report as Record<string, unknown>).reached =
        until.length === 1
          ? (allHeld ? each[0] : { ...each[0], hint: "Raise --cycles, or check \"shortOf\" and the notes: the run may be short of an input." })
          : {
              all: allHeld ? { cycle: state.cycle, day: dp(state.elapsedSeconds / 86400, 1), logins: state.summary.effort?.sessions ?? null } : `not within ${state.cycle} cycles`,
              each,
              ...(allHeld ? {} : { hint: "Raise --cycles, or check \"shortOf\" and the notes: the run may be short of an input, or one item is being spent to make another." }),
            };
    }
    const cashOut = cash?.result();
    if (cashOut && isRecord(report.money)) report.money = { ...report.money, cash: cashBlock(cashOut, state.elapsedSeconds / 86400) };
    if (flag(args, "by") !== undefined) {
      const measure = measureFromArgs(args);
      const made: Record<string, number> = {};
      const used: Record<string, number> = {};
      for (const [item, row] of Object.entries(state.ledger)) {
        if (row.produced > 0) made[item] = row.produced;
        if (row.consumed > 0) used[item] = row.consumed;
      }
      (report as Record<string, unknown>).measured = { what: measureLabel(measure), perDay: sig(measureValue({ summary: state.summary, made, used }, measure, priced), 4) };
    }
    const halted = haltText(state);
    const notes = runNotes(state, report, setup.scenario);
    const gap = instantSellGap([state.summary], priced);
    if (gap) {
      if (isRecord(report.money)) report.money = { ...report.money, coinsPerDayIfInstantSell: sig(gap.perDay, 4) };
      notes.push(instantSellText(gap));
    }
    return {
      ...(halted ? { stoppedEarly: halted } : {}),
      setup: setup.describe,
      ...(setup.warnings.length ? { warnings: setup.warnings } : {}),
      ...report,
      ...(notes.length ? { notes } : {}),
    };
  },
};

// ---- sweep and compare ------------------------------------------------------------------------------

const PRESETS: Record<string, number> = Object.fromEntries(SEED_PRESETS.map((p) => [p.label.toLowerCase(), p.seeds]));

function seedsFlag(args: Args): number {
  const raw = flag(args, "seeds");
  if (raw === undefined) return DEFAULT_SWEEP_SEEDS;
  const preset = PRESETS[raw.toLowerCase()];
  if (preset !== undefined) return preset;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < MIN_SWEEP_SEEDS || n > MAX_SWEEP_SEEDS) {
    throw usage(`--seeds must be a whole number from ${MIN_SWEEP_SEEDS} to ${MAX_SWEEP_SEEDS}, or one of ${Object.keys(PRESETS).join(", ")} (got "${raw}").`);
  }
  return n;
}

const SWEEP_OPTIONS = [
  { flag: "--seeds N", help: `Seeds per frequency, ${MIN_SWEEP_SEEDS} to ${MAX_SWEEP_SEEDS}, or a preset: ${SEED_PRESETS.map((p) => `${p.label.toLowerCase()} (${p.seeds})`).join(", ")}. Default ${DEFAULT_SWEEP_SEEDS}, the page's Standard.` },
  { flag: "--cycles N", help: `Cycles per run, ${MIN_SWEEP_CYCLES} to ${MAX_SWEEP_CYCLES} (default ${DEFAULT_SWEEP_CYCLES}).` },
  { flag: "--give-or-take HOURS", help: "With --every-hours H: the player's logins vary by this much, so every whole number of cycles from H minus to H plus this many hours is run. For \"about every 5 hours, sometimes an hour off\": --every-hours 5 --give-or-take 1." },
];

function everyList(args: Args, fallback: readonly number[]): number[] {
  return intListFlag(args, "every", fallback, 1, 1000).sort((a, b) => a - b);
}

interface Batch {
  runs: SweepRun[];
  results: SimResult[];
}

/**
 * `OWN` in a frequency list means "each scenario's own schedule": the hours of --online, or the
 * every-N that --every-hours worked out for that scenario (it can differ between variants, since
 * the cycle length depends on what each plants).
 */
const OWN = 0;

/** The frequencies to run: a list of every-N, or [OWN] when --online or --every-hours sets the schedule. */
function schedulesFlag(args: Args, fallback: readonly number[]): number[] {
  const own = ["online", "online-at", "every-hours"].filter((n) => flag(args, n) !== undefined);
  if (!own.length) return everyList(args, fallback);
  if (flag(args, "every") !== undefined) throw usage(`Give --every (a list of frequencies to test) or --${own[0]} (one schedule for every run), not both.`);
  return [OWN];
}

/** Run every (frequency, seed) of each scenario on the task pool; results come back grouped by scenario. */
async function runBatches(ctx: Ctx, args: Args, scenarios: Scenario[], everys: number[], seeds: number[], cycles: number, label: string, priced: Priced | null = null): Promise<Batch[]> {
  const tasks: SimTask[] = [];
  const at = (sc: Scenario, every: number, seed: number): Scenario => (every === OWN ? { ...sc, settings: { ...sc.settings, seed } } : sweepScenario(sc, every, seed));
  // Seed-major, like the page: every frequency fills in together.
  for (const seed of seeds) for (const every of everys) scenarios.forEach((sc, v) => tasks.push({ kind: "sim", scenario: at(sc, every, seed), cycles, tag: { v, every, seed }, ...(priced && sc.settings.profile === "normal" ? { cash: { quotes: priced.quotes, pricing: priced.pricing } } : {}) }));
  const started = ctx.now();
  const results = await ctx.runTasks<SimResult>(tasks, jobsFlag(ctx, args), progressNotes(ctx, label));
  ctx.note(`${label}: ${tasks.length} runs in ${Math.round((ctx.now() - started) / 100) / 10} s`);
  return scenarios.map((_, v) => {
    const mine = results.filter((r) => r.tag?.v === v);
    return { results: mine, runs: mine.map((r) => ({ every: Number(r.tag!.every), seed: Number(r.tag!.seed), ok: r.ok, error: r.error, summary: r.summary })) };
  });
}

/** The "setup.online" of a sweep or comparison: every run's schedule is one of the tested frequencies, or the scenario's own. */
const testedOnline = (everys: number[], own: unknown): unknown =>
  everys[0] === OWN ? own : everys.length === 1 ? (everys[0] === 1 ? "every cycle" : `every ${everys[0]} cycles`) : `each of every ${everys.join(", ")} cycles (see "frequencies")`;

/** Average hours between logins of the finished runs, from what happened (works for any schedule). */
function hoursBetweenLogins(results: readonly SimResult[]): number | null {
  let seconds = 0;
  let logins = 0;
  for (const r of results) {
    if (!r.ok || !r.summary) continue;
    seconds += r.summary.elapsedSeconds;
    logins += r.summary.effort?.sessions ?? 0;
  }
  return logins > 0 ? seconds / logins / 3600 : null;
}

const medianOf = (values: number[]): number | null => (values.length ? quantile([...values].sort((a, b) => a - b), 0.5) : null);

/** One frequency's row for one scenario. `online` describes the scenario's own schedule (used when the row is OWN). */
function row(point: SweepPoint, batch: Batch, hoursPerCycle: number | null, online: unknown, coins?: { priced: Priced | null; beside: boolean }): Record<string, unknown> {
  const at = batch.results.filter((r) => Number(r.tag?.every) === point.every);
  const finished = at.filter((r) => r.ok && r.summary);
  const uptime = medianOf(finished.map((r) => uptimeOf(r.summary!)));
  const firstError = at.find((r) => !r.ok)?.error;
  const between = point.every === OWN ? hoursBetweenLogins(at) : hoursPerCycle !== null ? point.every * hoursPerCycle : null;
  const out: Record<string, unknown> = {
    ...(point.every === OWN ? { online } : { every: point.every }),
    ...(between !== null ? { hoursBetweenLogins: dp(between, 2) } : {}),
    median: point.profitPerDay === null ? null : sig(point.profitPerDay, 4),
  };
  if (point.dist) {
    out.mean = sig(point.dist.mean, 4);
    out.range90 = [sig(point.dist.lo, 4), sig(point.dist.hi, 4)];
  }
  out.seedsFinished = point.n ?? 0;
  if (point.failed) {
    out.seedsFailed = point.failed;
    if (firstError) out.firstError = firstError;
  }
  if (uptime !== null) out.uptimePercent = percentFloor(uptime);
  // Measuring something other than coins: the coins still matter (a flow can top a count and lose money).
  if (coins?.beside) {
    const c = medianOf(finished.map((r) => profitPerDay(r.summary!, coins.priced)));
    if (c !== null) out.coinsPerDay = sig(c, 4);
  }
  const gap = instantSellGap(finished.map((r) => r.summary!), coins?.priced ?? null);
  if (gap) out.coinsPerDayIfInstantSell = sig(gap.perDay, 4);
  // Normal profile: the money the player needs in hand, and when it is back (medians over the seeds).
  const cashes = finished.map((r) => r.cash).filter((c): c is CashResult => !!c);
  if (cashes.length) {
    out.cashNeededToStart = sig(medianOf(cashes.map((c) => c.needed)) ?? 0, 4);
    const backs = cashes.map((c) => c.backDay).filter((d): d is number => d !== null);
    if (backs.length === cashes.length) out.backAboveZeroOnDay = dp(medianOf(backs) ?? 0, 1);
    else if (cashes.some((c) => c.needed > 0)) out.backAboveZero = `not within the run in ${cashes.length - backs.length} of ${cashes.length} seeds`;
  }
  const short = finished.filter((r) => (r.summary!.debtEvents ?? 0) > 0).length;
  if (short) {
    out.seedsShortOfStock = short;
    // The median over the finished seeds of what each item's placements missed per day, largest first.
    const items = new Set(finished.flatMap((r) => Object.keys(r.missed ?? {})));
    const missed = [...items]
      .map((item) => [item, medianOf(finished.map((r) => ((r.missed?.[item] ?? 0) / Math.max(1, r.summary!.elapsedSeconds)) * 86400)) ?? 0] as const)
      .filter(([, n]) => n > 0)
      .sort((a, b) => b[1] - a[1]);
    // Always printed with seedsShortOfStock: an empty object would leave "was anything lost?" open.
    out.missedPerDay = missed.length ? Object.fromEntries(missed.slice(0, 4).map(([item, n]) => [item, sig(n, 3)])) : "under one placement a day in the median seed (a moment at zero, nothing that shows in the figures)";
    // When the stock first ran out (median over the seeds that ran short), and of what.
    const firsts = finished.map((r) => r.firstShort).filter((f): f is { cycle: number; item: string } => !!f);
    const at0 = medianOf(firsts.map((f) => f.cycle));
    if (at0 !== null && firsts.length) {
      const cyclesRun = Math.max(...finished.map((r) => r.cycles));
      const daysRun = Math.max(...finished.map((r) => r.summary!.elapsedSeconds)) / 86400;
      out.firstShortOf = { item: firsts[0].item, cycle: Math.round(at0), day: dp((at0 / Math.max(1, cyclesRun)) * daysRun, 1) };
    }
  }
  const unsustainable = finished.filter((r) => !r.sustainable).length;
  if (unsustainable) out.seedsWithRequirementGaps = unsustainable;
  if (point.effortPerDay != null) out.effortPerDay = dp(point.effortPerDay, 1);
  if (point.effortAvg != null) out.effortPerLogin = dp(point.effortAvg, 1);
  const trips = finished.map((r) => r.roundTrips).filter((n): n is number => n !== null);
  if (trips.length) out.roundTrips = Math.min(...trips);
  const stuck = finished.filter((r) => r.stuck);
  if (stuck.length) out.seedsStuckOnAStep = stuck.length;
  const neverLeft = finished.filter((r) => r.neverLeft).length;
  if (neverLeft) out.seedsNeverLeftFirstStep = neverLeft;
  return out;
}

/** A note when a flow that goes round its steps completed too few round trips for a steady rate. */
function tripsNote(rows: readonly Record<string, unknown>[], cycles: number): string | null {
  const few = rows.filter((r) => typeof r.roundTrips === "number" && r.roundTrips < MIN_ROUND_TRIPS).sort((a, b) => Number(a.roundTrips) - Number(b.roundTrips));
  if (!few.length) return null;
  const row = few[0];
  const who = typeof row.name === "string" ? `Variant "${row.name}": ` : typeof row.every === "number" ? `At every ${row.every}: ` : "";
  if (typeof row.seedsStuckOnAStep === "number") return null; // said by stuckNote, which names the step
  if (row.roundTrips === 0 && typeof row.seedsNeverLeftFirstStep === "number") {
    return `${who}a plot never left its first step in ${cycles} cycles (${row.seedsNeverLeftFirstStep} seed${row.seedsNeverLeftFirstStep === 1 ? "" : "s"}), so the later steps never ran and a longer run will not change that. "run" on the file names the plot and step, and "check" warns when the step's own harvest keeps its exit from being reached.`;
  }
  // Short of stock and hardly moving: the flow may be waiting for an item, and then a longer run only waits longer.
  const missed = typeof row.missedPerDay === "object" && row.missedPerDay ? Object.keys(row.missedPerDay as Record<string, number>) : [];
  if (missed.length) {
    return `${who}the flow went round its steps only ${row.roundTrips} time${row.roundTrips === 1 ? "" : "s"} in ${cycles} cycles, and it ran short of ${missed.map(nameOf).join(", ")} in ${row.seedsShortOfStock} seed${row.seedsShortOfStock === 1 ? "" : "s"}. If a step is waiting for an item the inventory cannot give, it is stalled and a longer run will not change the picture ("run" on it shows "plots[].stepTimeShare" and "shortOf"): give it the stock, or read it as a flow that stalls from this inventory. Otherwise run long enough for ${MIN_ROUND_TRIPS} or more round trips.`;
  }
  return `${who}${fewTripsNote(Number(row.roundTrips), cycles, MAX_SWEEP_CYCLES)}`;
}

/**
 * A note when a starting stock ran out part-way through the run: the per-day figures then average
 * a stocked stretch and an empty one, which says how long the stock lasts, not how good the design is.
 */
function ranOutNote(rows: readonly Record<string, unknown>[], cycles: number, scOf?: (row: Record<string, unknown>) => Scenario | undefined): string | null {
  const hit = rows.filter((r) => r.firstShortOf).sort((a, b) => (a.firstShortOf as { cycle: number }).cycle - (b.firstShortOf as { cycle: number }).cycle)[0];
  if (!hit) return null;
  const f = hit.firstShortOf as { item: string; cycle: number; day: number };
  const who = typeof hit.name === "string" ? `Variant "${hit.name}"` : typeof hit.every === "number" ? `At every ${hit.every}, the run` : "The run";
  // --stock plenty stocks what the layouts place. An item a script places, or one the flow is meant
  // to grow for itself, is not covered, so "use plenty" would be the wrong advice.
  const hitSc = scOf?.(hit);
  const stock = hitSc?.startingInventory ?? {};
  const plentyGiven = Object.values(stock).some((n) => n >= 1_000_000);
  if (hitSc && flowGrows(hitSc, f.item) && exitsWatch(hitSc, f.item)) {
    const missed = typeof hit.missedPerDay === "object" && hit.missedPerDay ? (hit.missedPerDay as Record<string, number>)[f.item] : undefined;
    return `${who} first found no ${nameOf(f.item)} at cycle ${f.cycle}. The flow grows ${nameOf(f.item)} itself and an exit watches its stock, so running low is how it decides to regrow it; this is the flow working. What matters is "missedPerDay"${missed !== undefined ? ` (${missed} a day here)` : ""}: a fraction of a placement a day is a small gap, several a day means the supply step is too small or starts too late.`;
  }
  if (plentyGiven && (stock[f.item] ?? 0) < 1_000_000) {
    return `${who} ran short of ${nameOf(f.item)} from about cycle ${f.cycle} although --stock plenty was given. "plenty" stocks the items the layouts place; ${nameOf(f.item)} is not one of them here (a script places it, or the flow is meant to grow it and uses more than it makes). If the player owns it, add it: --stock plenty,${f.item}=N. Otherwise this shortage is part of the flow, and the figures are right as they are.`;
  }
  if (f.cycle < 20) {
    return `${who} was short of ${nameOf(f.item)} from cycle ${f.cycle}, almost from the start: this stock does not cover what the flow places after its starting layouts ("check" with the same options lists "shortForOneRebuild"). The figures are of a flow that never fully got going, so do not quote them as what the flow earns. Either the player needs those items first ("plan" says how to make them), or measure the design with --stock plenty.`;
  }
  return `${who} had what it needed until about cycle ${f.cycle} (day ${f.day}), when the stock of ${nameOf(f.item)} ran out; from then on those placements went without. The per-day figures and the uptime average both stretches over ${cycles} cycles, so they say how far this stock goes, not how good the design is. For the design itself use --stock plenty; for the player, say the stock lasts about ${f.day} days at this rate.`;
}

/** A note when a plot stopped going round its steps in some seeds of a row. */
function stuckNote(rows: readonly Record<string, unknown>[], batchOf: (row: Record<string, unknown>) => Batch, everyOf: (row: Record<string, unknown>) => number): string | null {
  for (const row of rows) {
    if (typeof row.seedsStuckOnAStep !== "number") continue;
    const at = batchOf(row).results.filter((r) => Number(r.tag?.every) === everyOf(row) && r.ok);
    const worst = at.map((r) => r.stuck).filter((s): s is StuckStep => !!s).sort((a, b) => b.cycles - a.cycles)[0];
    if (!worst) continue;
    const who = typeof row.name === "string" ? `Variant "${row.name}": ` : typeof row.every === "number" ? `At every ${row.every}: ` : "";
    return `${who}${stuckText(worst, { stuck: row.seedsStuckOnAStep, of: at.length })}`;
  }
  return null;
}

/** The value of a finished run's summary under a measure (the batch's results are found by their summary object). */
function valueOf(metric: Measure, priced: Priced | null, batches: Batch[]): (s: RunSummary) => number {
  const bySummary = new Map<RunSummary, SimResult>();
  for (const b of batches) for (const r of b.results) if (r.summary) bySummary.set(r.summary, r);
  return (s) => {
    const r = bySummary.get(s);
    return measureValue({ summary: s, made: r?.made ?? {}, used: r?.used ?? {} }, metric, priced);
  };
}

/** A flows file with its own time-window schedule, swept over frequencies: say the schedule was replaced. */
const scheduleNote = (sc: Scenario, everys: number[]): string | null =>
  everys[0] !== OWN && sc.settings.activity.kind === "windows"
    ? "The flows file's own online schedule (time windows) is replaced by \"every N cycles\" in every run here. To run at those hours instead, pass them with --online."
    : null;

const sweep: Command = {
  name: "sweep",
  summary: "The Simulator's \"profit by online frequency\" chart as a table: the scenario re-run at every N cycles for several N, many seeds each.",
  usage: ["sweep <flows-file|layout>", "sweep <layout> --plots 3 --stock 500 --seeds 5 --cycles 1000", "sweep flows.json --every 1,4,12 --seeds thorough --by xp"],
  options: SWEEP_OPTIONS,
  groups: ["scenario", "prices", "measure", "parallel"],
  notes: [
    `--every here takes a list of frequencies, e.g. --every 1,4,12 (default ${SWEEP_EVERY.join(",")}, the page's grid). Each run replaces the scenario's own online schedule with "online every N cycles". With --every-hours H or --online HOURS instead, the sweep runs that one schedule over the seeds.`,
    "Seeds are the scenario's seed (--seed, else the file's, else 12345) and the ones after it, so a sweep repeats exactly.",
    "Per frequency: \"median\", \"mean\" and \"range90\" (90% of seeds land inside it) of the measured value per day over the finished seeds; \"uptimePercent\", \"effortPerDay\" (weighted player actions a day, over every login: the site's effort number) and \"effortPerLogin\" (per login) are medians. \"seedsShortOfStock\" counts seeds where a placement found the inventory empty (the thing to worry about on ironman), and \"missedPerDay\" how many placements a day went without, per item (median over the seeds): a fraction of one a day is a small gap, not a stall; \"seedsWithRequirementGaps\" counts seeds where a target cell was at some point without the neighbours it needs, which also happens briefly whenever a placed input decays and is re-placed at the next login, so on its own it is not an alarm. \"hoursBetweenLogins\" is N times the average cycle length. \"roundTrips\" appears for a flow that goes round its steps: with fewer than 10 the rate depends on where the run stopped, so raise --cycles. \"seedsStuckOnAStep\" counts seeds where a plot seems to have stopped going round (it has sat on one step three times longer than ever before): the notes name the step and say how to tell a stuck step from a slow one.",
    "\"summary.lossVsEvery1Percent\" is how much lower each frequency's median is than the every-1 median; a negative number means that frequency did better than every 1 (usually noise from few seeds or a short run, sometimes real: some flows suit a slower rhythm).",
  ],
  async run(ctx, args) {
    let everys = schedulesFlag(args, SWEEP_EVERY);
    const seedsN = seedsFlag(args);
    const cycles = intFlag(args, "cycles", DEFAULT_SWEEP_CYCLES, MIN_SWEEP_CYCLES, MAX_SWEEP_CYCLES);
    const metric = measureFromArgs(args);
    const setup = scenarioFromArgs(ctx, without(args, "every"), onePositional(ctx, args, "sweep"));
    const byHours = hoursFrequencies(args, [setup]);
    if (byHours) everys = byHours.everys;
    const sc = setup.scenario;
    const priced = await pricedFor(ctx, args, sc.settings.profile);
    const seeds = sweepSeeds(sc.settings.seed, seedsN);
    const [batch] = await runBatches(ctx, args, [sc], everys, seeds, cycles, "sweep", priced);
    const points = sweepPoints(batch.runs, valueOf(metric, priced, [batch]), everys);
    const hours = sweepHoursPerCycle(batch.runs);
    const frequencies = points.map((p) => row(p, batch, hours, setup.describe.online, { priced, beside: metric.by !== "coins" }));

    const valued = points.filter((p) => p.profitPerDay !== null);
    const summary: Record<string, unknown> = {};
    if (valued.length) {
      const best = valued.reduce((a, b) => (b.profitPerDay! > a.profitPerDay! ? b : a));
      if (best.every !== OWN) summary.bestEvery = best.every;
      summary[best.every === OWN ? "median" : "bestMedian"] = sig(best.profitPerDay!, 4);
      const base = points.find((p) => p.every === 1);
      if (base?.profitPerDay != null && base.profitPerDay !== 0 && points.length > 1) {
        summary.lossVsEvery1Percent = Object.fromEntries(points.filter((p) => p.every !== 1 && p.profitPerDay !== null).map((p) => [String(p.every), dp(((base.profitPerDay! - p.profitPerDay!) / Math.abs(base.profitPerDay!)) * 100, 1)]));
      }
    }
    const notes: string[] = [];
    if (byHours) notes.push(byHours.note);
    const sched = scheduleNote(sc, everys);
    if (sched) notes.push(sched);
    const free = freeStartNote(sc);
    if (free) notes.push(free);
    const cropNote = baseCropNote(sc, metric as { by: string; crop?: string });
    if (cropNote) notes.push(cropNote);
    const ranOut = ranOutNote(frequencies, cycles, () => sc);
    if (ranOut) notes.push(ranOut);
    const gapAt = frequencies.find((f) => f.coinsPerDayIfInstantSell !== undefined);
    if (gapAt) {
      const g = instantSellGap(batch.results.filter((r) => r.ok && r.summary && (gapAt.every === undefined || Number(r.tag?.every) === gapAt.every)).map((r) => r.summary!), priced);
      if (g) notes.push(instantSellText(g, typeof gapAt.every === "number" ? `At every ${gapAt.every}: ` : ""));
    }
    const mining = miningFortuneNote(sc);
    if (mining) notes.push(mining);
    const stuck = stuckNote(frequencies, () => batch, (r) => (typeof r.every === "number" ? r.every : OWN));
    if (stuck) notes.push(stuck);
    const trips = tripsNote(frequencies, cycles);
    if (trips) notes.push(trips);
    const failed = batch.runs.filter((r) => !r.ok);
    if (failed.length) notes.push(`${failed.length} of ${batch.runs.length} runs did not finish (first: ${failed[0].error}); they are left out of the numbers.`);
    if (seedsN < 5) notes.push(`Only ${seedsN} seed${seedsN === 1 ? "" : "s"} per frequency: the median and range are rough. --seeds standard (20) gives steady numbers.`);
    return {
      metric: measureLabel(metric),
      summary,
      frequencies,
      seeds: { count: seeds.length, first: seeds[0] },
      cycles,
      setup: { ...setup.describe, online: testedOnline(everys, setup.describe.online) },
      ...(setup.warnings.length || settingWarnings(sc).length ? { warnings: [...setup.warnings, ...settingWarnings(sc)] } : {}),
      ...(priced ? { prices: priced.describe } : {}),
      ...(notes.length ? { notes } : {}),
    };
  },
};

/** "name=path" -> { name, path }; a plain path or layout keeps its own name. */
function variantArg(ctx: Ctx, raw: string, i: number): { name: string; path: string } {
  const eq = raw.indexOf("=");
  if (eq > 0 && !/^https?:/i.test(raw) && !ctx.exists(ctx.resolve(raw))) {
    const name = raw.slice(0, eq).trim();
    const path = raw.slice(eq + 1).trim();
    if (/^[A-Za-z][\w .-]{0,39}$/.test(name) && path) return { name, path };
  }
  const isFile = raw !== "-" && !/^https?:/i.test(raw) && ctx.exists(ctx.resolve(raw));
  const base = isFile ? raw.replace(/\\/g, "/").split("/").pop()!.replace(/\.flows\.json$|\.json$|\.txt$/i, "") : `variant ${i + 1}`;
  return { name: base || `variant ${i + 1}`, path: raw };
}

/** Setup facts that differ from the first variant's. */
function differences(first: Record<string, unknown>, other: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const k of new Set([...Object.keys(first), ...Object.keys(other)])) if (JSON.stringify(first[k]) !== JSON.stringify(other[k])) out[k] = other[k] ?? "the defaults (the first variant has its own)";
  return out;
}

/**
 * --every-hours in a sweep, comparison or ranking. Each scenario would turn the hours into its own
 * whole number of cycles, and two whose cycles differ by a few percent can land on different sides
 * of a half, which compares two login habits instead of two flows; so every scenario uses the same
 * numbers, from the average cycle length. Hours that are not near a whole number of cycles give
 * both neighbours, since one cycle more or less can change a result completely. Null without the option.
 */
export function hoursFrequencies(args: Args, setups: Setup[]): { everys: number[]; nearest: number; note: string } | null {
  const hours = Number(flag(args, "every-hours"));
  if (flag(args, "every-hours") === undefined || !Number.isFinite(hours)) return null;
  const lengths = setups.map((s) => startingCycleHours(s.scenario)).filter((h): h is number => h !== null && h > 0);
  if (!lengths.length) return null;
  const mean = lengths.reduce((a, b) => a + b, 0) / lengths.length;
  const x = hours / mean;
  const nearest = Math.max(1, Math.round(x));
  const slackRaw = flag(args, "give-or-take");
  const slack = slackRaw === undefined ? 0 : Number(slackRaw);
  if (slackRaw !== undefined && !(Number.isFinite(slack) && slack >= 0 && slack < hours)) throw usage(`--give-or-take must be a number of hours from 0 to below --every-hours (got "${slackRaw}").`);
  // Close to a whole number of cycles: that one. Otherwise both neighbours, because one cycle more
  // or less can change a result completely (a harvest window, a decay timer). With --give-or-take,
  // every whole number of cycles from the earliest to the latest login.
  const span = (lo: number, hi: number): number[] => Array.from({ length: Math.max(1, hi - lo + 1) }, (_, i) => lo + i);
  const everys = slack > 0
    ? span(Math.max(1, Math.floor((hours - slack) / mean + 0.15)), Math.max(1, Math.ceil((hours + slack) / mean - 0.15)))
    : Math.abs(x - nearest) < 0.15 ? [nearest] : [...new Set([Math.max(1, Math.floor(x)), Math.max(1, Math.ceil(x))])];
  const hh = (n: number) => `every ${n} (${dp(n * mean, 1)} h)`;
  const differ = lengths.length > 1 && Math.max(...lengths) - Math.min(...lengths) > 0.01;
  const note =
    slack > 0
      ? `--every-hours ${hours} --give-or-take ${slack}: logins from ${dp(hours - slack, 1)} to ${dp(hours + slack, 1)} h apart are ${everys.map(hh).join(", ")} (a cycle is ${dp(mean, 2)} h${differ ? " on average over the variants" : ""}), and each was run as a steady habit. A player whose gaps move around inside that range gets a mix of these rows, so judge a pick by its worst row, not its best.`
      : everys.length === 1
      ? `--every-hours ${hours}: a cycle is ${dp(mean, 2)} h${differ ? " on average over the variants" : ""}, so every run logs in ${hh(nearest)}.`
      : `--every-hours ${hours} falls between two whole numbers of cycles (a cycle is ${dp(mean, 2)} h${differ ? " on average over the variants" : ""}), so both were run: ${hh(everys[0])} and ${hh(everys[1])}. The player's figure lies between them. When the two differ a lot, say so: a login that comes one cycle early or late lands on the other one.`;
  // Every scenario carries the same schedule, so nothing reads as a difference between variants.
  for (const s of setups) {
    s.scenario = { ...s.scenario, settings: { ...s.scenario.settings, activity: { kind: "everyN", n: nearest, offset: 0 } } };
    s.describe = { ...s.describe, online: nearest === 1 ? "every cycle" : `every ${nearest} cycles`, everyHours: note };
  }
  return { everys, nearest, note };
}
const compare: Command = {
  name: "compare",
  summary: "Is change X worth it? The same seeds for two or more flows files or layouts under identical settings, with a better / worse / tie verdict.",
  usage: [
    "compare <A> <B> [more...]",
    "compare base=before.flows.json new=after.flows.json --seeds 20",
    "compare <layoutA> <layoutB> --plots 3 --stock 500 --every 1,4",
  ],
  options: [...SWEEP_OPTIONS, { flag: "--stock-for VARIANT=STOCK ...", help: "A starting stock for one variant only, on top of --stock: VARIANT is its name, STOCK what --stock takes (plenty, N, ITEM=N,ITEM=N). For variants that must not share a stock, e.g. a flow that grows its own input against a plot that is handed it. Repeatable." }],
  groups: ["scenario", "prices", "measure", "parallel"],
  notes: [
    "Each argument is a flows file or a layout, optionally named as name=path. Every scenario option applies to every variant, and every variant runs the same seed numbers.",
    "--every here takes one frequency or a list (default: 1): each run replaces the variant's own schedule with \"online every N cycles\". With --every-hours H or --online HOURS instead, every run uses that schedule; --every-hours becomes one whole number of cycles for all the variants (a cycle's length depends a little on what each plants, so \"hoursBetweenLogins\" shows each variant's own hours).",
    "\"roundTrips\" appears for a flow that goes round its steps: how many times it completed the loop. With fewer than 10 the rate depends on where the run stopped and a verdict can come out the wrong way round: raise --cycles (up to 20000). \"seedsStuckOnAStep\" counts seeds where a plot seems to have stopped going round (it has sat on one step three times longer than ever before): the notes name the step and say how to tell a stuck step from a slow one.",
    "\"differences\" compare each variant with the first: \"meanDiff\" and \"meanDiffPercent\" (of the first's mean), and a \"verdict\". \"better\" or \"worse\" means the difference of the means is larger than 1.96 combined standard errors (about 95% sure it is real); \"tie\" means the difference is within what different seeds give by chance, so more seeds (--seeds thorough or deep) or longer runs (--cycles) are needed to tell them apart, or the change makes no real difference. \"borderline\" appears when the difference is within a third of the margin on either side of it: the word could flip with other seeds, so report the size, not the word.",
    "\"effortPerDayDiff\" is the change in weighted player actions a day (the site's effort number) and \"effortPerLoginDiff\" the change per login: a change that earns more may cost the player more work.",
    "Normal profile: each variant also has \"cashNeededToStart\" (the deepest the player's balance falls below where it started, counting the first layouts and every input bought before sales catch up: the money they must have) and \"backAboveZeroOnDay\" (the payback time), both medians over the seeds.",
    "Per variant: \"seedsShortOfStock\" counts seeds where a placement found the inventory empty and \"missedPerDay\" how many placements a day went without (the thing to worry about on ironman); \"seedsWithRequirementGaps\" counts seeds where a target cell was at some point without the neighbours it needs, which happens briefly whenever a placed input decays and is re-placed at the next login, so with uptime near 100% it is not an alarm.",
  ],
  async run(ctx, args) {
    if (args._.length < 2) throw usage(`"compare" needs at least two flows files or layouts (got ${args._.length}).`, `For one, use "sweep" or "run".`);
    let everys = schedulesFlag(args, [1]);
    const seedsN = seedsFlag(args);
    const cycles = intFlag(args, "cycles", DEFAULT_SWEEP_CYCLES, MIN_SWEEP_CYCLES, MAX_SWEEP_CYCLES);
    const metric = measureFromArgs(args);
    const base = without(args, "every", "stock-for");
    const named = args._.map((raw, i) => variantArg(ctx, raw, i));
    const used = new Set<string>();
    for (const v of named) {
      let n = v.name;
      for (let k = 2; used.has(n); k++) n = `${v.name} (${k})`;
      v.name = n;
      used.add(n);
    }
    // --stock-for NAME=...: that variant's own stock, on top of the shared --stock.
    const ownStock = new Map<string, string[]>();
    for (const raw of flagList(args, "stock-for")) {
      const eq = raw.indexOf("=");
      const name = eq > 0 ? raw.slice(0, eq).trim() : "";
      const hit = named.find((v) => v.name.toLowerCase() === name.toLowerCase());
      if (!hit || eq === raw.length - 1) throw usage(`--stock-for "${raw}": give VARIANT=STOCK, where VARIANT is one of ${named.map((v) => v.name).join(", ")}.`, `For example --stock-for ${named[0].name}=plenty or --stock-for ${named[0].name}=soggybud=5000,noctilume=5000.`);
      ownStock.set(hit.name, [...(ownStock.get(hit.name) ?? []), raw.slice(eq + 1)]);
    }
    const setups: Setup[] = named.map((v) => {
      try {
        mustExist(ctx, v.path);
        const own = ownStock.get(v.name);
        const flags = own ? { ...base.flags, stock: [...flagList(base, "stock"), ...own] } : base.flags;
        return scenarioFromArgs(ctx, { flags, _: [v.path] }, v.path);
      } catch (e) {
        if (e instanceof CliError) throw new CliError(`Variant "${v.name}": ${e.message}`, { hint: e.hint, code: e.code, extra: e.extra });
        throw e;
      }
    });
    const byHours = hoursFrequencies(args, setups);
    if (byHours) everys = byHours.everys;
    const sameEvery = byHours?.note ?? null;
    const scenarios = setups.map((s) => s.scenario);
    const priced = await pricedFor(ctx, args, scenarios[0].settings.profile);
    const seeds = sweepSeeds(scenarios[0].settings.seed, seedsN);
    const batches = await runBatches(ctx, args, scenarios, everys, seeds, cycles, "compare", priced);
    const value = valueOf(metric, priced, batches);
    const points = batches.map((b) => sweepPoints(b.runs, value, everys));
    const hours = batches.map((b) => sweepHoursPerCycle(b.runs));

    const frequencies = everys.map((every, fi) => {
      const rows = named.map((v, vi) => {
        const r = row(points[vi][fi], batches[vi], hours[vi], setups[vi].describe.online, { priced, beside: metric.by !== "coins" });
        delete r.every;
        delete r.online;
        return { name: v.name, ...r };
      });
      const a = points[0][fi];
      const diffs = named.slice(1).map((v, k) => {
        const b = points[k + 1][fi];
        const out: Record<string, unknown> = { name: v.name, vs: named[0].name };
        if (!a.dist || !b.dist) return { ...out, verdict: null, why: "One of the two has no finished seed at this frequency." };
        const diff = b.dist.mean - a.dist.mean;
        out.meanDiff = sig(diff, 4);
        if (a.dist.mean !== 0) out.meanDiffPercent = dp((diff / Math.abs(a.dist.mean)) * 100, 1);
        if (a.dist.n < 2 || b.dist.n < 2) {
          out.verdict = null;
          out.why = "With one seed there is no spread to tell a real difference from luck: run with --seeds 5 or more.";
        } else {
          const se = Math.sqrt((a.dist.sd / Math.sqrt(a.dist.n)) ** 2 + (b.dist.sd / Math.sqrt(b.dist.n)) ** 2);
          const margin = 1.96 * se;
          out.margin95 = sig(margin, 3);
          out.verdict = diff > margin ? "better" : diff < -margin ? "worse" : "tie";
          // Within a third of the margin on either side of it: another set of seeds could flip the word.
          if (margin > 0 && Math.abs(Math.abs(diff) - margin) < margin / 3) out.borderline = `the difference is ${dp(Math.abs(diff) / margin, 2)} times the margin, so "${String(out.verdict)}" is a close call: more seeds (--seeds thorough or deep) would settle it, and either way the difference is small`;
        }
        if (a.effortPerDay != null && b.effortPerDay != null) {
          out.effortPerDayDiff = dp(b.effortPerDay - a.effortPerDay, 1);
          if (a.effortPerDay > 0) out.effortPerDayDiffPercent = dp(((b.effortPerDay - a.effortPerDay) / a.effortPerDay) * 100, 1);
        }
        if (a.effortAvg != null && b.effortAvg != null) {
          out.effortPerLoginDiff = dp(b.effortAvg - a.effortAvg, 1);
          if (a.effortAvg > 0) out.effortPerLoginDiffPercent = dp(((b.effortAvg - a.effortAvg) / a.effortAvg) * 100, 1);
        }
        return out;
      });
      return { ...(every === OWN ? {} : { every }), variants: rows, differences: diffs };
    });

    const warnings: string[] = [];
    const plotCounts = scenarios.map((s) => s.plots.length);
    if (new Set(plotCounts).size > 1) warnings.push(`The variants have different plot counts (${named.map((v, i) => `${v.name}: ${plotCounts[i]}`).join(", ")}): totals per day include every plot, so this compares the whole greenhouse, not one plot.`);
    setups.forEach((s, i) => [...s.warnings, ...settingWarnings(s.scenario)].forEach((w) => warnings.push(`${named[i].name}: ${w}`)));
    const notes: string[] = [];
    const sched = scenarios.map((s) => scheduleNote(s, everys)).find(Boolean);
    if (sched) notes.push(sched);
    const owns = scenarios.map((s) => (s.settings.activity.kind === "everyN" ? s.settings.activity.n : null));
    if (everys[0] !== OWN && !byHours && flag(args, "every") === undefined && owns.some((n) => n !== null && n !== 1)) notes.push(`Compared at every 1 cycle; a variant's own schedule says every ${owns.find((n) => n !== null && n !== 1)} cycles. Pass --every N to compare there.`);
    if (sameEvery) notes.push(sameEvery);
    setups.forEach((s, i) => {
      const free = freeStartNote(s.scenario);
      if (free) notes.push(`Variant "${named[i].name}": ${free}`);
    });
    const cropNote = setups.map((s) => baseCropNote(s.scenario, metric as { by: string; crop?: string })).find(Boolean);
    if (cropNote) notes.push(cropNote);
    const ranOut = ranOutNote(frequencies.flatMap((f) => f.variants as Record<string, unknown>[]), cycles, (r) => setups[named.findIndex((v) => v.name === r.name)]?.scenario);
    if (ranOut) notes.push(ranOut);
    const mining = setups.map((s) => miningFortuneNote(s.scenario)).find(Boolean);
    if (mining) notes.push(mining);
    named.forEach((v, vi) => {
      const g = instantSellGap(batches[vi].results.filter((r) => r.ok && r.summary && Number(r.tag?.every) === everys[0]).map((r) => r.summary!), priced);
      if (g) notes.push(instantSellText(g, `Variant "${v.name}": `));
    });
    // Full flows files carry their own stats, policies and settings; a comparison of two such files mixes those in.
    const mixed = ["stats", "policies", "config", "profile"].filter((k) => new Set(setups.map((s) => JSON.stringify(s.describe[k] ?? null))).size > 1);
    if (mixed.length) {
      notes.push(
        `The variants do not run under the same ${mixed.join(", ")} (see "setupDiffersFromFirst" under "variants"): a flows file that carries settings brings its own, and a layout or flows-only file uses the defaults. The verdict then mixes the design with those settings. To compare the designs alone, give the setting for every variant (${mixed.includes("stats") ? "--stats FILE or --stat KEY=VALUE" : mixed.includes("policies") ? "--policy KEY=VALUE" : "--config KEY=VALUE"}), or strip the files first ("flows make FILE --flows-only").`
      );
    }
    if (everys[0] === OWN && new Set(setups.map((s) => JSON.stringify(s.describe.online))).size > 1) notes.push(`The variants log in at different cycle counts for the same hours (${named.map((v, i) => `${v.name}: ${String(setups[i].describe.online)}`).join("; ")}), because a cycle's length depends on what each plants.`);
    for (const [fi, f] of frequencies.entries()) {
      const stuck = stuckNote(f.variants, (r) => batches[named.findIndex((v) => v.name === r.name)], () => everys[fi]);
      if (stuck) {
        notes.push(everys.length > 1 && f.every !== undefined ? `At every ${f.every}: ${stuck}` : stuck);
        break;
      }
    }
    for (const f of frequencies) {
      const trips = tripsNote(f.variants, cycles);
      if (trips && !notes.includes(trips)) notes.push(everys.length > 1 && f.every !== undefined ? `At every ${f.every}: ${trips}` : trips);
      if (trips) break;
    }
    const stockDiffers = new Set(setups.map((s) => JSON.stringify(s.describe.stock))).size > 1;
    if (stockDiffers) notes.push("The variants start with different stock (see \"variants\"), so this compares each as stocked, not the layouts alone.");
    const tie = frequencies.some((f) => f.differences.some((d) => d.verdict === "tie"));
    if (tie) notes.push(`"tie": the difference is within what different seeds give by chance at ${seeds.length} seeds; more seeds or cycles would be needed to tell the variants apart.`);
    if (seeds.length === 1) notes.push("One seed gives no spread, so no verdict is given: use --seeds 5 or more.");
    const failed = batches.reduce((n, b) => n + b.runs.filter((r) => !r.ok).length, 0);
    if (failed) notes.push(`${failed} runs did not finish and are left out of the numbers (see "firstError").`);
    const firstSetup = setups[0].describe;
    return {
      metric: measureLabel(metric),
      frequencies,
      variants: named.map((v, i) => {
        const diff = i === 0 ? {} : differences(firstSetup, setups[i].describe);
        return { name: v.name, source: setups[i].source, ...(Object.keys(diff).length ? { setupDiffersFromFirst: diff } : {}) };
      }),
      seeds: { count: seeds.length, first: seeds[0] },
      cycles,
      setup: { ...firstSetup, online: testedOnline(everys, firstSetup.online) },
      ...(warnings.length ? { warnings } : {}),
      ...(priced ? { prices: priced.describe } : {}),
      ...(notes.length ? { notes } : {}),
    };
  },
};

// ---- away ------------------------------------------------------------------------------------------

/** Total coins of a run so far (the same valuation as coinsPerDay). */
const totalCoins = (s: RunSummary, priced: Priced | null): number => profitPerDay(s, priced) * (s.elapsedSeconds / 86400);

const away: Command = {
  name: "away",
  summary: "What one absence costs: the player keeps their routine, stays away once for --hours, comes back and carries on; the coins lost against never leaving are counted.",
  usage: ["away <flows|layout> --hours 72 --every 3 --plots 3 --stock plenty", "away <flows> --hours 48 --online-at 7,18,23 --seeds 10"],
  options: [
    { flag: "--hours H", help: "How long the player is away, in hours (72 for three days). Required." },
    { flag: "--seeds N", help: "Seeds, 1 to 30 (default 10): the scenario's seed and the ones after it. The figures are medians." },
    { flag: "--warmup N", help: "Cycles of the normal routine before leaving, 50 to 20000 (default 600), so the plots are in their usual state." },
    { flag: "--recover N", help: "Cycles of the normal routine counted after coming back, 0 to 5000 (default 100, about a week): the time the plots need to get back to normal is part of the cost. A longer window adds more chance than signal." },
  ],
  groups: ["scenario", "prices"],
  notes: [
    "The routine is the scenario's own schedule (--every, --every-hours, --online-at, --online, or the file's). Each seed runs the routine for --warmup cycles and on to the next login, then splits in two from that moment: one carries on as usual, the other has its next login --hours later and then the routine again. Both are counted over the absence plus --recover cycles; \"lost\" is the difference, a median over the seeds. After the split the two halves roll different dice, so a small loss is partly chance: \"lostRangeOverSeeds\" shows how much.",
    "\"plantsLostBeyondTheRoutine\" says why: plants that dried out (nobody watered), decayed or were destroyed in the absence run beyond what the routine loses over the same time (first seed). A mutation that needs watering loses its growth when it dries out, so a long-growing one (Magic Jellybean, All-in Aloe) costs far more than its days away.",
    "\"lostAsDaysOfRoutine\" is the loss in days of normal income: 1.9 means the three days away cost as much as 1.9 ordinary days earn, so the plots still made about a third of their usual coins on their own.",
    "The player does nothing special before leaving. To judge planting something else for the absence, measure that from a fresh start with one login at the end (\"run OTHER --every G --cycles G+1\", G = \"absence.cycles\"; its \"too short\" note is expected) and compare its coins with \"earnedOverWindow.withAbsence\" minus what the routine would have earned in the recovery, or simply compare \"away\" for two flows the player could run all the time.",
    "A repeating schedule with long gaps (--every 41) is a different thing: every gap then starts from plots already run down by the gap before.",
  ],
  async run(ctx, args) {
    const hoursRaw = flag(args, "hours");
    const hours = Number(hoursRaw);
    if (hoursRaw === undefined || !(Number.isFinite(hours) && hours > 0 && hours <= 24 * 60)) throw usage(`"away" needs --hours H, the length of the absence (up to 1440).`, "For example --hours 72 for three days.");
    const seedsN = intFlag(args, "seeds", 10, 1, 30);
    const warmup = intFlag(args, "warmup", 600, 50, 20000);
    const recover = intFlag(args, "recover", 100, 0, 5000);
    const setup = scenarioFromArgs(ctx, args, onePositional(ctx, args, "away"));
    const sc = setup.scenario;
    const priced = await pricedFor(ctx, args, sc.settings.profile);
    const routine = sc.settings.activity;
    const withActivity = (state: SimulationState, activity: Scenario["settings"]["activity"]): SimulationState => ({ ...state, scenario: { ...state.scenario, settings: { ...state.scenario.settings, activity } } });
    const advance = (state: SimulationState, n: number): SimulationState => {
      let st = state;
      let left = n;
      while (left > 0) {
        const r = engine.run(st, Math.min(SLICE, left), { retainEvents: "none" });
        st = r.state;
        if (r.cyclesRun === 0 || st.scripts?.halt) break;
        left -= r.cyclesRun;
      }
      return st;
    };
    const rows: { lost: number; routine: number; withAbsence: number; gap: number; perDay: number; uptimeBack: number }[] = [];
    // What the plots lost while the player was away, beyond what the routine loses in the same time (first seed).
    const lostWhileAway: Record<string, Record<string, number>> = {};
    let gapHours = 0;
    for (let i = 0; i < seedsN; i++) {
      const seed = (sc.settings.seed + i) >>> 0;
      let state: SimulationState;
      try {
        state = engine.initState({ ...sc, settings: { ...sc.settings, seed } }).state;
      } catch (e) {
        throw new CliError(`The simulator could not start this scenario: ${e instanceof Error ? e.message : String(e)}`, { hint: `"check" lists every problem.` });
      }
      state = advance(state, warmup);
      // Leave straight after a login: run on to the next one, so the absence is measured from the player's last visit.
      const sessions = (st: SimulationState) => st.summary.effort?.sessions ?? 0;
      for (let k = 0; k < 2000; k++) {
        const had = sessions(state);
        state = advance(state, 1);
        if (sessions(state) > had || state.scripts?.halt) break;
      }
      if (state.scripts?.halt) throw new CliError(`A script stopped the run at cycle ${state.cycle} during the warm-up.`, { hint: `"run" on the file shows why.` });
      const perCycle = state.lastCycleSeconds / 3600;
      const gap = Math.max(1, Math.round(hours / perCycle));
      gapHours = gap * perCycle;
      const before = totalCoins(state.summary, priced);
      const days = state.elapsedSeconds / 86400;
      // As usual.
      const usual = advance(state, gap + recover);
      // Away: the next login is `gap` cycles after the last one, then the routine again. (An absence
      // as long as the routine's own gap is the routine, cycle for cycle, and loses nothing.)
      let gone = advance(withActivity(state, { kind: "windows", windows: [] }), gap - 1);
      const back = routine.kind === "everyN" ? { ...routine, offset: gone.cycle % Math.max(1, Math.floor(routine.n)) } : routine;
      gone = advance(withActivity(gone, back), recover + 1);
      if (i === 0) {
        const kinds = { driedOut: "driedOut", decayed: "decayed", destroyed: "destroyed" } as const;
        for (const [label, key] of Object.entries(kinds)) {
          const extra: Record<string, number> = {};
          for (const [item, n] of Object.entries(gone.summary[key] ?? {})) {
            const more = n - (usual.summary[key]?.[item] ?? 0);
            if (more > 0 && (data.mutations[item] || more >= 5)) extra[item] = more;
          }
          if (Object.keys(extra).length) lostWhileAway[label] = Object.fromEntries(Object.entries(extra).sort((a, b) => b[1] - a[1]).slice(0, 5));
        }
      }
      rows.push({ routine: totalCoins(usual.summary, priced) - before, withAbsence: totalCoins(gone.summary, priced) - before, lost: totalCoins(usual.summary, priced) - totalCoins(gone.summary, priced), gap, perDay: days > 0 ? before / days : 0, uptimeBack: uptimeOf(gone.summary) });

    }
    const med = (pick: (r: (typeof rows)[number]) => number) => medianOf(rows.map(pick)) ?? 0;
    const perDay = med((r) => r.perDay);
    const lost = med((r) => r.lost);
    const routineEarned = med((r) => r.routine);
    const notes: string[] = [];
    if (seedsN < 3) notes.push(`${seedsN} seed${seedsN === 1 ? "" : "s"}: the loss is one sample. Random rolls differ between the two halves after the split, so use 5 or more seeds for a figure to quote.`);
    const free = freeStartNote(sc);
    if (free) notes.push(free);
    if (lost < 0) notes.push("The absence came out ahead of the routine, which is noise (the two halves roll different dice after the split) or a flow that earns the same with or without logins: read it as no loss.");
    return {
      routine: { online: setup.describe.online, coinsPerDay: sig(perDay, 4) },
      absence: { hours: dp(gapHours, 1), cycles: rows[0]?.gap ?? 0, afterCyclesOfRoutine: warmup, recoveryCounted: `${recover} cycles` },
      earnedOverWindow: { ifNeverAway: sig(routineEarned, 4), withAbsence: sig(med((r) => r.withAbsence), 4) },
      lost: sig(Math.max(0, lost), 4),
      lostPercentOfWindow: routineEarned > 0 ? dp((Math.max(0, lost) / routineEarned) * 100, 1) : null,
      lostAsDaysOfRoutine: perDay > 0 ? dp(Math.max(0, lost) / perDay, 2) : null,
      lostRangeOverSeeds: [sig(Math.min(...rows.map((r) => r.lost)), 3), sig(Math.max(...rows.map((r) => r.lost)), 3)],
      ...(Object.keys(lostWhileAway).length ? { plantsLostBeyondTheRoutine: lostWhileAway } : {}),
      seeds: { count: seedsN, first: sc.settings.seed },
      setup: setup.describe,
      ...(priced ? { prices: priced.describe } : {}),
      ...(notes.length ? { notes } : {}),
    };
  },
};

export const SIM_COMMANDS: Command[] = [check, runCmd, sweep, compare, away];
