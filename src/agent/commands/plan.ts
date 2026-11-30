/**
 * "plan": from nothing to a flow's starting items. The leaderboard's "from nothing" number runs the
 * site's starting-items builder first (src/leaderboard/builder: the Rose Dragon flow with its goal
 * set to the flow's starting items). This command runs that same builder and reports what it grew
 * on each plot, in order, and how long it took, so a player who owns nothing can be told what to
 * do. --save writes the builder as a flows file to step through in the Simulator.
 */
import { builderFor, builderScenario, kitEmpty, kitOf, ownsKit, type Kit } from "../../leaderboard/builder/builder";
import { checkSubmission, DEFAULT_CYCLES, MAX_CYCLES, MIN_CYCLES, submissionFile } from "../../leaderboard/rules";
import { TIERS, type TierId } from "../../leaderboard/tiers";
import { runOnce, WALL_MS_BACKSTOP } from "../../leaderboard/verify";
import type { FlowStep, Scenario, SimulationState } from "../../simulator";
import { CATALOG_LAYOUTS } from "../catalog";
import { choiceFlag, CliError, data, dp, flag, flagList, flagOn, intFlag, isRecord, itemId, pairs, sig, usage, type Command } from "../core";
import { describeLayout, layoutCounts, layoutFromJson, layoutLinks } from "../layout";
import { engine, scenarioFromArgs } from "../scenario";
import { oneFile, readSubmission } from "./leaderboard";
import { chloronitePerHarvest } from "./sim";

const nameOf = (id: string): string => data.mutations[id]?.name ?? data.crops[id]?.name ?? id;
const SLICE = 25;

/** What a step's layout grows, in a few words. */
function grows(step: FlowStep): { text: string; code: string | null } {
  try {
    const layout = layoutFromJson(step.layout);
    const { targets } = layoutCounts(layout);
    const list = Object.entries(targets).sort((a, b) => b[1] - a[1]).map(([k, n]) => `${n} ${nameOf(k)}`);
    const code = (describeLayout(layout).code as string | undefined) ?? null;
    return { text: list.length ? list.slice(0, 4).join(", ") + (list.length > 4 ? ` and ${list.length - 4} more kinds` : "") : "no target cells", code };
  } catch {
    return { text: "unreadable layout", code: null };
  }
}

