/**
 * Building the scenario a command simulates, the same way the Simulator page does: the site's
 * default settings, then a flows file through the page's own import (`importFlows`), then the
 * command-line options layered on top as if they had been in the file, then the profile.
 *
 * Keeping to `importFlows` matters: it is what makes a number from this CLI the number the page
 * shows for the same flows and settings.
 */
import { exportFlows, FLOWS_FILE_KIND, importFlows } from "../components/simulator/scenarioEdit";
import { withoutEditorUi } from "../components/simulator/flowgraph/model";
import { applyRules, type RuleKind } from "../leaderboard/rules";
import { TIERS, tierStats, type TierId } from "../leaderboard/tiers";
import {
  CONFIG_META,
  createEngine,
  DEFAULT_CONFIG,
  DEFAULT_PLAYER_STATS,
  DEFAULT_POLICIES,
  defaultSettings,
  isFreePlacedItem,
  resolveLayout,
  staticFlow,
  type Engine,
  type PlayerStats,
  type Scenario,
  type ScenarioIssue,
  type ScenarioPlot,
} from "../simulator";
import { choiceFlag, CliError, data, dp, flag, flagList, intFlag, isRecord, itemId, nearest, pairs, readInput, usage, type Args, type Ctx, type OptionDoc } from "./core";
import { CATALOG_LAYOUTS } from "./catalog";
import { encodeLayout, layoutArg } from "./layout";

export const engine: Engine = createEngine();

/** Options every command that simulates accepts. */
export const SCENARIO_OPTIONS: OptionDoc[] = [
  { flag: "--layout CODE|LINK|FILE ...", help: "A layout may also be one plot of a flows file, FILE.flows.json:2 (or a one-plot file): that plot comes over whole, with its steps, exits, policies and script, which is how plots from different flows are put together. Instead of a flows file or a single layout: a different static layout per plot (repeat for 2 or 3 plots)." },
  { flag: "--plots N", help: "With a single layout, or a flows file that has one plot: put it on N plots (1 to 3). Default 1 for a layout; a flows file runs as it is." },
  { flag: "--profile ironman|normal", help: "Ironman (default): no Bazaar, items valued at NPC price, mutation items worth 0. Normal: buys what a placement is short of and sells surplus mutation items; valued at Bazaar prices." },
  { flag: "--every N", help: "The player is online every N cycles (1 = every cycle). Default: the flows file's schedule, else 1. In \"sweep\" and \"compare\" it is instead the list of frequencies to test, e.g. --every 1,4,12." },
  { flag: "--every-hours H", help: "Instead of --every: the player logs in about every H hours. Turned into cycles with this scenario's cycle length (which depends on the stats and on how many crop kinds the layouts plant), rounded to the nearest whole cycle; the result's setup says which." },
  { flag: "--online HOURS", help: "Instead of --every: online during these hours of the day, e.g. 7-9,18-23 (24 h clock, a range may pass midnight): the player acts at every cycle that ends inside a range. A range shorter than a cycle misses some days, so for a player who looks in at set times use --online-at. In \"sweep\" and \"compare\" it replaces the list of frequencies: every run uses these hours." },
  { flag: "--start-from-stock", help: "Ironman: pay for the starting layouts out of --stock, instead of having them placed for free. A cell whose item the stock does not hold stays empty. With --stock owned this is what the player can really start today." },
  { flag: "--online-at TIMES", help: "Instead of --every: the player looks in at these times of day, e.g. 7,18,23 (24 h clock; 18.5 is 18:30). Each visit is one login: the last cycle that ended before it." },
  { flag: "--start-hour H", help: "Hour of the day at cycle 0, for --online (default 0)." },
  { flag: "--seed N", help: "Random seed (default: the file's, else 12345). The same seed and settings give the same run." },
  { flag: "--tier max|high|mid|low", help: "Start from a leaderboard stat tier instead of the maximum stats." },
  { flag: "--stats FILE", help: "Player stats JSON: the output of \"stats import\", or any object of stat fields. Missing fields keep their value." },
  { flag: "--stat KEY=VALUE ...", help: "Set single stats, e.g. --stat cropGrowth=120 --stat farmingFortune=1500 (\"docs stats\" lists them)." },
  { flag: "--stock plenty|N|ITEM=N|owned ...", help: "Starting inventory. \"plenty\" gives a million of every item the layouts place and of every item a script names, so the run never goes short (the way to measure a design on its own; \"itemsUsed\" then says what it really uses). A number gives that many of each instead; item=N sets one item; \"owned\" uses the items the --stats file says the player owns; \"none\" empties it. Repeatable. Default: the file's, else empty." },
  { flag: "--policy KEY=VALUE ...", help: "Default player actions, e.g. --policy placedUpkeep=replaceBeforeDecay (\"docs policies\" lists them; gate.clearRoots=false for the gate switches)." },
  { flag: "--config KEY=VALUE ...", help: "Advanced simulator settings (\"docs config\" lists them)." },
  { flag: "--rules ironman|ironman-kit|normal", help: "Apply the leaderboard's rules instead (empty inventory, tier stats, its credit rules). Only --every, --seed and --tier still apply." },
];

