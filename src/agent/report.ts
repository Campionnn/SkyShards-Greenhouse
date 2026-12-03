/**
 * Turning a finished simulation into the numbers a person asks about, with the same valuations
 * the Simulator page uses: NPC prices for ironman (`RunSummary`), Bazaar prices for normal
 * (`valueRun`), uptime from `analyseSustainability`.
 */
import { priceRun } from "../components/simulator/bazaarFormat";
import { collectionTotal, sowdustTotal, xpTotal } from "../components/simulator/focusMetric";
import { spotFailureText } from "../components/simulator/format";
import { COLLECTION_CROPS, type RankMetric } from "../leaderboard/metric";
import { stepTimeOf } from "../leaderboard/result";
import { describeDebt, effortPerSession, uptimeRatio, type RunSummary, type Scenario, type SimulationState } from "../simulator";
import { choiceFlag, data, dp, flag, itemId, kindId, percentFloor, sig, sigMap, usage, type Args, type OptionDoc } from "./core";
import type { Priced } from "./prices";
import { engine } from "./scenario";

export const METRIC_OPTIONS: OptionDoc[] = [
  { flag: "--by coins|collection|sowdust|xp", help: "What to measure per day: coins (default), one crop's collection (with --crop), Sowdust, or Farming XP." },
  { flag: "--crop ITEM", help: "With --by collection: the crop item, e.g. wheat, cactus, wild_rose." },
];

export function metricFromArgs(args: Args): RankMetric {
  const by = choiceFlag(args, "by", ["coins", "collection", "sowdust", "xp"] as const, "coins");
  const cropArg = flag(args, "crop");
  if (by !== "collection") {
    if (cropArg !== undefined) throw usage("--crop only applies with --by collection.");
    return { by, crop: "wheat" };
  }
  if (cropArg === undefined) throw usage("--by collection needs --crop ITEM.", `Crops: ${COLLECTION_CROPS.join(", ")}.`);
  return { by, crop: kindId(cropArg, COLLECTION_CROPS, "collection crop") };
}

export const metricLabel = (m: RankMetric): string =>
  m.by === "coins" ? "coins per day" : m.by === "collection" ? `${data.crops[m.crop]?.name ?? m.crop} per day` : m.by === "sowdust" ? "Sowdust per day" : "Farming XP per day";

const daysOf = (s: RunSummary): number => s.elapsedSeconds / 86400;

/**
 * Coins per simulated day the way the page's frequency sweep and Money card count them: ironman =
 * NPC profit (revenue minus the NPC value of replaced Dead Plants / Fermento); normal = Bazaar profit.
 */
export function profitPerDay(s: RunSummary, priced: Priced | null): number {
  const days = daysOf(s);
  if (days <= 0) return 0;
  if (priced && s.market) return (priceRun(s, priced.quotes, priced.pricing)?.profit ?? 0) / days;
  return s.profit / days;
}

/** A summary's value per day under a metric. */
export function metricValue(s: RunSummary, metric: RankMetric, priced: Priced | null): number {
  const days = daysOf(s);
  if (days <= 0) return 0;
  switch (metric.by) {
    case "coins":
      return profitPerDay(s, priced);
    case "collection":
      return collectionTotal(s, metric.crop) / days;
    case "sowdust":
      return sowdustTotal(s) / days;
    case "xp":
      return xpTotal(s) / days;
  }
}

/**
 * Counts per day, largest first, cut to `top` rows. Mutation items are never cut: crops are made
 * in their millions and would push the few mutation items a reader is looking for off the list.
 * What was cut is said under "(not shown)".
 */
const perDayMap = (rec: Readonly<Record<string, number>> | undefined, days: number, top: number): Record<string, number | string> => {
  const entries = Object.entries(rec ?? {}).filter(([, n]) => n > 0).sort((a, b) => b[1] - a[1]);
  const kept = entries.filter(([k], i) => i < top || !!data.mutations[k]);
  const out: Record<string, number | string> = sigMap(Object.fromEntries(kept.map(([k, n]) => [k, days > 0 ? n / days : 0])));
  if (entries.length > kept.length) out["(not shown)"] = `${entries.length - kept.length} smaller rows; --top N lists more`;
  return out;
};

