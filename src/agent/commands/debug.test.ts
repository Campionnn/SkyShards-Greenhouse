import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { describeEvent } from "../../components/simulator/format";
import { describeStop } from "../../components/simulator/page/stopText";
import { describeBlocker } from "../../components/simulator/sanityFormat";
import { sanityCheck, type SimulationState, type TimedEvent } from "../../simulator";
import { effectiveEffects, sortEffects } from "../../utilities/effectSimulation";
import { data, type Args } from "../core";
import { engine, scenarioFromArgs } from "../scenario";
import { cli, testCtx } from "../testCtx";
import { NOISY_KINDS } from "./debug";

// These tests run real simulations: a few hundred milliseconds each alone, more on a busy machine.
vi.setConfig({ testTimeout: 30_000 });

const fixture = (name: string) => readFileSync(resolve(__dirname, "../../../research/player-skill/tests/fixtures", name), "utf8");
const ALOE = fixture("aloe-bug.flows.json");
const DUSK = fixture("duskbloom-water-bug.flows.json");
const files = { "aloe.json": ALOE, "dusk.json": DUSK };
const ctx = () => testCtx({ files });

const argsOf = (flags: Args["flags"]): Args => ({ _: [], flags });
const stateAt = (file: string, flags: Args["flags"], cycle: number): SimulationState => {
  const setup = scenarioFromArgs(testCtx({ files }), argsOf(flags), file);
  let s = engine.initState(setup.scenario).state;
  if (cycle > 0) s = engine.run(s, cycle, { retainEvents: "none", ignorePauses: true }).state;
  return s;
};
const runEvents = (file: string, flags: Args["flags"], from: number, to: number): TimedEvent[] =>
  engine.run(stateAt(file, flags, from), to - from + 1, { retainEvents: "all", ignorePauses: true }).events;

type EventRow = { plot: number; kind: string; text: string; cell?: number[]; times?: number; cells?: number[][] };
type EventsOut = { range: { from: number; to: number }; matched: number | string; shown: number; more?: string; answer?: string; cycles: { cycle: number; online: boolean; events: EventRow[] }[]; countsByKind: Record<string, number> };
/**
 * One entry per event. A grouped row ("times" events of one cycle and plot that read the same apart
 * from the cell) is expanded back to one entry per cell. Sentences are compared with their
 * " at (r,c)" taken out and the cell beside them, on both sides, so every event's sentence and cell
 * is still pinned; order within a cycle is not (a group gathers its events).
 */
const strip = (text: string, cell: number[] | undefined) => (cell ? text.replace(` at (${cell[0]},${cell[1]})`, "") : text);
const flat = (o: EventsOut) =>
  o.cycles.flatMap((c) =>
    c.events.flatMap((e) =>
      e.cells ? e.cells.map((cell) => ({ plot: e.plot, kind: e.kind, cell, text: e.text, cycle: c.cycle })) : [{ plot: e.plot, kind: e.kind, cell: e.cell, text: strip(e.text, e.cell), cycle: c.cycle }]
    )
  );
/** The same form for an engine event. */
const want = (e: TimedEvent) => {
  const cell = "row" in e ? [e.row, e.col] : undefined;
  return `${e.cycle}|${e.plotId}|${strip(describeEvent(e), cell)}|${cell ?? ""}`;
};
const got = (e: { cycle: number; plot: number; text: string; cell?: number[] }) => `${e.cycle}|${e.plot}|${e.text}|${e.cell ?? ""}`;
const sorted = (list: string[]) => [...list].sort();