/** What a command needs to know about the scenario it was given. */
export interface Setup {
  scenario: Scenario;
  /** Short facts for the result's "setup" block, so a number always travels with what produced it. */
  describe: Record<string, unknown>;
  /** Warnings from the scenario check (never errors: those throw). */
  warnings: string[];
  /** Where the flows came from, for messages. */
  source: string;
}

/** `--stock plenty`: more than any run uses. */
export const PLENTY = 1_000_000;

const RULE_OF: Record<string, RuleKind> = { ironman: "strict", "ironman-kit": "borrow", normal: "normal" };

function parseScalar(raw: string): unknown {
  if (raw === "true") return true;
  if (raw === "false") return false;
  if (raw !== "" && Number.isFinite(Number(raw))) return Number(raw);
  return raw;
}

function knownKey(key: string, known: readonly string[], option: string, docs: string): string {
  if (known.includes(key)) return key;
  const hit = known.find((k) => k.toLowerCase() === key.toLowerCase());
  if (hit) return hit;
  const near = nearest(key, known);
  throw usage(`--${option}: unknown key "${key}".`, `${near ? `Did you mean ${near}? ` : ""}"${docs}" lists the keys.`);
}

/** Parse "7-9,18-23" into time windows. */
export function parseWindows(raw: string): { from: number; to: number }[] {
  const out = raw.split(",").map((s) => s.trim()).filter(Boolean).map((part) => {
    const m = /^(\d+(?:\.\d+)?)\s*-\s*(\d+(?:\.\d+)?)$/.exec(part);
    const from = m ? Number(m[1]) : NaN;
    const to = m ? Number(m[2]) : NaN;
    if (!m || from > 24 || to > 24) throw usage(`--online: "${part}" must be FROM-TO in hours of the day (0 to 24), e.g. 18-23.`);
    return { from, to };
  });
  if (!out.length) throw usage("--online needs at least one FROM-TO range.");
  return out;
}

/** Player stats from a file: `stats import` output ({ playerStats }), { stats }, or bare stat fields. */
function statsFromFile(ctx: Ctx, path: string): Record<string, unknown> {
  let raw: unknown;
  try {
    raw = JSON.parse(readInput(ctx, path, "stats file"));
  } catch (e) {
    if (e instanceof CliError) throw e;
    throw new CliError(`The stats file ${path} is not valid JSON.`);
  }
  if (!isRecord(raw)) throw new CliError(`The stats file ${path} must hold a JSON object.`);
  const inner = isRecord(raw.playerStats) ? raw.playerStats : isRecord(raw.stats) ? raw.stats : isRecord(raw.settings) && isRecord(raw.settings.playerStats) ? raw.settings.playerStats : raw;
  return inner as Record<string, unknown>;
}

/**
 * Hours per cycle as the scenario starts (null when it cannot be built). The cycle length depends
 * on the stats and on the base-crop kinds standing on the plots, so it can drift as steps change.
 */
export function startingCycleHours(sc: Scenario): number | null {
  try {
    const state = engine.initState(sc).state;
    return engine.run(state, 1, { retainEvents: "none" }).state.lastCycleSeconds / 3600;
  } catch {
    return null;
  }
}

/** Items a "stats import" file says the player owns (greenhouse items in sacks, ender chest, backpacks, inventory). */
function ownedItems(ctx: Ctx, path: string): Record<string, number> {
  const raw = JSON.parse(readInput(ctx, path, "stats file")) as unknown;
  const items = isRecord(raw) && isRecord(raw.items) ? raw.items : null;
  if (!items) throw new CliError(`The stats file ${path} has no "items": the player's Inventory API may be off, or the file is not from "stats import".`, { hint: `Ask the player what they own and either add it to the file as "items": { "duskbloom": 300, "shadevine": 120 }, or pass it as --stock duskbloom=300,shadevine=120.` });
  const out: Record<string, number> = {};
  for (const [item, n] of Object.entries(items)) if (typeof n === "number" && n > 0) out[item] = n;
  if (!Object.keys(out).length) {
    throw new CliError(`The stats file ${path} lists no greenhouse items, so --stock owned would start with an empty inventory.`, {
      hint: `Either the player owns none, or their Hypixel Inventory API is off (then the items cannot be read: ask the player what they have and pass --stock ITEM=N). Use --stock none to run with nothing on purpose.`,
    });
  }
  return out;
}

