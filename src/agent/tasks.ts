/**
 * The CLI's engine jobs: plain-data in, plain-data out, so they can run in this thread or on a
 * worker thread (node.ts `runTasks`). One job is one simulation.
 */
import { runIronman, runOnce, WALL_MS_BACKSTOP, type StitchCheck } from "../leaderboard/verify";
import type { RunResult } from "../leaderboard/result";
import type { RunKind, Submission } from "../leaderboard/rules";
import type { TierId } from "../leaderboard/tiers";
import { createEngine, type Engine, type RunSummary, type Scenario, type ScriptHalt, type SimulationState } from "../simulator";
import { cashTracker, type CashResult, type CashSpec } from "./cash";

/** Simulate a scenario as given (seed and schedule already set) for `cycles` cycles. */
export interface SimTask {
  kind: "sim";
  scenario: Scenario;
  cycles: number;
  /** Echoed back, so the caller can tell results apart. */
  tag?: Record<string, number | string>;
  /** Normal profile: track the player's balance at these prices (see cash.ts). */
  cash?: CashSpec;
}

export interface SimResult {
  tag?: Record<string, number | string>;
  ok: boolean;
  /** Why the run did not finish: the scenario was rejected, or a script stopped it. */
  error: string | null;
  /** Cycles actually simulated. */
  cycles: number;
  summary: RunSummary | null;
  /** Units of each item credited to the inventory over the run (harvest drops, cleared Dead Plants, combined aloes). */
  made: Record<string, number>;
  /** Units of each item spent placing over the run (picked-up items given back). */
  used: Record<string, number>;
  /** Units of each item a placement wanted and the inventory did not have (the cell stayed empty). */
  missed: Record<string, number>;
  sustainable: boolean;
  /**
   * For flows that go round (a step entered more than once, or a looping flow with several steps):
   * the fewest round trips any such plot completed. Null when no plot goes round. A rate per day
   * from a handful of round trips depends on where the run happened to stop.
   */
  roundTrips: number | null;
  /** Normal profile, when the task asked for it: the lowest point of the balance and when it recovered. */
  cash?: CashResult | null;
  /** The first placement that found the inventory empty: its cycle and item (null when none). */
  firstShort: { cycle: number; item: string } | null;
  /** Some plot with several steps never left the step it started on. */
  neverLeft: boolean;
  /** A plot that has sat on one step far longer than on its earlier visits to it (see `stuckStepOf`); null when none. */
  stuck: StuckStep | null;
  /** The first cycle a watched target sat empty without what it needs (null: never). */
  firstFailureCycle: number | null;
  halt: ScriptHalt | null;
}

/** One seed of the leaderboard's own test, as the Simulator's Leaderboard tab runs it. */
export interface LeaderboardTask {
  kind: "leaderboard";
  submission: Submission;
  runKind: RunKind;
  tier: TierId;
  every: number;
  seed: number;
  cycles: number;
  /** Ironman: also run the sampled stitch check. */
  check?: boolean;
  tag?: Record<string, number | string>;
}

export interface LeaderboardResult {
  tag?: Record<string, number | string>;
  ok: boolean;
  error: string | null;
  /** Ironman: with the starting items. Normal: the normal run. */
  result: RunResult | null;
  /** Ironman only: from nothing. */
  fromNothing?: RunResult | null;
  stitchCheck?: StitchCheck;
  wallMs: number;
}

export type Task = SimTask | LeaderboardTask;
export type TaskResult = SimResult | LeaderboardResult;

let shared: Engine | null = null;
const engineOnce = (): Engine => (shared ??= createEngine());

/** Cycles per engine.run call (the Simulator's sweep uses the same slice; a run is splittable, so it changes nothing). */
const SLICE = 100;

function simulate(task: SimTask): SimResult {
  const engine = engineOnce();
  const base = { tag: task.tag };
  let state;
  try {
    state = engine.initState(task.scenario).state;
  } catch (e) {
    return { ...base, ok: false, error: e instanceof Error ? e.message : String(e), cycles: 0, summary: null, made: {}, used: {}, missed: {}, sustainable: false, roundTrips: null, firstShort: null, neverLeft: false, stuck: null, firstFailureCycle: null, halt: null };
  }
  let done = 0;
  let error: string | null = null;
  const cash = task.cash ? cashTracker(task.cash) : null;
  cash?.onCycle(state); // the moment the starting layouts are built
  while (done < task.cycles) {
    const r = engine.run(state, Math.min(SLICE, task.cycles - done), { retainEvents: "none", ...(cash ? { onCycle: (s: SimulationState) => void cash.onCycle(s) } : {}) });
    state = r.state;
    done += r.cyclesRun;
    const halt = state.scripts?.halt;
    if (r.truncated || halt) {
      error = halt ? `script ${halt.kind}${halt.message ? `: ${halt.message}` : ""} at cycle ${state.cycle}` : `run stopped at cycle ${state.cycle}`;
      break;
    }
    if (r.cyclesRun === 0) break;
  }
  const report = engine.analyse(state);
  const made: Record<string, number> = {};
  const used: Record<string, number> = {};
  const missed: Record<string, number> = {};
  for (const [item, row] of Object.entries(state.ledger)) {
    if (row.produced > 0) made[item] = row.produced;
    if (row.consumed > 0) used[item] = row.consumed;
    if (row.shortfall > 0) missed[item] = row.shortfall;
  }
  return {
    ...base,
    ok: error === null,
    error,
    cycles: state.cycle,
    summary: state.summary,
    made,
    used,
    missed,
    sustainable: report.sustainable,
    roundTrips: roundTripsOf(state),
    ...(cash ? { cash: cash.result() } : {}),
    firstShort: state.debts[0] ? { cycle: state.debts[0].cycle, item: state.debts[0].item } : null,
    neverLeft: state.scenario.plots.some((p) => p.flow.steps.length > 1 && (state.flows.find((f) => f.plotId === p.id)?.history.filter((h) => !h.skipped).length ?? 0) === 1 && (p.flow.steps[p.flow.startIndex]?.exits.length ?? 0) > 0),
    stuck: stuckStepOf(state),
    firstFailureCycle: report.firstFailure?.firstRequirementsCycle ?? null,
    halt: state.scripts?.halt ?? null,
  };
}

