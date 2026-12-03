/**
 * Leaderboard commands: would the leaderboard accept a flows file (check), the site's local
 * leaderboard test (test), the public rankings (list) and one ranked flow (get). The numbers come
 * from the leaderboard's own code (src/leaderboard: rules, verify, view), so they are the ones the
 * site shows for the same input. The network commands only read: they never log in or submit.
 */
import { identifierUses } from "../../simulator/script/check";
import type { FlowDetail } from "../../leaderboard/api";
import { effortPerDay } from "../../leaderboard/effort";
import type { RankMetric } from "../../leaderboard/metric";
import { valueResult, type YieldStats } from "../../leaderboard/pricing";
import type { RunResult } from "../../leaderboard/result";
import {
  cellKindOf,
  checkSubmission,
  DEFAULT_CYCLES,
  END_WINDOW,
  endCycles,
  FLOWS_FILE_KIND,
  IRONMAN_FREE_ITEMS,
  MAX_CYCLES,
  MAX_PAYLOAD_BYTES,
  MIN_CYCLES,
  parseSubmission,
  ruleScenario,
  sanitizePolicies,
  type Board,
  type CellKind,
  type RunKind,
  type Submission,
} from "../../leaderboard/rules";
import { summarizeSubmission } from "../../leaderboard/summary";
import { cycleHours, EVERY, nearestEvery, snapToTier, TIER_STATS, tierStats, TIERS, type SimStats, type TierId } from "../../leaderboard/tiers";
import { SCRIPT_STEPS_PER_CYCLE } from "../../leaderboard/verify";
import {
  boardNumbers,
  builderText,
  CELL_KIND_LABEL,
  filterRows,
  findCell,
  haveText,
  idleUpkeepFromNothing,
  kitListText,
  kitSummaryText,
  localKindSummary,
  needLines,
  OUTLIER_RATIO,
  payloadStepNamer,
  prepDays,
  prepText,
  profitByEvery,
  rankEntries,
  readPrep,
  sortRows,
  splitRanked,
  stallInfo,
  starvedText,
  stopsAt,
  UPKEEP_USE_MIN,
  upkeepLines,
  upkeepNeedText,
  upkeepUseShare,
  usedUpLines,
  type FlowRow,
  type LocalKindSummary,
  type SortKey,
  type StepNamer,
  type ViewSettings,
} from "../../leaderboard/view";
import { normalizeDetail, normalizeListEntries } from "../../services/flowsService";
import { ARMOR_SETS, DEFAULT_BAZAAR_PRICING, FORTUNE_CROPS, type ArmorSet, type CropFortune, type FarmingToolStats } from "../../simulator";
import { nameOf } from "../../components/simulator/format";
import {
  API_URL,
  choiceFlag,
  CliError,
  data,
  dp,
  fetchJson,
  flag,
  flagOn,
  intFlag,
  intListFlag,
  isRecord,
  jobsFlag,
  LEADERBOARD_ENGINE,
  mutationId,
  progressNotes,
  readJson,
  readInput,
  sig,
  SITE_URL,
  usage,
  type Args,
  type Command,
  type Ctx,
} from "../core";
import { pricesFromArgs, type Priced } from "../prices";
import { metricFromArgs, metricLabel } from "../report";
import type { LeaderboardResult, LeaderboardTask, SimResult, SimTask } from "../tasks";
import { stuckText } from "./sim";

// ---- Reading a flows file as a submission ----------------------------------------------------------

interface ReadSubmission {
  raw: Record<string, unknown>;
  submission: Submission | null;
  errors: string[];
}

/** A flows file (or a leaderboard detail response, whose flows are under "payload"), parsed the way the server parses a submission. */
export function readSubmission(ctx: Ctx, path: string): ReadSubmission {
  const json = readJson(ctx, path, "flows file");
  if (!isRecord(json)) throw new CliError(`The flows file ${path} must hold a JSON object.`, { hint: `"docs flows" describes the format.` });
  const raw = isRecord(json.payload) && Array.isArray(json.payload.plots) ? json.payload : json;
  const { submission, errors } = parseSubmission(raw);
  return { raw, submission, errors };
}

export function oneFile(args: Args, command: string): string {
  if (args._.length !== 1) throw usage(`"${command}" takes one flows file.`, `Give the path of a flows file (what the Simulator's Flows > Save flows writes, or "leaderboard get ID --save FILE"), or "-" for stdin.`);
  return args._[0];
}

/** What of the file the server ignores (it sets those itself), in plain words. */
function ignoredParts(raw: Record<string, unknown>, s: Submission): string[] {
  const out: string[] = [];
  const settings = isRecord(raw.settings) ? raw.settings : {};
  const inv = isRecord(raw.startingInventory) ? Object.values(raw.startingInventory).some((n) => typeof n === "number" && n > 0) : false;
  if (inv) out.push("the starting inventory (every run starts empty)");
  if (settings.playerStats !== undefined) out.push("the player stats (the server uses its four stat tiers)");
  if (settings.activity !== undefined) out.push("the online schedule (the server tries every 1, 2, 3, 4, 6, 8 and 12 cycles)");
  if (settings.seed !== undefined) out.push("the seed (the server's seeds are secret)");
  if (settings.config !== undefined) out.push("the advanced settings (the server uses the defaults plus its own leaderboard set-up)");
  if (settings.profile !== undefined) out.push("the profile (every flow goes on both boards)");
  if (settings.playerActions === false) out.push("player actions off (the server always plays)");
  if (settings.reserve !== undefined) out.push("the reserve stock");
  // Policy values the server drops (unknown keys or invalid values).
  const dropped: string[] = [];
  const check = (where: string, given: unknown) => {
    if (!isRecord(given)) return;
    const kept = sanitizePolicies(given) as Record<string, unknown>;
    for (const [k, v] of Object.entries(given)) {
      if (k === "gateInteractions" && isRecord(v)) {
        const keptGates = isRecord(kept.gateInteractions) ? kept.gateInteractions : {};
        for (const g of Object.keys(v)) if (!(g in keptGates)) dropped.push(`${where} gate.${g}`);
      } else if (!(k in kept)) dropped.push(`${where} ${k}`);
    }
  };
  check("default policy", settings.policies);
  for (const p of Array.isArray(raw.plots) ? raw.plots : []) {
    if (!isRecord(p)) continue;
    check(`plot ${String(p.id)} policy`, p.policies);
    const steps = isRecord(p.flow) && Array.isArray(p.flow.steps) ? p.flow.steps : [];
    for (const st of steps) if (isRecord(st)) check(`plot ${String(p.id)} step ${String(st.id)} policy`, st.policies);
  }
  if (dropped.length) out.push(`policy settings it does not know or whose value is invalid: ${dropped.slice(0, 6).join(", ")}${dropped.length > 6 ? ` (+${dropped.length - 6} more)` : ""}`);
  void s;
  return out;
}