const plan: Command = {
  name: "plan",
  summary: "From nothing to a flow: what to grow on each plot, in what order and for how long, until the player owns the flow's starting items (the site's own builder).",
  usage: ["plan <flows>", "plan <flows> --every 3 --stats me.json --save builder.flows.json", "plan <layout> --plots 3", "plan --items chloronite=44,magic_jellybean=13 --every 3"],
  options: [
    { flag: "--items LIST", help: "Instead of a flows file: the items to end up owning, e.g. chloronite=44,magic_jellybean=13." },
    { flag: "--plots N", help: "With a single layout or a one-plot flows file: copy it onto N plots first (1 to 3)." },
    { flag: "--every N", help: "The player is online every N cycles (default 1)." },
    { flag: "--every-hours H", help: "Instead of --every: the player logs in about every H hours, turned into whole cycles at the plan's stats (the result's setup says which)." },
    { flag: "--tier max|high|mid|low", help: "Stat tier to plan at (default max)." },
    { flag: "--stats FILE", help: "The player's own stats (a \"stats import\" file) instead of a tier." },
    { flag: "--owned", help: "Start from the items in the --stats file (its \"items\") instead of an empty inventory. Without it the plan is from nothing, whatever the file holds." },
    { flag: "--have ITEM=N ...", help: "Start with these items in the inventory, e.g. --have coalroot=200,thornshade=100. Repeatable; adds to --owned." },
    { flag: "--stat KEY=VALUE ...", help: "Single stats on top, e.g. --stat cropGrowth=120." },
    { flag: "--seed N", help: "First random seed (default 1)." },
    { flag: "--seeds N", help: "Seeds to try, 1 to 10 (default 3). The starting items are the most any seed needed; the plan shown is the first seed's, and the days are given as a range over the seeds." },
    { flag: "--cycles N", help: `With a flows file: the run length used to find its starting items, ${MIN_CYCLES} to ${MAX_CYCLES} (default ${DEFAULT_CYCLES}).` },
    { flag: "--limit N", help: "Most cycles the builder may take (default 5000). Deep items can take hundreds of days." },
    { flag: "--save FILE", help: "Write the builder as a flows file: import it in the Simulator to step through the plan cycle by cycle." },
  ],
  notes: [
    "A flow's starting items are the most of each mutation item it needs at one time (what \"leaderboard test\" prints as needsToStart); they differ a little from seed to seed, so the most any of --seeds seeds needed is taken. The builder is the site's own script, the one the leaderboard runs before a flow's from-nothing number: it starts from an empty inventory with only base crops, and on each plot farms whatever the stock is shortest of, lower tiers first, until every starting item is owned.",
    "\"plots\" is what it did: each plot's farms in order, with the day it started each, how many cycles it stayed, and what the farm's layout grows; \"layouts\" has each farm's code (open https://greenhouse.skyshards.com/designer?layout=CODE). The script chooses from the stock, so the order and the days differ a little with the seed and with the player's luck: give the plan as a guide, and the order of tiers as the part that holds.",
    "Dead Plants and Fermento are counted as at hand (the leaderboard's ironman rules give them free). A real player has to have them for the farms that place them: Dead Plants come from their own decayed plants, Fermento is a rare drop. \"suppliesUsed\" appears when the run counted any.",
    "--owned (with --stats FILE) or --have ITEM=N starts from what the player already owns; the builder then skips what is in stock and grows only what is missing. For a single item the player can already feed (\"I have the inputs, how long to 300 Chloronite\"), \"run <its layout> --plots 3 --stock ... --until chloronite=300\" is the direct answer.",
    "When the items are owned, the player imports the target flow and starts it. \"leaderboard test\" gives the flow's number from nothing with these days counted in. \"afterThat\" appears when the flow keeps using items it does not grow: then the starting items only start it, and it needs a supply for them to keep running.",
  ],
  run(ctx, args) {
    const tier = choiceFlag<TierId>(args, "tier", TIERS, "max");
    const hoursArg = flag(args, "every-hours");
    if (hoursArg !== undefined && flag(args, "every") !== undefined) throw usage("Give --every or --every-hours, not both.");
    const hours = hoursArg === undefined ? null : Number(hoursArg);
    if (hours !== null && !(Number.isFinite(hours) && hours > 0 && hours <= 1000)) throw usage(`--every-hours must be a number of hours above 0 (got "${hoursArg}").`);
    // The player's stats, when given: also what turns hours into cycles.
    const ownStats = flag(args, "stats") !== undefined || flagList(args, "stat").length > 0;
    let playerStats: Scenario["settings"]["playerStats"] | null = null;
    if (ownStats) {
      const flags: Record<string, string | true | string[]> = { tier };
      if (flag(args, "stats") !== undefined) flags.stats = flag(args, "stats")!;
      if (flagList(args, "stat").length) flags.stat = flagList(args, "stat");
      const code = CATALOG_LAYOUTS.gloomgourd;
      playerStats = scenarioFromArgs(ctx, { _: [code], flags }, code).scenario.settings.playerStats;
    }
    let every = intFlag(args, "every", 1, 1, 1000);
    let everyNote: string | null = null;
    if (hours !== null) {
      // The builder's own cycle length at these stats (it plants many crop kinds, so its cycles are short).
      const probe = builderScenario({ dustgrain: 1 }, { tier, every: 1, seed: 1 });
      const withStats = playerStats ? { ...probe, settings: { ...probe.settings, playerStats: { ...playerStats, startTimeOfDay: 0 } } } : probe;
      const perCycle = engine.run(engine.initState(withStats).state, 1, { retainEvents: "none" }).state.lastCycleSeconds / 3600;
      every = Math.max(1, Math.round(hours / perCycle));
      everyNote = `asked for every ${hours} h; a cycle of the builder's plots is ${dp(perCycle, 2)} h, so every ${every} cycle${every === 1 ? "" : "s"} (${dp(every * perCycle, 1)} h). The target flow's own cycles can be a little longer or shorter.`;
    }
    const seed = intFlag(args, "seed", 1, 0, 4294967295);
    const cycles = intFlag(args, "cycles", DEFAULT_CYCLES, MIN_CYCLES, MAX_CYCLES);
    const limit = intFlag(args, "limit", 5000, 100, 100000);
    const seedsN = intFlag(args, "seeds", 3, 1, 10);
    const seedList = Array.from({ length: seedsN }, (_, i) => seed + i);
    const itemsArg = flagList(args, "items");
    if (itemsArg.length && args._.length) throw usage("Give a flows file or --items, not both.");

    // 1. The starting items.
    let kit: Kit;
    let target: string;
    /** What the target flow keeps using per day that it does not grow (the leaderboard's "upkeep"). */
    let keepsUsing: Record<string, number> = {};
    if (itemsArg.length) {
      const raw: Record<string, number> = {};
      for (const [k, v] of pairs(itemsArg.flatMap((s) => s.split(",")).map((s) => s.trim()).filter(Boolean), "items")) {
        const id = itemId(k);
        if (!data.mutations[id]) throw usage(`--items: ${nameOf(id)} is not a mutation item.`, "The builder grows mutations; base crops are planted for free.");
        const n = Number(v);
        if (!Number.isFinite(n) || n <= 0) throw usage(`--items: "${k}=${v}" needs an amount above 0.`);
        raw[id] = n;
      }
      kit = kitOf(raw);
      target = "the items given";
    } else {
      const path = oneFile(args, "plan");
      // A layout (code, link, layout JSON), or --plots: build the flows the usual way first.
      const asFlows = (): { submission: ReturnType<typeof readSubmission>["submission"]; errors: string[] } => {
        const made = scenarioFromArgs(ctx, { _: [path], flags: flag(args, "plots") !== undefined ? { plots: flag(args, "plots")! } : {} }, path).scenario;
        return { submission: { plots: made.plots, policies: made.settings.policies, ...(made.script ? { script: made.script } : {}) }, errors: [] };
      };
      const isFlowsFile = /\.json$/i.test(path) && ctx.exists(ctx.resolve(path)) && /"plots"\s*:/.test(ctx.readText(ctx.resolve(path)));
      const { submission, errors } = isFlowsFile && flag(args, "plots") === undefined ? readSubmission(ctx, path) : asFlows();
      if (!submission) throw new CliError(`${path} cannot be read as a flow: ${errors[0]}`, { hint: `"flows show ${path}" lists every problem.`, extra: { errors } });
      const verdict = checkSubmission(submission, data);
      if (!verdict.ok) throw new CliError(`${path} has a problem the builder's rules refuse: ${verdict.errors[0]}`, { hint: `"leaderboard check ${path}" lists every problem.`, extra: { errors: verdict.errors } });
      ctx.note("plan: finding the flow's starting items...");
      // What a flow needs to start differs a little from seed to seed: take the most any seed needed.
      const most: Record<string, number> = {};
      for (const sd of seedList) {
        const borrow = runOnce(engine, submission, "borrow", tier, every, sd, cycles, { wallMs: WALL_MS_BACKSTOP });
        if (!borrow.ok || !borrow.result) throw new CliError(`The flow did not run: ${borrow.error ?? "no result"}.`, { hint: `"leaderboard test ${path}" shows what happens.` });
        for (const [item, n] of Object.entries(kitOf(borrow.result.startItems))) most[item] = Math.max(most[item] ?? 0, n);
        if (sd === seed) keepsUsing = Object.fromEntries(Object.entries(borrow.result.upkeep ?? {}).filter(([, n]) => n > 0.01));
      }
      kit = kitOf(most);
      target = path;
    }
    const kitOut = Object.fromEntries(Object.entries(kit).sort((a, b) => b[1] - a[1]));
    if (kitEmpty(kit)) {
      return { target, startingItems: "none", answer: "This flow places no mutation items it does not grow itself: a player with an empty inventory can start it today.", next: `"leaderboard test ${target} --boards ironman" gives its number from nothing.` };
    }

    // 2. The builder, at the tier's stats or the player's own, once per seed.
    // What the player already owns (--owned from the stats file's items, --have for single items).
    const have: Record<string, number> = {};
    if (flagOn(args, "owned")) {
      const file = flag(args, "stats");
      if (file === undefined) throw usage(`--owned needs --stats FILE (a "stats import" file, or { "items": { ... } }).`);
      let raw: unknown;
      try {
        raw = JSON.parse(ctx.readText(ctx.resolve(file)));
      } catch {
        raw = null;
      }
      const items = isRecord(raw) && isRecord(raw.items) ? raw.items : null;
      if (!items) throw new CliError(`The stats file ${file} has no "items", so --owned has nothing to start from.`, { hint: `Give the items with --have ITEM=N instead.` });
      for (const [k, n] of Object.entries(items)) if (typeof n === "number" && n > 0) have[k] = n;
    }
    for (const [k, v] of pairs(flagList(args, "have").flatMap((s) => s.split(",")).map((s) => s.trim()).filter(Boolean), "have")) {
      const n = Number(v);
      if (!(Number.isFinite(n) && n >= 0)) throw usage(`--have ${k}=${v}: give a non-negative amount.`);
      have[itemId(k)] = (have[itemId(k)] ?? 0) + n;
    }
    const startsWith = Object.keys(have).length > 0;
    const scenarioOf = (sd: number): Scenario => {
      const made = builderScenario(kit, { tier, every, seed: sd });
      const base = startsWith ? { ...made, startingInventory: { ...made.startingInventory, ...have } } : made;
      return playerStats ? { ...base, settings: { ...base.settings, playerStats: { ...playerStats, startTimeOfDay: base.settings.playerStats.startTimeOfDay } } } : base;
    };
    const started = ctx.now();
    let last = started;
    const build = (sd: number): { state: SimulationState; done: { cycle: number; days: number } | null } => {
      let st: SimulationState;
      try {
        st = engine.initState(scenarioOf(sd)).state;
      } catch (e) {
        throw new CliError(`The builder could not start: ${e instanceof Error ? e.message : String(e)}`);
      }
      let owned: { cycle: number; days: number } | null = null;
      while (st.cycle < limit && !owned) {
        const r = engine.run(st, Math.min(SLICE, limit - st.cycle), {
          retainEvents: "none",
          onCycle: (s) => {
            if (ownsKit(s.inventory, kit)) {
              owned = { cycle: s.cycle, days: s.elapsedSeconds / 86400 };
              return true;
            }
          },
        });
        st = r.state;
        const halt = st.scripts?.halt;
        if (halt) throw new CliError(`The builder stopped at cycle ${st.cycle}: ${halt.kind}${halt.message ? `: ${halt.message}` : ""}.`);
        if (r.cyclesRun === 0) break;
        if (ctx.now() - last >= 2000) {
          last = ctx.now();
          ctx.note(`plan: seed ${sd}, cycle ${st.cycle} (${Math.round((last - started) / 1000)} s)`);
        }
      }
      return { state: st, done: owned as { cycle: number; days: number } | null };
    };
    ctx.note("plan: running the builder...");
    const builds = seedList.map(build);
    const sc = scenarioOf(seed);
    const state = builds[0].state;
    const done = builds[0].done;
    const allDays = builds.map((b) => b.done?.days ?? null);

    // 3. What it did.
    const perCycleDays = state.cycle > 0 ? state.elapsedSeconds / 86400 / state.cycle : 0;
    const layouts: Record<string, string> = {};
    const plots = sc.plots.map((p) => {
      const runner = state.flows.find((f) => f.plotId === p.id);
      const visits = (runner?.history ?? []).filter((h) => !h.skipped);
      const rows: string[] = [];
      for (const h of visits) {
        const end = h.endCycle ?? state.cycle;
        const length = end - h.startCycle;
        const step = p.flow.steps.find((s) => s.id === h.stepId);
        if (!step || length <= 0) continue;
        const label = step.label?.trim() || step.id;
        // The builder's own waiting steps are not farms.
        if (/^(Choose next farm|Done:)/i.test(label)) continue;
        const g = grows(step);
        if (g.code && !layouts[label]) layouts[label] = g.code;
        const day = h.startSeconds !== undefined ? h.startSeconds / 86400 : h.startCycle * perCycleDays;
        rows.push(`day ${dp(day, 1)}: ${label}, ${length} cycles (${g.text})`);
      }
      return { plot: p.id, farms: rows.length > 30 ? [...rows.slice(0, 30), `... and ${rows.length - 30} more`] : rows };
    });
    const s = state.summary;
    const days = state.elapsedSeconds / 86400;
    const supplies: Record<string, number> = {};
    for (const item of ["dead_plant", "fermento"]) {
      const used = state.ledger[item]?.consumed ?? 0;
      if (used > 0) supplies[item] = Math.round(used);
    }
    const out: Record<string, unknown> = {
      target,
      startingItems: kitOut,
      ...(done
        ? {
            owned: {
              afterDays: dp(done.days, 1),
              afterCycles: done.cycle,
              logins: Math.ceil(done.cycle / every),
              ...(seedList.length > 1 ? { daysOverSeeds: allDays.every((d) => d !== null) ? `${dp(Math.min(...(allDays as number[])), 1)} to ${dp(Math.max(...(allDays as number[])), 1)} (${seedList.length} seeds)` : `some of ${seedList.length} seeds did not finish within the limit` } : {}),
            },
          }
        : { notOwned: `The builder did not own every item within ${state.cycle} cycles (${dp(days, 0)} days).`, stillShort: Object.fromEntries(Object.entries(kit).filter(([k, n]) => (state.inventory[k] ?? 0) < n).map(([k, n]) => [k, `${Math.floor(state.inventory[k] ?? 0)} of ${n}`])) }),
      plots,
      layouts: Object.fromEntries(Object.entries(layouts).map(([label, code]) => [label, layoutLinks(code).designer])),
      meanwhile: { coinsPerDay: days > 0 ? sig(s.profit / days, 4) : 0, effortPerLogin: s.effort && s.effort.sessions > 0 ? dp(s.effort.total / s.effort.sessions, 1) : null },
      ...(Object.keys(supplies).length ? { suppliesUsed: supplies } : {}),
      setup: { plots: sc.plots.length, online: every === 1 ? "every cycle" : `every ${every} cycles`, stats: ownStats ? "the player's (--stats / --stat)" : `${tier} tier`, seeds: seedList, planShownIsSeed: seed, hoursPerCycle: state.cycle > 0 ? dp((state.elapsedSeconds / state.cycle) / 3600, 2) : null },
    };
    if (everyNote) (out.setup as Record<string, unknown>).everyHours = everyNote;
    (out.setup as Record<string, unknown>).startsFrom = startsWith ? `the player's items (${Object.keys(have).length} kinds)` : "an empty inventory";
    // A stats file that lists items, without --owned: say they were not used.
    if (!startsWith && flag(args, "stats") !== undefined) {
      try {
        const raw = JSON.parse(ctx.readText(ctx.resolve(flag(args, "stats")!))) as unknown;
        if (isRecord(raw) && isRecord(raw.items) && Object.values(raw.items).some((n) => typeof n === "number" && n > 0)) {
          out.itemsNotUsed = "The stats file lists items the player owns, but this plan starts from an empty inventory. Add --owned to start from them: a player who already has the inputs gets there much sooner.";
        }
      } catch {
        // an unreadable file was reported when the stats were read
      }
    }
    if (!done) {
      // An item still at zero after the whole run was never made at all: more cycles will not help.
      const none = Object.keys(kit).filter((k) => (state.ledger[k]?.produced ?? 0) <= 0);
      const mf = (playerStats ?? state.scenario.settings.playerStats).miningFortune;
      if (none.includes("chloronite") && mf < 100) {
        out.hint = `No Chloronite was made at all: Mining Fortune is ${mf}, and a Chloronite harvest gives ${dp(chloronitePerHarvest(mf), 2)} items at that (1 at 100, 2 at 500, 3 at 1,000, 4 at 2,000). Raising --limit will not help. Tell the player Chloronite, and everything made from it, needs Mining Fortune first.`;
      } else if (none.length) {
        out.hint = `${none.map(nameOf).join(", ")} ${none.length === 1 ? "was" : "were"} never made in ${state.cycle} cycles, so a longer run is unlikely to help: something the chain needs is missing at these stats ("run" the catalog layout of ${nameOf(none[0])} with the same --stats to see what). Or plan for fewer items with --items.`;
      } else {
        out.hint = `Raise --limit, or plan for fewer items with --items. Deep legendaries can take hundreds of days from nothing.`;
      }
    }
    // Owning the starting items is not the same as keeping the flow fed.
    const upkeepItems = Object.entries(keepsUsing).sort((a, b) => b[1] - a[1]);
    if (upkeepItems.length) {
      // How long the starting items cover that use, for the item that runs out first.
      const cover = upkeepItems.map(([k, n]) => ({ item: k, days: (kit[k] ?? 0) / n })).sort((a, b) => a.days - b.days)[0];
      const uses = upkeepItems.slice(0, 4).map(([k, n]) => `${sig(n, 2)} ${nameOf(k)}`).join(", ");
      const lasts = `the starting ${kit[cover.item] ?? 0} ${nameOf(cover.item)} cover about ${Math.round(cover.days)} days`;
      out.afterThat = {
        flowKeepsUsingPerDay: Object.fromEntries(upkeepItems.map(([k, n]) => [k, sig(n, 3)])),
        startingItemsLastDays: Math.round(cover.days),
        ...(cover.days >= 120
          ? { note: `The flow uses ${uses} a day more than it grows; ${lasts}. It runs for months on its starting items, but not for ever: tell the player it needs topping up, or a step that grows ${upkeepItems.length === 1 ? "it" : "them"}.` }
          : { warning: `The flow uses ${uses} a day more than it grows, so the starting items only start it: ${lasts}, then it runs short and stalls (the rankings list such a flow apart: "Stops from nothing"). Do not tell the player to simply switch to it. They need a supply for those items as well: "upkeep ${target}" says how much plot time growing them takes, and the skill's supply-rotation example shows a plot that does it. Or choose a flow the from-nothing board ranks.` }),
      };
    }
    const save = flag(args, "save");
    if (save !== undefined) {
      ctx.writeText(ctx.resolve(save), `${JSON.stringify(submissionFile(builderFor(kit)), null, 1)}\n`);
      out.saved = `Wrote the builder to ${save}: a 3-plot scripted flows file the player can import (Simulator > Flows > Import flows) and step through. It stops changing farms once every item is owned; then the player imports the target flow${Object.keys(keepsUsing).length ? ` (see "afterThat": this flow uses items it does not grow)` : ""}.`;
    }
    return out;
  },
};

export const PLAN_COMMANDS: Command[] = [plan];
