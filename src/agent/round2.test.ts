// Tests for behaviours added after the first review round: item measures in sweep and compare,
// JavaScript globals the script language lacks, pause()/fail() in "leaderboard check", a one-plot
// flows file on several plots, the default priorities and trace's script log lines.
import { describe, expect, it, vi } from "vitest";
import DEFAULT_PRIORITIES from "../../public/greenhouse/default_priorities.json";
import { createEngine, staticFlow, defaultSettings, type Scenario } from "../simulator";
import { encodeDesign } from "../utilities/designEncoding";
import { MISSING_GLOBALS } from "./commands/flows";
import { parseArgs } from "./core";
import { cli, testCtx } from "./testCtx";

// These tests run real simulations: a few hundred milliseconds each alone, more on a busy machine.
vi.setConfig({ testTimeout: 30_000 });

const GLOOM = encodeDesign(
  [
    { cropId: "pumpkin", position: [1, 1] },
    { cropId: "melon", position: [0, 1] },
    { cropId: "melon", position: [2, 1] },
  ],
  [
    { cropId: "gloomgourd", position: [0, 0] },
    { cropId: "gloomgourd", position: [0, 2] },
    { cropId: "gloomgourd", position: [1, 0] },
    { cropId: "gloomgourd", position: [1, 2] },
  ]
);

const flowsFile = (script: string, plots = 1) =>
  JSON.stringify({ kind: "skyshards-greenhouse-flows", version: 1, plots: Array.from({ length: plots }, (_, i) => ({ id: i + 1, flow: staticFlow(GLOOM), script: { source: script } })) });

type J = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

describe("item measures", () => {
  const engine = createEngine();
  const direct = (seed: number, cycles: number) => {
    const sc: Scenario = { plots: [{ id: 1, flow: staticFlow(GLOOM) }], startingInventory: {}, settings: { ...defaultSettings(), seed } };
    let state = engine.initState(sc).state;
    state = engine.run(state, cycles, { retainEvents: "none" }).state;
    const days = state.summary.elapsedSeconds / 86400;
    return { made: (state.ledger.gloomgourd?.produced ?? 0) / days, harvested: (state.summary.harvested.gloomgourd ?? 0) / days, spawned: (state.summary.spawned.gloomgourd ?? 0) / days };
  };

  it("sweep --by made/harvested/spawned --item equals the engine's own counts per day", async () => {
    const want = direct(12345, 200);
    for (const by of ["made", "harvested", "spawned"] as const) {
      const out = (await cli(["sweep", GLOOM, "--by", by, "--item", "gloomgourd", "--seeds", "1", "--cycles", "200", "--every", "1"])).json as J;
      expect(out.metric).toMatch(/Gloomgourd/);
      expect(out.frequencies[0].median).toBeCloseTo(want[by], 1);
      expect(want[by]).toBeGreaterThan(0);
    }
  });

  it("--by used counts placed items, and compare takes item measures", async () => {
    const jelly = encodeDesign([{ cropId: "magic_jellybean", position: [4, 4] }], []);
    const used = (await cli(["sweep", jelly, "--by", "used", "--item", "magic_jellybean", "--stock", "plenty", "--seeds", "1", "--cycles", "200", "--every", "1"])).json as J;
    expect(used.frequencies[0].median).toBe(0); // the starting layout is free and a Jellybean never decays
    const cmp = (await cli(["compare", GLOOM, GLOOM, "--by", "made", "--item", "gloomgourd", "--seeds", "3", "--cycles", "200"])).json as J;
    expect(cmp.frequencies[0].differences[0]).toMatchObject({ meanDiff: 0, verdict: "tie" });
  });

  it("says what is missing or misplaced", async () => {
    expect(((await cli(["sweep", GLOOM, "--by", "made"])).json as J).error).toMatch(/needs --item/);
    expect(((await cli(["sweep", GLOOM, "--item", "wheat"])).json as J).error).toMatch(/--item only applies/);
    expect(((await cli(["sweep", GLOOM, "--by", "made", "--item", "nonsense"])).json as J).error).toMatch(/Unknown item/);
  });
});