describe("events", () => {
  it("prints the site's sentences for the range, hiding growth chatter like the page", async () => {
    const r = await cli(["events", "aloe.json", "--profile", "normal", "--from", "10", "--to", "13", "--limit", "5000"], ctx());
    expect(r.code).toBe(0);
    const out = r.json as EventsOut;
    expect(out.range).toEqual({ from: 10, to: 13 });
    const direct = runEvents("aloe.json", { profile: "normal" }, 10, 13);
    const expected = direct.filter((e) => !NOISY_KINDS.includes(e.kind)).map(want);
    expect(sorted(flat(out).map(got))).toEqual(sorted(expected));
    // Grouping only happens within one cycle and plot, and never loses an event.
    for (const c of out.cycles) for (const e of c.events) if (e.cells) expect(e.times).toBe(e.cells.length);
    // countsByKind covers every event, unfiltered.
    const counts: Record<string, number> = {};
    for (const e of direct) counts[e.kind] = (counts[e.kind] ?? 0) + 1;
    expect(out.countsByKind).toEqual(counts);
  });

  it("--all keeps the chatter", async () => {
    const out = (await cli(["events", "aloe.json", "--profile", "normal", "--from", "3", "--to", "3", "--all", "--limit", "5000"], ctx())).json as EventsOut;
    expect(flat(out).length).toBe(runEvents("aloe.json", { profile: "normal" }, 3, 3).length);
  });

  it("--first --kind destroyed finds the cycle a direct scan finds", async () => {
    const out = (await cli(["events", "aloe.json", "--profile", "normal", "--first", "--kind", "destroyed", "--text", "explosion"], ctx())).json as EventsOut;
    const direct = runEvents("aloe.json", { profile: "normal" }, 0, 40).find((e) => e.kind === "destroyed" && describeEvent(e).includes("explosion"))!;
    expect(out.cycles).toHaveLength(1);
    expect(out.cycles[0].cycle).toBe(direct.cycle);
    expect(out.answer).toContain(`cycle ${direct.cycle}`);
    expect(out.range.to).toBe(direct.cycle);
  });

  it("filters compose", async () => {
    const out = (await cli(["events", "aloe.json", "--profile", "normal", "--from", "0", "--to", "20", "--plot", "2", "--kind", "destroyed,placed", "--item", "magic_jellybean", "--limit", "5000"], ctx())).json as EventsOut;
    const expected = runEvents("aloe.json", { profile: "normal" }, 0, 20).filter((e) => e.plotId === 2 && (e.kind === "destroyed" || e.kind === "placed") && "kindId" in e && e.kindId === "magic_jellybean");
    expect(expected.length).toBeGreaterThan(0);
    expect(sorted(flat(out).map(got))).toEqual(sorted(expected.map(want)));
    for (const e of flat(out)) expect(e.plot).toBe(2);
    const cell = (await cli(["events", "aloe.json", "--profile", "normal", "--from", "0", "--to", "20", "--cell", "1,4", "--plot", "1", "--limit", "5000"], ctx())).json as EventsOut;
    for (const e of flat(cell)) expect(e.cell).toEqual([1, 4]);
  });

  it("caps the list and says how to narrow it", async () => {
    const out = (await cli(["events", "aloe.json", "--profile", "normal", "--from", "0", "--to", "15", "--all", "--limit", "5"], ctx())).json as EventsOut;
    expect(out.shown).toBe(5);
    expect(out.more).toMatch(/--from\/--to/);
  });

  it("rejects an unknown kind with the nearest one", async () => {
    const r = await cli(["events", "aloe.json", "--kind", "destroy"], ctx());
    expect(r.code).toBe(2);
    expect(JSON.stringify(r.json)).toContain("destroyed");
  });
});

type TraceOut = { online: boolean; stopsInCycle: number; stops: { n: number; plot: number | string; text: string; events?: string[] }[] };

