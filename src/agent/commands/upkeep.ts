/**
 * The "upkeep" command: what a mutation really earns once the plots that grow its inputs are
 * counted (the player skill's economics.md, "The profit-share formula" and "Measuring upkeep with
 * the tool").
 *
 * The main scenario runs with every placed item stocked; each paid item it uses is then grown by
 * its producer (the catalog's, or one the caller names) under the same settings and on the same
 * number of plots, level by level until only free items are left. The plot-days of each producer
 * per main plot-day come from x_j = (c_j + sum_i x_i * u_ij) / p_j, solved to a fixed point.
 */
import { quantile } from "../../leaderboard/montecarlo";
import { sweepSeeds } from "../../components/simulator/frequency/sweep";
import { resolveLayout, uptimeRatio, type Scenario } from "../../simulator";
import { catalogProducer, NO_PRODUCER, producerFlowsFile } from "../catalog";
import { CliError, data, dp, flag, flagList, intFlag, isRecord, itemId, jobsFlag, mutationId, pairs, progressNotes, sig, usage, type Args, type Command, type Ctx } from "../core";
import { encodeLayout, layoutArg } from "../layout";
import { pricedFor, type Priced } from "../prices";
import { metricFromArgs, metricLabel, metricValue, profitPerDay } from "../report";
import type { RankMetric } from "../../leaderboard/metric";
import { scenarioFromArgs, type Setup } from "../scenario";
import type { SimResult, SimTask } from "../tasks";

const DEFAULT_SEEDS = 3;
const DEFAULT_CYCLES = 2000;
/** Producer levels below the main plot (a chain deeper than this is cut off with a note). */
const MAX_LEVELS = 8;
/** A producer whose share of plot time is below this is folded into "leftOut". */
const FOLD_SHARE = 0.001;
/** A producer below this uptime has a doubtful p_j. */
const LOW_UPTIME = 0.9;

const nameOf = (id: string): string => data.crops[id]?.name ?? data.mutations[id]?.name ?? id;

/** Items no producer grows, and what the method does with them. */
const NOT_GROWN = ["dead_plant", "fermento"];
/** Items that never count: the fragments combined into All-in Aloe (a conversion, not upkeep). */
const IGNORED = ["all_in_aloe_fragment"];

/** Free to place: base crops (replanted for free) and Fire. */
const isFree = (id: string): boolean => id === "fire" || (!!data.crops[id] && data.crops[id].growthStages !== null);

// ---- The solver -------------------------------------------------------------------------------------

export interface PlotDaySolution {
  /** Plot-days of each producer per main plot-day (only items whose producer makes some). */
  x: Record<string, number>;
  /** False when the iteration did not settle (a loop in the chain that uses more than it makes). */
  settled: boolean;
  iterations: number;
  /** Items wanted by the chain whose producer makes none (p_j <= 0): they cannot be grown this way. */
  unsolvable: string[];
}

/**
 * x_j = (c_j + sum_i x_i * u[i][j]) / p_j, iterated from x = 0 to a fixed point.
 * c: what the main plot uses of j per day (already net of what it makes of j). p: what j's producer
 * makes of j per day, net of what it uses of j. u[i][k]: what i's producer uses of k per day.
 */
export function solvePlotDays(c: Readonly<Record<string, number>>, p: Readonly<Record<string, number>>, u: Readonly<Record<string, Readonly<Record<string, number>>>>, maxIterations = 10000): PlotDaySolution {
  const items = [...new Set([...Object.keys(c), ...Object.keys(p)])];
  const unsolvable = items.filter((j) => !((p[j] ?? 0) > 0) && ((c[j] ?? 0) > 0 || Object.values(u).some((row) => (row[j] ?? 0) > 0)));
  const solvable = items.filter((j) => (p[j] ?? 0) > 0);
  let x: Record<string, number> = Object.fromEntries(solvable.map((j) => [j, 0]));
  for (let it = 1; it <= maxIterations; it++) {
    const next: Record<string, number> = {};
    let change = 0;
    for (const j of solvable) {
      let demand = c[j] ?? 0;
      for (const i of solvable) demand += x[i] * (u[i]?.[j] ?? 0);
      next[j] = demand / p[j];
      change = Math.max(change, Math.abs(next[j] - x[j]) / (1 + Math.abs(next[j])));
    }
    x = next;
    if (Object.values(x).some((v) => !Number.isFinite(v) || v > 1e6)) return { x, settled: false, iterations: it, unsolvable };
    if (change < 1e-12) return { x, settled: true, iterations: it, unsolvable };
  }
  return { x, settled: false, iterations: maxIterations, unsolvable };
}