/** Paid items (mutation items, Dead Plants, Fermento) that a script of the scenario names as a quoted id. */
function scriptItems(sc: Scenario): string[] {
  const sources = [sc.script, ...sc.plots.map((p) => p.script)].filter((d) => d?.source.trim() && d.enabled !== false).map((d) => d!.source);
  if (!sources.length) return [];
  const named = new Set<string>();
  for (const src of sources) for (const m of src.matchAll(/["'`]([a-z][a-z0-9_]*)["'`]/g)) named.add(m[1]);
  return [...named].filter((id) => !!data.mutations[id] || id === "dead_plant" || id === "fermento");
}

/** Paid items the scenario's layouts place (not base crops, not free items), with the most any one step of a plot places. */
export function placedItemsOf(sc: Scenario): Record<string, number> {
  const total: Record<string, number> = {};
  for (const plot of sc.plots) {
    const most: Record<string, number> = {};
    for (const step of plot.flow.steps) {
      const counts: Record<string, number> = {};
      const { resolved } = resolveLayout(step.layout, data);
      for (const p of resolved.plants) if (p.origin === "placed" && !isFreePlacedItem(p.kindId, sc.settings.config)) counts[p.kindId] = (counts[p.kindId] ?? 0) + 1;
      for (const [item, n] of Object.entries(counts)) most[item] = Math.max(most[item] ?? 0, n);
    }
    for (const [item, n] of Object.entries(most)) total[item] = (total[item] ?? 0) + n;
  }
  return total;
}

function describeOnline(sc: Scenario): string {
  const a = sc.settings.activity;
  if (sc.settings.playerActions === false) return "never (player actions off)";
  if (a.kind === "everyN") return a.n === 1 ? "every cycle" : `every ${a.n} cycles`;
  // Whole minutes first, so 13.999 h reads 14:00 and never 13:60.
  const hh = (h: number) => {
    const m = Math.round(h * 60);
    return `${String(Math.floor(m / 60) % 24).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
  };
  return `${a.windows.map((w) => `${hh(w.from)}-${hh(w.to)}`).join(", ")} (cycle 0 at ${hh(sc.settings.playerStats.startTimeOfDay)})`;
}

/** The settings that differ from the site's defaults, for the "setup" block. */
function describeSetup(sc: Scenario, extra: Record<string, unknown>): Record<string, unknown> {
  const stats: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(sc.settings.playerStats)) {
    if (k === "startTimeOfDay") continue;
    const d = (DEFAULT_PLAYER_STATS as unknown as Record<string, unknown>)[k];
    if (JSON.stringify(v) !== JSON.stringify(d) && !(d === undefined && (v === undefined || JSON.stringify(v) === "{}" || JSON.stringify(v) === "[]"))) stats[k] = v;
  }
  const policies: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(sc.settings.policies)) {
    if (k === "gateInteractions") {
      for (const [g, on] of Object.entries(v as Record<string, boolean>)) if (on !== (DEFAULT_POLICIES.gateInteractions as Record<string, boolean>)[g]) policies[`gate.${g}`] = on;
    } else if (v !== (DEFAULT_POLICIES as unknown as Record<string, unknown>)[k]) policies[k] = v;
  }
  const config: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(sc.settings.config)) {
    if (JSON.stringify(v) !== JSON.stringify((DEFAULT_CONFIG as unknown as Record<string, unknown>)[k])) config[k] = v;
  }
  // Sorted by name, so two scenarios with the same stock describe it the same way whatever order their layouts list the items in.
  const stock = Object.fromEntries(Object.entries(sc.startingInventory).filter(([, n]) => n > 0).sort((a, b) => a[0].localeCompare(b[0])));
  const scripts = [...(sc.script?.source.trim() && sc.script.enabled !== false ? ["controller"] : []), ...sc.plots.filter((p) => p.script?.source.trim() && p.script.enabled !== false).map((p) => `plot ${p.id}`)];
  return {
    plots: sc.plots.length,
    steps: sc.plots.map((p) => p.flow.steps.length),
    ...(scripts.length ? { scripts } : {}),
    profile: sc.settings.profile === "normal" ? "normal" : "ironman",
    online: describeOnline(sc),
    seed: sc.settings.seed,
    stats: Object.keys(stats).length ? { differFromMax: stats } : "max (the site's defaults)",
    stock: !Object.keys(stock).length ? "empty" : Object.values(stock).every((n) => n >= PLENTY) ? `plenty of ${Object.keys(stock).join(", ")}` : stock,
    ...(Object.keys(policies).length ? { policies } : {}),
    ...(Object.keys(config).length ? { config } : {}),
    ...extra,
  };
}

/** A layout argument, where a catalog mutation id ("chorus_fruit", or "catalog:chorus_fruit") stands for the catalog's layout of it ("data layouts"). */
function layoutOrCatalog(ctx: Ctx, arg: string): ReturnType<typeof layoutArg> {
  const m = /^(?:catalog:)?([a-z][a-z0-9_ -]*)$/i.exec(arg.trim());
  if (m && !ctx.exists(ctx.resolve(arg))) {
    const id = m[1].toLowerCase().replace(/[\s-]+/g, "_");
    if (CATALOG_LAYOUTS[id]) return layoutArg(ctx, CATALOG_LAYOUTS[id]);
  }
  return layoutArg(ctx, arg);
}

/** The flows file text for the scenario source: the positional file, or one built from --layout. */
function sourceFile(ctx: Ctx, args: Args, positional: string | undefined): { file: Record<string, unknown>; source: string } {
  const layouts = flagList(args, "layout");
  if (positional !== undefined && layouts.length) throw usage("Give either a flows file (or one layout) or --layout options, not both.");
  if (positional === undefined && !layouts.length) throw usage("Give a flows file or a layout.", `A flows file is what the Simulator's Flows > Save flows writes ("docs flows" has the format); a layout is a code, a link or a layout JSON file ("help layout").`);

  // A flows file: an existing file (or stdin) holding JSON with "plots".
  if (positional !== undefined && (positional === "-" || (!/^https?:\/\//i.test(positional) && ctx.exists(ctx.resolve(positional))))) {
    const text = readInput(ctx, positional, "flows file").trim();
    if (text.startsWith("{")) {
      let raw: unknown;
      try {
        raw = JSON.parse(text);
      } catch (e) {
        throw new CliError(`The file ${positional} is not valid JSON.`, { hint: e instanceof Error ? e.message : undefined });
      }
      if (isRecord(raw)) {
        // A leaderboard detail response carries the flows under "payload".
        const file = isRecord(raw.payload) && Array.isArray(raw.payload.plots) ? (raw.payload as Record<string, unknown>) : raw;
        if (Array.isArray(file.plots)) {
          const name = positional === "-" ? "stdin" : positional;
          if (flag(args, "plots") === undefined) return { file: { ...file }, source: name };
          // --plots N with a one-plot file: the same flow (and its script) on N plots. A file that
          // already has N plots runs as it is, so a layout and a 3-plot file compare under --plots 3.
          const n = intFlag(args, "plots", 1, 1, 3);
          if (file.plots.length === n && n > 1) return { file: { ...file }, source: name };
          if (file.plots.length !== 1 || !isRecord(file.plots[0])) {
            throw usage(`--plots ${n} copies a one-plot flows file onto ${n} plots; ${name} has ${file.plots.length} plots already.`, `Leave --plots out to run the file as it is, or give --plots ${file.plots.length}. To compare a layout with this file, use --plots ${file.plots.length}: the layout is copied onto ${file.plots.length} plots and the file runs as it is.`);
          }
          const one = file.plots[0];
          return { file: { ...file, plots: Array.from({ length: n }, (_, i) => ({ ...structuredClone(one), id: i + 1 })) }, source: `${name} on ${n} plot${n === 1 ? "" : "s"}` };
        }
      }
    }
  }

  // A path that looks like a file but is not there: say so, instead of trying to read it as a layout code.
  if (positional !== undefined && /\.(json|txt)$/i.test(positional) && !/^https?:\/\//i.test(positional) && !ctx.exists(ctx.resolve(positional))) {
    throw new CliError(`The file ${positional} does not exist.`, { hint: `Looked at ${ctx.resolve(positional)}. Give a flows file, a layout JSON file, a layout code or a link.` });
  }

  // Otherwise layouts: the positional one, or one --layout per plot.
  const given = positional !== undefined ? [positional] : layouts;
  if (given.length > 3) throw usage("At most 3 plots, so at most 3 --layout.");
  // --layout may also name one plot of a flows file (FILE.flows.json:2, or a one-plot file): that
  // plot comes over whole, with its steps, exits, policies and script. Settings are not carried.
  const fromFlows = (arg: string): ScenarioPlot | null => {
    const m = /^(.*\.json)(?::(\d))?$/i.exec(arg.trim());
    if (!m || !ctx.exists(ctx.resolve(m[1]))) return null;
    let raw: unknown;
    try {
      raw = JSON.parse(ctx.readText(ctx.resolve(m[1])));
    } catch {
      return null;
    }
    const file = isRecord(raw) && isRecord(raw.payload) && Array.isArray(raw.payload.plots) ? raw.payload : raw;
    if (!isRecord(file) || !Array.isArray(file.plots)) return null;
    const plots = file.plots as ScenarioPlot[];
    if (m[2] === undefined && plots.length !== 1) throw usage(`--layout ${arg}: the file has ${plots.length} plots; say which one, e.g. ${m[1]}:1.`);
    const plot = m[2] === undefined ? plots[0] : plots.find((p) => String(p.id) === m[2]);
    if (!plot) throw usage(`--layout ${arg}: the file has no plot ${m[2]} (it has ${plots.map((p) => p.id).join(", ")}).`);
    const taken = structuredClone(plot);
    // The source file's own default actions (a full file keeps them in its settings) come along as
    // the plot's policies, so the plot behaves as it did there. The plot's own values still win.
    const filePolicies = file.version === 2 && isRecord(file.settings) && isRecord(file.settings.policies) ? (file.settings.policies as Record<string, unknown>) : {};
    const carried: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(filePolicies)) {
      if (k === "gateInteractions" && isRecord(v)) {
        const gates = Object.fromEntries(Object.entries(v).filter(([g, on]) => on !== (DEFAULT_POLICIES.gateInteractions as unknown as Record<string, unknown>)[g]));
        if (Object.keys(gates).length) carried.gateInteractions = gates;
      } else if (v !== (DEFAULT_POLICIES as unknown as Record<string, unknown>)[k]) carried[k] = v;
    }
    if (Object.keys(carried).length) {
      const own = (taken.policies ?? {}) as Record<string, unknown>;
      const gates = { ...((carried.gateInteractions as Record<string, unknown> | undefined) ?? {}), ...((own.gateInteractions as Record<string, unknown> | undefined) ?? {}) };
      taken.policies = { ...carried, ...own, ...(Object.keys(gates).length ? { gateInteractions: gates } : {}) } as ScenarioPlot["policies"];
    }
    return taken;
  };
  if (positional === undefined && layouts.length) {
    const taken = layouts.map(fromFlows);
    if (taken.some(Boolean)) {
      if (flag(args, "plots") !== undefined) throw usage("--plots only applies with a single layout.");
      const plots: ScenarioPlot[] = layouts.map((l, i) => {
        const plot = taken[i];
        return plot ? { ...plot, id: i + 1 } : { id: i + 1, flow: staticFlow(encodeLayout(layoutOrCatalog(ctx, l)), `Plot ${i + 1} layout`) };
      });
      return { file: { kind: FLOWS_FILE_KIND, version: 1, plots }, source: `${layouts.length} plots put together (${taken.filter(Boolean).length} from flows files, each with its file's default actions; stats, schedule and stock are not carried)` };
    }
  }
  const codes = given.map((l) => encodeLayout(layoutOrCatalog(ctx, l)));
  const copies = given.length === 1 ? intFlag(args, "plots", 1, 1, 3) : given.length;
  if (given.length > 1 && flag(args, "plots") !== undefined) throw usage("--plots only applies with a single layout.");
  const plots: ScenarioPlot[] = Array.from({ length: copies }, (_, i) => ({ id: i + 1, flow: staticFlow(codes[given.length === 1 ? 0 : i], `Plot ${i + 1} layout`) }));
  return { file: { kind: FLOWS_FILE_KIND, version: 1, plots }, source: `${given.length === 1 ? "one layout" : `${given.length} layouts`} on ${copies} plot${copies === 1 ? "" : "s"}` };
}

/**
 * The scenario a command simulates. `positional` is the flows file argument, if the command takes
 * one. Throws a CliError listing every problem when the scenario has errors.
 */
export function scenarioFromArgs(ctx: Ctx, args: Args, positional: string | undefined, opts: { allowErrors?: boolean } = {}): Setup & { issues: ScenarioIssue[] } {
  const { file, source } = sourceFile(ctx, args, positional);

  // The page imports optional sections only from a tagged v2 file; an untagged object (a saved
  // scenario) gives its plots only. Drop what the page would ignore before layering options on.
  const tagged = file.kind === FLOWS_FILE_KIND && file.version === 2;
  if (!tagged) {
    delete file.settings;
    delete file.startingInventory;
  }
  const settings: Record<string, unknown> = isRecord(file.settings) ? { ...file.settings } : {};

  const rules = flag(args, "rules");
  const tier = flag(args, "tier") === undefined ? undefined : choiceFlag<TierId>(args, "tier", TIERS, "max");
  if (rules !== undefined) {
    if (!(rules in RULE_OF)) throw usage(`--rules must be one of: ${Object.keys(RULE_OF).join(", ")}.`);
    for (const blocked of ["profile", "online", "online-at", "stats", "stat", "stock", "config", "start-hour"]) {
      if (blocked in args.flags) throw usage(`--${blocked} cannot be combined with --rules: the leaderboard fixes it.`, "Under --rules only --every, --seed, --tier and --policy apply.");
    }
  }

  // Stats: the file's, then a tier, then a stats file, then single stats.
  let statsLeftAtMax: string[] = [];
  const statKeys = [...Object.keys(DEFAULT_PLAYER_STATS), "cropFortune", "tools"];
  let stats: Record<string, unknown> = isRecord(settings.playerStats) ? { ...settings.playerStats } : {};
  if (tier && rules === undefined) stats = { ...stats, ...tierStats(tier) };
  const statsFile = flag(args, "stats");
  if (statsFile !== undefined) {
    const fromFile = statsFromFile(ctx, statsFile);
    for (const [k, v] of Object.entries(fromFile)) if (statKeys.includes(k)) stats[k] = v;
    // A file that only lists the player's items (for --stock owned) is fine: the stats stay at the maximum.
    const itemsOnly = isRecord(fromFile.items) || ((): boolean => {
      try {
        const whole = JSON.parse(readInput(ctx, statsFile, "stats file")) as unknown;
        return isRecord(whole) && isRecord(whole.items);
      } catch {
        return false;
      }
    })();
    if (!Object.keys(fromFile).some((k) => statKeys.includes(k)) && !itemsOnly) {
      throw new CliError(`The stats file ${statsFile} has no player stat fields.`, { hint: `"docs stats" lists them. A file may also hold only the player's items for --stock owned: { "items": { "duskbloom": 300, "shadevine": 120 } }.` });
    }
    // A hand-written file with only some stats: the rest stay at the maximum, which is easy to miss.
    const given = new Set([...Object.keys(fromFile), ...pairs(flagList(args, "stat"), "stat").map(([k]) => k)]);
    statsLeftAtMax = Object.entries(DEFAULT_PLAYER_STATS)
      .filter(([k, d]) => k !== "startTimeOfDay" && d !== 0 && !given.has(k) && !(tier && k in tierStats(tier)))
      .map(([k]) => k);
  }
  for (const [k, v] of pairs(flagList(args, "stat"), "stat")) {
    const key = knownKey(k, statKeys.filter((s) => s !== "cropFortune" && s !== "tools"), "stat", "docs stats");
    stats[key] = key === "armorSet" ? v : parseScalar(v);
  }
  const startHour = flag(args, "start-hour");
  if (startHour !== undefined) {
    const h = Number(startHour);
    if (!Number.isFinite(h) || h < 0 || h > 24) throw usage("--start-hour must be from 0 to 24.");
    stats.startTimeOfDay = h;
  }
  if (Object.keys(stats).length) settings.playerStats = stats;

  // Online schedule.
  const every = flag(args, "every");
  const online = flag(args, "online");
  const everyHours = flag(args, "every-hours");
  const onlineAt = flag(args, "online-at");
  if ([every, online, everyHours, onlineAt].filter((v) => v !== undefined).length > 1) throw usage("Give one of --every, --every-hours and --online.", "--online-at counts as one of them too.");
  const visitHours = onlineAt === undefined ? null : onlineAt.split(",").map((s) => s.trim()).filter(Boolean).map((s) => Number(s));
  if (visitHours && (!visitHours.length || visitHours.some((h) => !Number.isFinite(h) || h < 0 || h > 24))) throw usage(`--online-at needs times of day from 0 to 24, e.g. 7,18,23 (got "${onlineAt}").`);
  const hours = everyHours === undefined ? null : Number(everyHours);
  if (hours !== null && !(Number.isFinite(hours) && hours > 0 && hours <= 1000)) throw usage(`--every-hours must be a number of hours above 0 (got "${everyHours}").`);
  if (every !== undefined) settings.activity = { kind: "everyN", n: intFlag(args, "every", 1, 1, 1000), offset: 0 };
  if (online !== undefined) settings.activity = { kind: "windows", windows: parseWindows(online) };

  if (flag(args, "seed") !== undefined) settings.seed = intFlag(args, "seed", 12345, 0, 4294967295);

  // Policies.
  const policyPairs = pairs(flagList(args, "policy"), "policy");
  if (policyPairs.length) {
    const policies: Record<string, unknown> = isRecord(settings.policies) ? { ...settings.policies } : {};
    const gates: Record<string, unknown> = isRecord(policies.gateInteractions) ? { ...policies.gateInteractions } : {};
    const scalarKeys = Object.keys(DEFAULT_POLICIES).filter((k) => k !== "gateInteractions");
    const gateKeys = Object.keys(DEFAULT_POLICIES.gateInteractions);
    for (const [k, v] of policyPairs) {
      if (/^gate\./i.test(k)) gates[knownKey(k.slice(5), gateKeys, "policy", "docs policies")] = parseScalar(v);
      else policies[knownKey(k, scalarKeys, "policy", "docs policies")] = parseScalar(v);
    }
    if (Object.keys(gates).length) policies.gateInteractions = gates;
    settings.policies = policies;
  }

  // Advanced settings.
  const configPairs = pairs(flagList(args, "config"), "config");
  if (configPairs.length) {
    const config: Record<string, unknown> = isRecord(settings.config) ? { ...settings.config } : {};
    const keys = CONFIG_META.map((m) => m.key as string);
    for (const [k, v] of configPairs) config[knownKey(k, keys, "config", "docs config")] = parseScalar(v);
    settings.config = config;
  }

  if (Object.keys(settings).length) {
    file.settings = settings;
    file.kind = FLOWS_FILE_KIND;
    file.version = 2;
  }

  const base: Scenario = { plots: [], startingInventory: {}, settings: defaultSettings() };
  let sc: Scenario;
  try {
    sc = withoutEditorUi(importFlows(base, JSON.stringify(file)));
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    const exitsHint = /needs an id, a layout and an exits list/.test(message) ? `Every step needs all three, and a step that never leaves still needs "exits": []. ` : "";
    throw new CliError(`Could not read the flows from ${source}: ${message}`, { hint: `${exitsHint}"docs flows" describes the file format.` });
  }

  // Starting inventory.
  const stockArgs = flagList(args, "stock");
  if (stockArgs.length) {
    let inventory: Record<string, number> = { ...sc.startingInventory };
    for (const entry of stockArgs.flatMap((s) => s.split(",").map((p) => p.trim()).filter(Boolean))) {
      if (entry.toLowerCase() === "none") inventory = {};
      else if (entry.toLowerCase() === "owned") {
        if (statsFile === undefined) throw usage(`--stock owned needs --stats FILE (the output of "stats import").`);
        const owned = ownedItems(ctx, statsFile);
        for (const [item, n] of Object.entries(owned)) inventory[item] = n;
      }
      else if (/^\d+$/.test(entry) || entry.toLowerCase() === "plenty") {
        const n = entry.toLowerCase() === "plenty" ? PLENTY : Number(entry);
        for (const item of Object.keys(placedItemsOf(sc))) inventory[item] = n;
        // Items a script names as a quoted id ("blastberry") are ones it may place itself; the layouts do not show them.
        for (const item of scriptItems(sc)) if (!(item in inventory)) inventory[item] = n;
      } else {
        const [k, v] = pairs([entry], "stock")[0];
        const n = Number(v);
        if (!Number.isFinite(n) || n < 0) throw usage(`--stock: "${entry}" needs a non-negative amount.`);
        inventory[itemId(k)] = n;
      }
    }
    sc = { ...sc, startingInventory: Object.fromEntries(Object.entries(inventory).filter(([, n]) => n > 0)) };
  }

  const profile = choiceFlag(args, "profile", ["ironman", "normal"] as const, "ironman");
  const extra: Record<string, unknown> = {};
  // --every-hours: needs the scenario's cycle length, known only now that the layouts are read.
  if (hours !== null) {
    const perCycle = startingCycleHours(sc);
    if (perCycle !== null) {
      const n = Math.max(1, Math.round(hours / perCycle));
      sc = { ...sc, settings: { ...sc.settings, activity: { kind: "everyN", n, offset: 0 } } };
      extra.everyHours = `asked for every ${hours} h; a cycle is ${dp(perCycle, 2)} h at the start, so every ${n} cycle${n === 1 ? "" : "s"} (${dp(n * perCycle, 1)} h)`;
      // Well off the hours asked for: the real answer lies between two frequencies.
      const other = n * perCycle < hours ? n + 1 : n - 1;
      if (other >= 1 && Math.abs(hours / perCycle - n) >= 0.15) {
        const [a, b] = [Math.min(n, other), Math.max(n, other)];
        extra.everyHours += `. ${hours} h lies between every ${a} (${dp(a * perCycle, 1)} h) and every ${b} (${dp(b * perCycle, 1)} h), and a result can change a lot from one to the next (Glasscorn earns ten times less at every 4 than at every 5): "sweep" and "compare" with --every-hours measure both, a single "run" only the nearer one`;
      }
    }
  }
  const hhmm = (h: number) => {
    const m = Math.round(h * 60);
    return `${String(Math.floor(m / 60) % 24).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
  };
  // --online-at: one login per visit. The player acts on the plot as the last cycle before the
  // visit left it, so each visit is a window one cycle long that ends at the visit.
  if (visitHours) {
    const perCycle = startingCycleHours(sc);
    if (perCycle !== null) {
      const windows = visitHours.map((h) => ({ from: (((h - perCycle) % 24) + 24) % 24, to: h % 24 }));
      sc = { ...sc, settings: { ...sc.settings, activity: { kind: "windows", windows } } };
      extra.onlineAt = `looks in at ${visitHours.map(hhmm).join(", ")}: each visit is the login of the last cycle that ended before it (a cycle is ${dp(perCycle, 2)} h at the start). ${visitHours.length} logins a day; "effort.logins" in "run" shows the count the run really had, which drifts a little when the cycle length changes with what is planted.`;
    }
  }
  // --online with a range shorter than a cycle: some days no cycle ends inside it.
  if (online !== undefined && sc.settings.activity.kind === "windows") {
    const perCycle = startingCycleHours(sc);
    const short = perCycle === null ? [] : sc.settings.activity.windows.filter((w) => (((w.to - w.from) % 24) + 24) % 24 < perCycle - 1e-6 && w.from !== w.to);
    if (perCycle !== null && short.length) {
      extra.onlineNote = `The player acts at every cycle that ends inside a range, and a cycle is ${dp(perCycle, 2)} h here. ${short.map((w) => `${hhmm(w.from)}-${hhmm(w.to)}`).join(", ")} ${short.length === 1 ? "is" : "are"} shorter than that, so on some days no cycle ends inside and that login does not happen: the run has fewer logins than ranges ("effort.logins" in "run", "hoursBetweenLogins" in "sweep" and "compare"). For a player who looks in at set times use --online-at ${[...new Set(sc.settings.activity.windows.map((w) => w.from))].join(",")} instead.`;
    }
  }
  if (rules !== undefined) {
    const kind = RULE_OF[rules];
    const n = sc.settings.activity.kind === "everyN" ? sc.settings.activity.n : 1;
    sc = applyRules(sc, kind, n, sc.settings.seed, tier ?? "max");
    extra.rules = `leaderboard ${rules} rules, ${tier ?? "max"} tier`;
  } else if (profile === "normal") {
    sc = { ...sc, settings: { ...sc.settings, profile: "normal" } };
  }
  if (args.flags["start-from-stock"] === true) {
    if (rules !== undefined) throw usage("--start-from-stock cannot be combined with --rules: the leaderboard's rules already decide how the starting layouts are paid for.");
    if (profile === "normal") throw usage("--start-from-stock is for ironman: on the normal profile the starting layouts are bought (\"money.buildCostOnce\").");
    sc = { ...sc, settings: { ...sc.settings, config: { ...sc.settings.config, setupFromStock: true } } };
    extra.startingLayouts = "paid from the starting stock (--start-from-stock): a cell whose item the stock does not hold starts empty";
  }

  let issues: ScenarioIssue[];
  try {
    issues = engine.validate(sc);
  } catch (e) {
    issues = [{ level: "error", path: "Scenario", message: e instanceof Error ? e.message : String(e) }];
  }
  const errors = issues.filter((i) => i.level === "error").map((i) => `${i.path}: ${i.message}`);
  if (errors.length && !opts.allowErrors) {
    throw new CliError(`The flows have ${errors.length === 1 ? "an error" : `${errors.length} errors`}: ${errors[0]}${errors.length > 1 ? ` (and ${errors.length - 1} more)` : ""}`, { hint: `"check" lists every problem.`, extra: { errors } });
  }
  if (statsLeftAtMax.length) {
    const d = DEFAULT_PLAYER_STATS as unknown as Record<string, unknown>;
    extra.statsNotInTheFile = `${statsLeftAtMax.map((k) => `${k} ${String(d[k])}`).join(", ")}: not in the stats file, so left at the maximum. If the player does not have them, set them (--stat KEY=VALUE, or add them to the file); "docs stats" says what each changes.`;
  }
  const describe = describeSetup(sc, extra);
  // --stock plenty (or N) on layouts that place no paid item: nothing to stock, which is not "nothing in stock".
  if (describe.stock === "empty" && stockArgs.some((s) => s.split(",").some((p) => /^(\d+|plenty)$/i.test(p.trim())))) {
    describe.stock = "nothing to stock: these layouts place only base crops, which are free";
  }
  return { scenario: sc, describe, warnings: warningsOf(sc, issues), source, issues };
}

/**
 * The scenario check's warnings as sentences, without one that is known to be harmless: "X needs Y
 * next to it to spawn, but this step's layout doesn't have any ... this condition may never be met"
 * on an exit that waits for X to be harvested or fully grown, when the step's own layout places X
 * and another step of the plot has X as a target. The X that spawned in that other step stay on the
 * cells where this step places X (they are kept as its inputs) and are what the exit counts, which
 * is how the ranked Jellybean flows work. The check itself is the site's and is left as it is.
 */
export function warningsOf(sc: Scenario, issues: readonly ScenarioIssue[]): string[] {
  const harmless = (i: ScenarioIssue): boolean => {
    if (!/this condition may never be met\.$/.test(i.message) || !/(harvested|fully grown)"$/.test(i.path)) return false;
    const where = /^Plot (\d+) › Step (\d+)/.exec(i.path);
    const mutation = data.mutationIds.find((id) => i.message.startsWith(`${data.mutations[id].name} needs `));
    const plot = where ? sc.plots.find((p) => p.id === Number(where[1])) : undefined;
    const step = plot?.flow.steps[Number(where?.[2]) - 1];
    if (!plot || !step || !mutation) return false;
    const places = resolveLayout(step.layout, data).resolved.plants.some((p) => p.kindId === mutation);
    const grownElsewhere = plot.flow.steps.some((s) => s !== step && resolveLayout(s.layout, data).resolved.slots.some((slot) => slot.mutationId === mutation));
    return places && grownElsewhere;
  };
  return issues.filter((i) => i.level === "warning" && !harmless(i)).map((i) => `${i.path}: ${i.message}`);
}

/** The scenario as a flows file carrying every setting (what "flows export" and --save write). */
export function fullFlowsFile(sc: Scenario): unknown {
  return exportFlows(sc, { startingInventory: true, playerSettings: true, onlineSchedule: true, actionDefaults: true, advancedSettings: true, seed: true });
}

export const STAT_KEYS = Object.keys(DEFAULT_PLAYER_STATS) as (keyof PlayerStats)[];