const countMap = (rec: Readonly<Record<string, number>> | undefined): Record<string, number> | undefined => {
  const entries = Object.entries(rec ?? {}).filter(([, n]) => n > 0).sort((a, b) => b[1] - a[1]);
  return entries.length ? Object.fromEntries(entries) : undefined;
};

/** The money block: what the page's headline and Money card show. */
export function moneyOf(s: RunSummary, priced: Priced | null): Record<string, unknown> {
  const days = daysOf(s);
  const per = (n: number) => (days > 0 ? sig(n / days, 5) : 0);
  if (priced && s.market) {
    const v = priceRun(s, priced.quotes, priced.pricing)!;
    return {
      valuedAt: "Bazaar prices (normal profile)",
      coinsPerDay: per(v.profit),
      revenuePerDay: { crops: per(v.revenue.crops), mutationItems: per(v.revenue.mutationItems), rareCrops: per(v.revenue.rareCrops), rareDrops: per(v.revenue.rareDrops) },
      placedFromOwnStockPerDay: per(v.ownStock),
      boughtPerDay: per(v.bought),
      buildCostOnce: sig(v.buildCost, 5),
      ...(v.unpriced.length ? { unpriced: v.unpriced } : {}),
      prices: priced.describe,
    };
  }
  const out: Record<string, unknown> = {
    valuedAt: "NPC prices (ironman profile): mutation items are worth 0",
    coinsPerDay: per(s.profit),
    revenuePerDay: { crops: per(s.revenue.crops), rareCrops: per(s.revenue.rareCrops), rareDrops: per(s.revenue.rareDrops) },
  };
  const costs = s.costs.replacements + s.costs.supplies;
  if (costs > 0) out.suppliesCostPerDay = per(costs);
  return out;
}

export interface ReportOptions {
  /** Items listed per table (default 12). */
  top?: number;
  /** Add the per-target-cell uptime rows and full per-plot tables. */
  detail?: boolean;
}

