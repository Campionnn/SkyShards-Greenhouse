/**
 * The Monte Carlo half of the Guide.
 *
 * Decisions are exact; the future is not. A forecast plays the same check-in forward from many
 * seeds: first the login projection (the same one the cards show), then `engine.run` until every
 * plot is Done or the cycle cap is hit.
 *
 * The projection IS this check-in's session (cycle 0). The run forward then moves the player's
 * `everyN` schedule so the next simulated check-in comes one interval after now (`forwardActivity`);
 * with the player's offset 0 it would come one cycle (~2.3 h) later. Daily windows are left alone.
 *
 * Dead Plants and Fermento: the flow sends a plot to its "supplies" step when they are the only
 * thing stopping it, and the player farms more of them separately. The forecast models that: when a
 * plot sits on "supplies" it tops the stock up, and records how far the stock would have fallen
 * without the top-ups. So the supplies list is "how many more you need on top of what you own", and
 * a run never stalls just because the player had to go and farm some.
 *
 * Every run also measures what the whole-flow rows (needs.ts) are made of: paid placements by farm,
 * spawns that stood in as a paid input on their own cell, and the ones of those lost in place; and
 * how long each plot stays on the farm it is on now.
 */
import { isFreePlacedItem } from "../simulator/config";
import type { ActivitySchedule, SimulationState, TimedEvent } from "../simulator/sim/state";
import { SUPPLY_ITEMS, DONE, HUB, SUPPLIES, type FlowsFile } from "./flow";
import { projectLogin, type GuideEnv } from "./project";
import type { GuideInput, PlotId, RunTimeline, Visit } from "./types";

/** A top-up when a plot is waiting on supplies (the flow's "supplies" step label). */
export const SUPPLY_TOP_UP: Record<string, number> = { dead_plant: 250, fermento: 50 };
export const DEFAULT_MAX_CYCLES = 3000;

/** Seed lists per precision. Deterministic: the same check-in and seeds give the same forecast. */
export const PRECISION_SEEDS: Record<"quick" | "normal" | "thorough", number[]> = {
  quick: range(1, 12),
  normal: range(1, 32),
  thorough: range(1, 96),
};

function range(first: number, last: number): number[] {
  return Array.from({ length: last - first + 1 }, (_, i) => first + i);
}

export interface ForecastRunOptions {
  maxCycles?: number;
  /**
   * The next simulated check-in one interval after now (default true). false runs on with the
   * player's schedule as is, the session after the projection one cycle later (the old forecast).
   */
  firstSessionFix?: boolean;
}

/** The schedule after this check-in: `everyN` moved so the next session is n cycles from now (cycle 0 is this one). */
export function forwardActivity(activity: ActivitySchedule): ActivitySchedule {
  if (activity.kind !== "everyN") return activity;
  const n = Math.max(1, Math.floor(activity.n));
  return { ...activity, offset: n - 1 };
}

function stepOf(state: SimulationState, plotId: PlotId): string {
  const def = state.scenario.plots.find((p) => p.id === plotId)!;
  const runner = state.flows.find((r) => r.plotId === plotId)!;
  return def.flow.steps[runner.stepIndex].id;
}

const onSupplies = (state: SimulationState) => state.flows.some((runner) => stepOf(state, runner.plotId) === SUPPLIES);

const bump = (m: Record<string, number>, k: string, n = 1) => {
  m[k] = (m[k] ?? 0) + n;
  if (m[k] === 0) delete m[k];
};
const bump2 = (m: Record<string, Record<string, number>>, a: string, b: string, n = 1) => {
  bump((m[a] ??= {}), b, n);
  if (!Object.keys(m[a]).length) delete m[a];
};

/**
 * Run one seed to Done (or the cap) and summarise its timeline. The last argument is the old
 * `maxCycles` number or the options.
 */
