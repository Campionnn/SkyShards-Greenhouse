/**
 * Debugging commands: why does a flow or script misbehave? The command-line versions of the
 * Simulator page's Events tab ("events"), Step by: Detail ("trace") and the cell card with the
 * Sanity Check toggle ("inspect"). The engine is deterministic, so a later command revisits
 * exactly the cycle an earlier one reported.
 */
import { describeEvent } from "../../components/simulator/format";
import { describeStop } from "../../components/simulator/page/stopText";
import { closestBlocked, describeBlocker } from "../../components/simulator/sanityFormat";
import { scriptLabel } from "../../components/simulator/script/scriptEdit";
import {
  decayStatus,
  HALT_WATER,
  inspectScriptVariables,
  isDry,
  isFreePlacedItem,
  MAX_WATER,
  sanityCheck,
  STOP_KINDS,
  THUNDERLING_MAX_CHARGE,
  type PlantState,
  type PlotState,
  type SimulationState,
  type StopKind,
  type TickEventKind,
  type TimedEvent,
} from "../../simulator";
import { isActive } from "../../simulator/growth/activity";
import { isFullyGrown, isMaturedGlasscorn } from "../../simulator/sim/plants";
import { scanCycle, type StopFilter } from "../../simulator/worker/stopFilter";
import { effectiveEffects, effectsGivenBy, sortEffects } from "../../utilities/effectSimulation";
import { cellOf, CliError, data, dp, flag, flagList, flagOn, intFlag, itemId, kindId, nearest, sig, sigMap, usage, type Args, type Command, type Ctx } from "../core";
import { engine, scenarioFromArgs, type Setup } from "../scenario";

// ---- Shared ----------------------------------------------------------------------------------------

/** Every event kind (the Record makes the typecheck fail when the engine adds one). */
const EVENT_KIND_SET: Record<TickEventKind, true> = {
  advanced: true, fullyGrown: true, growthBlocked: true, growthSkipped: true, reset: true, exploded: true, rootSpread: true, converted: true,
  decayed: true, decayExtended: true, driedOut: true, harvested: true, spawned: true, placed: true, removed: true, groundFixed: true,
  destroyed: true, teleported: true, debt: true, borrowed: true, bought: true, stepChanged: true, playerSession: true,
};
const EVENT_KINDS = Object.keys(EVENT_KIND_SET) as TickEventKind[];

/**
 * Per-plant growth chatter the page's event log hides (`NOISY` in src/hooks/useSimulation.ts, a
 * React module, so copied here; debug.test.ts pins the list).
 */
export const NOISY_KINDS: readonly TickEventKind[] = ["advanced", "playerSession", "fullyGrown", "growthBlocked", "growthSkipped"];

const MAX_CYCLE = 200_000;
const SLICE = 100;

const sizeOf = (kind: string): number => data.crops[kind]?.size ?? data.mutations[kind]?.size ?? 1;

function oneScenario(ctx: Ctx, args: Args, command: string): Setup {
  if (args._.length > 1) throw usage(`"${command}" takes one flows file or layout.`, `Got ${args._.length}: ${args._.join(" ")}.`);
  return scenarioFromArgs(ctx, args, args._[0]);
}

function startState(setup: Setup): SimulationState {
  try {
    return engine.initState(setup.scenario).state;
  } catch (e) {
    throw new CliError(`The flows could not be built: ${e instanceof Error ? e.message : String(e)}`, { hint: `"check" lists every problem.` });
  }
}

const scriptError = (s: SimulationState) => (s.scripts?.halt?.kind === "error" ? s.scripts.halt : null);

/** The state before cycle `to` runs (after `to` whole cycles). Script pauses are run through. */
function advance(base: SimulationState, to: number): SimulationState {
  let s = base;
  while (s.cycle < to) {
    const r = engine.run(s, Math.min(SLICE, to - s.cycle), { retainEvents: "none", ignorePauses: true });
    s = r.state;
    const halt = scriptError(s);
    if (halt && s.cycle < to) {
      throw new CliError(`A script error stopped the simulation in cycle ${halt.cycle}, before cycle ${to}: ${halt.message}`, {
        hint: `Nothing runs after a script error. Look at cycle ${halt.cycle} with "trace --cycle ${halt.cycle}", or the state after it with "inspect --cycle ${s.cycle} --vars".`,
      });
    }
    if (r.cyclesRun === 0) break;
  }
  return s;
}

function plotOption(args: Args, setup: Setup): number | null {
  const raw = flag(args, "plot");
  if (raw === undefined) return null;
  const ids = setup.scenario.plots.map((p) => p.id);
  const n = Number(raw);
  if (!Number.isInteger(n) || !ids.includes(n)) throw usage(`--plot ${raw}: the scenario has no plot ${raw}.`, `Its plots: ${ids.join(", ")}.`);
  return n;
}

function cycleOption(args: Args): number {
  if (flag(args, "cycle") === undefined) throw usage("--cycle N is required.", "Give the cycle to look at, e.g. --cycle 14 (cycle numbers are the ones \"events\" prints; 0 is the first cycle).");
  return intFlag(args, "cycle", 0, 0, MAX_CYCLE);
}

/** Is the cycle that starts at `s` an online one? (Exact for "every N" schedules; for hour windows, assumes the last cycle's length.) */
function onlineAt(s: SimulationState): boolean {
  const st = s.scenario.settings;
  if (st.playerActions === false) return false;
  return isActive(st.activity, s.cycle, s.elapsedSeconds + s.lastCycleSeconds, st.playerStats.startTimeOfDay);
}

const cellText = (r: number, c: number) => `[${r}, ${c}]`;

/** Does the event happen on (or, for a larger plant, cover) the cell? */
function eventAtCell(e: TimedEvent, row: number, col: number): boolean {
  const covers = (r: number, c: number, kind: string | undefined) => {
    const s = kind ? sizeOf(kind) : 1;
    return row >= r && row < r + s && col >= c && col < c + s;
  };
  const kind = "kindId" in e ? e.kindId : "mutationId" in e ? e.mutationId : undefined;
  if ("row" in e && covers(e.row, e.col, kind)) return true;
  if ("fromRow" in e && covers(e.fromRow, e.fromCol, kind)) return true;
  return false;
}

/** Plant kinds and items an event names. */
function eventItems(e: TimedEvent): string[] {
  const out: string[] = [];
  if ("kindId" in e) out.push(e.kindId);
  if ("mutationId" in e) out.push(e.mutationId);
  if ("item" in e) out.push(e.item);
  if (e.kind === "converted") out.push(e.from, e.to);
  if (e.kind === "spawned" && e.slotTarget) out.push(e.slotTarget);
  if ("drops" in e && e.drops) out.push(...Object.keys(e.drops));
  return out;
}