describe("script check: JavaScript globals the language lacks", () => {
  it("every listed name really is undefined at run time, and the check flags it", async () => {
    for (const name of Object.keys(MISSING_GLOBALS)) {
      const source = `function onStart() { const x = ${name}; }\n`;
      const ctx = testCtx({ files: { "s.js": source, "f.json": flowsFile(source) } });
      const chk = (await cli("script check s.js", ctx)).json as J;
      expect(chk.ok, name).toBe(false);
      expect(chk.problems[0].message, name).toContain(`"${name}" does not exist`);
      const run = (await cli("run f.json --cycles 2", ctx)).json as J;
      expect(run.scripts.stopped.message, name).toBe(`"${name}" is not defined`);
    }
  });

  it("flags Math.random but not other Math members, comments, property names or a script's own variable", async () => {
    const bad = "function onStart() {\n  const r = Math.random();\n}\n";
    const ok = "// Object and console are mentioned here only\nlet Map = 3;\nfunction onStart() {\n  const o = { Date: 1 };\n  log(Math.floor(2.5) + o.Date + Map);\n  /* Math.random() */\n}\n";
    const ctx = testCtx({ files: { "bad.js": bad, "ok.js": ok } });
    const b = (await cli("script check bad.js", ctx)).json as J;
    expect(b.ok).toBe(false);
    expect(b.problems[0]).toMatchObject({ line: 2 });
    expect(b.problems[0].message).toMatch(/Math\.random\(\) is refused/);
    expect(((await cli("script check ok.js", ctx)).json as J).ok).toBe(true);
  });
});

describe("leaderboard check", () => {
  it("names pause() and fail() with their lines, since a seed that reaches one fails", async () => {
    const script = "function onCycleEnd() {\n  if (cycle > 5) pause();\n  if (cycle > 900) fail(\"too slow\");\n}\n";
    const ctx = testCtx({ files: { "f.json": flowsFile(script, 2), "clean.json": flowsFile("function onTick() {}\n") } });
    const out = (await cli("leaderboard check f.json", ctx)).json as J;
    expect(out.ok).toBe(true);
    expect(out.wouldFailIfReached).toEqual(["Plot 1's script calls pause() on line 2", "Plot 1's script calls fail() on line 3", "Plot 2's script calls pause() on line 2", "Plot 2's script calls fail() on line 3"]);
    expect(((await cli("leaderboard check clean.json", ctx)).json as J).wouldFailIfReached).toBeUndefined();
  });
});

describe("a one-plot flows file on several plots", () => {
  it("--plots copies the flow and its script; a file with more plots refuses", async () => {
    const ctx = testCtx({ files: { "one.json": flowsFile("function onTick() {}\n"), "two.json": flowsFile("function onTick() {}\n", 2) } });
    const made = (await cli("flows make one.json --plots 3 --flows-only", ctx)).json as J;
    expect(made.plots.map((p: J) => p.id)).toEqual([1, 2, 3]);
    expect(made.plots.every((p: J) => p.script.source === "function onTick() {}\n" && p.flow.steps[0].layout.code === GLOOM)).toBe(true);
    const one = (await cli("run one.json --cycles 100", ctx)).json as J;
    const three = (await cli("run one.json --plots 3 --cycles 100", ctx)).json as J;
    expect(one.setup.plots).toBe(1);
    expect(three.setup.plots).toBe(3);
    expect(((await cli("run two.json --plots 3", ctx)).json as J).error).toMatch(/has 2 plots already/);
  });
});

describe("data priorities", () => {
  it("lists every default priority once", async () => {
    const out = (await cli("data priorities")).json as J;
    const rows = out.priorities as { priority: number; plants: string[] }[];
    expect(Object.fromEntries(rows.flatMap((r) => r.plants.map((id) => [id, r.priority] as const)))).toEqual(DEFAULT_PRIORITIES);
    expect(rows[0].priority).toBe(100);
    expect(rows[0].plants).toContain("all_in_aloe");
  });
});

describe("trace", () => {
  it("shows the script's log lines of that cycle", async () => {
    const ctx = testCtx({ files: { "f.json": flowsFile("function onTick() {\n  if (cycle === 3) log(\"hello from cycle 3\");\n}\n") } });
    expect(((await cli("trace f.json --cycle 3", ctx)).json as J).scriptLogThisCycle).toEqual(["plot 1: hello from cycle 3"]);
    expect(((await cli("trace f.json --cycle 4", ctx)).json as J).scriptLogThisCycle).toBeUndefined();
  });
});