describe("trace", () => {
  it("lists every stop with describeStop when --stops all", async () => {
    const out = (await cli(["trace", "aloe.json", "--profile", "normal", "--cycle", "13", "--stops", "all", "--limit", "10000"], ctx())).json as TraceOut;
    const replay = engine.replayCycle(stateAt("aloe.json", { profile: "normal" }, 13));
    expect(out.stopsInCycle).toBe(replay.stops.length);
    expect(out.stops.map((s) => s.text)).toEqual(replay.stops.map(describeStop));
    expect(out.stops.map((s) => s.n)).toEqual(replay.stops.map((_, i) => i));
  });

  it("keeps whole-cycle ordinals when filtered, and attaches events to the stop that caused them", async () => {
    const out = (await cli(["trace", "aloe.json", "--profile", "normal", "--cycle", "13", "--plot", "1"], ctx())).json as TraceOut;
    const replay = engine.replayCycle(stateAt("aloe.json", { profile: "normal" }, 13));
    expect(out.stops.length).toBeLessThan(replay.stops.length);
    for (const s of out.stops) expect(s.text).toBe(describeStop(replay.stops[s.n]));
    const blast = out.stops.find((s) => s.events?.some((e) => e.includes("exploded")));
    expect(blast?.text).toMatch(/script.*broke Blastberry/);
  });

  it("needs --cycle", async () => {
    const r = await cli(["trace", "aloe.json"], ctx());
    expect(r.code).toBe(2);
    expect((r.json as { error: string }).error).toContain("--cycle");
  });
});

type Card = { kind: string; stage?: string; water?: string; effects?: string[] };
type CellOut = { cells: { cell: number[]; plant: Card | string; sanityCheck: { canSpawn: { mutation: string; chancePercent: number }[]; cannotSpawn: { mutation: string; why: string }[]; target?: { mutation: string; canSpawn: boolean; why?: string[] } } }[] };