export function runOne(flow: FlowsFile, input: GuideInput, seed: number, guideEnv: GuideEnv, options: number | ForecastRunOptions = {}): RunTimeline {
  const opts: ForecastRunOptions = typeof options === "number" ? { maxCycles: options } : options;
  const maxCycles = opts.maxCycles ?? DEFAULT_MAX_CYCLES;
  const seeded: GuideInput = { ...input, settings: { ...input.settings, seed } };
  const { state: start, halt, outcomes } = projectLogin(flow, seeded, guideEnv);
  if (halt) throw new Error(`Seed ${seed} halted during the first login: ${halt}`);
  let state = start;
  if (opts.firstSessionFix !== false) {
    // The engine only reads `scenario`: replace the object, never edit it in place.
    const settings = state.scenario.settings;
    state = { ...state, scenario: { ...state.scenario, settings: { ...settings, activity: forwardActivity(settings.activity) } } };
  }
  const config = state.scenario.settings.config;
  const free = (kind: string) => isFreePlacedItem(kind, config);

  let logins = 1;
  let firstSession: number | null = null;
  const injected: Record<string, number> = {};
  const lowest: Record<string, number> = {};
  const shortAt: Record<string, number | null> = {};
  const track = (s: SimulationState) => {
    for (const item of SUPPLY_ITEMS) {
      const without = (s.inventory[item] ?? 0) - (injected[item] ?? 0);
      lowest[item] = Math.min(lowest[item] ?? Infinity, without);
      // When the player's own stock would have gone below zero: when they need more on hand.
      if (without < 0) shortAt[item] ??= s.elapsedSeconds;
    }
  };
  track(state);
  // Seconds elapsed at the start of each cycle, to turn cycle spans into real time.
  const secondsAt: number[] = [0];
  const finished = (s: SimulationState) => s.flows.every((f) => f.finished);

  // What the rows are made of. This login's placements come from the projection's outcomes.
  const placedByFarm: Record<string, Record<string, number>> = {};
  for (const o of outcomes) for (const s of o.spent) bump2(placedByFarm, s.item, o.to, s.count);
  const paidAt = new Map<number, [string, string]>(); // placed plant id -> [item, farm], for pick-up refunds
  const standIns = new Map<number, string>(); // spawned plant id -> kind
  const standIn: Record<string, Record<string, number>> = {};
  const harvested = new Set<number>();
  const lost = new Set<number>();
  /** Per farm: spawned plants harvested on it, summed, and the check-ins it was harvested on (for "usually gives ~N a visit"). */
  const harvestByFarm: Record<string, Record<string, number>> = {};
  const harvestSessions: Record<string, number> = {};
  /** Spawns standing on a paid input cell of the plot's current layout, of the same kind and size. */
  const scanInputs = (s: SimulationState) => {
    for (const plot of s.plots) {
      const def = s.scenario.plots.find((p) => p.id === plot.id)!;
      const runner = s.flows.find((r) => r.plotId === plot.id)!;
      const step = def.flow.steps[runner.stepIndex];
      const layout = guideEnv.env.resolveLayout(s.scripts?.plots[String(plot.id)]?.layout ?? step.layout);
      let spawned: Map<number, (typeof plot.plants)[number]> | null = null;
      for (const d of layout.plants) {
        if (d.origin !== "placed" || free(d.kindId)) continue;
        spawned ??= new Map(plot.plants.filter((p) => p.origin === "spawned").map((p) => [p.row * 10 + p.col, p]));
        const p = spawned.get(d.row * 10 + d.col);
        if (!p || p.kindId !== d.kindId || p.size !== d.size || standIns.has(p.id)) continue;
        standIns.set(p.id, p.kindId);
        bump2(standIn, p.kindId, step.id);
      }
    }
  };
  scanInputs(state);
  const readEvents = (events: TimedEvent[], farmsAtStart: Record<number, string>) => {
    const cur = { ...farmsAtStart };
    for (const e of events) {
      if (e.kind === "stepChanged") cur[e.plotId] = e.toStep;
      else if (e.kind === "placed") {
        if (e.origin === "placed" && !free(e.kindId)) {
          bump2(placedByFarm, e.kindId, cur[e.plotId]);
          paidAt.set(e.plantId, [e.kindId, cur[e.plotId]]);
        }
      } else if (e.kind === "removed") {
        // A placed item picked back up before any tick is refunded (summary.placedItems too).
        const paid = e.reason.startsWith("picked up") ? paidAt.get(e.plantId) : undefined;
        if (paid) bump2(placedByFarm, paid[0], paid[1], -1);
      } else if (e.kind === "harvested") {
        if (standIns.has(e.plantId)) harvested.add(e.plantId);
        if (e.origin === "spawned") bump2(harvestByFarm, cur[e.plotId], e.kindId);
      } else if (e.kind === "destroyed" || e.kind === "decayed") {
        if (standIns.has(e.plantId) && !harvested.has(e.plantId)) lost.add(e.plantId);
      }
    }
  };

  // Cycle by cycle, as far as the result goes (onCycle sees every cycle), but many cycles per
  // run() call: a call ends where this loop must step in (a supplies top-up before the next cycle)
  // or at the end. Identical to calling run(state, 1) per cycle (run is splittable).
  const onCycle = (s: SimulationState): boolean => {
    secondsAt[s.cycle] = s.elapsedSeconds;
    if (s.lastCycleActive) {
      logins += 1;
      firstSession ??= s.elapsedSeconds;
      // Each plot's farm at this check-in counts one session for its per-visit harvest.
      for (const runner of s.flows) if (!runner.finished) bump(harvestSessions, stepOf(s, runner.plotId));
    }
    track(s);
    scanInputs(s);
    return finished(s) || s.cycle >= maxCycles || !!s.scripts?.halt || onSupplies(s);
  };
  while (!finished(state) && state.cycle < maxCycles && !state.scripts?.halt) {
    if (onSupplies(state)) {
      state = guideEnv.engine.addItems(state, SUPPLY_TOP_UP);
      for (const [item, qty] of Object.entries(SUPPLY_TOP_UP)) injected[item] = (injected[item] ?? 0) + qty;
    }
    const farmsAtStart: Record<number, string> = {};
    for (const runner of state.flows) farmsAtStart[runner.plotId] = stepOf(state, runner.plotId);
    const result = guideEnv.engine.run(state, maxCycles - state.cycle, { retainEvents: "all", onCycle });
    readEvents(result.events, farmsAtStart);
    state = result.state;
  }
  const at = (cycle: number) => secondsAt[Math.min(cycle, secondsAt.length - 1)] ?? state.elapsedSeconds;

  const visits: Visit[] = [];
  const farms: Record<PlotId, string[]> = {};
  const changes = new Set<number>();
  const current: NonNullable<RunTimeline["current"]> = {};
  for (const runner of state.flows) {
    const list: string[] = [];
    runner.history.forEach((entry, index) => {
      if (entry.skipped) return;
      const end = entry.endCycle ?? state.cycle;
      const cycles = Math.max(0, end - entry.startCycle);
      if (index > 0 && entry.stepId !== DONE) changes.add(entry.startCycle);
      // The farm the plot is on after this check-in: how long it stays from now.
      if (entry.startCycle === 0 && entry.stepId !== DONE) current[runner.plotId] = { farm: entry.stepId, cycles, seconds: at(end) - at(0) };
      // A zero-length hub or supplies stop, and the final Done, are not visits a player plans around.
      if (entry.stepId === DONE) return;
      if (cycles === 0 && (entry.stepId === HUB || entry.stepId === SUPPLIES)) return;
      list.push(entry.stepId);
      visits.push({
        plotId: runner.plotId,
        farm: entry.stepId,
        startCycle: entry.startCycle,
        cycles,
        startSeconds: at(entry.startCycle),
        seconds: at(end) - at(entry.startCycle),
      });
    });
    farms[runner.plotId] = list;
  }
  const supplyNeed: Record<string, number> = {};
  // Needed from the start = what the player owned minus the lowest the stock would have fallen.
  for (const item of SUPPLY_ITEMS) supplyNeed[item] = Math.max(0, Math.ceil((input.inventory[item] ?? 0) - (lowest[item] ?? 0)));
  const lostInPlace: Record<string, number> = {};
  for (const id of lost) bump(lostInPlace, standIns.get(id)!);
  return {
    seed,
    visits,
    farms,
    cycles: state.cycle,
    elapsedSeconds: state.elapsedSeconds,
    logins,
    done: finished(state),
    debtEvents: state.summary.debtEvents,
    supplyNeed,
    supplyShortAt: Object.fromEntries(SUPPLY_ITEMS.map((item) => [item, shortAt[item] ?? null])),
    placed: { ...state.summary.placedItems },
    placedByFarm,
    standIn,
    lostInPlace,
    checkIns: logins,
    farmChanges: changes.size,
    current,
    firstSessionSeconds: firstSession,
    harvestByFarm,
    harvestSessions,
  };
}

/**
 * What a farm usually gives on one visit, per item, from the runs: the items harvested on it over
 * the check-ins it was on (a plot's arrival harvest of the farm it is on). Null when no run was on it.
 */
export function usualVisitHarvest(runs: RunTimeline[], farm: string): Record<string, number> | null {
  let sessions = 0;
  const total: Record<string, number> = {};
  for (const r of runs) {
    sessions += r.harvestSessions?.[farm] ?? 0;
    for (const [item, n] of Object.entries(r.harvestByFarm?.[farm] ?? {})) total[item] = (total[item] ?? 0) + n;
  }
  if (!sessions) return null;
  return Object.fromEntries(Object.entries(total).map(([item, n]) => [item, Math.round((10 * n) / sessions) / 10]));
}

/** Run every seed in order (the worker pool runs them in parallel instead). */
export function runForecast(flow: FlowsFile, input: GuideInput, guideEnv: GuideEnv, seeds: number[], options: number | ForecastRunOptions = {}): RunTimeline[] {
  return seeds.map((seed) => runOne(flow, input, seed, guideEnv, options));
}