describe("schedules in sweep and compare", () => {
  const engine = createEngine();
  const runWith = (activity: Scenario["settings"]["activity"], seed: number, cycles: number) => {
    const sc: Scenario = { plots: [{ id: 1, flow: staticFlow(GLOOM) }], startingInventory: {}, settings: { ...defaultSettings(), seed, activity } };
    const state = engine.run(engine.initState(sc).state, cycles, { retainEvents: "none" }).state;
    return state.summary.profit / (state.summary.elapsedSeconds / 86400);
  };

  it("--online runs those hours in every run (it used to be silently replaced by every cycle)", async () => {
    const want = runWith({ kind: "windows", windows: [{ from: 7, to: 8 }, { from: 19, to: 20 }] }, 12345, 300);
    const everyCycle = runWith({ kind: "everyN", n: 1, offset: 0 }, 12345, 300);
    expect(want).not.toBeCloseTo(everyCycle, 0);
    for (const cmd of [["sweep", GLOOM], ["compare", GLOOM, GLOOM]]) {
      const out = (await cli([...cmd, "--online", "7-8,19-20", "--seeds", "1", "--cycles", "300"])).json as J;
      const row = cmd[0] === "sweep" ? out.frequencies[0] : out.frequencies[0].variants[0];
      expect(row.median, cmd[0]).toBeCloseTo(want, -1);
      expect(out.setup.online).toMatch(/07:00-08:00, 19:00-20:00/);
      expect(row.hoursBetweenLogins).toBeGreaterThan(8);
      expect(out.frequencies[0].every).toBeUndefined();
    }
  });

  it("--every-hours becomes whole cycles from the scenario's own cycle length, in run, sweep and compare", async () => {
    const hoursPerCycle = ((await cli(["run", GLOOM, "--cycles", "200"])).json as J).hoursPerCycle as number;
    const n = Math.max(1, Math.round(12 / hoursPerCycle));
    const want = runWith({ kind: "everyN", n, offset: 0 }, 12345, 300);
    const run = (await cli(["run", GLOOM, "--every-hours", "12", "--cycles", "300"])).json as J;
    expect(run.setup.online).toBe(`every ${n} cycles`);
    expect(run.setup.everyHours).toContain(`every ${n} cycles`);
    expect(run.money.coinsPerDay).toBeCloseTo(want, -1);
    const cmp = (await cli(["compare", GLOOM, GLOOM, "--every-hours", "12", "--seeds", "1", "--cycles", "300"])).json as J;
    expect(cmp.frequencies[0].variants[0].median).toBeCloseTo(want, -1);
    expect(cmp.frequencies[0].variants[0].hoursBetweenLogins).toBeCloseTo(n * hoursPerCycle, 0);
    expect(((await cli(["run", GLOOM, "--every-hours", "12", "--every", "2"])).json as J).error).toMatch(/one of --every, --every-hours and --online/);
    expect(((await cli(["compare", GLOOM, GLOOM, "--every-hours", "12", "--every", "2"])).json as J).error).toMatch(/not both/);
  });
});

describe("compare --stock-for", () => {
  it("gives one variant its own stock and says the stocks differ", async () => {
    const jelly = encodeDesign([{ cropId: "magic_jellybean", position: [4, 4] }, { cropId: "wheat", position: [4, 5] }], []);
    const out = (await cli(["compare", `a=${jelly}`, `b=${jelly}`, "--stock-for", "b=plenty", "--seeds", "2", "--cycles", "200"])).json as J;
    expect(out.setup.stock).toBe("empty");
    expect(out.variants[1].setupDiffersFromFirst.stock).toBe("plenty of magic_jellybean");
    expect(out.notes.join(" ")).toMatch(/start with different stock/);
    expect(((await cli(["compare", `a=${jelly}`, `b=${jelly}`, "--stock-for", "c=plenty"])).json as J).error).toMatch(/VARIANT is one of a, b/);
  });
});

describe("flows that go round their steps", () => {
  const loop = (n: number) =>
    JSON.stringify({
      kind: "skyshards-greenhouse-flows",
      version: 1,
      plots: [{ id: 1, flow: { loop: true, startIndex: 0, steps: [{ id: "a", layout: { code: GLOOM }, exits: [{ when: [{ kind: "cycles", n }] }] }, { id: "b", layout: { code: GLOOM }, exits: [{ when: [{ kind: "cycles", n }] }] }] } }],
    });

  it("counts round trips and warns when a run holds too few of them", async () => {
    const ctx = testCtx({ files: { "slow.json": loop(100), "fast.json": loop(5) } });
    const slow = (await cli("run slow.json --cycles 500", ctx)).json as J;
    expect(slow.notes.join(" ")).toMatch(/went round its steps only 2 times in 500 cycles/);
    expect(slow.notes.join(" ")).toMatch(/--cycles 3000/);
    const fast = (await cli("run fast.json --cycles 500", ctx)).json as J;
    expect((fast.notes ?? []).join(" ")).not.toMatch(/went round/);
    const sweep = (await cli("sweep slow.json --seeds 1 --cycles 500 --every 1", ctx)).json as J;
    expect(sweep.frequencies[0].roundTrips).toBe(2);
    expect(sweep.notes.join(" ")).toMatch(/went round its steps only 2 times/);
    const cmp = (await cli("compare slow.json fast.json --seeds 2 --cycles 500", ctx)).json as J;
    expect(cmp.frequencies[0].variants.map((v: J) => v.roundTrips)).toEqual([2, 50]); // "a" is entered at cycles 0, 10, ..., 500
    expect(cmp.notes.join(" ")).toMatch(/went round its steps only 2 times/);
    // A static layout never goes round: no figure, no note.
    expect(((await cli(["sweep", GLOOM, "--seeds", "1", "--cycles", "200", "--every", "1"])).json as J).frequencies[0].roundTrips).toBeUndefined();
  });
});