// ---- Runs ---------------------------------------------------------------------------------------------

/** A scenario to measure, and the medians over seeds of what it did. */
interface Measured {
  /** Per day, all plots: median over seeds. */
  made: Record<string, number>;
  used: Record<string, number>;
  coinsPerDay: number;
  /** The chosen measure per day (coins, Farming XP, Sowdust or one crop's collection). */
  valuePerDay: number;
  uptime: number;
  finished: number;
  firstError: string | null;
}

const median = (values: number[]): number => (values.length ? quantile([...values].sort((a, b) => a - b), 0.5) : 0);

function measure(results: readonly SimResult[], priced: Priced | null, metric: RankMetric): Measured {
  const ok = results.filter((r) => r.summary && r.summary.elapsedSeconds > 0);
  const items = new Set<string>();
  for (const r of ok) for (const k of [...Object.keys(r.made), ...Object.keys(r.used)]) items.add(k);
  const perDay = (r: SimResult, rec: Record<string, number>, k: string) => (rec[k] ?? 0) / (r.summary!.elapsedSeconds / 86400);
  const made: Record<string, number> = {};
  const used: Record<string, number> = {};
  for (const k of items) {
    const m = median(ok.map((r) => perDay(r, r.made, k)));
    const u = median(ok.map((r) => perDay(r, r.used, k)));
    if (m > 0) made[k] = m;
    if (u > 0) used[k] = u;
  }
  return {
    made,
    used,
    coinsPerDay: median(ok.map((r) => profitPerDay(r.summary!, priced))),
    valuePerDay: median(ok.map((r) => metricValue(r.summary!, metric, priced))),
    uptime: median(ok.map((r) => uptimeRatio(r.summary!.uptime))),
    finished: ok.length,
    firstError: results.find((r) => !r.ok)?.error ?? null,
  };
}

/** Paid items a run uses, net of what it makes of each, without `except`. */
function paidUses(m: Measured, except: string): Record<string, number> {
  const out: Record<string, number> = {};
  for (const [k, n] of Object.entries(m.used)) {
    if (k === except || isFree(k) || IGNORED.includes(k)) continue;
    const net = n - (m.made[k] ?? 0);
    if (net > 0) out[k] = net;
  }
  return out;
}

/** A Ctx that also sees a few in-memory files (the catalog's flow producers). */
export function withFiles(ctx: Ctx, files: Map<string, string>): Ctx {
  return {
    ...ctx,
    exists: (path) => files.has(path) || ctx.exists(path),
    readText: (path) => files.get(path) ?? ctx.readText(path),
    resolve: (...parts) => (parts.length === 1 && files.has(parts[0]) ? parts[0] : ctx.resolve(...parts)),
  };
}