const compactEvent = (e: TimedEvent) => ({ plot: e.plotId, kind: e.kind, text: describeEvent(e), ...("row" in e ? { cell: [e.row, e.col] } : {}) });

/** What each cause of a "destroyed" event means (the engine's own cause words, sim/placement.ts, player.ts, destruction.ts, explosion.ts). */
export const DESTROYED_CAUSES: Record<string, string> = {
  "step change": "the plot changed step and the plant stood on a cell where the new step's layout puts a plant (a growing spawn there is lost; a fully grown one is harvested instead)",
  "blocking target": "a spawn of another kind stood on a target cell of the current step, often a leftover of the step before, and the player cleared it (policy switch clearTargetBlockers)",
  "blocking layout": "a spawn stood on a cell where the layout places a plant, and the player cleared it to re-place the plant",
  cleared: "the player cleared it while tidying the layout",
  "blastberry explosion": "it stood next to a Blastberry that exploded",
  "chorus teleport": "a Chorus Fruit that had no empty cell to jump to landed on it (\"chorus collision\" when two Chorus Fruit meet; \"(overflow)\" when the plot had run out of empty cells)",
  "devourer root": "a Devourer root took its cell",
  "broken by script": "a script broke it (p.break, plot.breakAt) when it could neither be harvested nor picked back up; \"destroyed by script\" is p.destroy()",
};

// ---- events ----------------------------------------------------------------------------------------

function parseKinds(raw: string | undefined): TickEventKind[] | null {
  if (raw === undefined) return null;
  const out: TickEventKind[] = [];
  for (const part of raw.split(",").map((s) => s.trim()).filter(Boolean)) {
    const hit = EVENT_KINDS.find((k) => k.toLowerCase() === part.toLowerCase());
    if (!hit) {
      const near = nearest(part, EVENT_KINDS);
      throw usage(`--kind: unknown event kind "${part}".`, `${near ? `Did you mean ${near}? ` : ""}Kinds: ${EVENT_KINDS.join(", ")}.`);
    }
    if (!out.includes(hit)) out.push(hit);
  }
  if (!out.length) throw usage("--kind needs at least one event kind.");
  return out;
}