/** See `SimResult.roundTrips`. */
export function roundTripsOf(state: SimulationState): number | null {
  let fewest: number | null = null;
  for (const runner of state.flows) {
    const plot = state.scenario.plots.find((p) => p.id === runner.plotId);
    const visits = new Map<string, number>();
    for (const h of runner.history) if (!h.skipped) visits.set(h.stepId, (visits.get(h.stepId) ?? 0) + 1);
    const most = Math.max(0, ...visits.values());
    const goesRound = most > 1 || (!!plot && plot.flow.loop && plot.flow.steps.length > 1);
    if (!goesRound) continue;
    // Completed returns to the step it started on (the most visited step counts the rounds).
    const trips = Math.max(0, most - 1);
    fewest = fewest === null ? trips : Math.min(fewest, trips);
  }
  return fewest;
}

export interface StuckStep {
  plot: number;
  /** The step's label, or its id. */
  step: string;
  /** Cycles on the step so far, in the visit that is still going on. */
  cycles: number;
  /** The longest of its earlier, finished visits to the same step. */
  longestBefore: number;
}

/** A visit this many times longer than any earlier visit to the same step, and at least this long, counts as stuck. */
const STUCK_FACTOR = 3;
const STUCK_MIN_CYCLES = 100;

/**
 * A plot whose flow has stopped going round: it is on a step it has left before, and this visit has
 * already lasted `STUCK_FACTOR` times the longest earlier one. An exit that used to fire no longer
 * does (an exit that counts exactly as many spawns or harvests as the step has targets is the usual
 * one: a Mutation Serendipity re-mutation or a lost plant leaves the count one short for good).
 * The plot with the longest such visit, or null.
 */
export function stuckStepOf(state: SimulationState): StuckStep | null {
  return stuckStepsOf(state)[0] ?? null;
}

/** Every plot `stuckStepOf` would name, the longest visit first. */
export function stuckStepsOf(state: SimulationState): StuckStep[] {
  const all: StuckStep[] = [];
  for (const runner of state.flows) {
    const visits = runner.history.filter((h) => !h.skipped);
    const now = visits[visits.length - 1];
    if (!now || now.endCycle !== null || runner.finished) continue;
    const before = visits.filter((h) => h !== now && h.stepId === now.stepId && h.endCycle !== null).map((h) => h.endCycle! - h.startCycle);
    if (!before.length) continue;
    const cycles = state.cycle - now.startCycle;
    const longest = Math.max(...before);
    if (cycles < STUCK_MIN_CYCLES || cycles < STUCK_FACTOR * longest) continue;
    const step = state.scenario.plots.find((p) => p.id === runner.plotId)?.flow.steps.find((s) => s.id === now.stepId);
    all.push({ plot: runner.plotId, step: step?.label?.trim() || now.stepId, cycles, longestBefore: longest });
  }
  return all.sort((a, b) => b.cycles - a.cycles);
}

function leaderboard(task: LeaderboardTask): LeaderboardResult {
  const engine = engineOnce();
  const opts = { wallMs: WALL_MS_BACKSTOP };
  try {
    if (task.runKind === "ironman") {
      const o = runIronman(engine, task.submission, task.tier, task.every, task.seed, task.cycles, { ...opts, check: task.check === true });
      return { tag: task.tag, ok: o.ok, error: o.error, result: o.result, fromNothing: o.fromNothing, stitchCheck: o.stitchCheck, wallMs: o.wallMs };
    }
    const o = runOnce(engine, task.submission, "normal", task.tier, task.every, task.seed, task.cycles, opts);
    return { tag: task.tag, ok: o.ok, error: o.error, result: o.result, wallMs: o.wallMs };
  } catch (e) {
    return { tag: task.tag, ok: false, error: e instanceof Error ? e.message : String(e), result: null, wallMs: 0 };
  }
}

export function runTask(task: Task): TaskResult {
  return task.kind === "sim" ? simulate(task) : leaderboard(task);
}