/** Is this argument an existing flows file (JSON with plots), and how many plots does it have? */
function flowsFilePlots(ctx: Ctx, arg: string): number | null {
  if (arg === "-" || /^https?:\/\//i.test(arg) || !ctx.exists(ctx.resolve(arg))) return null;
  const text = ctx.readText(ctx.resolve(arg)).replace(/^\uFEFF/, "").trim();
  if (!text.startsWith("{")) return null;
  try {
    const raw = JSON.parse(text) as unknown;
    const file = isRecord(raw) && isRecord(raw.payload) && Array.isArray(raw.payload.plots) ? raw.payload : raw;
    return isRecord(file) && Array.isArray(file.plots) ? file.plots.length : null;
  } catch {
    return null;
  }
}

/** What grows an item: where it came from (for the output) and how to build it. */
export interface ProducerSpec {
  item: string;
  /** "catalog" or "yours". */
  from: "catalog" | "yours";
  /** For the output: the layout code, or a sentence. */
  describe: string;
  /** The positional argument for scenarioFromArgs (a code, a file, or a virtual catalog file). */
  arg: string;
}

const VIRTUAL_PREFIX = "(catalog flow for ";

export function catalogSpec(item: string, files: Map<string, string>): ProducerSpec | null {
  const p = catalogProducer(item);
  if (!p) return null;
  if (p.kind === "layout") return { item, from: "catalog", describe: p.code, arg: p.code };
  const name = `${VIRTUAL_PREFIX}${item})`;
  files.set(name, JSON.stringify(producerFlowsFile(p)));
  return { item, from: "catalog", describe: `catalog flow ("data layouts --save ${item}=FILE" writes it)`, arg: name };
}

/**
 * A producer's scenario: its plots (on `plots` plots when it has one), every placed item stocked,
 * and the main scenario's settings (online schedule, stats, profile, policies, advanced settings).
 */
function producerScenario(ctx: Ctx, spec: ProducerSpec, plots: number, main: Scenario): Scenario {
  const own = flowsFilePlots(ctx, spec.arg);
  const flags: Args["flags"] = { stock: ["plenty"] };
  if (own === null || own === 1) flags.plots = String(plots);
  let setup: Setup;
  try {
    setup = scenarioFromArgs(ctx, { _: [spec.arg], flags }, spec.arg);
  } catch (e) {
    if (e instanceof CliError) throw new CliError(`The producer of ${spec.item} (${spec.describe}): ${e.message}`, { hint: e.hint, code: e.code, extra: e.extra });
    throw e;
  }
  return { ...setup.scenario, settings: structuredClone(main.settings) };
}

/** Targets of every step of a scenario. */
function targetsOf(sc: Scenario): Set<string> {
  const out = new Set<string>();
  for (const p of sc.plots) for (const st of p.flow.steps) for (const s of resolveLayout(st.layout, data).resolved.slots) out.add(s.mutationId);
  return out;
}

/** The main item: --main, or the mutation the main run made most of (net of what it used), preferring targets. */
function mainItemOf(m: Measured, sc: Scenario, given: string | undefined): string {
  if (given) return given;
  const net = (k: string) => (m.made[k] ?? 0) - (m.used[k] ?? 0);
  const mutations = Object.keys(m.made).filter((k) => data.mutations[k] && net(k) > 0).sort((a, b) => net(b) - net(a));
  if (mutations.length) return mutations[0];
  const targets = [...targetsOf(sc)];
  if (targets.length) return targets[0];
  throw new CliError("The main run made no mutation, so there is no main item to measure the upkeep of.", { hint: "Give --main ITEM, or check the layout with \"layout check\" and \"run\"." });
}

// ---- The command --------------------------------------------------------------------------------------

const pct = (ratio: number) => dp(ratio * 100, 1);

const upkeep: Command = {
  name: "upkeep",
  summary: "What a mutation really earns once the plots that grow its inputs are counted: each input's producer, plot-time share, and the main item per day on 3 plots.",
  usage: [
    "upkeep <flows-file|layout> [--seeds N] [--cycles N] [--every N]",
    "upkeep --mutation all_in_aloe --every 4",
    "upkeep <layout> --producer plantboy_advance=<layout|flows-file> --main all_in_aloe",
  ],
  options: [
    { flag: "--mutation ID", help: "Instead of a flows file or layout: the catalog producer of this mutation is the main plot (\"data layouts\" lists them)." },
    { flag: "--main ITEM", help: "The item whose upkeep is measured. Default: --mutation, else the mutation the main run made most of." },
    { flag: "--producer ITEM=LAYOUT|FILE ...", help: "Grow ITEM with this layout (code, link, layout JSON) or one-plot flows file instead of the catalog's. Repeatable." },
    { flag: "--seeds N", help: `Seeds per scenario, 1 to 20 (default ${DEFAULT_SEEDS}): the scenario's seed and the ones after it. Every count is the median over the seeds.` },
    { flag: "--cycles N", help: `Cycles per run, 200 to 20000 (default ${DEFAULT_CYCLES}). Deep chains settle slowly; 6000 checks that a figure no longer moves.` },
  ],
  groups: ["scenario", "prices", "metric", "parallel"],
  notes: [
    "Method: the main scenario runs with a million of every placed item (--stock plenty; any --stock is replaced), and with a single layout on 3 plots unless --plots says otherwise. Each paid item it uses (mutation items) is grown by its producer: the catalog's layout for that mutation (\"data layouts\"), or --producer. A producer runs on the same number of plots, with the same online schedule, stats, profile, policies and settings as the main scenario, and its own paid inputs are grown the same way, level by level. Base crops and Fire are free.",
    "Counts are per simulated day for all the plots of a run together, so the plot count cancels: c_j = what the main plots use of j net of what they make of it; p_j = what j's producer makes of j net of what it uses of j; u_jk = what j's producer uses of k. \"plotDaysPerMainPlotDay\" x_j solves x_j = (c_j + sum over i of x_i u_ij) / p_j: plot-days on j's producer for every plot-day on the main item. \"scale\" s = 1 + sum of x_j, \"mainSharePercent\" = 100 / s (the main item's share of all plot time once its inputs are grown), \"sharePercent\" of a producer = 100 x_j / s.",
    "--by xp, --by sowdust or --by collection --crop ITEM adds \"measured\": that measure per day for the main plots while stocked, and per chain plot-day (every plot of the chain at its share, the same way as the coins). It is the figure for a player who grows the inputs; the plot-time shares themselves do not depend on the measure.",
    "\"usedPerDay\" in \"chain\" is what the whole chain uses of the item per day while the main plots run all day (the main plots plus every producer at its x_j), which equals x_j times \"producerMakesPerDay\". \"mainMadePerChainPlotDay\" and \"coinsPerChainPlotDay\" are per day for ALL the plots of the run together (\"plotsPerRun\"; do not multiply them by the plot count), with the plot time split across the chain (coins: every plot's coins per day weighted by its share). \"onThreePlots\" splits a 3-plot greenhouse that way: \"mainItemPerDay\" and \"coinsPerDay\" are what a self-supplying player gets from 3 plots, and \"coinsPerDayIfHandedTheInputs\" what the same 3 plots would earn if every one grew the main item with its inputs supplied, for comparison; \"mainPlotsThatCanBeDedicated\" is floor(3 x share - 0.15), the plots that can stay on the main item permanently in a real rotation.",
    "Dead Plants and Fermento are not grown by a layout (\"notGrown\"); an item with no catalog layout and no --producer is listed under \"noProducer\" and left out of the scale. The fragments combined into All-in Aloe are not upkeep and are left out.",
    "State these assumptions with any answer: every plot at the same online frequency; long-run averages, so a starting stock of each input is still needed; dedicated plots, not hybrids; ironman figures are NPC coins (mutation items worth 0). One run per scenario and seed: no frequency sweep (use --every to choose the frequency).",
  ],
  async run(ctx, args) {
    const seedsN = intFlag(args, "seeds", DEFAULT_SEEDS, 1, 20);
    const cycles = intFlag(args, "cycles", DEFAULT_CYCLES, 200, 20000);
    for (const blocked of ["rules"]) if (blocked in args.flags) throw usage(`--${blocked} cannot be used with "upkeep": the leaderboard's rules change the inventory, and the method needs every input stocked.`, "Leave --rules out; pass --tier, --stats or --stat for the player's stats.");
    const ignoredStock = flagList(args, "stock").length > 0;
    const metric = metricFromArgs(args);

    // The main scenario: a flows file, a layout, --layout, or a catalog producer.
    const files = new Map<string, string>();
    const vctx = withFiles(ctx, files);
    const mutationArg = flag(args, "mutation");
    if (mutationArg !== undefined && (args._.length || flagList(args, "layout").length)) throw usage("Give either --mutation or a flows file / layout, not both.");
    if (args._.length > 1) throw usage(`"upkeep" takes one flows file or layout (got ${args._.length}).`);
    let positional = args._[0];
    let mainMutation: string | undefined;
    if (mutationArg !== undefined) {
      mainMutation = mutationId(mutationArg);
      const spec = catalogSpec(mainMutation, files);
      if (!spec) throw new CliError(`${nameOf(mainMutation)} has no catalog producer. ${NO_PRODUCER[mainMutation] ?? ""}`.trim(), { hint: "Give a layout or flows file that grows it instead." });
      positional = spec.arg;
    }
    if (positional === undefined && !flagList(args, "layout").length) throw usage("Give a flows file, a layout, or --mutation ID.", `"data layouts" lists the catalog's producers.`);
    const flags: Args["flags"] = { ...args.flags, stock: ["plenty"] };
    delete flags.mutation;
    const isFlows = positional !== undefined && flowsFilePlots(vctx, positional) !== null;
    if (flag(args, "plots") === undefined && positional !== undefined && (!isFlows || mutationArg !== undefined)) flags.plots = "3";
    const mainSetup = scenarioFromArgs(vctx, { _: positional === undefined ? [] : [positional], flags }, positional);
    const mainSc = mainSetup.scenario;
    const plots = mainSc.plots.length;
    const priced = await pricedFor(ctx, args, mainSc.settings.profile);
    const seeds = sweepSeeds(mainSc.settings.seed, seedsN);
    const jobs = jobsFlag(ctx, args);
    const withSeed = (sc: Scenario, seed: number): Scenario => ({ ...sc, settings: { ...sc.settings, seed } });

    // --producer overrides.
    const overrides = new Map<string, ProducerSpec>();
    for (const [k, v] of pairs(flagList(args, "producer"), "producer")) {
      const item = itemId(k);
      if (!data.mutations[item]) throw usage(`--producer ${k}=...: ${nameOf(item)} is not a mutation, so nothing grows it on a plot.`, "Base crops and Fire are free; Dead Plants and Fermento are not grown by a layout.");
      let describe = v;
      if (flowsFilePlots(ctx, v) === null) describe = encodeLayout(layoutArg(ctx, v));
      overrides.set(item, { item, from: "yours", describe, arg: v });
    }

    const started = ctx.now();
    const runAll = async (scs: Scenario[], label: string): Promise<Measured[]> => {
      const tasks: SimTask[] = [];
      scs.forEach((sc, v) => seeds.forEach((seed) => tasks.push({ kind: "sim", scenario: withSeed(sc, seed), cycles, tag: { v, seed } })));
      const results = await ctx.runTasks<SimResult>(tasks, jobs, progressNotes(ctx, label));
      return scs.map((_, v) => measure(results.filter((r) => r.tag?.v === v), priced, metric));
    };

    const [main] = await runAll([mainSc], "upkeep: main");
    if (!main.finished) throw new CliError(`The main scenario did not run: ${main.firstError ?? "no seed finished"}.`, { hint: `"check" lists its problems.` });
    const mainItem = mainItemOf(main, mainSc, flag(args, "main") !== undefined ? itemId(flag(args, "main")!) : mainMutation);

    // Producers, level by level.
    const producers = new Map<string, { spec: ProducerSpec; m: Measured }>();
    const notGrown: Record<string, number> = {};
    const noProducer = new Set<string>();
    const failed: string[] = [];
    let wanted = Object.keys(paidUses(main, mainItem));
    let level = 0;
    let cutOff = false;
    while (wanted.length) {
      if (++level > MAX_LEVELS) {
        cutOff = true;
        break;
      }
      const specs: ProducerSpec[] = [];
      for (const item of wanted) {
        if (producers.has(item) || noProducer.has(item) || specs.some((s) => s.item === item)) continue;
        if (NOT_GROWN.includes(item)) continue;
        const spec = overrides.get(item) ?? (data.mutations[item] ? catalogSpec(item, files) : null);
        if (!spec) noProducer.add(item);
        else specs.push(spec);
      }
      if (!specs.length) break;
      const scs = specs.map((s) => producerScenario(vctx, s, plots, mainSc));
      const measured = await runAll(scs, `upkeep: producers, level ${level}`);
      const next: string[] = [];
      specs.forEach((spec, i) => {
        producers.set(spec.item, { spec, m: measured[i] });
        if (!measured[i].finished) failed.push(`${nameOf(spec.item)}: ${measured[i].firstError ?? "no seed finished"}`);
        for (const k of Object.keys(paidUses(measured[i], spec.item))) if (k !== mainItem && !producers.has(k)) next.push(k);
      });
      wanted = [...new Set(next)];
    }

    // The solve.
    const c: Record<string, number> = {};
    const p: Record<string, number> = {};
    const u: Record<string, Record<string, number>> = {};
    for (const [k, n] of Object.entries(paidUses(main, mainItem))) if (producers.has(k)) c[k] = n;
    for (const [item, { m }] of producers) {
      p[item] = (m.made[item] ?? 0) - (m.used[item] ?? 0);
      u[item] = Object.fromEntries(Object.entries(paidUses(m, item)).filter(([k]) => producers.has(k)));
    }
    const sol = solvePlotDays(c, p, u);
    const x = sol.x;
    const s = 1 + Object.values(x).reduce((a, b) => a + (Number.isFinite(b) ? b : 0), 0);

    // Not grown and unproduced items: what the whole chain uses of them per day.
    const chainUse = (k: string): number => (paidUses(main, mainItem)[k] ?? 0) + [...producers].reduce((sum, [i, { m }]) => sum + (x[i] ?? 0) * (paidUses(m, i)[k] ?? 0), 0);
    for (const k of NOT_GROWN) {
      const n = chainUse(k);
      if (n > 0) notGrown[k] = n;
    }
    for (const [i, { m }] of producers) for (const k of Object.keys(paidUses(m, i))) if (!producers.has(k) && !NOT_GROWN.includes(k) && k !== mainItem && (x[i] ?? 0) > 0) noProducer.add(k);
    // A producer that uses the main item eats into the main plots' output.
    const mainMadeNet = (main.made[mainItem] ?? 0) - (main.used[mainItem] ?? 0) - [...producers].reduce((sum, [i, { m }]) => sum + (x[i] ?? 0) * Math.max(0, (m.used[mainItem] ?? 0) - (m.made[mainItem] ?? 0)), 0);

    // Rows, most plot time first.
    const rows = [...producers]
      .filter(([item]) => (x[item] ?? 0) > 0 || sol.unsolvable.includes(item))
      .sort((a, b) => (x[b[0]] ?? Infinity) - (x[a[0]] ?? Infinity))
      .map(([item, { spec, m }]) => {
        const xj = x[item];
        const uses = sigMapDays(paidUses(m, item));
        return {
          item,
          usedPerDay: xj !== undefined ? sig(xj * p[item], 4) : sig(chainUse(item), 4),
          producer: spec.from === "catalog" ? spec.describe : `yours: ${spec.describe}`,
          producerMakesPerDay: sig(p[item], 4),
          plotDaysPerMainPlotDay: xj !== undefined ? sig(xj, 3) : null,
          sharePercent: xj !== undefined ? dp((xj / s) * 100, 2) : null,
          producerUptimePercent: pct(m.uptime),
          producerCoinsPerDay: sig(m.coinsPerDay, 4),
          ...(Object.keys(uses).length ? { uses } : {}),
        };
      });
    const shown = rows.filter((r) => r.sharePercent === null || r.sharePercent >= FOLD_SHARE * 100);
    const folded = rows.filter((r) => r.sharePercent !== null && r.sharePercent < FOLD_SHARE * 100);

    const mainShare = 1 / s;
    const coinsChain = (main.coinsPerDay + [...producers].reduce((sum, [i, { m }]) => sum + (x[i] ?? 0) * m.coinsPerDay, 0)) / s;
    const valueChain = (main.valuePerDay + [...producers].reduce((sum, [i, { m }]) => sum + (x[i] ?? 0) * m.valuePerDay, 0)) / s;
    const perPlot = mainMadeNet / plots;
    const three: Record<string, number> = { [mainItem]: dp(3 * mainShare, 2) };
    for (const r of rows) if (r.plotDaysPerMainPlotDay !== null && (x[r.item] / s) * 3 >= 0.005) three[r.item] = dp((3 * x[r.item]) / s, 2);

    // Notes.
    const notes: string[] = [];
    if (ignoredStock) notes.push("--stock was replaced by plenty: the method measures each plot with every input stocked.");
    for (const [item, { m }] of producers) {
      if ((x[item] ?? 0) <= 0 && !sol.unsolvable.includes(item)) continue;
      if ((m.made[item] ?? 0) <= 0) notes.push(`The producer of ${nameOf(item)} made none of it in ${cycles} cycles, so its plot time cannot be worked out: check it with "run" (and "layout check"), or give a better one with --producer ${item}=...`);
      else if (m.uptime < LOW_UPTIME) notes.push(`The producer of ${nameOf(item)} had only ${pct(m.uptime)}% uptime, so what it makes per day (p) is low and its share may be overstated: check it with "run".`);
    }
    if (sol.unsolvable.length) notes.push(`Left out of the scale, because their producer makes no net amount of them: ${sol.unsolvable.map(nameOf).join(", ")}.`);
    if (!sol.settled) notes.push(`The plot-day solve did not settle after ${sol.iterations} rounds: the chain loops back on itself (a producer uses an item higher up) and uses more than it makes, so the shares are not meaningful.`);
    if (cutOff) notes.push(`The chain is deeper than ${MAX_LEVELS} levels; producers below that were not run.`);
    if (failed.length) notes.push(`Some producer runs did not finish: ${failed.join("; ")}.`);
    if (mainSc.settings.profile === "normal") notes.push("Normal profile: every input can simply be bought on the Bazaar, so growing it is a choice, not a need; these shares say what growing the inputs yourself would cost in plot time.");
    if (overrides.size) {
      const unused = [...overrides.keys()].filter((k) => !producers.has(k));
      if (unused.length) notes.push(`--producer for ${unused.map(nameOf).join(", ")} was not used: the chain does not use ${unused.length === 1 ? "it" : "them"}.`);
    }
    const small = rows.filter((r) => r.sharePercent !== null && r.sharePercent < 1).map((r) => nameOf(r.item));
    if (small.length && mainSc.settings.profile !== "normal") {
      notes.push(`A small share is not "can be left out": ${small.slice(0, 4).join(", ")}${small.length > 4 ? ` and ${small.length - 4} more` : ""} take${small.length === 1 ? "s" : ""} under 1% of plot time, but a cell that loses one and finds none in stock stays empty for good. In a real plan give every input a source, even a step that runs rarely.`);
    }
    const dedicated = Math.max(0, Math.floor(3 * mainShare - 0.15));
    if (dedicated === 0 && producers.size && mainSc.settings.profile !== "normal") {
      notes.push(`No plot can stay on ${nameOf(mainItem)}: its inputs take ${pct(1 - mainShare)}% of all plot time. "onThreePlots.coinsPerDay" and "mainItemPerDay" are therefore a ceiling: a real plan has to switch every plot between layouts, and each switch clears the plot and costs regrowth, so it earns less. Treat the figure as "at best".`);
    }
    const dead = notGrown.dead_plant ?? 0;
    if (dead > 0 && mainSc.settings.profile !== "normal") {
      // What the chain needs beyond what its own plots give back, for a 3-plot greenhouse split by the shares.
      const perThree = (dead * 3) / (s * plots);
      const usedGross = ((main.used.dead_plant ?? 0) + [...producers].reduce((sum, [i, { m }]) => sum + (x[i] ?? 0) * (m.used.dead_plant ?? 0), 0)) * (3 / (s * plots));
      const givenBack = Math.max(0, usedGross - perThree);
      notes.push(
        `Dead Plants: a 3-plot greenhouse split this way uses about ${sig(usedGross, 3)} a day and its own plots give back about ${sig(givenBack, 2)} (inputs that decay and are cleared), so about ${sig(perThree, 3)} a day must come from somewhere else. No layout grows them. ` +
          `("notGrown.usedPerDay" is the same need for ${plots} plots that all stay on the main item, ${sig(dead, 4)}; this note is that times the main share of ${pct(mainShare)}%${plots === 3 ? "" : ` and scaled to 3 plots`}.) ` +
          (perThree > 30 ? `That is far more than any plot gives (one plot gives back roughly 1 to 13 a day on the catalog layouts), so the chain is not self-supplied: it runs for as long as the player's own stock of Dead Plants lasts, at ${sig(perThree, 3)} a day. Measure that with --stock dead_plant=N on a "run".` : `A plot gives back roughly 1 to 13 a day on the catalog layouts, so other plots can cover it if their Dead Plants are kept.`)
      );
    }    if (seedsN < 3) notes.push(`Only ${seedsN} seed${seedsN === 1 ? "" : "s"}: the counts are rough (about ±3% spread at 5 seeds for the All-in Aloe chain).`);
    if (mainSetup.warnings.length) notes.push(...mainSetup.warnings.map((w) => `Main scenario: ${w}`));
    ctx.note(`upkeep: ${1 + producers.size} scenarios x ${seeds.length} seeds in ${Math.round((ctx.now() - started) / 100) / 10} s`);

    return {
      main: {
        what: mutationArg !== undefined ? `catalog producer of ${mainMutation}` : mainSetup.source,
        item: mainItem,
        madePerDay: sig(main.made[mainItem] ?? 0, 4),
        coinsPerDay: sig(main.coinsPerDay, 4),
        uptimePercent: pct(main.uptime),
      },
      scale: sig(s, 4),
      mainSharePercent: pct(mainShare),
      mainMadePerChainPlotDay: sig(mainMadeNet / s, 4),
      coinsPerChainPlotDay: sig(coinsChain, 4),
      ...(metric.by !== "coins" ? { measured: { what: metricLabel(metric), mainPlotsStocked: sig(main.valuePerDay, 4), perChainPlotDay: sig(valueChain, 4) } } : {}),
      onThreePlots: {
        plotsPerItem: three,
        mainPlotsThatCanBeDedicated: dedicated,
        mainItemPerDay: sig((perPlot * 3) / s, 4),
        coinsPerDay: sig((coinsChain * 3) / plots, 4),
        coinsPerDayIfHandedTheInputs: sig((main.coinsPerDay * 3) / plots, 4),
      },
      ...(shown.length ? { chain: shown } : { chain: "none: the main plots use only free items" }),
      ...(folded.length ? { leftOut: { items: folded.map((r) => r.item), sharePercentTogether: dp(folded.reduce((a, r) => a + (r.sharePercent ?? 0), 0), 3), why: "each under 0.1% of plot time, so they hardly change the shares; a real plan still has to grow or stock every one of them" } } : {}),
      ...(Object.keys(notGrown).length
        ? {
            notGrown: {
              usedPerDay: sigMapDays(notGrown),
              how: "Not grown by a layout: Dead Plants come from the player's own decayed plants (clearing one gives one back), and Fermento is a rare drop, charged at its 250k NPC value when re-placed on ironman (already in the coins).",
            },
          }
        : {}),
      ...(noProducer.size ? { noProducer: [...noProducer].map((k) => ({ item: k, usedPerDay: sig(chainUse(k), 4), why: NO_PRODUCER[k] ?? "no catalog layout; give one with --producer" })) } : {}),
      setup: mainSetup.describe,
      plotsPerRun: plots,
      seeds: { count: seeds.length, first: seeds[0] },
      cycles,
      ...(notes.length ? { notes } : {}),
    };
  },
};

/** Per-day counts rounded, largest first. */
function sigMapDays(rec: Record<string, number>): Record<string, number> {
  return Object.fromEntries(Object.entries(rec).filter(([, n]) => n > 0).sort((a, b) => b[1] - a[1]).map(([k, n]) => [k, sig(n, 4)]));
}

export const UPKEEP_COMMANDS: Command[] = [upkeep];