const events: Command = {
  name: "events",
  summary: "What happened, cycle by cycle, in the Simulator's own sentences: filter by plot, kind, cell, item or text, or find the first time something happens.",
  usage: [
    "events <flows|layout>                                  (the last 20 of 200 cycles)",
    "events <flows|layout> --from 10 --to 30 --plot 2",
    "events <flows|layout> --first --kind destroyed,driedOut",
    "events <flows|layout> --cycles 500 --item blastberry --text bought",
  ],
  options: [
    { flag: "--from C", help: "First cycle to look at (inclusive). Default: 20 cycles before the end; 0 with --first." },
    { flag: "--to C", help: "Last cycle to look at (inclusive). Default: the last cycle of --cycles." },
    { flag: "--cycles N", help: "How far to simulate when --to is not given (default 200, so the last cycle is 199)." },
    { flag: "--plot N", help: "Only events on this plot." },
    { flag: "--kind LIST", help: `Only these event kinds, comma-separated. Kinds: ${EVENT_KINDS.join(", ")}.` },
    { flag: "--cell R,C", help: "Only events at this cell (or of a larger plant covering it), as [row, col] with row 0 at the top." },
    { flag: "--item ID", help: "Only events naming this plant kind or item (what spawned, was harvested, dropped, placed, bought...)." },
    { flag: "--text WORD", help: "Only events whose sentence contains WORD (any case)." },
    { flag: "--all", help: "Also show the per-plant growth chatter the page hides (advanced, fullyGrown, growthBlocked, growthSkipped, playerSession)." },
    { flag: "--first", help: "Stop at the first cycle with a matching event and print only that cycle's matches. Cycle 0 builds the plots, so name the plant with --item to skip set-up events of other plants." },
    { flag: "--count", help: "Count instead of listing: every matching event of the whole range, by kind, plant and cause (\"matchedByKindAndPlant\"), with no event text. For totals over a long run, e.g. --from 0 --cycles 2000 --kind destroyed --count." },
    { flag: "--limit N", help: "Most events to print (default 60)." },
  ],
  groups: ["scenario"],
  notes: [
    "Cycle C is the (C+1)-th greenhouse tick; \"online\" says whether the player was online in it (only then do harvests, watering, re-placing and step changes happen). \"trace --cycle C\" shows that cycle action by action; \"inspect --cycle C\" shows the plots just before it, \"inspect --cycle C+1\" just after it.",
    "\"matchedByKindAndPlant\" counts the matching events by kind and plant or item, most first, e.g. \"destroyed magic_jellybean by step change\": 12. Without --count the search stops once it has four times --limit matches (\"matched\" then says \"more than\"), so use --count for totals over a long range. Events of one cycle and plot that read the same apart from their cell are printed once, with \"times\" and \"cells\".",
    `A destroyed plant is lost without drops, and its cause is named: ${Object.entries(DESTROYED_CAUSES).map(([k, v]) => `"${k}" = ${v}`).join("; ")}. "(re-mutated)" after a cause is the stage-1 plant Mutation Serendipity put back after a harvest, broken for the same reason.`,
    "Filters combine (an event must pass all of them). \"countsByKind\" counts every event in the cycles looked at, ignoring the filters, so you see what else happened.",
    "Growth chatter is hidden unless --all, or unless --kind names one of those kinds.",
  ],
  run(ctx, args) {
    const setup = oneScenario(ctx, args, "events");
    const first = flagOn(args, "first");
    const cycles = intFlag(args, "cycles", 200, 1, MAX_CYCLE);
    const to = flag(args, "to") !== undefined ? intFlag(args, "to", 0, 0, MAX_CYCLE) : cycles - 1;
    // Both given: fine when they agree (the last cycle of --cycles N is N - 1).
    if (flag(args, "to") !== undefined && flag(args, "cycles") !== undefined && to > cycles - 1) throw usage(`--to ${to} is past the last cycle of --cycles ${cycles} (cycle ${cycles - 1}).`, "Give one of them, or a --to inside --cycles.");
    const from = intFlag(args, "from", first ? 0 : Math.max(0, to - 19), 0, MAX_CYCLE);
    if (from > to) throw usage(`--from ${from} is after the last cycle ${to}.`, "Raise --to or --cycles, or lower --from.");
    const countOnly = flagOn(args, "count");
    if (countOnly && first) throw usage("Give --first or --count, not both.");
    const limit = countOnly ? 0 : intFlag(args, "limit", 60, 1, 10_000);
    const plot = plotOption(args, setup);
    const kinds = parseKinds(flag(args, "kind"));
    const cell = flag(args, "cell") !== undefined ? cellOf(flag(args, "cell")!) : null;
    const item = flag(args, "item") !== undefined ? itemId(flag(args, "item")!) : null;
    const text = flag(args, "text")?.toLowerCase() ?? null;
    const all = flagOn(args, "all");

    const keep = (e: TimedEvent): boolean => {
      if (plot !== null && e.plotId !== plot) return false;
      if (kinds ? !kinds.includes(e.kind) : !all && NOISY_KINDS.includes(e.kind)) return false;
      if (cell && !eventAtCell(e, cell[0], cell[1])) return false;
      if (item && !eventItems(e).includes(item)) return false;
      if (text && !describeEvent(e).toLowerCase().includes(text)) return false;
      return true;
    };

    let s = advance(startState(setup), from);
    const matched: TimedEvent[] = [];
    const online = new Map<number, boolean>();
    const counts: Partial<Record<TickEventKind, number>> = {};
    const stopAt = countOnly ? Infinity : Math.max(limit * 4, limit + 100);
    let lastLooked = from - 1;
    let stoppedEarly = false;
    let firstCycle: number | null = null;
    let stoppedBy: string | null = null;
    while (s.cycle <= to) {
      const start = s.cycle;
      const n = Math.min(first ? 10 : 25, to - start + 1);
      const r = engine.run(s, n, { retainEvents: "all", ignorePauses: true, onCycle: (st) => void online.set(st.cycle - 1, st.lastCycleActive) });
      s = r.state;
      let end = s.cycle - 1;
      const hits = r.events.filter(keep);
      if (first && hits.length) {
        firstCycle = hits[0].cycle;
        end = firstCycle;
      }
      for (const e of r.events) if (e.cycle <= end) counts[e.kind] = (counts[e.kind] ?? 0) + 1;
      for (const e of hits) if (e.cycle <= end) matched.push(e);
      lastLooked = end;
      const halt = scriptError(s);
      if (halt) {
        stoppedBy = `A script error stopped the simulation in cycle ${halt.cycle}: ${halt.message}`;
        break;
      }
      if (firstCycle !== null || r.cyclesRun === 0) break;
      if (!first && matched.length >= stopAt && s.cycle <= to) {
        stoppedEarly = true;
        break;
      }
    }

    const shown = matched.slice(0, limit);
    const byCycle: { cycle: number; online: boolean; events: Record<string, unknown>[] }[] = [];
    // Events of one cycle that read the same apart from the cell (20 crops drying out, a row of
    // harvests) are printed once with a count and their cells.
    const groups = new Map<string, { times: number; cells: number[][]; row: Record<string, unknown> }>();
    for (const e of shown) {
      let g = byCycle[byCycle.length - 1];
      if (!g || g.cycle !== e.cycle) {
        byCycle.push((g = { cycle: e.cycle, online: online.get(e.cycle) ?? false, events: [] }));
        groups.clear();
      }
      const c = compactEvent(e);
      const cell = "cell" in c ? (c.cell as number[]) : null;
      const generic = cell ? c.text.replace(` at (${cell[0]},${cell[1]})`, "") : c.text;
      const key = `${c.plot}|${c.kind}|${generic}`;
      const seen = cell && generic !== c.text ? groups.get(key) : undefined;
      if (seen) {
        seen.times++;
        seen.cells.push(cell!);
        seen.row.text = generic;
        seen.row.times = seen.times;
        delete seen.row.cell;
        seen.row.cells = seen.cells;
        continue;
      }
      const row: Record<string, unknown> = { ...c };
      g.events.push(row);
      if (cell && generic !== c.text) groups.set(key, { times: 1, cells: [cell], row });
    }
    const filters = [plot !== null ? `plot ${plot}` : null, kinds ? `kind ${kinds.join(",")}` : null, cell ? `cell ${cellText(cell[0], cell[1])}` : null, item ? `item ${item}` : null, text ? `text "${text}"` : null].filter(Boolean);
    const out: Record<string, unknown> = {};
    if (first) {
      out.answer = firstCycle !== null
        ? `First matching event in cycle ${firstCycle}.`
        : `No matching event in cycles ${from} to ${lastLooked}.${stoppedBy ? "" : " Simulate further with --cycles or --to."}`;
    }
    out.range = { from, to: lastLooked };
    out.matched = stoppedEarly ? `more than ${matched.length} (stopped looking at cycle ${lastLooked})` : matched.length;
    out.shown = shown.length;
    if (matched.length > 5 || (countOnly && matched.length)) {
      const by: Record<string, number> = {};
      for (const e of matched) {
        const what = "kindId" in e ? e.kindId : "mutationId" in e ? e.mutationId : "item" in e ? e.item : "";
        const key = `${e.kind}${what ? ` ${what}` : ""}${e.kind === "destroyed" ? ` by ${e.by}` : ""}`;
        by[key] = (by[key] ?? 0) + 1;
      }
      const entries = Object.entries(by).sort((a, b) => b[1] - a[1]);
      const most = countOnly ? 40 : 14;
      out.matchedByKindAndPlant = { ...Object.fromEntries(entries.slice(0, most)), ...(entries.length > most ? { [`(+${entries.length - most} more kinds)`]: entries.slice(most).reduce((n, [, c]) => n + c, 0) } : {}) };
      if (countOnly) {
        const plots: Record<string, number> = {};
        for (const e of matched) plots[`plot ${e.plotId}`] = (plots[`plot ${e.plotId}`] ?? 0) + 1;
        if (Object.keys(plots).length > 1) out.matchedByPlot = plots;
        const cyclesHit = [...new Set(matched.map((e) => e.cycle))];
        out.inCycles = { count: cyclesHit.length, first: cyclesHit[0], last: cyclesHit[cyclesHit.length - 1] };
      }
    }
    if (filters.length) out.filters = filters.join("; ");
    if (stoppedBy) out.stoppedBy = stoppedBy;
    if (!countOnly && (matched.length > shown.length || stoppedEarly)) out.more = `${stoppedEarly ? "Many" : matched.length - shown.length} more matching events are not shown. Narrow with --from/--to, --plot, --kind, --cell, --item or --text, or raise --limit.`;
    if (!matched.length && !first) out.more = "No event matched. Remove a filter, widen --from/--to, or add --all for growth chatter.";
    if (!countOnly) out.cycles = byCycle;
    out.countsByKind = sigMap(counts as Record<string, number>, 6);
    out.setup = setup.describe;
    return out;
  },
};

// ---- trace -----------------------------------------------------------------------------------------