/** Everything about a run in one object. `state` is the state after the last simulated cycle. */
export function runReport(state: SimulationState, priced: Priced | null, opts: ReportOptions = {}): Record<string, unknown> {
  const s = state.summary;
  const days = daysOf(s);
  const top = opts.top ?? 12;
  const per = (n: number) => (days > 0 ? sig(n / days, 4) : 0);
  const report = engine.analyse(state);
  const sc: Scenario = state.scenario;

  const made: Record<string, number> = {};
  const used: Record<string, number> = {};
  const shortfalls: Record<string, unknown>[] = [];
  for (const [item, row] of Object.entries(state.ledger)) {
    if (row.produced > 0) made[item] = row.produced;
    if (row.consumed > 0) used[item] = row.consumed;
    if (row.shortfall > 0) shortfalls.push({ item, missedPerDay: per(row.shortfall), firstShortAtCycle: row.firstStockoutCycle });
  }

  const uptime: Record<string, unknown> = {
    percent: percentFloor(report.uptime),
    sustainable: report.sustainable,
    targetCellCycles: report.totals.watched,
  };
  const lost = { blocked: report.totals.blocked, missingRequirements: report.totals.requirements, driedOut: report.totals.halted };
  if (lost.blocked + lost.missingRequirements + lost.driedOut > 0) uptime.downtimeCellCycles = lost;
  if (report.firstFailure) uptime.firstFailure = spotFailureText(report.firstFailure);
  if (report.firstDebt) uptime.firstShortage = describeDebt(report.firstDebt, (id) => data.crops[id]?.name ?? data.mutations[id]?.name ?? id);

  const stepTime = stepTimeOf(state);
  const plots = sc.plots.map((p) => {
    const pp = s.perPlot[String(p.id)];
    let watched = 0;
    let up = 0;
    for (const spots of Object.values(state.uptime[String(p.id)] ?? {})) {
      for (const u of Object.values(spots)) {
        watched += u.watched;
        up += u.growing + u.ready;
      }
    }
    const runner = state.flows.find((f) => f.plotId === p.id);
    const out: Record<string, unknown> = {
      plot: p.id,
      npcRevenuePerDay: per(pp?.revenue ?? 0),
      spawnedPerDay: per(pp?.spawned ?? 0),
      harvestedPerDay: per(pp?.harvested ?? 0),
      uptimePercent: watched > 0 ? percentFloor(up / watched) : null,
    };
    if ((pp?.destroyed ?? 0) > 0) out.destroyed = pp!.destroyed;
    if ((pp?.decayed ?? 0) > 0) out.decayed = pp!.decayed;
    if (p.flow.steps.length > 1) {
      out.stepTimeShare = Object.fromEntries(Object.entries(stepTime[String(p.id)] ?? {}).map(([id, share]) => [p.flow.steps.find((st) => st.id === id)?.label || id, dp(share, 3)]));
      out.currentStep = p.flow.steps[runner?.stepIndex ?? 0]?.label || p.flow.steps[runner?.stepIndex ?? 0]?.id;
      const visits = runner?.history.filter((h) => !h.skipped) ?? [];
      out.stepChanges = Math.max(0, visits.length - 1);
      // How long the finished visits to each step lasted: what a cycles exit as a safety net is sized from.
      const lengths: Record<string, number[]> = {};
      for (const h of visits) if (h.endCycle !== null) (lengths[p.flow.steps.find((st) => st.id === h.stepId)?.label?.trim() || h.stepId] ??= []).push(h.endCycle - h.startCycle);
      if (Object.keys(lengths).length) {
        out.stepVisitCycles = Object.fromEntries(
          Object.entries(lengths).map(([step, list]) => {
            const sorted = [...list].sort((a, b) => a - b);
            return [step, { visits: sorted.length, median: sorted[Math.floor((sorted.length - 1) / 2)], longest: sorted[sorted.length - 1] }];
          })
        );
      }
    }
    return out;
  });

  const e = s.effort;
  const out: Record<string, unknown> = {
    cycles: state.cycle,
    days: dp(days, 2),
    hoursPerCycle: state.cycle > 0 ? dp(s.elapsedSeconds / state.cycle / 3600, 3) : null,
    money: moneyOf(s, priced),
    uptime,
    perDay: {
      spawned: perDayMap(s.spawned, days, top),
      harvested: perDayMap(s.harvested, days, top),
      itemsMade: perDayMap(made, days, top),
      itemsUsed: perDayMap(used, days, top),
      ...(s.market ? { bought: perDayMap(s.market.bought, days, top), sold: perDayMap(s.market.sold, days, top) } : {}),
      sowdust: per(sowdustTotal(s)),
      farmingXp: per(xpTotal(s)),
    },
  };
  const losses = { destroyed: countMap(s.destroyed), decayed: countMap(s.decayed), driedOut: countMap(s.driedOut), decayTimerExtended: countMap(s.extended) };
  if (Object.values(losses).some(Boolean)) out.lossesInTotal = Object.fromEntries(Object.entries(losses).filter(([, v]) => v));
  if (s.rivals.spawned > 0) out.rivals = { spawnedOnTargetCells: s.rivals.spawned, cleared: s.rivals.cleared };
  if (shortfalls.length) out.shortOf = shortfalls;
  const borrowed = countMap(s.borrowed);
  if (borrowed) out.borrowedInTotal = borrowed;
  if (e && e.sessions > 0) {
    out.effort = {
      logins: e.sessions,
      ...(days > 0 ? { perDay: dp(e.total / days, 1) } : {}),
      perLogin: dp(effortPerSession(e), 1),
      peakLogin: dp(e.peak, 1),
      actionsPerLogin: Object.fromEntries(Object.entries(e.counts).filter(([, n]) => (n ?? 0) > 0).map(([k, n]) => [k, dp((n ?? 0) / e.sessions, 2)])),
    };
  }
  out.plots = plots;
  out.inventoryNow = sigMap(Object.fromEntries(Object.entries(state.inventory).filter(([, n]) => n !== 0)), 6);
  const scripts = state.scripts;
  if (scripts) {
    const block: Record<string, unknown> = { steps: scripts.steps ?? 0 };
    if (scripts.halt) block.stopped = { kind: scripts.halt.kind, script: scripts.halt.script, hook: scripts.halt.hook, atCycle: scripts.halt.cycle, message: scripts.halt.message, ...(scripts.halt.line ? { line: scripts.halt.line } : {}) };
    const metrics = Object.fromEntries(Object.entries(scripts.metrics).map(([k, m]) => [k, m.value]));
    if (Object.keys(metrics).length) block.metrics = metrics;
    if (scripts.logs.length) block.lastLogLines = scripts.logs.slice(-8).map((l) => `[cycle ${l.cycle}] ${l.script} ${l.level === "log" ? "" : `${l.level}: `}${l.text}`);
    out.scripts = block;
  }
  if (opts.detail) {
    out.targetCells = report.spots.map((spot) => ({
      plot: spot.plotId,
      step: spot.stepLabel,
      target: spot.mutationId,
      cell: [spot.row, spot.col],
      uptimePercent: percentFloor(spot.uptime),
      ...(spot.blocked ? { blocked: spot.blocked } : {}),
      ...(spot.requirements ? { missingRequirements: spot.requirements, firstAtCycle: spot.firstRequirementsCycle } : {}),
      ...(spot.halted ? { driedOut: spot.halted } : {}),
    }));
  }
  return out;
}

