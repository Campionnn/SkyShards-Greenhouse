/**
 * "rank": which mutation's layout earns most under one scenario? Every catalog producer (catalog.ts)
 * on the same number of plots, with the same schedule, stats, profile and prices, ranked by the
 * measure. It answers "what should I grow" without the reader building forty comparisons by hand.
 *
 * The numbers are those of "run" for the same layout and options (same engine, same valuation).
 */
import { sweepScenario, sweepSeeds } from "../../components/simulator/frequency/sweep";
import { quantile } from "../../leaderboard/montecarlo";
import { effortPerSession, uptimeRatio, type Scenario } from "../../simulator";
import { CATALOG_IDS } from "../catalog";
import { CliError, data, dp, flag, flagList, intFlag, intListFlag, jobsFlag, mutationId, percentFloor, prettyJson, progressNotes, sig, usage, type Args, type Command } from "../core";
import { pricedFor } from "../prices";
import { measureFromArgs, measureLabel, measureValue, metricLabel, metricValue, moneyOf, profitPerDay } from "../report";
import type { RankMetric } from "../../leaderboard/metric";
import { scenarioFromArgs, type Setup } from "../scenario";
import type { SimResult, SimTask } from "../tasks";
import { baseCropNote, hoursFrequencies, instantSellGap } from "./sim";
import { catalogSpec, withFiles } from "./upkeep";

const DEFAULT_SEEDS = 5;
const DEFAULT_CYCLES = 2000;

const nameOf = (id: string): string => data.mutations[id]?.name ?? id;
const median = (values: number[]): number | null => (values.length ? quantile([...values].sort((a, b) => a - b), 0.5) : null);