function parseStops(raw: string | undefined): StopKind[] {
  if (raw === undefined) return ["sessionPhase", "playerAction", "scriptAction"];
  if (raw.trim().toLowerCase() === "all") return [...STOP_KINDS];
  const out: StopKind[] = [];
  for (const part of raw.split(",").map((s) => s.trim()).filter(Boolean)) {
    const hit = STOP_KINDS.find((k) => k.toLowerCase() === part.toLowerCase());
    if (!hit) {
      const near = nearest(part, STOP_KINDS);
      throw usage(`--stops: unknown stop kind "${part}".`, `${near ? `Did you mean ${near}? ` : ""}Kinds: ${STOP_KINDS.join(", ")}, or all.`);
    }
    if (!out.includes(hit)) out.push(hit);
  }
  if (!out.length) throw usage("--stops needs at least one stop kind.");
  return out;
}

const trace: Command = {
  name: "trace",
  summary: "Everything inside one cycle, in order: the game tick's phases, then each player and script action, with the events each one caused.",
  usage: ["trace <flows|layout> --cycle 14", "trace <flows|layout> --cycle 14 --plot 1 --stops all --skip-idle"],
  options: [
    { flag: "--cycle N", help: "The cycle to step through (required; the cycle numbers \"events\" prints)." },
    { flag: "--plot N", help: "Only this plot's stops and events (stops for all plots at once are kept)." },
    { flag: "--stops LIST", help: "Stop kinds to list, comma-separated: tickPhase, sessionPhase, playerAction, scriptAction, scriptHook, or all. Default: sessionPhase,playerAction,scriptAction (as the page's Step by: Detail)." },
    { flag: "--skip-idle", help: "Leave out phases that changed nothing." },
    { flag: "--all", help: "Also show the per-plant growth chatter events (advanced, fullyGrown, ...)." },
    { flag: "--limit N", help: "Most stops to print (default 150)." },
  ],
  groups: ["scenario"],
  notes: [
    "Each line is one stop: a phase finishing on a plot, or one action. \"n\" is its number among all the stops of the cycle (every kind, every plot), so the numbers skip where stops are filtered out. \"events\" under a line are what that phase or action caused.",
    "A stop of a kind you did not ask for is still listed when it caused events (for example \"Game tick: Spawn roll\" with the spawns), so no event goes missing.",
    "\"inspect <same flows> --cycle N --stop n\" shows the plots exactly at that stop, before the rest of the cycle happens.",
  ],
  run(ctx, args) {
    const setup = oneScenario(ctx, args, "trace");
    const cycle = cycleOption(args);
    const plot = plotOption(args, setup);
    const kinds = parseStops(flag(args, "stops"));
    const limit = intFlag(args, "limit", 150, 1, 10_000);
    const all = flagOn(args, "all");
    const base = advance(startState(setup), cycle);
    if (scriptError(base)) throw new CliError(`Cycle ${cycle} never runs: a script error stopped the simulation in cycle ${scriptError(base)!.cycle}.`, { hint: `Trace cycle ${scriptError(base)!.cycle} instead.` });

    const filter: StopFilter = { kinds, ...(plot !== null ? { plots: [plot] } : {}), skipIdle: flagOn(args, "skip-idle") };
    const scan = scanCycle(engine, base, filter);
    const ran = engine.run(base, 1, { retainEvents: "all", ignorePauses: true });
    const evs = ran.events;
    const showEvent = (e: TimedEvent) => (plot === null || e.plotId === plot) && (all || !NOISY_KINDS.includes(e.kind));
    const lines: Record<string, unknown>[] = [];
    let hiddenChatter = 0;
    let shownCount = 0;
    let more = 0;
    for (let i = 0; i < scan.stops.length; i++) {
      const s = scan.stops[i];
      const own = evs.slice(i === 0 ? 0 : scan.eventsAt[i - 1], scan.eventsAt[i]);
      const visible = own.filter(showEvent);
      hiddenChatter += own.filter((e) => (plot === null || e.plotId === plot) && !showEvent(e)).length;
      const ofPlot = plot === null || s.plotId === null || s.plotId === plot;
      if (!scan.chosen[i] && !(visible.length && ofPlot)) continue;
      if (shownCount >= limit) {
        more++;
        continue;
      }
      shownCount++;
      lines.push({ n: i, plot: s.plotId ?? "all", text: describeStop(s), ...(visible.length ? { events: visible.map(describeEvent) } : {}) });
    }
    const late = evs.slice(scan.eventsAt[scan.eventsAt.length - 1] ?? 0).filter(showEvent);
    const out: Record<string, unknown> = {
      cycle,
      online: ran.state.lastCycleActive,
      stopsInCycle: scan.stops.length,
      shown: lines.length,
      stops: lines,
    };
    if (late.length) out.eventsAfterLastStop = late.map(describeEvent);
    const logs = (ran.state.scripts?.logs ?? []).filter((l) => l.cycle === cycle && (plot === null || l.script === "global" || l.script === `plot:${plot}`));
    if (logs.length) out.scriptLogThisCycle = logs.slice(0, 40).map((l) => `${l.script === "global" ? "controller" : l.script.replace("plot:", "plot ")}${l.level === "log" ? "" : ` ${l.level}`}: ${l.text}`);
    if (more) out.more = `${more} more stops not shown. Narrow with --plot or --stops, or raise --limit.`;
    if (hiddenChatter) out.hiddenGrowthEvents = hiddenChatter;
    if (!ran.state.lastCycleActive) out.note = "The player was offline this cycle: only the game tick ran (no harvests, watering or re-placing). Add --stops all to see the tick's phases.";
    out.setup = setup.describe;
    return out;
  },
};

// ---- inspect ---------------------------------------------------------------------------------------

const LETTERS = "abcdefghijklmnopqrstuvwxyz";

/** Which cells a plant or slot covers. */
const covers = (anchorRow: number, anchorCol: number, size: number, row: number, col: number) => row >= anchorRow && row < anchorRow + size && col >= anchorCol && col < anchorCol + size;

const plantAt = (plot: PlotState, row: number, col: number): PlantState | undefined => plot.plants.find((p) => covers(p.row, p.col, p.size, row, col));
const slotAt = (plot: PlotState, row: number, col: number) => plot.slots.find((s) => covers(s.row, s.col, s.size, row, col));