const check: Command = {
  name: "leaderboard check",
  summary: "Would the leaderboard accept this flows file? Its rules checked before any simulation, and what the server keeps and replaces.",
  usage: ["leaderboard check <flows>"],
  notes: [
    "This runs the same checks the server runs when a flow is submitted, without simulating. A flow that passes can still be rejected later by the simulation: a failed seed (a script error, pause() or fail(), or too much script work) or seeds too far apart (see \"leaderboard test\").",
    "Nothing is sent anywhere: this command works offline.",
  ],
  run(ctx, args) {
    const path = oneFile(args, "leaderboard check");
    const { raw, submission, errors } = readSubmission(ctx, path);
    if (!submission) return { ok: false, errors, hint: "The file could not be read as a submission; fix these and check again." };
    const res = checkSubmission(submission, data);
    const summary = res.ok ? summarizeSubmission(submission, data) : null;
    const scripts = [submission.script ? "a controller script" : null, ...submission.plots.filter((p) => p.script).map((p) => `plot ${p.id}'s script`)].filter((x): x is string => !!x);
    const out: Record<string, unknown> = {
      ok: res.ok,
      ...(res.errors.length ? { errors: res.errors } : {}),
      ...(res.warnings.length ? { warnings: res.warnings.slice(0, 12), ...(res.warnings.length > 12 ? { moreWarnings: res.warnings.length - 12 } : {}) } : {}),
      size: { kilobytes: dp(res.bytes / 1024, 1), limitKilobytes: MAX_PAYLOAD_BYTES / 1024 },
      plots: res.plots,
      cycles: { min: MIN_CYCLES, max: MAX_CYCLES, default: DEFAULT_CYCLES, note: `A submission asks for a length from ${MIN_CYCLES} to ${MAX_CYCLES} cycles (default ${DEFAULT_CYCLES}). Each run simulates ${END_WINDOW} times that and is scored over the extra end window, which scripts cannot see.` },
      keeps: `The server keeps the plots (each flow: its steps, layouts, exits, watch lists, loop and start step), the plot and step policy overrides and the default policies (unknown keys and invalid values dropped), and the scripts${scripts.length ? ` (here: ${scripts.join(", ")})` : " (this file has none)"}.`,
      replaces: `Everything else is the server's: an empty starting inventory, its stat tiers, online every N cycles at each frequency, the default advanced settings plus the leaderboard set-up (ironman places ${IRONMAN_FREE_ITEMS.map(nameOf).join(" and ")} free), the profile of each board, and secret seeds.`,
      scripts:
        "The debug tools forceEffects(), unforceEffects(), resetForcedEffects() and debug.* are refused wherever the source names them, even in code that never runs (e.g. behind if (false)); a script's own variable of that name is fine. pause() and fail() pass this check, but a run that reaches either stops there, which fails that seed and gets the flow rejected. " +
        `Scripts may use ${SCRIPT_STEPS_PER_CYCLE.toLocaleString("en-US")} interpreter steps per simulated cycle on average; more fails the seed.`,
    };
    // pause() and fail() pass the rules but fail any seed that reaches them: say where they are.
    const stoppers: string[] = [];
    const scan = (where: string, source: string | undefined, enabled: boolean | undefined) => {
      if (!source || enabled === false) return;
      const byName = new Map<string, number[]>();
      for (const u of identifierUses(source, ["pause", "fail"])) byName.set(u.name, [...(byName.get(u.name) ?? []), u.line]);
      for (const [name, lines] of byName) stoppers.push(`${where} calls ${name}() on line${lines.length > 1 ? "s" : ""} ${[...new Set(lines)].join(", ")}`);
    };
    scan("The controller script", submission.script?.source, submission.script?.enabled);
    for (const p of submission.plots) scan(`Plot ${p.id}'s script`, p.script?.source, p.script?.enabled);
    if (stoppers.length) {
      out.wouldFailIfReached = stoppers;
      out.wouldFailNote = "These pass the rules, but a run that reaches one stops there, which fails that seed and gets the flow rejected. Remove a leftover pause(); keep fail() only where it can never fire in a healthy run. \"leaderboard test\" shows whether a seed reaches one.";
    }
    const ignored = ignoredParts(raw, submission);
    if (ignored.length) out.ignoredFromThisFile = ignored;
    if (summary) {
      out.summary = {
        targets: summary.targets,
        placedMutationItems: summary.inputs,
        steps: summary.steps,
        scripted: summary.scripted,
        plots: summary.plots.map((p) => ({ plot: p.id, steps: p.steps, loop: p.loop, targets: p.targets, placed: p.placed })),
      };
    }
    return out;
  },
};

// ---- leaderboard test ------------------------------------------------------------------------------

const KIND_KEY: Record<CellKind, string> = { ironman: "fromNothing", ironman_kit: "withStartingItems", normal: "normal" };
const RUN_KIND_CELLS: Record<RunKind, CellKind[]> = { ironman: ["ironman", "ironman_kit"], normal: ["normal"] };

function boardsFlag(args: Args): RunKind[] {
  const raw = flag(args, "boards");
  if (raw === undefined) return ["ironman", "normal"];
  const out: RunKind[] = [];
  for (const part of raw.split(",").map((s) => s.trim().toLowerCase()).filter(Boolean)) {
    if (part !== "ironman" && part !== "normal") throw usage(`--boards: "${part}" must be ironman or normal.`);
    if (!out.includes(part)) out.push(part);
  }
  if (!out.length) throw usage("--boards needs ironman, normal or both.");
  return out;
}

const PRICE_FLAGS = ["prices", "buy", "sell", "tax", "price"];