describe("inspect", () => {
  it("a plant's stage, water and effects equal the engine's", async () => {
    const s = stateAt("dusk.json", {}, 20);
    const p = s.plots[0].plants.find((q) => q.kindId === "moonflower")!;
    const out = (await cli(["inspect", "dusk.json", "--cycle", "20", "--cell", `${p.row},${p.col}`], ctx())).json as CellOut;
    const card = out.cells[0].plant as Card;
    expect(card.kind).toBe("moonflower");
    expect(card.stage).toBe(`${p.stage} of ${p.readyStage}`);
    expect(card.water).toContain(String(Math.round(p.water)));
    expect(card.water).toContain("dried out");
    expect(card.effects).toEqual(sortEffects(effectiveEffects(p.held)));
  });

  it("the empty-cell report equals sanityCheck", async () => {
    const s = stateAt("dusk.json", {}, 20);
    const slot = s.plots[0].slots[0];
    const out = (await cli(["inspect", "dusk.json", "--cycle", "20", "--cell", `${slot.row},${slot.col}`], ctx())).json as CellOut;
    const res = sanityCheck(s, data, 1, slot.row, slot.col);
    const sc = out.cells[0].sanityCheck;
    expect(out.cells[0].plant).toMatch(/none/);
    expect(sc.canSpawn.map((e) => e.mutation)).toEqual(res.canSpawn.map((e) => e.mutationId));
    const own = res.entries.find((e) => e.mutationId === slot.mutationId)!;
    expect(sc.target).toEqual({ mutation: slot.mutationId, canSpawn: own.canSpawn, chancePercent: expect.any(Number), ...(own.canSpawn ? {} : { why: own.blockers.map((b) => describeBlocker(b, slot.mutationId)) }) });
    for (const c of sc.cannotSpawn) {
      const e = res.cannot.find((x) => x.mutationId === c.mutation)!;
      expect(c.why).toBe(e.blockers.map((b) => describeBlocker(b, c.mutation)).join("; "));
    }
  });

  it("--stop K shows the state at that stop: before a harvest the plant stands, after it it is gone", async () => {
    const base = stateAt("aloe.json", { profile: "normal" }, 13);
    const replay = engine.replayCycle(base);
    const k = replay.stops.findIndex((s) => s.kind === "playerAction" && s.id === "harvest" && s.plotId === 1);
    const h = replay.stops[k];
    const at = (n: number) => engine.replayCycle(base, (_s, i) => i === n).capture!.state;
    const before = at(k - 1).plots[0].plants.find((p) => p.row === h.row && p.col === h.col);
    const after = at(k).plots[0].plants.find((p) => p.row === h.row && p.col === h.col);
    expect(before?.kindId).toBe(h.kindId);
    expect(after?.id).not.toBe(before?.id);
    const cli1 = (await cli(["inspect", "aloe.json", "--profile", "normal", "--cycle", "13", "--stop", String(k - 1), "--cell", `${h.row},${h.col}`], ctx())).json as CellOut & { at: { text: string } };
    const cli2 = (await cli(["inspect", "aloe.json", "--profile", "normal", "--cycle", "13", "--stop", String(k), "--cell", `${h.row},${h.col}`], ctx())).json as CellOut & { at: { text: string } };
    expect((cli1.cells[0].plant as Card).kind).toBe(h.kindId);
    expect(cli2.at.text).toBe(describeStop(h));
    expect(cli2.cells[0].plant).not.toEqual(cli1.cells[0].plant);
    // The end-of-cycle state differs from the mid-cycle one (the clock moved, later actions ran).
    const end = (await cli(["inspect", "aloe.json", "--profile", "normal", "--cycle", "14", "--plot", "1", "--compact"], ctx())).json as { at: { cycle: number } };
    expect(end.at.cycle).toBe(14);
  });

  it("the overview has a picture, a legend and what blocks the targets", async () => {
    const out = (await cli(["inspect", "dusk.json", "--cycle", "20", "--plot", "1"], ctx())).json as { plots: { picture: string[]; legend: string[]; unusual?: string[]; targets?: { emptyAndCannotSpawn?: string[] } }[] };
    expect(out.plots).toHaveLength(1);
    expect(out.plots[0].picture).toHaveLength(11);
    expect(out.plots[0].legend.some((l) => /empty target cell for duskbloom/.test(l))).toBe(true);
    expect(out.plots[0].unusual?.some((u) => u.includes("dried out"))).toBe(true);
    expect(out.plots[0].targets?.emptyAndCannotSpawn?.[0]).toMatch(/dried out don't count/);
  });

  it("--vars shows the script's metric", async () => {
    const out = (await cli(["inspect", "dusk.json", "--cycle", "6", "--vars"], ctx())).json as { scripts: { metrics: Record<string, number> } };
    expect(out.scripts.metrics.waterings).toBeGreaterThan(0);
  });

  it("errors: missing --cycle, a cell off the plot, a plot the scenario lacks, a stop the cycle lacks", async () => {
    const c = ctx();
    expect((await cli(["inspect", "dusk.json"], c)).code).toBe(2);
    const off = await cli(["inspect", "dusk.json", "--cycle", "1", "--cell", "10,2"], c);
    expect(off.code).toBe(2);
    expect((off.json as { hint: string }).hint).toMatch(/0 to 9/);
    const plot = await cli(["inspect", "dusk.json", "--cycle", "1", "--plot", "4"], c);
    expect(plot.code).toBe(2);
    expect((plot.json as { hint: string }).hint).toContain("1, 2, 3");
    const n = engine.replayCycle(stateAt("dusk.json", {}, 1)).stops.length;
    const stop = await cli(["inspect", "dusk.json", "--cycle", "1", "--stop", "99999"], c);
    expect(stop.code).toBe(1);
    expect((stop.json as { error: string }).error).toContain(`has ${n} stops`);
  });
});

it("NOISY_KINDS matches the page's list", () => {
  const src = readFileSync(resolve(__dirname, "../../hooks/useSimulation.ts"), "utf8");
  const m = /const NOISY: TickEventKind\[\] = \[([^\]]*)\]/.exec(src)!;
  expect(m[1].split(",").map((s) => s.trim().replace(/"/g, ""))).toEqual([...NOISY_KINDS]);
});