/** The plot as text: standing plants in lower case, empty target cells in upper case of their mutation's letter. */
function plotPicture(plot: PlotState): { picture: string[]; legend: string[] } {
  const grid = Array.from({ length: 10 }, () => Array<string>(10).fill("."));
  const letter = new Map<string, string>();
  const letterOf = (kind: string) => {
    let ch = letter.get(kind);
    if (!ch) letter.set(kind, (ch = LETTERS[letter.size] ?? "?"));
    return ch;
  };
  const stats = new Map<string, { n: number; grown: number; placed: number; growing: number }>();
  for (const p of plot.plants) {
    const ch = letterOf(p.kindId);
    const st = stats.get(p.kindId) ?? { n: 0, grown: 0, placed: 0, growing: 0 };
    st.n++;
    if (p.origin === "placed" || p.isDeadPlant || p.kindId === "devourer_root") st.placed++;
    else {
      st.growing++;
      if (isFullyGrown(p)) st.grown++;
    }
    stats.set(p.kindId, st);
    for (let dr = 0; dr < p.size; dr++) for (let dc = 0; dc < p.size; dc++) if (p.row + dr < 10 && p.col + dc < 10) grid[p.row + dr][p.col + dc] = ch;
  }
  const emptyTargets = new Map<string, number>();
  for (const s of plot.slots) {
    if (plot.plants.some((p) => p.row < s.row + s.size && s.row < p.row + p.size && p.col < s.col + s.size && s.col < p.col + p.size)) continue;
    const ch = letterOf(s.mutationId).toUpperCase();
    emptyTargets.set(s.mutationId, (emptyTargets.get(s.mutationId) ?? 0) + 1);
    for (let dr = 0; dr < s.size; dr++) for (let dc = 0; dc < s.size; dc++) if (s.row + dr < 10 && s.col + dc < 10) grid[s.row + dr][s.col + dc] = ch;
  }
  const legend: string[] = [];
  for (const [kind, ch] of letter) {
    const st = stats.get(kind);
    if (st) {
      const parts: string[] = [];
      if (st.placed && kind !== "dead_plant" && kind !== "devourer_root") parts.push(`${st.placed} placed`);
      if (st.growing) parts.push(`${st.growing} growing or grown, ${st.grown} of them fully grown`);
      legend.push(`${ch} = ${kind} x${st.n}${parts.length ? ` (${parts.join("; ")})` : ""}`);
    }
    const e = emptyTargets.get(kind);
    if (e) legend.push(`${ch.toUpperCase()} = empty target cell for ${kind} x${e}`);
  }
  legend.push(". = empty cell, not a target");
  return { picture: ["    0 1 2 3 4 5 6 7 8 9", ...grid.map((r, i) => `${i} | ${r.join(" ")}`)], legend };
}

/** Things worth a look: grouped by what and kind, with cells. */
function unusualOf(plot: PlotState): string[] {
  const groups = new Map<string, [number, number][]>();
  const add = (what: string, p: PlantState) => {
    const list = groups.get(what) ?? [];
    list.push([p.row, p.col]);
    groups.set(what, list);
  };
  for (const p of plot.plants) {
    if (p.isDeadPlant) add("Dead Plant", p);
    else if (p.kindId === "devourer_root") add("Devourer root", p);
    else {
      if (isDry(p)) add(`${p.kindId} dried out (halted until watered: no growth, gives no effects, does not count as a requirement)`, p);
      const slot = slotAt(plot, p.row, p.col);
      if (p.isRival || (slot && slot.mutationId !== p.kindId && p.origin === "spawned")) add(`${p.kindId} spawned on a target cell meant for ${slot?.mutationId ?? "another mutation"} (rival)`, p);
      if (p.gate.primed) add(`${p.kindId} primed (breaking it explodes the 8 cells around it)`, p);
      if (p.gate.asleep) add(`${p.kindId} asleep`, p);
      if (p.gate.ratAlive) add(`${p.kindId} has a rat`, p);
      if (p.kindId === "thunderling" && (p.gate.charge ?? 0) >= THUNDERLING_MAX_CHARGE) add("thunderling overcharged", p);
      if (p.kindId === "fleshtrap" && p.origin === "spawned" && (p.gate.hunger ?? 1) <= 0) add("fleshtrap hungry", p);
      if (p.gate.pickup) add(`${p.kindId} placed this session (can still be picked back up until the next tick)`, p);
    }
  }
  return [...groups.entries()].map(([what, cells]) => `${what}: ${cells.length} at ${cells.slice(0, 8).map(([r, c]) => cellText(r, c)).join(" ")}${cells.length > 8 ? ` and ${cells.length - 8} more` : ""}`);
}

function targetsOf(state: SimulationState, plot: PlotState): Record<string, unknown> | undefined {
  if (!plot.slots.length) return undefined;
  let standing = 0;
  /** Why the empty targets cannot spawn their mutation now (Sanity Check), text -> cells. */
  const why = new Map<string, [number, number][]>();
  let canSpawnNow = 0;
  for (const s of plot.slots) {
    const p = plantAt(plot, s.row, s.col);
    if (p) {
      if (p.kindId === s.mutationId) standing++;
      continue;
    }
    const own = sanityCheck(state, data, plot.id, s.row, s.col).entries.find((e) => e.mutationId === s.mutationId);
    if (own?.canSpawn) {
      canSpawnNow++;
      continue;
    }
    const text = `${s.mutationId}: ${own ? own.blockers.map((b) => describeBlocker(b, s.mutationId)).join("; ") : "cannot spawn"}`;
    const list = why.get(text) ?? [];
    list.push([s.row, s.col]);
    why.set(text, list);
  }
  const status: Record<string, number> = {};
  for (const v of Object.values(plot.watchStatus)) status[v] = (status[v] ?? 0) + 1;
  const whyOut = [...why.entries()].sort((a, b) => b[1].length - a[1].length).slice(0, 6).map(([text, cells]) => `${text} (${cells.length} cell${cells.length === 1 ? "" : "s"}: ${cells.slice(0, 4).map(([r, c]) => cellText(r, c)).join(" ")}${cells.length > 4 ? " ..." : ""})`);
  return {
    cells: plot.slots.length,
    withTheirMutation: standing,
    emptyAndCanSpawnNow: canSpawnNow,
    ...(whyOut.length ? { emptyAndCannotSpawn: whyOut } : {}),
    ...(Object.keys(status).length ? { atLastSpawnRoll: sigMap(status) } : {}),
  };
}

/** Items a placement was short of: from the ledger (whole run so far). */
function stockProblems(state: SimulationState): string[] {
  const out: string[] = [];
  for (const [item, row] of Object.entries(state.ledger)) {
    if (!row.shortfall && row.firstStockoutCycle === null) continue;
    out.push(`${item}: ran out first in cycle ${row.firstStockoutCycle ?? "?"}, ${row.shortfall} placement${row.shortfall === 1 ? "" : "s"} could not get one; now ${sig(state.inventory[item] ?? 0, 6)} in stock (${row.produced} produced, ${row.consumed} used so far)`);
  }
  return out;
}