/** Whole-run uptime of a summary (the page's headline uptime). */
export const uptimeOf = (s: RunSummary): number => uptimeRatio(s.uptime);

// ---- Measures: what sweep and compare put a number on ---------------------------------------------

/** A ranking metric, or a count of one item or plant kind per day. */
export type Measure = RankMetric | { by: "made" | "used" | "harvested" | "spawned"; item: string };

const ITEM_MEASURES = ["made", "used", "harvested", "spawned"] as const;

export const MEASURE_OPTIONS: OptionDoc[] = [
  {
    flag: "--by coins|collection|sowdust|xp|made|used|harvested|spawned",
    help: "What to measure per day: coins (default); one crop's collection (with --crop); Sowdust; Farming XP; or a count of one item with --item: made (units credited to the inventory: harvest drops and the like), used (units spent placing it), harvested (plants of that kind harvested), spawned (mutations of that kind spawned).",
  },
  { flag: "--crop ITEM", help: "With --by collection: the crop item, e.g. wheat, cactus, wild_rose." },
  { flag: "--item ITEM", help: "With --by made, used, harvested or spawned: the item or plant kind, e.g. shellfruit, chloronite." },
];

export function measureFromArgs(args: Args): Measure {
  const raw = (flag(args, "by") ?? "coins").toLowerCase();
  const itemArg = flag(args, "item");
  if ((ITEM_MEASURES as readonly string[]).includes(raw)) {
    if (flag(args, "crop") !== undefined) throw usage(`--crop only applies with --by collection; --by ${raw} takes --item.`);
    if (itemArg === undefined) throw usage(`--by ${raw} needs --item ITEM.`, `For example --by ${raw} --item ${raw === "used" ? "chloronite" : "shellfruit"}. "data list" prints every id.`);
    return { by: raw as (typeof ITEM_MEASURES)[number], item: raw === "made" || raw === "used" ? itemId(itemArg) : kindId(itemArg) };
  }
  if (itemArg !== undefined) throw usage("--item only applies with --by made, used, harvested or spawned.");
  if (!["coins", "collection", "sowdust", "xp"].includes(raw)) throw usage(`--by must be one of: coins, collection, sowdust, xp, ${ITEM_MEASURES.join(", ")} (got "${raw}").`);
  return metricFromArgs(args);
}

const isItemMeasure = (m: Measure): m is Extract<Measure, { item: string }> => "item" in m;

export function measureLabel(m: Measure): string {
  if (!isItemMeasure(m)) return metricLabel(m);
  const name = data.crops[m.item]?.name ?? data.mutations[m.item]?.name ?? m.item;
  return m.by === "made" ? `${name} made per day` : m.by === "used" ? `${name} used per day` : m.by === "harvested" ? `${name} plants harvested per day` : `${name} spawned per day`;
}

/** A finished run's value per day under a measure. `made` and `used` are the run's ledger totals (tasks.ts). */
export function measureValue(run: { summary: RunSummary; made: Readonly<Record<string, number>>; used: Readonly<Record<string, number>> }, m: Measure, priced: Priced | null): number {
  if (!isItemMeasure(m)) return metricValue(run.summary, m, priced);
  const days = daysOf(run.summary);
  if (days <= 0) return 0;
  const total = m.by === "made" ? run.made[m.item] : m.by === "used" ? run.used[m.item] : m.by === "harvested" ? run.summary.harvested[m.item] : run.summary.spawned[m.item];
  return (total ?? 0) / days;
}