/** One cell kind of a local test, in plain sentences. */
function kindReport(kind: CellKind, s: LocalKindSummary, info: { seedOf: (i: number) => number; metric: RankMetric; kitCell: RunResult | null; kitCoins: number | null; nothing: LocalKindSummary | null; stepName: StepNamer; stitchFailed: number | null; priced: Priced | null }): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  const cell = s.cell;
  const problems: string[] = [];
  const notes: string[] = [];
  if (s.value !== null) out.perDay = sig(s.value, 4);
  if (info.metric.by !== "coins" && s.profitPerDay !== null) out.coinsPerDay = sig(s.profitPerDay, 4);
  out.seeds = `${s.total - s.failed.length} of ${s.total} succeeded`;
  for (const f of s.failed) problems.push(`Seed ${info.seedOf(f.seed)} failed: ${f.error}. A failed seed gets the flow rejected.`);
  const judged = kind !== "ironman";
  if (s.ratio !== null) {
    out.spread = Number.isFinite(s.ratio) ? dp(s.ratio, 2) : "unbounded";
    if (judged && s.ratio > OUTLIER_RATIO) problems.push(`The best seed sells ${Number.isFinite(s.ratio) ? `${dp(s.ratio, 2)} times` : "far more than"} what the median seed sells; above ${OUTLIER_RATIO} times the server rejects the flow as inconsistent across seeds.`);
  }
  out.wouldPass = s.failed.length === 0 && s.done === s.total && (!judged || (s.ratio !== null && s.ratio <= OUTLIER_RATIO));
  if (cell) {
    out.uptimePercent = dp(cell.uptime * 100, 1);
    const perDay = cell.effort ? effortPerDay(cell) : null;
    if (perDay !== null) out.effortPerDay = dp(perDay, 1);
    if (cell.effort?.sessions) out.effortPerLogin = dp(cell.effort.avg, 1);
    if (cell.slowing) notes.push("Production falls off at the end of the run, so the server scores this at its last-20% rate.");
    const stall = stallInfo(cell.starved);
    if (stall) notes.push(`${starvedText(stall.top, info.stepName)}: layout cells sit empty for lack of stock (the ranking shows a stall mark).`);
  }
  if (kind === "ironman" && cell) {
    const prep = readPrep(cell.prep);
    if (prep) {
      out.startingItems = kitListText(prep.kit);
      if (prep.done && Object.keys(prep.kit).length) out.builderDays = dp(prepDays(prep), 1);
      if (!s.cantMake) notes.push(builderText(prep));
    }
    if (s.cantMake) {
      const have = haveText(s.cantMake);
      notes.push(`The site's builder can't make the starting items (${kitListText(s.cantMake.kit)}) within the run${have ? ` (it had ${have})` : ""}: the server lists the flow apart on the from-nothing ranking and ranks it only with the starting items. That is not a rejection.`);
    }
    const stops = stopsAt(cell.slowing === true, s.profitPerDay, info.kitCoins) || idleUpkeepFromNothing(cell, info.kitCell);
    if (stops && !s.cantMake) {
      const need = upkeepNeedText(cell.upkeep);
      notes.push(`From nothing it stops once its starting items run out${need ? ` (it uses ${need} that it doesn't grow)` : ""}: the server lists it apart on the from-nothing ranking.`);
    }
    out.listing = s.cantMake ? "listed apart, not ranked: its starting items can't be made from nothing" : stops ? "listed apart, not ranked: it stops from nothing once its starting items run out" : "ranked";
    if (info.stitchFailed !== null) notes.push(`The quick from-nothing estimate differed from a full run by ${dp(info.stitchFailed * 100, 1)}%, so the server runs this flow's from-nothing part for real (the number here is the real one).`);
  }
  if (kind === "ironman_kit" && cell) {
    out.summary = kitSummaryText(cell);
    const need = needLines(cell);
    if (need.length) out.needsToStart = Object.fromEntries(need.map((l) => [l.item, l.needs]));
    const up = upkeepLines(cell.upkeep);
    if (up.length) {
      out.upkeepPerDay = Object.fromEntries(up.map((l) => [l.item, sig(l.perDay, 3)]));
      // "upkeep" is what the run owes more of every day: use minus what the flow itself makes.
      const grown = up.filter((l) => (cell.produced[l.item] ?? 0) > 0).map((l) => nameOf(l.item));
      const never = up.filter((l) => !((cell.produced[l.item] ?? 0) > 0)).map((l) => nameOf(l.item));
      if (never.length) notes.push(`Nothing in the flow makes ${never.join(", ")}, so from nothing it stalls once the starting items are used up; add steps that grow ${never.length === 1 ? "it" : "them"} to keep it running.`);
      if (grown.length) notes.push(`The flow makes ${grown.join(", ")} but uses more than it makes ("upkeepPerDay" is the gap per day), so its stock of ${grown.length === 1 ? "it" : "them"} shrinks: give the steps that grow ${grown.length === 1 ? "it" : "them"} more time, or accept the stall mark.`);
    }
    const used = usedUpLines(cell.usedUp);
    if (used.length) out.usedUpOnce = Object.fromEntries(used.map((u) => [u.item, u.units]));
    // The page's with-the-starting-items view sets apart the flows that stall from nothing
    // (view.ts stallsFromNothingOf): the same rule, on this test's own two ironman numbers.
    const nothing = info.nothing;
    const nothingCell = nothing?.cell ?? null;
    let stalls: boolean | null = null;
    if (nothing?.cantMake) stalls = true;
    else if (nothingCell && nothing?.profitPerDay != null && s.profitPerDay !== null) {
      const share = upkeepUseShare(cell, nothingCell);
      stalls = stopsAt(nothingCell.slowing === true, nothing.profitPerDay, s.profitPerDay) || (share !== null && share < UPKEEP_USE_MIN);
    }
    out.listing =
      stalls === true
        ? "listed apart by default (\"stalls without the starting items\"): from nothing it does not keep running, so the page shows it only when the viewer switches the stall filter off"
        : stalls === false
          ? "ranked"
          : "ranked or listed apart, depending on the from-nothing number (not tested here)";
  }
  if (kind === "normal") out.listing = "ranked";
  if (kind === "normal" && cell && info.priced) {
    const v = valueResult(data, cell, "normal", info.priced.quotes, info.priced.pricing);
    out.buildCostOnce = sig(v.buildCost, 4);
    if (v.boughtPerDay > 0) out.boughtCoinsPerDay = sig(v.boughtPerDay, 4);
    if (v.unpriced.length) notes.push(`No Bazaar price for ${v.unpriced.map(nameOf).join(", ")}: counted as 0.`);
  }
  if (problems.length) out.problems = problems;
  if (notes.length) out.notes = notes;
  return out;
}

const test: Command = {
  name: "leaderboard test",
  summary: "The site's local leaderboard test: simulate the flow under the leaderboard's rules with the server's own code and report its three numbers.",
  usage: ["leaderboard test <flows>", "leaderboard test <flows> --seeds 5 --every 1,4,12 --boards ironman", "leaderboard test <flows> --tier mid --by xp"],
  options: [
    { flag: "--seeds N", help: "Seeds per frequency and board, 1 to 20 (default 3; the server runs 5 at the max tier)." },
    { flag: "--seed BASE", help: "The first seed (default 1): the seeds are BASE, BASE+1, ..." },
    { flag: "--every LIST", help: "Online frequencies to test, from the server's grid 1,2,3,4,6,8,12 (default 1). E.g. --every 1,4,12." },
    { flag: "--tier max|high|mid|low", help: "Stat tier (default max, the tier the server judges a flow on)." },
    { flag: "--cycles N", help: `The submission's length in cycles, ${MIN_CYCLES} to ${MAX_CYCLES} (default ${DEFAULT_CYCLES}). Each run simulates ${END_WINDOW} times that, as the server does.` },
    { flag: "--boards LIST", help: "ironman, normal or ironman,normal (default both). Ironman gives two numbers (from nothing, with the starting items); Normal needs Bazaar prices." },
    { flag: "--rank", help: "Also fetch the public rankings and say where each number would stand right now (\"rankNow\"). Reads only; one request per number and frequency." },
  ],
  groups: ["prices", "metric", "parallel"],
  notes: [
    "From nothing: the site's own builder first makes the flow's starting items from an empty inventory, then the flow runs from exactly those items under strict ironman rules (a missing item leaves its cell empty); the builder's crops count until the flow starts, but the number is never above the with-items one. With the starting items: the flow runs as if it already owned everything it places (it may place an item before owning it); the result says which items and how many it needs to start, and any it keeps using up per day (upkeep). Normal: the normal profile, which buys what a placement is short of on the Bazaar and sells the surplus; valued at Bazaar prices.",
    "Ironman numbers use NPC prices (mutation items are worth 0). From-nothing runs take much longer than the others: the builder runs first.",
    "A flow passes when every seed succeeds and, on the with-items and normal numbers, the best seed's sales are at most twice the median seed's (the spread). The server's seeds are secret, so its numbers differ from these within that spread. A flow listed apart (its starting items can't be made, or it stops from nothing) is still accepted.",
    "Leaderboard rules fix every setting, so the scenario options (stats, stock, schedule) don't apply here. The result per frequency is built like the server's cell: the median seed by value.",
    "\"stuck\" on a frequency's row means a plot seems to have stopped going round its steps in one run under these rules (the leaderboard's maximum tier has Mutation Serendipity 10, which trips exits that count every target): the flow is still accepted, but it scores what the step it sits on earns. \"stuckNote\" says how to check and what usually fixes it.",
    "With --rank, \"sameAsLiveFlow\" appears when a live flow has the same plots as this file (step counts, start layouts, targets and placed items): the submission would be accepted as a second copy, which is for the player to decide.",
    "\"listing\" says how the page would show each number: \"ranked\", or \"listed apart\" with the reason (still accepted, but not given a rank). \"rankNow\" (with --rank) compares the number with the live flows at the same tier and frequency; the server's own seeds will move it a little, and the board changes as flows are submitted.",
  ],
  async run(ctx, args) {
    const path = oneFile(args, "leaderboard test");
    const { submission, errors } = readSubmission(ctx, path);
    if (!submission) throw new CliError(`The leaderboard can't read ${path} as a submission: ${errors[0]}`, { hint: `"leaderboard check ${path}" lists every problem.`, extra: { errors } });
    const verdict = checkSubmission(submission, data);
    if (!verdict.ok) throw new CliError(`The leaderboard would reject ${path} before simulating: ${verdict.errors[0]}`, { hint: `"leaderboard check ${path}" lists every problem.`, extra: { errors: verdict.errors } });

    const seeds = intFlag(args, "seeds", 3, 1, 20);
    const base = intFlag(args, "seed", 1, 0, 4294967295 - 20);
    const everyList = intListFlag(args, "every", [1], 1, 12);
    for (const e of everyList) if (!EVERY.includes(e)) throw usage(`--every: ${e} is not on the server's grid.`, `Use any of ${EVERY.join(", ")}.`);
    everyList.sort((a, b) => a - b);
    const tier = choiceFlag<TierId>(args, "tier", TIERS, "max");
    const cycles = intFlag(args, "cycles", DEFAULT_CYCLES, MIN_CYCLES, MAX_CYCLES);
    const boards = boardsFlag(args);
    const metric = metricFromArgs(args);
    let priced: Priced | null = null;
    if (boards.includes("normal")) priced = await pricesFromArgs(ctx, args);
    else for (const name of PRICE_FLAGS) if (name in args.flags) throw usage(`--${name} only applies when the normal board is tested.`, "Add normal to --boards, or drop the option: ironman is valued at NPC prices.");

    const tasks: LeaderboardTask[] = [];
    const lo = everyList[0];
    const hi = everyList[everyList.length - 1];
    for (const runKind of boards) {
      for (const every of everyList) {
        for (let i = 0; i < seeds; i++) {
          // The server's sampled stitch check: the first seed at the lowest and the highest frequency.
          const check = runKind === "ironman" && i === 0 && (every === lo || every === hi);
          tasks.push({ kind: "leaderboard", submission, runKind, tier, every, seed: base + i, cycles, ...(check ? { check: true } : {}), tag: { runKind, every, i } });
        }
      }
    }
    const started = ctx.now();
    ctx.note(`Simulating ${tasks.length} runs of ${endCycles(cycles)} cycles each${boards.includes("ironman") ? " (from-nothing runs build the starting items first, so they take longer)" : ""}...`);
    const results = await ctx.runTasks<LeaderboardResult>(tasks, jobsFlag(ctx, args), progressNotes(ctx, "leaderboard test"));
    const seconds = (ctx.now() - started) / 1000;

    const quotes = priced?.quotes ?? {};
    const pricing = priced?.pricing ?? DEFAULT_BAZAAR_PRICING;
    const stepName = payloadStepNamer(submission.plots);
    const byEvery = everyList.map((every) => {
      const row: Record<string, unknown> = { every };
      const summaries: Partial<Record<CellKind, LocalKindSummary>> = {};
      let stitchFailed: number | null = null;
      for (const runKind of boards) {
        const outs = results.filter((r) => r.tag?.runKind === runKind && r.tag?.every === every);
        const failedCheck = outs.find((o) => o.stitchCheck && !o.stitchCheck.ok)?.stitchCheck;
        if (runKind === "ironman" && failedCheck) stitchFailed = failedCheck.diff;
        for (const kind of RUN_KIND_CELLS[runKind]) summaries[kind] = localKindSummary(data, outs, kind, quotes, pricing, metric);
      }
      const kitCell = summaries.ironman_kit?.cell ?? null;
      const kitCoins = summaries.ironman_kit?.profitPerDay ?? null;
      for (const kind of ["ironman", "ironman_kit", "normal"] as CellKind[]) {
        const s = summaries[kind];
        if (!s) continue;
        row[KIND_KEY[kind]] = kindReport(kind, s, { seedOf: (i) => base + i - 1, metric, kitCell, kitCoins, nothing: summaries.ironman ?? null, stepName, stitchFailed, priced });
      }
      return row;
    });

    let stuckHelp: string | null = null;
    // A plot that stops going round its steps scores what the step it sits on earns, and the test's
    // numbers alone do not show it. One plain run per frequency under the same rules (the first
    // seed, with the starting items when ironman is tested) is looked at for it.
    if (submission.plots.some((p) => p.flow.steps.length > 1)) {
      const rules = boards.includes("ironman") ? "borrow" : "normal";
      const probes: SimTask[] = everyList.map((every) => ({ kind: "sim", scenario: ruleScenario(submission, { rules, tier, every, seed: base }), cycles: endCycles(cycles), tag: { every } }));
      const probed = await ctx.runTasks<SimResult>(probes, jobsFlag(ctx, args));
      for (const row of byEvery) {
        const stuck = probed.find((r) => r.tag?.every === row.every)?.stuck;
        if (!stuck) continue;
        row.stuck = `plot ${stuck.plot} has been on step "${stuck.step}" for ${stuck.cycles} cycles, where its earlier visits lasted ${stuck.longestBefore} at most (seed ${base}, ${rules === "borrow" ? "with the starting items" : "normal rules"})`;
        stuckHelp ??= stuckText(stuck);
      }
    }

    // --rank: where each number would stand among the live flows right now (one request per board view).
    // The same lists also tell whether a live flow already has this flow's layouts.
    const mine = summarizeSubmission(submission, data);
    const myShape = JSON.stringify(mine.plots.map((p) => [p.steps, p.thumb, p.targets, p.placed]).sort());
    const twins = new Map<string, string>();
    if (flagOn(args, "rank")) {
      const views: { key: string; board: Board; kit: boolean }[] = [
        ...(boards.includes("ironman") ? [{ key: "fromNothing", board: "ironman" as Board, kit: false }, { key: "withStartingItems", board: "ironman" as Board, kit: true }] : []),
        ...(boards.includes("normal") ? [{ key: "normal", board: "normal" as Board, kit: false }] : []),
      ];
      for (const row of byEvery) {
        for (const v of views) {
          const cell = row[v.key] as Record<string, unknown> | undefined;
          if (!cell || typeof cell.perDay !== "number") continue;
          const params = new URLSearchParams({ board: v.board, tier, every: String(row.every) });
          if (v.kit) params.set("kit", "1");
          const body = await fetchJson(ctx, `${API_URL}/flows?${params}`, "the SkyShards leaderboard API", { hint: "Leave out --rank to test without the network." });
          const entries = normalizeListEntries(isRecord(body) ? body.entries : []);
          for (const e of entries) {
            if (!e.summary || twins.has(e.id)) continue;
            // The same plots: step counts, start layouts, targets and placed items (in any plot order).
            if (JSON.stringify(e.summary.plots.map((p) => [p.steps, p.thumb, p.targets, p.placed]).sort()) === myShape) twins.set(e.id, `"${e.title}" by ${e.author?.name ?? "?"} (${e.id})`);
          }
          const ranked = splitRanked(rankEntries(data, entries, { board: v.board, kit: v.kit, hideStalling: true, quotes, pricing, viewerStats: null, useMyStats: false, now: ctx.now(), metric }, row.every as number)).ranked;
          const better = ranked.filter((r) => r.value !== null && r.value > (cell.perDay as number));
          const above = better[better.length - 1];
          const below = ranked[better.length];
          const apart = typeof cell.listing === "string" && cell.listing.startsWith("listed apart");
          cell.rankNow = {
            wouldBe: apart ? `not ranked (listed apart); by its number it would sit at ${better.length + 1} of ${ranked.length + 1}` : `${better.length + 1} of ${ranked.length + 1}`,
            ...(above ? { justAbove: `${above.entry.title} (${sig(above.value!, 4)})` } : {}),
            ...(below ? { justBelow: `${below.entry.title} (${below.value === null ? "no number" : sig(below.value, 4)})` } : {}),
          };
        }
      }
    }

    return {
      results: byEvery,
      setup: {
        measure: metricLabel(metric),
        tier,
        boards: boards.map((b) => (b === "ironman" ? "ironman (from nothing and with the starting items)" : "normal")),
        seeds: Array.from({ length: seeds }, (_, i) => base + i),
        submissionCycles: cycles,
        simulatedCyclesPerRun: endCycles(cycles),
        ...(priced ? { prices: priced.describe } : {}),
        runs: tasks.length,
        wallSeconds: dp(seconds, 1),
      },
      note: "The server runs its own secret seeds, so its numbers differ from these within the spread. Ironman is valued at NPC prices (mutation items 0).",
      ...(stuckHelp ? { stuckNote: `See "stuck" in the results. ${stuckHelp} The flow is still accepted; its numbers are those of the flow as it is.` } : {}),
      ...(twins.size
        ? { sameAsLiveFlow: `A live flow already has the same plots (the same step counts, start layouts, targets and placed items): ${[...twins.values()].slice(0, 3).join(", ")}. The leaderboard would accept this one as a new entry right beside it. Tell the player before they submit; "leaderboard get ID --save FILE" and "flows show" compare the two step by step.` }
        : {}),
    };
  },
};

// ---- The viewer's stats (the page's "Your stats" panel) --------------------------------------------
// useFlowViewer.ts holds readViewerStats / yieldOf but imports React, so the bundle can't use it.
// This is the same logic for the fields the ranking reads; the test pins it to the hook's.

export interface ViewerStatsLike {
  cropGrowth: number;
  speedAttribute: number;
  growthUpgradeTier: number;
  floraShard: number;
  mutationSerendipity: number;
  mutationChanceBonus: number;
  miningFortune: number;
  farmingFortune: number;
  plantYieldUpgrade: number;
  evergreenChip: number;
  overbloom: number;
  farmingWisdom: number;
  armorSet: ArmorSet;
  cropFortune: CropFortune;
  tools: FarmingToolStats[];
}

const finiteOr = (v: unknown, d: number) => (typeof v === "number" && Number.isFinite(v) ? v : d);

function cropFortuneOf(raw: unknown): CropFortune {
  const out: CropFortune = {};
  if (!isRecord(raw)) return out;
  for (const c of FORTUNE_CROPS) {
    const v = raw[c];
    if (typeof v === "number" && Number.isFinite(v) && v !== 0) out[c] = v;
  }
  return out;
}

function toolsOf(raw: unknown): FarmingToolStats[] {
  if (!Array.isArray(raw)) return [];
  const out: FarmingToolStats[] = [];
  for (const t of raw) {
    if (!isRecord(t) || typeof t.name !== "string" || !t.name.trim()) continue;
    const general = typeof t.farmingFortune === "number" && Number.isFinite(t.farmingFortune) && t.farmingFortune > 0 ? t.farmingFortune : 0;
    out.push({ name: t.name.trim().slice(0, 80), ...(general ? { farmingFortune: general } : {}), fortune: cropFortuneOf(t.fortune) });
  }
  return out;
}

/** The page's `readViewerStats` (without `every`): stat-shaped input over the max tier. */
export function viewerStatsFrom(raw: unknown): ViewerStatsLike {
  const d = tierStats("max");
  const r = isRecord(raw) ? raw : {};
  return {
    cropGrowth: finiteOr(r.cropGrowth, d.cropGrowth),
    speedAttribute: finiteOr(r.speedAttribute, d.speedAttribute),
    growthUpgradeTier: finiteOr(r.growthUpgradeTier, d.growthUpgradeTier),
    floraShard: finiteOr(r.floraShard, d.floraShard),
    mutationSerendipity: finiteOr(r.mutationSerendipity, d.mutationSerendipity ?? 0),
    mutationChanceBonus: finiteOr(r.mutationChanceBonus, d.mutationChanceBonus),
    miningFortune: finiteOr(r.miningFortune, d.miningFortune),
    farmingFortune: finiteOr(r.farmingFortune, d.farmingFortune),
    plantYieldUpgrade: finiteOr(r.plantYieldUpgrade, d.plantYieldUpgrade),
    evergreenChip: finiteOr(r.evergreenChip, d.evergreenChip),
    overbloom: finiteOr(r.overbloom, d.overbloom),
    farmingWisdom: Math.max(0, finiteOr(r.farmingWisdom, 0)),
    armorSet: ARMOR_SETS.includes(r.armorSet as ArmorSet) ? (r.armorSet as ArmorSet) : d.armorSet,
    cropFortune: cropFortuneOf(r.cropFortune),
    tools: toolsOf(r.tools),
  };
}

/** The page's `yieldOf`. */
export function yieldStatsOf(s: ViewerStatsLike): YieldStats {
  return {
    farmingFortune: s.farmingFortune,
    plantYieldUpgrade: s.plantYieldUpgrade,
    evergreenChip: s.evergreenChip,
    overbloom: s.overbloom,
    armorSet: s.armorSet,
    ...(s.farmingWisdom > 0 ? { farmingWisdom: s.farmingWisdom } : {}),
    ...(Object.keys(s.cropFortune).length ? { cropFortune: s.cropFortune } : {}),
    ...(s.tools.length ? { tools: s.tools } : {}),
  };
}

/** Player stats from a file: "stats import" output ({ playerStats }), { stats }, a flows file's settings, or bare fields. */
function statsFileOf(ctx: Ctx, path: string): Record<string, unknown> {
  let raw: unknown;
  try {
    raw = JSON.parse(readInput(ctx, path, "stats file"));
  } catch (e) {
    if (e instanceof CliError) throw e;
    throw new CliError(`The stats file ${path} is not valid JSON.`);
  }
  if (!isRecord(raw)) throw new CliError(`The stats file ${path} must hold a JSON object.`);
  return isRecord(raw.playerStats) ? raw.playerStats : isRecord(raw.stats) ? raw.stats : isRecord(raw.settings) && isRecord(raw.settings.playerStats) ? raw.settings.playerStats : raw;
}

/** The greenhouse items a "stats import" file says the player owns. */
function ownedItemsOf(ctx: Ctx, path: string): Record<string, number> {
  let raw: unknown;
  try {
    raw = JSON.parse(readInput(ctx, path, "stats file"));
  } catch (e) {
    if (e instanceof CliError) throw e;
    throw new CliError(`The stats file ${path} is not valid JSON.`);
  }
  const items = isRecord(raw) && isRecord(raw.items) ? raw.items : null;
  if (!items) throw new CliError(`The stats file ${path} has no "items", so --owned has nothing to compare with.`, { hint: `"stats import <username> --save FILE" lists the player's items when their Hypixel Inventory API is on. Otherwise ask the player what they own.` });
  const out: Record<string, number> = {};
  for (const [item, n] of Object.entries(items)) if (typeof n === "number" && n > 0) out[item] = n;
  return out;
}

/** A row's starting items against what the player owns: the sentence for "youOwn", and what is short (null: nothing). */
function ownedNote(r: FlowRow, have: Readonly<Record<string, number>>): { text: string; short: Record<string, string> | null } {
  const cell = r.entry.cell;
  const needs: Record<string, number> = r.prep ? { ...r.prep.kit } : cell?.startItems ? Object.fromEntries(needLines(cell).map((l) => [l.item, l.needs])) : {};
  const entries = Object.entries(needs).filter(([, n]) => n > 0);
  if (!r.prep && !cell?.startItems) return { text: "unknown: this flow's starting items are not verified yet", short: {} };
  if (!entries.length) return { text: "yes: it needs no starting items", short: null };
  const short = entries.filter(([item, n]) => (have[item] ?? 0) < n).sort((a, b) => b[1] - a[1]);
  if (!short.length) return { text: `yes: every starting item (${entries.length} kind${entries.length === 1 ? "" : "s"})`, short: null };
  const shown = short.slice(0, 4).map(([item, n]) => `${nameOf(item)} ${Math.floor(have[item] ?? 0)} of ${n}`);
  return { text: `no: short of ${shown.join(", ")}${short.length > 4 ? ` and ${short.length - 4} more` : ""}`, short: Object.fromEntries(short.map(([item, n]) => [item, `${Math.floor(have[item] ?? 0)} of ${n}`])) };
}

// ---- leaderboard list --------------------------------------------------------------------------------

const SORTS = ["profit", "perEffort", "effort", "forgiving", "liked", "newest"] as const;
const LINKS_SHOWN = 1000;
const flowUrl = (id: string) => `${SITE_URL}/flows/${id}`;

function rowOut(r: FlowRow, metric: RankMetric, withLink: boolean): Record<string, unknown> {
  const e = r.entry;
  const out: Record<string, unknown> = { rank: r.rank, id: e.id, title: e.title, author: e.author?.name ?? "?" };
  out.perDay = r.value === null ? null : sig(r.value, 4);
  if (metric.by !== "coins" && r.profitPerDay !== null) out.coinsPerDay = sig(r.profitPerDay, 4);
  out.plots = e.plots;
  const targets = r.earning.map((t) => t.id).slice(0, 3);
  if (targets.length) out.targets = r.earning.length > 3 ? [...targets, `+${r.earning.length - 3} more`] : targets;
  if (r.effortPerDay !== null) out.effortPerDay = dp(r.effortPerDay, 1);
  if (r.effortAvg !== null) out.effortPerLogin = dp(r.effortAvg, 1);
  if (r.slack !== null) out.forgivingPercent = Math.round(r.slack * 100);
  // Normal board: what buying the first layouts costs, so a budget question can be answered from the list.
  if (typeof r.buildCost === "number" && r.buildCost > 0) out.buildCostOnce = sig(r.buildCost, 4);
  if (r.prep) out.startingItems = prepText(r.prep);
  else if (r.startItemsCount > 0) out.startingItems = `${r.startItemsCount} items`;
  if (r.upkeepPerDay > 0 && e.cell) out.upkeep = upkeepNeedText(e.cell.upkeep);
  const flags: string[] = [];
  if (r.profitPerDay === null) flags.push("not verified yet");
  if (r.badges.estimated) flags.push("estimated (this stat tier is not verified yet: the max-tier result stands in)");
  if (r.badges.stale) flags.push("stale (scored by an older simulator; re-verification is queued)");
  if (r.slowing) flags.push("slowing (production falls off at the end; scored at its last-20% rate)");
  if (r.stall) flags.push(`stall: ${starvedText(r.stall.top)}`);
  if (r.scaled) flags.push("scaled to your stats");
  if (r.unpriced.length) flags.push(`no price for ${r.unpriced.join(", ")}`);
  if (flags.length) out.flags = flags;
  if (withLink) out.link = flowUrl(e.id);
  return out;
}

function apartReason(r: FlowRow, metric: RankMetric): string {
  if (r.cantMake) {
    const have = haveText(r.cantMake);
    return `${prepText(r.cantMake)}${have ? ` (by then the builder had ${have})` : ""}`;
  }
  if (r.stops) {
    const need = upkeepNeedText(r.entry.cell?.upkeep);
    return `Stops from nothing once its starting items run out${need ? `: it needs ${need} it doesn't grow` : ""}`;
  }
  if (r.stockpile) return r.prep?.done === false ? "Its starting items can't be made from nothing" : "Stalls without the starting items: it only keeps running from a large stockpile you top up";
  if (r.noneOfMetric) return `Makes none of ${nameOf(metric.crop)}`;
  return "";
}

const list: Command = {
  name: "leaderboard list",
  summary: "The public flow rankings, priced and ranked exactly as the site's /flows page does.",
  usage: ["leaderboard list", "leaderboard list --board normal --top 10", "leaderboard list --kit --target timestalk", "leaderboard list --stats me.json --sort perEffort"],
  options: [
    { flag: "--board ironman|normal", help: "Which board (default ironman)." },
    { flag: "--kit", help: "Ironman: \"I have the starting items\": rank the runs that start owning what the flow places, not the ones that build it from nothing." },
    { flag: "--tier max|high|mid|low", help: "Stat tier (default max; with --stats, the tier nearest the player's growth speed)." },
    { flag: "--every N", help: "Online every N cycles (default 1); snapped to the nearest of 1,2,3,4,6,8,12, the frequencies the server measures. For hours or set times, list at the nearest of these to choose candidates, then measure them with \"compare --every-hours H\" or \"--online-at\"." },
    { flag: "--plots 1|2|3", help: "Only flows on this many plots." },
    { flag: "--top N", help: "Rows to print, 1 to 100 (default 15)." },
    { flag: "--search TEXT", help: "Only flows whose title, author, description or items match (ranks stay those of the full list)." },
    { flag: "--target MUTATION", help: "Only flows whose targets include this mutation." },
    { flag: "--stats FILE", help: "Scale the numbers to this player's stats, like the page's \"Your stats\": a \"stats import\" file or any object of stat fields." },
    { flag: "--sort profit|perEffort|effort|forgiving|liked|newest", help: "Order (default profit, the rank). Other orders keep the rank numbers." },
    { flag: "--with-stalling", help: "With --kit: also rank the flows that stall without their starting items (the page sets them apart by default). Use it for a player who has a stockpile of every input: those flows are often the best ones for them." },
    { flag: "--owned", help: "With --stats FILE from \"stats import\": mark each row with whether the player already owns its starting items (\"youOwn\"), and list what is short. With --owned-only, print only the rows they can start today." },
    { flag: "--owned-only", help: "Like --owned, and leave out the flows the player cannot start from what they own." },
  ],
  groups: ["prices", "metric"],
  notes: [
    "perDay is the ranked number per simulated day under --by (coins by default). Ironman is valued at NPC prices (mutation items 0); normal at live Bazaar prices, after the buy and sell sides and tax you choose.",
    "From nothing (the default ironman view) the site's builder first makes the starting items; with --kit the run starts owning them. effortPerDay is the weighted work a day over every login, what the site's effort level and --sort effort / perEffort use (Relaxed under 100, Light 100-200, Moderate 200-400, Busy 400-800, Intense 800+); effortPerLogin is the average work per login; forgivingPercent is how much of the value is kept when you log in up to twice as rarely.",
    "Rows the page sets apart (starting items can't be made, stops from nothing, stockpile only, none of the --crop) are listed under setApart with the reason.",
    "--stats: yield stats (fortune, Plant Yield, Evergreen, Overbloom, armor, Farming Wisdom) scale the stored counts directly, an estimate as on the page. The stats that change the simulation itself (growth speed, Flora, Bioanalysis, Mining Fortune, Mutation Serendipity) pick the nearest stat tier instead, and a tier is a fixed set of stats that can be far from the player's (\"yourStats\" shows where). So a list with --stats is for choosing candidates: its numbers and order can be wrong by tens of percent. Measure the candidates before quoting one: \"leaderboard get ID --save f.json\", then \"compare a=f.json b=g.json --stats FILE --stock owned --every N\".",
    "--owned compares each flow's starting items (the most of each item it needs at once) with the \"items\" of the stats file. Owning them means the flow can start today; whether it keeps running is the from-nothing listing and \"upkeep\".",
  ],
  async run(ctx, args) {
    if (args._.length) throw usage(`"leaderboard list" takes no arguments.`, `Use --search TEXT to filter, or "leaderboard get ${args._[0]}" for one flow.`);
    const board = choiceFlag<Board>(args, "board", ["ironman", "normal"], "ironman");
    const kit = flagOn(args, "kit");
    if (kit && board === "normal") throw usage("--kit only applies to the ironman board.");
    if (flagOn(args, "with-stalling") && !kit) throw usage("--with-stalling only applies with --kit.");
    const metric = metricFromArgs(args);
    const statsPath = flag(args, "stats");
    const viewer = statsPath !== undefined ? viewerStatsFrom(statsFileOf(ctx, statsPath)) : null;
    const snapped = viewer ? snapToTier(viewer).tier : null;
    const ownedOnly = flagOn(args, "owned-only");
    const owned = flagOn(args, "owned") || ownedOnly;
    if (owned && statsPath === undefined) throw usage("--owned needs --stats FILE (the output of \"stats import\", which lists the player's items).");
    const have = owned ? ownedItemsOf(ctx, statsPath!) : null;
    const tier = flag(args, "tier") !== undefined ? choiceFlag<TierId>(args, "tier", TIERS, "max") : (snapped ?? "max");
    const askedEvery = intFlag(args, "every", 1, 1, 1000);
    const every = nearestEvery(askedEvery);
    const plotsRaw = flag(args, "plots");
    const plots = plotsRaw === undefined ? undefined : intFlag(args, "plots", 1, 1, 3);
    const top = intFlag(args, "top", 15, 1, 100);
    const sort = (() => {
      const raw = flag(args, "sort");
      if (raw === undefined) return "profit" as SortKey;
      const hit = SORTS.find((s) => s.toLowerCase() === raw.toLowerCase());
      if (!hit) throw usage(`--sort must be one of: ${SORTS.join(", ")} (got "${raw}").`);
      return hit as SortKey;
    })();
    const target = flag(args, "target") !== undefined ? mutationId(flag(args, "target")!) : null;
    let priced: Priced | null = null;
    if (board === "normal") priced = await pricesFromArgs(ctx, args);
    else for (const name of PRICE_FLAGS) if (name in args.flags) throw usage(`--${name} only applies to --board normal.`, "Ironman is valued at NPC prices.");

    const params = new URLSearchParams({ board, tier, every: String(every) });
    if (kit) params.set("kit", "1");
    if (plots) params.set("plots", String(plots));
    const body = await fetchJson(ctx, `${API_URL}/flows?${params}`, "the SkyShards leaderboard API", { hint: "Try again in a minute." });
    const res = isRecord(body) ? body : {};
    const entries = normalizeListEntries(res.entries);
    const settings: ViewSettings = {
      board,
      kit,
      hideStalling: !flagOn(args, "with-stalling"),
      quotes: priced?.quotes ?? {},
      pricing: priced?.pricing ?? DEFAULT_BAZAAR_PRICING,
      viewerStats: viewer ? yieldStatsOf(viewer) : null,
      useMyStats: true,
      now: ctx.now(),
      metric,
    };
    const ranked = rankEntries(data, entries, settings, every);
    let shown = filterRows(ranked, flag(args, "search") ?? "");
    if (target) shown = shown.filter((r) => (r.entry.summary?.targets ?? []).includes(target));
    const split = splitRanked(sortRows(shown, sort));
    const canStart = (r: FlowRow) => !have || ownedNote(r, have).short === null;
    const listed = ownedOnly ? split.ranked.filter(canStart) : split.ranked;
    const rows = listed.slice(0, top).map((r, i) => ({ ...rowOut(r, metric, i < LINKS_SHOWN), ...(have ? { youOwn: ownedNote(r, have).text } : {}) }));
    const apart = [...split.cantMake, ...split.none];
    const out: Record<string, unknown> = {
      board: CELL_KIND_LABEL[cellKindOf(board, kit)],
      tier,
      every,
      measure: metricLabel(metric),
      ...(askedEvery !== every ? { note: `--every ${askedEvery} is not on the grid: showing every ${every}.` } : {}),
      rows,
      ...(listed.length > top ? { moreRanked: listed.length - top } : {}),
      ...(ownedOnly ? { leftOut: `${split.ranked.length - listed.length} ranked flows need starting items the player does not own (run with --owned instead to see what each is short of).` } : {}),
    };
    if (apart.length) out.setApart = apart.slice(0, 8).map((r) => ({ id: r.entry.id, title: r.entry.title, why: apartReason(r, metric) }));
    if (apart.length > 8) out.moreSetApart = apart.length - 8;
    if (viewer) {
      const tierSim = TIER_STATS[tier] as unknown as Record<string, number>;
      const mine = viewer as unknown as Record<string, number>;
      const differs = Object.fromEntries(Object.keys(tierSim).filter((k) => mine[k] !== tierSim[k]).map((k) => [k, `tier ${tierSim[k]}, the player ${mine[k]}`]));
      out.yourStats = {
        scaled: rows.length > 0 && split.ranked.some((r) => r.scaled),
        tierUsed: tier,
        nearestTier: snapped,
        hoursPerCycleBeforeCropVariety: { tier: dp(cycleHours(TIER_STATS[tier]), 2), player: dp(cycleHours(viewer as unknown as SimStats), 2) },
        ...(Object.keys(differs).length ? { tierDiffersFromPlayer: differs } : {}),
        note: "An estimate for choosing candidates, not a result. The yield stats scale the stored counts; the stats that change the simulation itself come from the stat tier, which is a fixed set (see tierDiffersFromPlayer), so a flow that depends on one of them can be off by tens of percent and the order can change. Measure the candidates with the player's stats before quoting a number: \"leaderboard get ID --save f.json\", then \"compare\" with --stats and --stock owned.",
      };
    }
    if (priced) {
      out.prices = priced.describe;
      out.costNote = "\"buildCostOnce\" is the price of the first layouts only. A flow with steps can buy much more before anything sells: \"run FILE --profile normal\" gives \"money.cash.neededToStart\", the money a player really needs, and the day the balance is back.";
    }
    out.liveFlows = entries.length;
    if (plots && !entries.length) {
      out.liveFlows = `none on ${plots} plot${plots === 1 ? "" : "s"}`;
      out.plotsNote = `No ranked flow is written for ${plots} plot${plots === 1 ? "" : "s"}; nearly all use three. Leave --plots out to see them, then cut one down with "flows make FILE --keep-plots 1,2" (compare which plots to keep) and measure it. "rank --plots ${plots}" ranks the catalog's single layouts on ${plots}.`;
    }
    if (res.truncated === true) out.truncated = "The API sent only the most recently updated flows; more exist.";
    out.matching = shown.length;
    if (target && !shown.length && entries.length) {
      out.targetNote = `No ranked flow has ${nameOf(target)} as a target. ${target === "shellfruit" ? "Shellfruit is made by Blastberry blasts and is never a target itself. " : ""}Try --search ${target}, which also matches titles, descriptions and the items a flow places.`;
    }
    out.engineVersion = typeof res.engineVersion === "string" ? res.engineVersion : null;
    if (out.engineVersion && LEADERBOARD_ENGINE !== "dev" && out.engineVersion !== LEADERBOARD_ENGINE) out.engineNote = `This tool's engine is ${LEADERBOARD_ENGINE}; the server's differs, so "leaderboard test" may not match the server exactly. "update" fetches the current tool.`;
    return out;
  },
};

// ---- leaderboard get ---------------------------------------------------------------------------------

/** A flow id from a bare id, a site link (/flows/ID, /simulator?flow=ID) or a share link (/share/flow/ID). */
export function flowIdOf(input: string): string {
  const s = input.trim();
  const m = /\/share\/flow\/([A-Za-z0-9_-]+)/.exec(s) ?? /\/flows\/([A-Za-z0-9_-]+)/.exec(s) ?? /[?&]flow=([A-Za-z0-9_-]+)/.exec(s);
  const id = m ? m[1] : s;
  if (!/^[A-Za-z0-9_-]{4,40}$/.test(id) || id === "admin") throw usage(`"${input}" is not a flow id or a flow link.`, `Give an id like ukKizN144aAG or a link like ${SITE_URL}/flows/ukKizN144aAG ("leaderboard list" prints ids).`);
  return id;
}

const get: Command = {
  name: "leaderboard get",
  summary: "One ranked flow: its three numbers, how they change with the online frequency, its starting items, and optionally its flows file.",
  usage: ["leaderboard get <id|link>", "leaderboard get ukKizN144aAG --every 4 --tier mid", "leaderboard get <link> --save flow.flows.json"],
  options: [
    { flag: "--tier max|high|mid|low", help: "Stat tier of the numbers (default max). A tier not verified yet shows the max tier's, marked estimated." },
    { flag: "--every N", help: "Online every N cycles (default 1); snapped to the nearest of 1,2,3,4,6,8,12, the frequencies the server measures. For hours or set times, list at the nearest of these to choose candidates, then measure them with \"compare --every-hours H\" or \"--online-at\"." },
    { flag: "--board ironman|normal", help: "Whose curve over the frequencies to print (default ironman)." },
    { flag: "--kit", help: "Ironman curve with the starting items instead of from nothing." },
    { flag: "--save FILE", help: "Write the flow's flows file, which \"run\", \"flows show\" and \"leaderboard test\" accept." },
  ],
  groups: ["prices", "metric"],
  notes: [
    "numbers: from nothing (the site's builder makes the starting items first), with the starting items, and normal (Bazaar prices, fetched live unless --prices FILE), per simulated day under --by. The ironman numbers use NPC prices (mutation items 0).",
    "byEvery: the chosen board's number at each online frequency; null where that cell isn't verified yet.",
  ],
  async run(ctx, args) {
    if (args._.length !== 1) throw usage(`"leaderboard get" takes one flow id or link.`, `"leaderboard list" prints the ids.`);
    const id = flowIdOf(args._[0]);
    const tier = choiceFlag<TierId>(args, "tier", TIERS, "max");
    const askedEvery = intFlag(args, "every", 1, 1, 1000);
    const every = nearestEvery(askedEvery);
    const board = choiceFlag<Board>(args, "board", ["ironman", "normal"], "ironman");
    const kit = flagOn(args, "kit");
    if (kit && board === "normal") throw usage("--kit only applies with --board ironman.");
    const metric = metricFromArgs(args);

    let body: unknown;
    try {
      body = await fetchJson(ctx, `${API_URL}/flows/${encodeURIComponent(id)}?seeds=0`, "the SkyShards leaderboard API", { hint: "Try again in a minute." });
    } catch (e) {
      if (e instanceof CliError && e.extra?.status === 404) throw new CliError(`No flow with id ${id} on the leaderboard (it may be hidden or deleted).`, { hint: `"leaderboard list" prints the ids of the live flows.` });
      throw e;
    }
    if (!isRecord(body) || !Array.isArray(body.cells)) throw new CliError("The leaderboard API sent an answer that is not a flow.");
    const d = normalizeDetail(body as unknown as FlowDetail);

    // The normal number needs prices; a live fetch that fails leaves it out instead of failing the command.
    let priced: Priced | null = null;
    let priceNote: string | null = null;
    try {
      priced = await pricesFromArgs(ctx, args);
    } catch (e) {
      if (!(e instanceof CliError) || flag(args, "prices") !== undefined) throw e;
      priceNote = `No Bazaar prices (${e.message}), so the normal number is left out.`;
    }
    const s = { quotes: priced?.quotes ?? {}, pricing: priced?.pricing ?? DEFAULT_BAZAAR_PRICING, viewerStats: null, useMyStats: false, metric };
    const numbers = boardNumbers(data, d.cells, tier, every, s, metric);
    const numbersOut: Record<string, unknown> = {};
    for (const n of numbers) {
      if (n.kind === "normal" && !priced) continue;
      const o: Record<string, unknown> = { perDay: n.value === null ? null : sig(n.value, 4) };
      if (metric.by !== "coins" && n.profitPerDay !== null) o.coinsPerDay = sig(n.profitPerDay, 4);
      if (n.profitPerDay !== null && !findCell(d.cells, n.kind, tier, every)) o.estimated = "this tier is not verified yet: the max tier's number stands in";
      if (n.slowing) o.slowing = "production falls off at the end; scored at its last-20% rate";
      if (n.kind === "normal" && n.profitPerDay !== null) {
        o.buildCostOnce = sig(n.buildCost, 4);
        if (n.boughtPerDay > 0) o.boughtCoinsPerDay = sig(n.boughtPerDay, 4);
      }
      numbersOut[KIND_KEY[n.kind]] = o;
    }
    const kind = cellKindOf(board, kit);
    const curve = profitByEvery(data, d.cells, kind, tier, s, metric);

    const kitCell = (findCell(d.cells, "ironman_kit", tier, every) ?? findCell(d.cells, "ironman_kit", "max", every))?.median ?? null;
    const fnCell = (findCell(d.cells, "ironman", tier, every) ?? findCell(d.cells, "ironman", "max", every))?.median ?? null;
    const prep = fnCell ? readPrep(fnCell.prep) : null;
    const starting: Record<string, unknown> = {};
    if (kitCell) {
      starting.summary = kitSummaryText(kitCell);
      const need = needLines(kitCell);
      if (need.length) {
        starting.needs = Object.fromEntries(need.map((l) => [l.item, l.needs]));
        starting.needsMeaning =
          "The most of each item the ironman run owed at one time: what an ironman player should own before starting, with a few spare. It can be more than one build of the layouts (\"check\" on the saved file gives that as placedItems.needed), because losses can pile up before the first harvests. A normal-profile player needs to own none of it: the run buys what is missing, and numbers.normal.buildCostOnce is what the first build costs.";
      }
    }
    if (prep) {
      starting.builder = builderText(prep);
      if (prep.done && Object.keys(prep.kit).length) starting.builderDays = dp(prepDays(prep), 1);
    }

    const desc = typeof d.description === "string" ? d.description.trim() : "";
    const sum = d.summary;
    const out: Record<string, unknown> = {
      id: d.id,
      title: d.title,
      author: d.author?.name ?? "?",
      status: d.status,
      link: flowUrl(d.id),
      ...(desc ? { description: desc.length > 400 ? `${desc.slice(0, 400).trimEnd()}...` : desc } : {}),
      plots: d.plots,
      cycles: d.cycles,
      at: { tier, every, measure: metricLabel(metric), ...(askedEvery !== every ? { note: `--every ${askedEvery} is not on the grid: showing every ${every}.` } : {}) },
      numbers: numbersOut,
      byEvery: {
        board: CELL_KIND_LABEL[kind],
        perDayAtEvery: Object.fromEntries(curve.map((p) => [String(p.every), p.profitPerDay === null ? null : sig(p.profitPerDay, 4)])),
        // From nothing a flow that stalls without its starting items earns nothing at any frequency: show the board it is ranked on.
        ...(kind === "ironman" && curve.length > 0 && curve.every((p) => !p.profitPerDay)
          ? {
              note: "This flow earns nothing from nothing (it needs starting items it does not grow), so this curve is empty. With the starting items:",
              withStartingItems: Object.fromEntries(profitByEvery(data, d.cells, "ironman_kit", tier, s, metric).map((p) => [String(p.every), p.profitPerDay === null ? null : sig(p.profitPerDay, 4)])),
            }
          : {}),
      },
      ...(Object.keys(starting).length ? { startingItems: starting } : {}),
      ...(sum
        ? {
            flow: {
              targets: sum.targets,
              placedMutationItems: sum.inputs,
              steps: sum.steps,
              scripted: sum.scripted,
              plots: sum.plots.map((p) => ({ plot: p.id, steps: p.steps, loop: p.loop, targets: p.targets })),
            },
          }
        : {}),
      ...(d.stale ? { stale: "Scored by an older simulator version; re-verification is queued, so the numbers may change." } : {}),
      ...(typeof d.likes === "number" ? { likes: d.likes } : {}),
      engineVersion: d.engineVersion,
      ...(priced ? { prices: priced.describe } : {}),
      ...(priceNote ? { priceNote } : {}),
    };
    const save = flag(args, "save");
    if (save !== undefined) {
      const payload = d.payload as unknown;
      if (!isRecord(payload) || !Array.isArray(payload.plots)) throw new CliError("The API sent this flow without its flows file, so there is nothing to save.");
      const file = { ...payload, kind: FLOWS_FILE_KIND, version: payload.version ?? 2 };
      ctx.writeText(ctx.resolve(save), `${JSON.stringify(file, null, 2)}\n`);
      out.saved = `Wrote the flow's flows file to ${save}. "run ${save}" simulates it, "leaderboard test ${save}" re-runs the leaderboard test on it. It holds only what the leaderboard keeps: plots, flows, policies and scripts.`;
    }
    return out;
  },
};

export const LEADERBOARD_COMMANDS: Command[] = [check, test, list, get];