function stepOf(state: SimulationState, plotId: number): Record<string, unknown> {
  const runner = state.flows.find((f) => f.plotId === plotId);
  const flow = state.scenario.plots.find((p) => p.id === plotId)?.flow;
  if (!runner || !flow) return {};
  const step = flow.steps[runner.stepIndex];
  return {
    step: `${runner.stepIndex + 1} of ${flow.steps.length}${step?.label ? ` "${step.label}"` : ""}`,
    cyclesInStep: runner.cyclesInStep,
    ...(runner.pendingTransition ? { stepChange: "due at the next online cycle" } : {}),
    ...(runner.finished ? { finished: "the flow ended; the plot holds its last step" } : {}),
    ...scriptOverridesOf(state, plotId),
  };
}

/** What a script switched off or changed on this plot (the player's built-in actions it skips). */
function scriptOverridesOf(state: SimulationState, plotId: number): Record<string, unknown> {
  const o = state.scripts?.plots[String(plotId)];
  if (!o) return {};
  const out: Record<string, unknown> = {};
  if (o.disabled?.length) out.phasesSwitchedOffByScript = o.disabled;
  if (o.policies && Object.keys(o.policies).length) out.policiesSetByScript = o.policies;
  if (o.layout) out.layoutSetByScript = true;
  if (o.hold) out.exitsHeldByScript = true;
  if (o.protected?.length) out.plantsProtectedByScript = o.protected.length;
  return Object.keys(out).length ? { script: out } : {};
}

function originText(p: PlantState): string {
  if (p.kindId === "devourer_root") return "Devourer root (grew from a Devourer)";
  if (p.isDeadPlant) return "Dead Plant (left by decay)";
  if (p.origin === "placed") return isFreePlacedItem(p.kindId) ? "placed (free item)" : "placed from the inventory";
  if (p.origin === "spawned") return p.isRival ? "spawned (a rival on another mutation's target cell)" : "spawned";
  return "planted (base crop from the layout)";
}

/** The status line of the page's cell card (SimTooltip.tsx `statusOf`, React, so copied here). */
function statusText(p: PlantState): string {
  if (p.kindId === "devourer_root") return "Broken by the player next time they are online";
  if (p.isDeadPlant) return "Cleared (dead_plant item) next time the player is online";
  if (isDry(p)) return "Dried out - halted until watered (no effects, doesn't count for mutations or unique crops)";
  if (p.gate.asleep) return "Asleep - the player wakes it when online";
  if (p.gate.ratAlive) return "A rat is eating it - vacuumed when online";
  if (p.kindId === "thunderling" && (p.gate.charge ?? 0) >= THUNDERLING_MAX_CHARGE) return "Overcharged - discharged when the player is online";
  if (p.kindId === "fleshtrap" && (p.gate.hunger ?? 0) <= 0) return "Hungry - fed when the player is online";
  if (p.kindId === "noctilume" && p.origin === "spawned" && p.stage < p.readyStage) return "Grows only while the player is online (they set the time)";
  if (p.origin === "placed" && p.gate.pickup) return "Placed this session - breaking it before the next tick picks the item back up";
  if (p.origin === "placed") return "Fully grown - an input and buff source; cannot be harvested";
  if (p.lockedEffects && p.stage >= p.readyStage) return "Fully grown - ready to harvest";
  if (isMaturedGlasscorn(p)) return "Matured - growing back to stage 7 with its locked effects";
  if (p.kindId === "all_in_aloe") return "Growing - harvestable at any stage";
  if (p.kindId === "magic_jellybean" && p.origin === "spawned") return p.stage >= 12 ? "Growing - harvested at 120; drops its stuff if broken now" : "Growing - harvested at 120; drops nothing if broken before 12";
  return "Growing";
}

function plantCard(state: SimulationState, plot: PlotState, p: PlantState): Record<string, unknown> {
  const config = state.scenario.settings.config;
  const m = data.mutations[p.kindId];
  const dry = isDry(p);
  const growing = !p.isDeadPlant && p.origin !== "placed" && p.kindId !== "devourer_root";
  const out: Record<string, unknown> = {
    kind: p.isDeadPlant ? "dead_plant" : p.kindId,
    at: [p.row, p.col],
    ...(p.size > 1 ? { size: `${p.size} x ${p.size} (top-left cell)` } : {}),
    how: originText(p),
    status: statusText(p),
  };
  if (growing && p.growthStages > 0) {
    const aloeTarget = config.aloeAutoHarvest ? (p.gate.aloeHarvest?.stage ?? p.readyStage) : p.readyStage;
    out.stage = p.kindId === "all_in_aloe" ? `${p.stage} of ${p.growthStages} (harvested at ${aloeTarget})` : `${p.stage} of ${p.readyStage}`;
  }
  out.fullyGrown = isFullyGrown(p);
  if (growing) {
    const needsWater = p.origin === "planted" || !!m?.requiresWatering;
    if (p.kindId === "soggybud" && p.origin === "spawned") out.water = `${Math.round(p.water)} (drawn from wet neighbours, never watered)`;
    else out.water = needsWater ? `${Math.round(p.water)} of ${MAX_WATER}${dry ? ` (dried out: halted at ${HALT_WATER} or below)` : ""}` : "does not need water";
  }
  if (p.kindId !== "devourer_root") {
    const d = decayStatus(plot, p);
    const cycleSec = state.lastCycleSeconds;
    out.decay =
      p.decaySecondsRemaining === null
        ? "never decays"
        : {
            hoursLeft: dp(p.decaySecondsRemaining / 3600, 1),
            cyclesLeft: Math.max(0, Math.ceil(p.decaySecondsRemaining / cycleSec - 1e-9)),
            whenTimerRunsOut: d.minimumMet ? "decays (leaves a Dead Plant)" : d.mutatesRemaining === "infinite" ? "extended 24 h, never decays (no minimum it can meet)" : "extended 24 h (minimum mutations not met yet)",
            timesMutated: d.timesMutated,
            mutationsStillToHelp: d.mutatesRemaining === null ? "none (timer only)" : d.mutatesRemaining,
            ...(d.mutatesRemaining !== null ? { pool: d.pooled ? `shared with its kind on this plot: ${d.combined} left` : d.timesMutated === 0 ? "not pooled (has not helped yet)" : "not pooled (still growing)" } : {}),
          };
  }
  if (!p.isDeadPlant && p.kindId !== "devourer_root") {
    const eff = effectiveEffects(p.held);
    out.effects = sortEffects(eff);
    const cancelled = sortEffects(p.held.filter((e) => !eff.has(e)));
    if (cancelled.length) out.cancelledEffects = cancelled;
    if (p.lockedEffects && growing && p.kindId !== "all_in_aloe" && p.gate.settling === undefined) out.harvestUsesEffects = sortEffects(p.lockedEffects);
    if (isMaturedGlasscorn(p)) out.matured = "reached stage 7: its effects are locked for good (harvests and water loss use harvestUsesEffects, not effects)";
    out.gives = dry ? "nothing while dried out" : effectsGivenBy(p.kindId);
  }
  const special: Record<string, unknown> = {};
  if (p.kindId === "blastberry") special.explosion = p.gate.primed ? "primed: breaking it blows up the 8 cells around it" : p.origin === "spawned" ? "primes once fully grown" : "primes at the next tick";
  if (p.gate.pickup) special.pickUp = "placed this session: breaking it before the next tick gives the item back";
  if (p.gate.asleep) special.asleep = true;
  if (p.gate.ratAlive) special.rat = true;
  if (p.gate.charge !== undefined) special.charge = `${p.gate.charge} of ${THUNDERLING_MAX_CHARGE}`;
  if (p.kindId === "fleshtrap" && p.origin === "spawned") special.hunger = p.gate.hunger ?? 0;
  if (p.kindId === "turtlellini") special.blastsTaken = `${p.gate.exploded ?? 0} of 2 (2 = becomes Shellfruit)`;
  if (p.gate.settling !== undefined) special.justAppeared = "until the next tick only harvest boost/loss and immunity work";
  if (p.gate.aloeHarvest) special.aloeAutoHarvest = p.gate.aloeHarvest;
  if (Object.keys(special).length) out.special = special;
  return out;
}