describe("what PowerShell does to arguments", () => {
  it("a list of numbers split at its commas is put back together", async () => {
    const whole = (await cli(["sweep", GLOOM, "--seeds", "1", "--cycles", "100", "--every", "1,2,4"])).json as J;
    const split = (await cli(["sweep", GLOOM, "--seeds", "1", "--cycles", "100", "--every", "1", "2", "4"])).json as J;
    expect(split.frequencies.map((f: J) => f.every)).toEqual([1, 2, 4]);
    expect(split.frequencies).toEqual(whole.frequencies);
    // In "run", --every is one number: the rest are joined too, and the error then names the option.
    expect(((await cli(["run", GLOOM, "--every", "1", "2"])).json as J).error).toMatch(/--every must be a whole number/);
  });

  it("other comma values split by a wrapper function are put back too", () => {
    const opts = [{ flag: "--rect R0,C0:R1,C1 ...", help: "" }, { flag: "--set ROW,COL=KIND ...", help: "" }, { flag: "--online HOURS", help: "" }, { flag: "--nudge ROWS,COLS", help: "" }, { flag: "--cycles N", help: "" }, { flag: "--seeds N", help: "" }];
    const a = parseArgs(["file.json", "--rect", "0", "0:4", "4", "--rect", "5", "5:6", "6", "--set", "4", "5=wheat", "--online", "7-8", "19-20", "--nudge=-1", "0", "--cycles", "2000", "--seeds", "5", "other.json"], opts);
    expect(a.flags).toEqual({ rect: ["0,0:4,4", "5,5:6,6"], set: ["4,5=wheat"], online: "7-8,19-20", nudge: "-1,0", cycles: "2000", seeds: "5" });
    expect(a._).toEqual(["file.json", "other.json"]);
    // Already whole values stay as they are.
    expect(parseArgs(["--rect", "0,0:4,4", "--cycles", "2000", "f.json"], opts)).toEqual({ _: ["f.json"], flags: { rect: ["0,0:4,4"], cycles: "2000" } });
  });

  it("other extra arguments get a hint about quoting", async () => {
    const res = await cli(["leaderboard", "check", "f.json", "2", "3"], testCtx({ files: { "f.json": "{}" } }));
    expect(res.code).toBe(2);
    expect((res.json as J).hint).toMatch(/PowerShell split a value at its commas/);
    // A list of words (--kind destroyed,decayed) cannot be mended, but the hint says what happened.
    const words = await cli(["events", GLOOM, "--kind", "destroyed", "decayed"]);
    expect(words.code).toBe(2);
    expect((words.json as J).hint).toMatch(/split a value at its commas/);
    // A second file is not mistaken for one.
    expect(((await cli(["events", GLOOM, "other.flows.json"])).json as J).hint).not.toMatch(/commas/);
  });
});

describe("a result file as a layout", () => {
  it("layout commands and run read the layout out of a file written with --out", async () => {
    const ctx = testCtx();
    await cli(["layout", "show", GLOOM, "--cells", "--out", "shown.json"], ctx);
    ctx.files.set("/work/solved.json", JSON.stringify({ status: "OPTIMAL", score: 1, layout: { targets: { gloomgourd: 4 }, code: GLOOM, links: {} } }));
    for (const file of ["shown.json", "solved.json"]) {
      expect(((await cli(["layout", "check", file, "--brief"], ctx)).json as J).targetsThatCanSpawn, file).toBe("4 of 4");
      expect(((await cli(["run", file, "--cycles", "50"], ctx)).json as J).setup.plots, file).toBe(1);
    }
  });
});

describe("a flows file where a layout is expected", () => {
  it("is named as such, with the commands that take one", async () => {
    const ctx = testCtx({ files: { "f.json": flowsFile("function onTick() {}\n") } });
    const res = await cli("layout check f.json", ctx);
    expect(res.code).toBe(1);
    expect((res.json as J).error).toMatch(/This is a flows file/);
    expect((res.json as J).hint).toMatch(/flows show FILE --step/);
  });
});

describe("help for a command group", () => {
  it("lists the subcommands and says how to see one", async () => {
    const out = (await cli("help stats")).stdout;
    expect(out).toContain("stats import:");
    expect(out).toContain('help stats import" shows');
  });
});