const rank: Command = {
  name: "rank",
  summary: "Which mutation earns most? Every catalog layout on the same plots under one scenario (profile, stats, login frequency, prices), ranked.",
  usage: ["rank --profile normal --every-hours 6", "rank --every 3,4 --stats me.json --top 5", "rank --only chorus_fruit,stoplight_petal,glasscorn --seeds 20 --profile normal --prices p.json"],
  options: [
    { flag: "--only LIST", help: "Only these mutations, comma-separated (default: every mutation with a catalog layout; \"data layouts\" lists them)." },
    { flag: "--top N", help: "Rows to print (default 10; the rest are counted). --out FILE always holds every row." },
    { flag: "--give-or-take HOURS", help: "With --every-hours H: the player's logins vary by this much, so every whole number of cycles from H minus to H plus this many hours is run (see \"perDayAtEvery\")." },
    { flag: "--seeds N", help: `Seeds per layout and frequency, 1 to 20 (default ${DEFAULT_SEEDS}). Re-run the top few with --only and --seeds 20 before quoting a close call.` },
    { flag: "--cycles N", help: `Cycles per run, 200 to 20000 (default ${DEFAULT_CYCLES}).` },
  ],
  groups: ["scenario", "prices", "measure", "parallel"],
  notes: [
    "Each mutation's catalog layout (\"data layouts\"; Blastberry and Shellfruit are flows) runs on 3 plots unless --plots says otherwise, under the scenario options given. --every takes one frequency or a list, e.g. --every 3,4: the ranking is by the first, and each row shows every frequency, which catches a layout that collapses when logins are a little rarer (Glasscorn). --every-hours and --online give one schedule.",
    "Normal profile: inputs are bought on the Bazaar as they are needed and surplus mutation items sold, so the number is a profit; \"buildCostOnce\" is what buying the first layouts costs (the start-up cost) and \"boughtPerDay\" the coins spent on inputs each day. Save one set of prices (\"prices --save p.json\") and pass --prices p.json so a later re-check uses the same ones. The tool cannot tell how many items a day the Bazaar absorbs at that price.",
    "Ironman profile: every layout is handed its inputs (--stock plenty unless you give --stock), so the number is what the plots earn while the inputs last, at NPC prices, and \"needsPerDay\" is what they use up. It is not what a player with nothing saved gets: \"upkeep --mutation ID\" says how much plot time growing the inputs takes.",
    "The layouts are for a full 10 x 10 plot. For a player with fewer unlocked cells the order can differ (a layout may not fit at all): take the top few mutations from here, solve each on the player's cells (\"solve --target ID --rect ...\"), and \"compare\" the solved layouts. On ironman with nothing saved, add --stock none to see what each layout does without inputs.",
    "Base crops are left standing by default (the policy baseCropUpkeep is leaveUntilDecay), so --by collection counts only the crops that mutations drop. For a player who also harvests the base crops when they log in, add --policy baseCropUpkeep=harvestWhenGrown: it adds their crops and their effort.",
    "With several frequencies each row has \"perDayAtEvery\" and \"worstPerDay\", the lowest of them. --every-hours H --give-or-take G runs every whole number of cycles between H - G and H + G hours and orders the rows by \"worstPerDay\": the pick that holds up when logins drift, not the one that is best on a perfect day.",
    "\"perDay\" is the median over the seeds; \"uptimePercent\" and \"effortPerLogin\" are medians too. The catalog's layouts are the best known dedicated design per mutation, not proven best for coins on every profile.",
  ],
  async run(ctx, args) {
    if (args._.length) throw usage(`"rank" takes no flows file or layout: it runs the catalog's layouts.`, `To compare your own files, use "compare A B". "data layouts" lists the catalog.`);
    for (const blocked of ["layout", "rules"]) if (blocked in args.flags) throw usage(`--${blocked} cannot be used with "rank".`);
    const seedsN = intFlag(args, "seeds", DEFAULT_SEEDS, 1, 20);
    const cycles = intFlag(args, "cycles", DEFAULT_CYCLES, 200, 20000);
    const top = intFlag(args, "top", 10, 1, 100);
    const measure = measureFromArgs(args);
    // The leaderboard-style measures (coins, collection, Sowdust, XP); an item count ranks the same rows by that item.
    const metric: RankMetric = "item" in measure ? { by: "coins", crop: "wheat" } : measure;
    const byItem = "item" in measure ? measure : null;
    const own = ["online", "online-at", "every-hours"].filter((n) => flag(args, n) !== undefined);
    if (own.length && flag(args, "every") !== undefined) throw usage(`Give --every (one frequency or a list) or --${own[0]}, not both.`);
    let everys = own.length ? [0] : intListFlag(args, "every", [1], 1, 1000);

    const onlyRaw = flagList(args, "only").flatMap((s) => s.split(",")).map((s) => s.trim()).filter(Boolean);
    const ids = onlyRaw.length ? [...new Set(onlyRaw.map((s) => mutationId(s)))] : [...CATALOG_IDS];
    const missing = ids.filter((id) => !CATALOG_IDS.includes(id));
    if (missing.length) throw new CliError(`No catalog layout for ${missing.map(nameOf).join(", ")}.`, { hint: `"data layouts" lists the mutations that have one.` });

    const profile = flag(args, "profile")?.toLowerCase() === "normal" ? "normal" : "ironman";
    const files = new Map<string, string>();
    const vctx = withFiles(ctx, files);
    const base: Args["flags"] = { ...args.flags };
    for (const k of ["only", "top", "seeds", "cycles", "every", "by", "crop", "item", "jobs", "give-or-take"]) delete base[k];
    if (flag(args, "plots") === undefined) base.plots = "3";
    if (!flagList(args, "stock").length && profile !== "normal") base.stock = ["plenty"];

    const setups: Setup[] = ids.map((id) => {
      const spec = catalogSpec(id, files)!;
      try {
        return scenarioFromArgs(vctx, { _: [spec.arg], flags: { ...base } }, spec.arg);
      } catch (e) {
        if (e instanceof CliError) throw new CliError(`${nameOf(id)}: ${e.message}`, { hint: e.hint, code: e.code, extra: e.extra });
        throw e;
      }
    });
    const byHours = hoursFrequencies(args, setups);
    if (byHours) everys = byHours.everys;
    const sameEvery = byHours?.note ?? null;
    const priced = await pricedFor(ctx, args, setups[0].scenario.settings.profile);
    const seeds = sweepSeeds(setups[0].scenario.settings.seed, seedsN);
    const at = (sc: Scenario, every: number, seed: number): Scenario => (every === 0 ? { ...sc, settings: { ...sc.settings, seed } } : sweepScenario(sc, every, seed));
    const tasks: SimTask[] = [];
    setups.forEach((s, v) => everys.forEach((every) => seeds.forEach((seed) => tasks.push({ kind: "sim", scenario: at(s.scenario, every, seed), cycles, tag: { v, every, seed } }))));
    const started = ctx.now();
    const results = await ctx.runTasks<SimResult>(tasks, jobsFlag(ctx, args), progressNotes(ctx, "rank"));
    ctx.note(`rank: ${tasks.length} runs in ${Math.round((ctx.now() - started) / 100) / 10} s`);

    const rows = ids.map((id, v) => {
      const of = (every: number) => results.filter((r) => r.tag?.v === v && r.tag?.every === every && r.ok && r.summary);
      const first = of(everys[0]);
      const value = (list: SimResult[]) => median(list.map((r) => (byItem ? measureValue({ summary: r.summary!, made: r.made, used: r.used }, byItem, priced) : metricValue(r.summary!, metric, priced))));
      const perDay = value(first);
      const row: Record<string, unknown> = { mutation: id, perDay: perDay === null ? null : sig(perDay, 4) };
      if (everys.length > 1) {
        const each = everys.map((e) => [String(e), value(of(e))] as const);
        row.perDayAtEvery = Object.fromEntries(each.map(([e, n]) => [e, n === null ? null : sig(n, 4)]));
        // The lowest of the frequencies run: what a player whose logins move around can count on.
        const known = each.map(([, n]) => n).filter((n): n is number => n !== null);
        if (known.length) row.worstPerDay = sig(Math.min(...known), 4);
      }
      if (first.length) {
        row.uptimePercent = percentFloor(median(first.map((r) => uptimeRatio(r.summary!.uptime)))!);
        const effort = median(first.filter((r) => r.summary!.effort && r.summary!.effort.sessions > 0).map((r) => effortPerSession(r.summary!.effort!)));
        if (effort !== null) row.effortPerLogin = dp(effort, 1);
        if (metric.by !== "coins" || byItem) row.coinsPerDay = sig(median(first.map((r) => profitPerDay(r.summary!, priced)))!, 4);
        const days = (r: SimResult) => r.summary!.elapsedSeconds / 86400;
        if (priced) {
          const money = first.map((r) => moneyOf(r.summary!, priced) as { buildCostOnce?: number; boughtPerDay?: number });
          row.buildCostOnce = sig(median(money.map((m) => m.buildCostOnce ?? 0))!, 4);
          row.boughtPerDay = sig(median(money.map((m) => m.boughtPerDay ?? 0))!, 4);
          const gap = instantSellGap(first.map((r) => r.summary!), priced);
          if (gap) row.coinsPerDayIfInstantSell = sig(gap.perDay, 4);
        } else {
          const items = new Set(first.flatMap((r) => Object.keys(r.used)));
          items.delete("all_in_aloe_fragment");
          const needs = [...items].map((k) => [k, median(first.map((r) => (r.used[k] ?? 0) / days(r)))!] as const).filter(([, n]) => n > 0).sort((a, b) => b[1] - a[1]);
          if (needs.length) row.needsPerDay = Object.fromEntries(needs.slice(0, 4).map(([k, n]) => [k, sig(n, 3)]));
          const short = first.filter((r) => (r.summary!.debtEvents ?? 0) > 0).length;
          if (short) row.seedsShortOfStock = short;
        }
      } else {
        row.error = results.find((r) => r.tag?.v === v && !r.ok)?.error ?? "no seed finished";
      }
      const spec = catalogSpec(id, files)!;
      row.layout = spec.describe;
      return row;
    });
    if (byItem) for (let i = rows.length - 1; i >= 0; i--) if (!((rows[i].perDay as number | null) ?? 0)) rows.splice(i, 1);
    // With --give-or-take the question is what holds up, so the order is by each layout's worst frequency.
    const byWorst = flag(args, "give-or-take") !== undefined && everys.length > 1;
    const key = (r: Record<string, unknown>): number => ((byWorst ? r.worstPerDay : r.perDay) as number | null | undefined) ?? -Infinity;
    rows.sort((a, b) => key(b) - key(a));
    rows.forEach((r, i) => (r.rank = i + 1));
    const shown: Record<string, unknown>[] = rows.slice(0, top).map(({ rank: place, ...rest }) => ({ rank: place, ...rest }));

    const notes: string[] = [];
    if (sameEvery) notes.push(sameEvery);
    const cropNote = setups.map((s) => baseCropNote(s.scenario, metric)).find(Boolean);
    if (cropNote) notes.push(cropNote);
    notes.push(
      `These are the catalog's layouts only: one plain design per mutation, the same on every plot. Ranked flows with steps or scripts can do far better${metric.by !== "coins" ? `, above all for ${metricLabel(metric).replace(" per day", "")} (one scripted Shellfruit flow made six times the Sowdust of the best layout here)` : ""}. Before calling anything "the most", also read "leaderboard list --board ${priced ? "normal" : "ironman --kit"}${metric.by === "coins" ? "" : ` --by ${metric.by}${metric.by === "collection" ? ` --crop ${metric.crop}` : ""}`} --every N" and measure its top rows with "compare"${metric.by !== "coins" ? `; check "coinsPerDay" too, because the top of such a list can lose money` : ""}.`
    );
    if (!priced) notes.push(`Ironman: every layout is handed its inputs here. For what a mutation earns once its inputs are grown on the player's own plots, run "upkeep --mutation ${String(shown[0]?.mutation ?? "ID")}" on the candidates.`);
    else {
      notes.push(`Normal: the ranking leans on today's Bazaar prices (see "prices"). "buildCostOnce" is the start-up cost of the 3 plots; add a few days of "boughtPerDay" as working money. "--price ITEM=x0.85" re-runs it with one price changed.`);
      const thin = shown.filter((r) => r.coinsPerDayIfInstantSell !== undefined).map((r) => `${nameOf(String(r.mutation))} (${sig(Number(r.coinsPerDayIfInstantSell), 3)})`);
      if (thin.length) notes.push(`These figures assume every sale fills at the sell-offer price. "coinsPerDayIfInstantSell" is what a row earns if sales only get the buy-order price, shown where that is at least 15% less: ${thin.join(", ")}. Where the two are far apart the item's order book is thin, and the order of the ranking can turn over. Give the player both.`);
    }
    if (everys.length > 1) {
      const often = Math.min(...everys);
      const rarely = Math.max(...everys);
      const worse = shown.filter((r) => {
        const cur = r.perDayAtEvery as Record<string, number | null>;
        const a = cur[String(often)];
        const b = cur[String(rarely)];
        return a !== null && b !== null && a > 0 && b < 0.5 * a;
      });
      if (worse.length) notes.push(`${worse.map((r) => nameOf(String(r.mutation))).join(", ")} lose${worse.length === 1 ? "s" : ""} more than half between every ${often} and every ${rarely}: a risky pick for a player whose logins slip.`);
    }
    if (seedsN < 20 && shown.length > 1) notes.push(`${seedsN} seeds per layout: good for the order of clearly different layouts. Before quoting a close call, re-run the top few with --only and --seeds 20.`);
    const outPath = typeof args.flags.out === "string" ? args.flags.out : null;
    const result = {
      measure: byItem ? measureLabel(byItem) : metricLabel(metric),
      rows: shown,
      ...(rows.length > top ? { moreRows: rows.length - top } : {}),
      ...(outPath ? { wrote: `${outPath} holds all ${rows.length} rows` } : {}),
      layoutsRun: rows.length,
      seeds: { count: seeds.length, first: seeds[0] },
      cycles,
      setup: { ...setups[0].describe, steps: undefined, scripts: undefined, online: everys[0] === 0 ? setups[0].describe.online : everys.length === 1 ? (everys[0] === 1 ? "every cycle" : `every ${everys[0]} cycles`) : `each of every ${everys.join(", ")} cycles`, stock: priced || (flagList(args, "stock").length && !flagList(args, "stock").every((s) => s.trim().toLowerCase() === "plenty")) ? setups[0].describe.stock : "plenty of every input each layout places" },
      ...(priced ? { prices: priced.describe } : {}),
      notes,
    };
    // --out FILE keeps every row, whatever --top prints (a second lookup should not cost another run).
    if (outPath) {
      const all = rows.map(({ rank: place, ...rest }) => ({ rank: place, ...rest }));
      const { moreRows: _cut, wrote: _wrote, ...rest } = result as Record<string, unknown>;
      void _cut;
      void _wrote;
      ctx.writeText(ctx.resolve(outPath), `${prettyJson({ ...rest, rows: all })}\n`);
      delete args.flags.out;
    }
    return result;
  },
};

export const RANK_COMMANDS: Command[] = [rank];