const pct = (p: number) => sig(p * 100, 3);

/** The page's Sanity Check for one cell, nearest-to-spawning first among the ones that cannot. */
function sanityReport(state: SimulationState, plotId: number, row: number, col: number): Record<string, unknown> {
  const r = sanityCheck(state, data, plotId, row, col);
  const out: Record<string, unknown> = {};
  if (r.occupied) out.ifEmpty = `${r.occupied.kindId} stands here; this is what could spawn once the cell is free.`;
  if (r.slotTarget) {
    const own = r.entries.find((e) => e.mutationId === r.slotTarget);
    out.target = {
      mutation: r.slotTarget,
      canSpawn: !!own?.canSpawn,
      chancePercent: pct(own?.chance ?? 0),
      ...(own && !own.canSpawn ? { why: own.blockers.map((b) => describeBlocker(b, own.mutationId)) } : {}),
    };
  }
  out.canSpawn = r.canSpawn.map((e) => ({ mutation: e.mutationId, chancePercent: pct(e.chance), ...(e.priority ? { priority: e.priority } : {}) }));
  out.anythingSpawnsPercent = pct(r.anyChance);
  const { shown, more } = closestBlocked(r, 6);
  out.cannotSpawn = shown.filter((e) => e.mutationId !== r.slotTarget).map((e) => ({ mutation: e.mutationId, why: e.blockers.map((b) => describeBlocker(b, e.mutationId)).join("; ") }));
  if (more) out.moreThatCannot = more;
  return out;
}

function cellReport(state: SimulationState, plot: PlotState, row: number, col: number): Record<string, unknown> {
  const p = plantAt(plot, row, col);
  const slot = slotAt(plot, row, col);
  const out: Record<string, unknown> = { cell: [row, col] };
  if (slot) {
    const key = `${slot.row},${slot.col}`;
    out.targetCell = `target for ${slot.mutationId}${slot.size > 1 ? ` (${slot.size} x ${slot.size}, top-left ${cellText(slot.row, slot.col)})` : ""}`;
    if (plot.watchStatus[key]) out.uptimeAtLastSpawnRoll = plot.watchStatus[key];
    if (plot.slotIneligibleCycles[key]) out.cyclesWithoutRequirements = plot.slotIneligibleCycles[key];
  }
  if (p) out.plant = plantCard(state, plot, p);
  else out.plant = "none (empty cell)";
  // A multi-cell plant or target rolls at its top-left cell.
  const at: [number, number] = p ? [p.row, p.col] : slot ? [slot.row, slot.col] : [row, col];
  if (at[0] !== row || at[1] !== col) out.sanityCheckAt = at;
  out.sanityCheck = sanityReport(state, plot.id, at[0], at[1]);
  return out;
}

function kindReport(state: SimulationState, kind: string, plotId: number | null): Record<string, unknown> {
  const rows: Record<string, unknown>[] = [];
  let total = 0;
  for (const plot of state.plots) {
    if (plotId !== null && plot.id !== plotId) continue;
    for (const p of plot.plants) {
      if (p.kindId !== kind) continue;
      total++;
      if (rows.length >= 60) continue;
      const d = decayStatus(plot, p);
      rows.push({
        plot: plot.id,
        at: [p.row, p.col],
        how: p.origin,
        stage: p.growthStages > 0 && p.origin !== "placed" ? `${p.stage}/${p.readyStage}` : undefined,
        fullyGrown: isFullyGrown(p),
        water: Math.round(p.water),
        ...(isDry(p) ? { driedOut: true } : {}),
        decayHours: p.decaySecondsRemaining === null ? "never" : dp(p.decaySecondsRemaining / 3600, 1),
        ...(d.mutatesRemaining !== null ? { mutationsStillToHelp: d.mutatesRemaining } : {}),
        effects: sortEffects(effectiveEffects(p.held)).join(","),
        ...(p.gate.primed ? { primed: true } : {}),
      });
    }
  }
  return { kind, standing: total, plants: rows, ...(total > rows.length ? { more: total - rows.length } : {}) };
}

function varsReport(state: SimulationState): Record<string, unknown> | string {
  const ss = state.scripts;
  if (!ss) return "This scenario has no scripts.";
  const vars: Record<string, Record<string, string>> = {};
  for (const v of inspectScriptVariables(state)) (vars[scriptLabel(v.script)] ??= {})[v.name] = v.text;
  const out: Record<string, unknown> = { variables: vars };
  const metrics = Object.fromEntries(Object.entries(ss.metrics).map(([k, m]) => [k, sig(m.value, 6)]));
  if (Object.keys(metrics).length) out.metrics = metrics;
  if (ss.logs.length) out.lastLogLines = ss.logs.slice(-15).map((l) => `cycle ${l.cycle}, ${scriptLabel(l.script)}${l.level !== "log" ? ` (${l.level})` : ""}: ${l.text}`);
  if (ss.halt) out.halt = `${ss.halt.kind} in cycle ${ss.halt.cycle}, ${scriptLabel(ss.halt.script)}${ss.halt.hook ? ` in ${ss.halt.hook}` : ""}${ss.halt.line !== undefined ? ` line ${ss.halt.line}` : ""}: ${ss.halt.message}`;
  return out;
}

const inspect: Command = {
  name: "inspect",
  summary: "The plots at one moment (after N cycles, or at one stop inside a cycle): a picture, counts and problems; or one cell in full, with the Sanity Check.",
  usage: [
    "inspect <flows|layout> --cycle 14",
    "inspect <flows|layout> --cycle 14 --plot 1 --cell 4,5 --cell 4,6",
    "inspect <flows|layout> --cycle 14 --stop 37 --plot 2",
    "inspect <flows|layout> --cycle 14 --kind moonflower --vars",
  ],
  options: [
    { flag: "--cycle N", help: "Show the state after N whole cycles, i.e. just before cycle N runs (required; 0 = right after the starting layouts were built)." },
    { flag: "--stop K", help: "Instead: the state inside cycle N right after stop K (the \"n\" that \"trace --cycle N\" prints)." },
    { flag: "--plot N", help: "Only this plot (default: every plot; with --cell, default the first plot)." },
    { flag: "--cell R,C ...", help: "Full detail of this cell, like the page's cell card plus its Sanity Check. Repeatable." },
    { flag: "--kind ID", help: "List every plant of this kind with its stage, water, decay and effects." },
    { flag: "--vars", help: "The scripts' variables, metrics and last log lines." },
  ],
  groups: ["scenario"],
  notes: [
    "Picture: a lower-case letter is a plant standing there (larger plants fill every cell they cover); the upper case of a mutation's letter is an empty target cell waiting for it; \".\" is an empty cell that is not a target. The legend says how many of each kind stand and how many are fully grown.",
    "\"atLastSpawnRoll\" counts target cells by what the uptime check saw at the last spawn roll: growing (its mutation stands), ready (empty and could spawn), requirements (empty and missing neighbours or ground: the flow is not sustainable), blocked (something else in the way), halted (its mutation dried out).",
    "Sanity Check: \"chancePercent\" is the chance per spawn roll (one roll per empty cell per cycle) with the plot as it is now; \"why\" says what stops a mutation, nearest-to-spawning first. For an occupied cell it shows what could spawn if the cell were empty. A larger target rolls at its top-left cell, so the check is made there.",
    "The state after cycle N is \"inspect --cycle N+1\". Inside a cycle (--stop) the clock has not moved yet.",
    "\"script\" under a plot lists what a script changed there: \"phasesSwitchedOffByScript\" are built-in player actions that no longer happen (water = watering the plot, harvest, baseCrops = harvesting and replanting base crops, maintain = re-placing the layout, ...).",
    "\"shortOfStock\" lists items a placement could not get (the plant was left out), with the cycle the stock first ran out.",
  ],
  run(ctx, args) {
    const setup = oneScenario(ctx, args, "inspect");
    const cycle = cycleOption(args);
    const plotId = plotOption(args, setup);
    const cells = flagList(args, "cell").flatMap((v) => v.split(/[;\s]+/)).filter(Boolean).map((c) => cellOf(c));
    const kind = flag(args, "kind") !== undefined ? kindId(flag(args, "kind")!, [...data.cropIds, ...data.mutationIds, "devourer_root"]) : null;
    const base = advance(startState(setup), cycle);
    const out: Record<string, unknown> = {};
    let state = base;
    if (flag(args, "stop") !== undefined) {
      if (scriptError(base)) throw new CliError(`Cycle ${cycle} never runs: a script error stopped the simulation in cycle ${scriptError(base)!.cycle}.`);
      const k = intFlag(args, "stop", 0, 0, 1_000_000);
      const replay = engine.replayCycle(base, (_s, n) => n === k);
      if (!replay.capture) throw new CliError(`Cycle ${cycle} has ${replay.stops.length} stops (numbered 0 to ${replay.stops.length - 1}); there is no stop ${k}.`, { hint: `"trace --cycle ${cycle} --stops all" lists them.` });
      state = replay.capture.state;
      const stop = replay.capture.stop;
      const recent = replay.capture.events.filter((e) => !NOISY_KINDS.includes(e.kind));
      out.at = {
        cycle,
        stop: k,
        stopsInCycle: replay.stops.length,
        text: describeStop(stop),
        plot: stop.plotId ?? "all",
        onlineThisCycle: onlineAt(base),
        ...(recent.length ? { lastEventsSoFar: recent.slice(-8).map(describeEvent) } : {}),
      };
    } else {
      out.at = {
        cycle,
        meaning: cycle === 0 ? "right after the starting layouts were built, before cycle 0" : `after ${cycle} cycles (cycle ${cycle - 1} done, cycle ${cycle} not yet run)`,
        simulatedDays: dp(state.elapsedSeconds / 86400, 2),
        ...(cycle > 0 ? { lastCycleOnline: state.lastCycleActive } : {}),
        nextCycleOnline: onlineAt(state),
      };
    }

    if (cells.length) {
      const pid = plotId ?? state.plots[0].id;
      const plot = state.plots.find((p) => p.id === pid)!;
      out.plot = pid;
      out.cells = cells.map(([r, c]) => cellReport(state, plot, r, c));
      if (state.plots.length > 1 && plotId === null) out.note = `Cells are on plot ${pid}; give --plot for another one.`;
    }
    if (kind) out.plantsOfKind = kindReport(state, kind, plotId);
    if (flagOn(args, "vars")) out.scripts = varsReport(state);
    if (!cells.length && !kind && !flagOn(args, "vars")) {
      out.plots = state.plots
        .filter((p) => plotId === null || p.id === plotId)
        .map((plot) => {
          const pic = plotPicture(plot);
          const unusual = unusualOf(plot);
          const targets = targetsOf(state, plot);
          return { plot: plot.id, ...stepOf(state, plot.id), picture: pic.picture, legend: pic.legend, ...(targets ? { targets } : {}), ...(unusual.length ? { unusual } : {}) };
        });
      const inv = sigMap(state.inventory, 6);
      const entries = Object.entries(inv);
      out.inventory = entries.length ? Object.fromEntries(entries.slice(0, 40)) : "empty";
      if (entries.length > 40) out.inventoryMore = entries.length - 40;
      const short = stockProblems(state);
      if (short.length) out.shortOfStock = short;
      const hasScripts = !!state.scripts;
      if (hasScripts && state.scripts!.halt?.kind === "error") out.scriptError = varsReport(state);
      else if (hasScripts) out.tip = "--vars shows the scripts' variables and metrics.";
    }
    out.setup = setup.describe;
    return out;
  },
};

export const DEBUG_COMMANDS: Command[] = [events, trace, inspect];
