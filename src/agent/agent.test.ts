// Tests for the agent CLI's shared pieces: dispatch and option parsing (main.ts, core.ts), layouts
// (layout.ts, commands/layout.ts), game data (commands/data.ts) and scenario building (scenario.ts).
import { describe, expect, it, vi } from "vitest";
import { importFlows } from "../components/simulator/scenarioEdit";
import { applyRules } from "../leaderboard/rules";
import { TIER_STATS } from "../leaderboard/tiers";
import { DEFAULT_PLAYER_STATS, DEFAULT_POLICIES, defaultSettings, sanityCheck, scenarioFromShareCodes, type Scenario } from "../simulator";
import { decodeDesign, encodeDesign } from "../utilities/designEncoding";
import { COMMANDS } from "./commands";
import { cellOf, data, decodeText, flagSpec, kindId, nearest, parseArgs, prettyJson, sig } from "./core";
import { decodeLayout, encodeLayout, layoutFromJson, picture } from "./layout";
import { COMMON_OPTIONS } from "./main";
import { engine, placedItemsOf, scenarioFromArgs } from "./scenario";
import { cli, testCtx } from "./testCtx";

// These tests run real simulations: a few hundred milliseconds each alone, more on a busy machine.
vi.setConfig({ testTimeout: 30_000 });

// A small real layout: two melons and a pumpkin around gloomgourd targets (the solver's 3 x 3 answer).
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

// A layout with a placed (paid) item: a magic jellybean next to a wheat.
const PLACED = encodeDesign(
  [
    { cropId: "magic_jellybean", position: [4, 4] },
    { cropId: "wheat", position: [4, 5] },
  ],
  []
);

const args = (argv: string[], groups: string[] = ["scenario"]) => parseArgs(argv, [...groups.flatMap((g) => COMMANDS.groups[g]), ...COMMON_OPTIONS]);

describe("commands table", () => {
  it("has unique names, documented options that parse, and known groups", () => {
    const names = COMMANDS.list.map((c) => c.name);
    expect(new Set(names).size).toBe(names.length);
    for (const c of COMMANDS.list) {
      expect(c.summary.length, c.name).toBeGreaterThan(10);
      expect(c.usage.length, c.name).toBeGreaterThan(0);
      for (const u of c.usage) expect(u.startsWith(c.name), `${c.name}: usage "${u}"`).toBe(true);
      for (const g of c.groups ?? []) expect(COMMANDS.groups[g], `${c.name}: group ${g}`).toBeDefined();
      const all = [...(c.options ?? []), ...(c.groups ?? []).flatMap((g) => COMMANDS.groups[g]), ...COMMON_OPTIONS].map((o) => flagSpec(o.flag).name);
      expect(new Set(all).size, `${c.name}: an option is documented twice (${all.filter((n, i) => all.indexOf(n) !== i).join(", ")})`).toBe(all.length);
    }
  });

  it("no command name is the first word of a two-word command", () => {
    const names = COMMANDS.list.map((c) => c.name);
    for (const n of names.filter((x) => x.includes(" "))) expect(names).not.toContain(n.split(" ")[0]);
  });
});

describe("main", () => {
  it("prints the overview with every command, and help for one", async () => {
    const top = await cli("help");
    expect(top.code).toBe(0);
    for (const c of COMMANDS.list) expect(top.stdout).toContain(c.name);
    const one = await cli("help layout show");
    expect(one.stdout).toContain("layout show <layout>");
    expect(one.stdout).toContain("--cells");
    expect((await cli("layout show --help")).stdout).toBe(one.stdout);
    // Shared option groups are named in a command's help and explained once, by "help <group>".
    const run = (await cli("help run")).stdout;
    expect(run).toContain("--stock plenty|N|ITEM=N|owned");
    expect(run).toContain('(explained by "help scenario")');
    // Listing the groups in full would take well over 100 lines; the command's own notes take about 45.
    expect(run.split("\n").length).toBeLessThan(60);
    const scenario = (await cli("help scenario")).stdout;
    expect(scenario).toContain("Starting inventory.");
    expect(scenario).toContain("Accepted by: ");
    for (const g of Object.keys(COMMANDS.groups)) expect((await cli(["help", g])).code, g).toBe(0);
    expect((await cli("help layout")).stdout).toContain("[row, col]");
  });

  it("rejects unknown commands, subcommands and options with the nearest name, exit code 2", async () => {
    const a = await cli("layuot show x");
    expect(a.code).toBe(2);
    const b = await cli("layout sho x");
    expect(b.code).toBe(2);
    expect((b.json as { hint: string }).hint).toContain("layout show");
    const c = await cli(["layout", "show", GLOOM, "--cels"]);
    expect(c.code).toBe(2);
    expect((c.json as { hint: string }).hint).toContain("--cells");
  });

  it("writes --out and prints --compact on one line", async () => {
    const ctx = testCtx();
    const res = await cli(["layout", "show", GLOOM, "--compact", "--out", "x/out.json"], ctx);
    expect(res.stdout.includes("\n")).toBe(false);
    expect(ctx.files.get("/work/x/out.json")).toBe(`${res.stdout}\n`);
  });

  it("a code cut short gets a plain message, never an internal error", async () => {
    // (Extra characters after a complete code are ignored by the site's decoder too, so they are not an error.)
    for (const bad of [GLOOM.slice(0, 12), GLOOM.slice(0, GLOOM.length - 6), "hello"]) {
      const res = await cli(["layout", "show", bad]);
      expect(res.code).toBe(1);
      const err = (res.json as { error: string }).error;
      expect(err).toMatch(/is not a layout code or link/);
      expect(err).not.toMatch(/undefined|Cannot read|unexpected end|incorrect header/i);
    }
  });

  it("commands that value nothing accept the price options and note that they are unused", async () => {
    const ctx = testCtx({ files: { "p.json": "{}" } });
    const res = await cli(["check", GLOOM, "--prices", "p.json", "--sell", "instant"], ctx);
    expect(res.code, res.stdout).toBe(0);
    expect(ctx.notes.join("\n")).toMatch(/--prices, --sell are not used here/);
    expect(ctx.fetched).toEqual([]);
    // A typo is still a typo.
    expect((await cli(["check", GLOOM, "--pricse", "p.json"])).code).toBe(2);
  });

  it("turns an unexpected exception into an error document, not a crash", async () => {
    const { main } = await import("./main");
    const ctx = testCtx();
    const res = await main(["boom"], ctx, "x", [{ name: "boom", summary: "throws for the test", usage: ["boom"], run: () => { throw new TypeError("kaput"); } }], {});
    expect(res.code).toBe(1);
    expect(JSON.parse(res.stdout).error).toContain("kaput");
    expect(ctx.notes.join("\n")).toContain("kaput");
  });
});

describe("core helpers", () => {
  it("parses repeated, valued and boolean options", () => {
    const a = parseArgs(["f.json", "--stat", "a=1", "--stat=b=2", "--seed", "7", "--compact"], [{ flag: "--stat K=V ...", help: "" }, { flag: "--seed N", help: "" }, { flag: "--compact", help: "" }]);
    expect(a._).toEqual(["f.json"]);
    expect(a.flags).toEqual({ stat: ["a=1", "b=2"], seed: "7", compact: true });
    expect(() => parseArgs(["--seed"], [{ flag: "--seed N", help: "" }])).toThrow(/needs a value/);
    expect(() => parseArgs(["--seed", "1", "--seed", "2"], [{ flag: "--seed N", help: "" }])).toThrow(/twice/);
  });

  it("accepts ids and names for kinds, and suggests on a typo", () => {
    expect(kindId("Chorus Fruit")).toBe("chorus_fruit");
    expect(kindId("all-in aloe")).toBe("all_in_aloe");
    expect(kindId("do_not_eat_shroom")).toBe("do_not_eat_shroom");
    expect(() => kindId("chorus_friut")).toThrow(/Unknown plant/);
    expect(nearest("chorus_friut", data.mutationIds)).toBe("chorus_fruit");
    expect(cellOf("4,7")).toEqual([4, 7]);
    expect(() => cellOf("10,0")).toThrow(/Bad cell/);
  });

  it("reads UTF-8 and UTF-16 text files, with or without a byte-order mark", async () => {
    const text = `{"inputs":{"wheat":[[0,0]]},"targets":{}}`;
    const utf16 = (s: string, be = false) => Uint8Array.from([...s].flatMap((ch) => (be ? [0, ch.charCodeAt(0)] : [ch.charCodeAt(0), 0])));
    const utf8 = new TextEncoder().encode(text);
    for (const bytes of [utf8, Uint8Array.from([0xef, 0xbb, 0xbf, ...utf8]), Uint8Array.from([0xff, 0xfe, ...utf16(text)]), Uint8Array.from([0xfe, 0xff, ...utf16(text, true)]), utf16(text)]) {
      expect(decodeText(bytes)).toBe(text);
    }
    expect(decodeText(new TextEncoder().encode("Größe ✓"))).toBe("Größe ✓");
    // What Windows PowerShell 5.1 writes with ">": UTF-16 LE with a mark.
    const ctx = testCtx({ files: { "l.json": Uint8Array.from([0xff, 0xfe, ...utf16(text)]) } });
    expect(((await cli("layout show l.json", ctx)).json as { inputs: unknown }).inputs).toEqual({ wheat: 1 });
  });

  it("rounds to significant digits and keeps short JSON on one line", () => {
    expect(sig(39_312_345.6)).toBe(39312346);
    expect(sig(0.0123456)).toBe(0.01235);
    expect(sig(12.3456)).toBe(12.35);
    expect(prettyJson({ a: [1, 2], b: { c: "x" } })).toBe('{ "a": [1, 2], "b": { "c": "x" } }');
    const long = prettyJson({ rows: Array.from({ length: 30 }, (_, i) => ({ i, text: "some words here" })) });
    expect(long.split("\n").length).toBeGreaterThan(30);
    expect(JSON.parse(long).rows).toHaveLength(30);
  });
});

describe("layouts", () => {
  it("round-trips a code through JSON and back, matching the site's codec", () => {
    const layout = decodeLayout(GLOOM);
    expect(layout).toEqual({ inputs: { pumpkin: [[1, 1]], melon: [[0, 1], [2, 1]] }, targets: { gloomgourd: [[0, 0], [0, 2], [1, 0], [1, 2]] } });
    const again = decodeDesign(encodeLayout(layout));
    const sort = <T extends { cropId: string; position: [number, number] }>(l: T[]) => [...l].sort((a, b) => a.cropId.localeCompare(b.cropId) || a.position[0] - b.position[0] || a.position[1] - b.position[1]);
    expect(sort(again.inputs)).toEqual(sort(decodeDesign(GLOOM).inputs));
    expect(sort(again.targets)).toEqual(sort(decodeDesign(GLOOM).targets));
  });

  it("reads a code from any link form", () => {
    for (const link of [`https://greenhouse.skyshards.com/designer?layout=${GLOOM}`, `https://api.skyshards.com/share/${GLOOM}`, `  ${GLOOM}  `]) {
      expect(decodeLayout(link)).toEqual(decodeLayout(GLOOM));
    }
  });

  it("reads the picture form, with names for kinds and a large plant drawn as one cell or all of them", () => {
    const rows = ["AaA.......", "AbA.......", ".a........", "..........", "..........", "..........", "..........", "..........", "..........", ".........."];
    // Same plot; the kinds are listed in the order the picture meets them, so compare the cells, not the code.
    expect(layoutFromJson({ rows, inputs: { a: "Melon", b: "pumpkin" }, targets: { A: "Gloomgourd" } })).toEqual({ inputs: { melon: [[0, 1], [2, 1]], pumpkin: [[1, 1]] }, targets: decodeLayout(GLOOM).targets });
    const big = data.mutationIds.find((id) => data.mutations[id].size === 2)!;
    const one = layoutFromJson({ rows: ["x.........", ...Array(9).fill("..........")], inputs: { x: big } });
    const full = layoutFromJson({ rows: ["xx........", "xx........", ...Array(8).fill("..........")], inputs: { x: big } });
    expect(full).toEqual(one);
    expect(picture(one).rows.slice(0, 2)).toEqual(["aa........", "aa........"]);
  });

  it("refuses overlaps, off-plot cells and targets that are not mutations", async () => {
    expect(() => encodeLayout({ inputs: { wheat: [[0, 0], [0, 0]] }, targets: {} })).toThrow(/overlaps/);
    expect(() => encodeLayout({ inputs: { wheat: [[0, 10]] }, targets: {} })).toThrow(/does not fit/);
    expect(() => layoutFromJson({ inputs: {}, targets: { wheat: [[0, 0]] } })).toThrow(/Unknown mutation/);
    const ctx = testCtx({ files: { "bad.json": JSON.stringify({ inputs: { wheat: [[0, 0], [0, 0]] }, targets: {} }) } });
    const res = await cli("layout show bad.json", ctx);
    expect(res.code).toBe(0);
    expect((res.json as { issues: string[]; code?: string }).issues[0]).toMatch(/overlaps/);
    expect((res.json as { code?: string }).code).toBeUndefined();
  });

  it("layout show prints counts, a picture, the code and links", async () => {
    const res = await cli(["layout", "show", `https://greenhouse.skyshards.com/designer?layout=${GLOOM}`, "--cells"]);
    const out = res.json as { targets: Record<string, number>; inputs: Record<string, number>; code: string; links: { designer: string }; picture: string[]; layout: unknown };
    expect(out.targets).toEqual({ gloomgourd: 4 });
    expect(out.inputs).toEqual({ pumpkin: 1, melon: 2 });
    expect(out.links.designer).toBe(`https://greenhouse.skyshards.com/designer?layout=${out.code}`);
    expect(decodeLayout(out.code)).toEqual(decodeLayout(GLOOM));
    expect(out.picture[1]).toBe("0 | A b A . . . . . . .");
    expect(out.layout).toEqual(decodeLayout(GLOOM));
  });

  it("layout check agrees with the engine's Sanity Check for every target", async () => {
    const res = await cli(["layout", "check", GLOOM]);
    const out = res.json as { valid: boolean; targetsThatCanSpawn: string; targets: { target: string; cell: [number, number]; canSpawn: boolean; chancePercent: number }[]; spawnsOutsideTargets: unknown };
    expect(out.valid).toBe(true);
    expect(out.targetsThatCanSpawn).toBe("4 of 4");
    const state = engine.initState(scenarioFromShareCodes([GLOOM])).state;
    for (const t of out.targets) {
      const entry = sanityCheck(state, data, 1, t.cell[0], t.cell[1]).entries.find((e) => e.mutationId === t.target)!;
      expect(t.canSpawn).toBe(entry.canSpawn);
      expect(t.chancePercent).toBeCloseTo(entry.chance * 100, 2);
    }
    // (2,0) and (2,2) touch a melon and the pumpkin too, but a cell nothing was ever put on is air: no spawn.
    expect(out.spawnsOutsideTargets).toBe("none");
    // With farmland painted there, gloomgourd spawns on them although they are not targets.
    const painted = { ...decodeLayout(GLOOM), ground: [{ ground: "farmland", row: 2, col: 0 }, { ground: "farmland", row: 2, col: 2 }] };
    const ctx = testCtx({ files: { "painted.json": JSON.stringify(painted) } });
    expect(((await cli("layout check painted.json", ctx)).json as { spawnsOutsideTargets: unknown }).spawnsOutsideTargets).toMatchObject({ gloomgourd: { cells: 2 } });
  });

  it("re-encoding a decoded code gives the same code back", () => {
    for (const code of [GLOOM, PLACED]) expect(encodeLayout(decodeLayout(code))).toBe(code);
  });

  it("layout check explains a target that cannot spawn", async () => {
    const alone = encodeDesign([], [{ cropId: "gloomgourd", position: [5, 5] }]);
    const out = (await cli(["layout", "check", alone])).json as { targetsThatCanSpawn: string; problemTargets: { why: string[] }[] };
    expect(out.targetsThatCanSpawn).toBe("0 of 1");
    expect(out.problemTargets[0].why.join(" ")).toMatch(/pumpkin|melon|required/i);
  });

  it("layout edit places, clears, swaps and rotates", async () => {
    const edited = (await cli(["layout", "edit", GLOOM, "--clear", "0,0", "--set", "5,5=wheat", "--target", "2,0=gloomgourd", "--swap", "melon=wild_rose", "--cells"])).json as { layout: unknown };
    expect(edited.layout).toEqual({ inputs: { pumpkin: [[1, 1]], wheat: [[5, 5]], wild_rose: [[0, 1], [2, 1]] }, targets: { gloomgourd: [[0, 2], [1, 0], [1, 2], [2, 0]] } });
    const turned = (await cli(["layout", "edit", GLOOM, "--rotate", "cw", "--cells"])).json as { layout: { inputs: Record<string, number[][]> } };
    expect(turned.layout.inputs.pumpkin).toEqual([[1, 8]]);
    expect((await cli(["layout", "edit", GLOOM, "--nudge=-1,0"])).code).toBe(1);
    expect((await cli(["layout", "edit", GLOOM, "--set", "5,5"])).code).toBe(2);
  });
});

describe("data", () => {
  it("data show reports the game data's own values", async () => {
    const out = (await cli("data show chorus_fruit")).json as Record<string, unknown>;
    const m = data.mutations.chorus_fruit;
    expect(out.requirements).toEqual(Object.fromEntries(m.requirements.map((r) => [r.crop, r.count])));
    expect(out.growthStages).toBe(m.growthStages);
    expect(out.spawnWeight).toBe(m.spawnWeight);
    expect((out.drops as Record<string, number>).chorus_fruit).toBe(1);
    expect((await cli(["data", "show", "Wheat", "blastberry"])).json).toHaveLength(2);
    expect((await cli("data show chorus_friut")).code).toBe(2);
  });

  it("data list covers every crop and mutation exactly once", async () => {
    const out = (await cli("data list")).json as { baseCrops: Record<string, string>; placedItemsThatAreNotMutations: Record<string, string>; mutations: Record<string, Record<string, string>> };
    expect([...Object.keys(out.baseCrops), ...Object.keys(out.placedItemsThatAreNotMutations)].sort()).toEqual([...data.cropIds].sort());
    expect(Object.values(out.mutations).flatMap((r) => Object.keys(r)).sort()).toEqual([...data.mutationIds].sort());
  });
});

describe("scenarioFromArgs", () => {
  const base = (): Scenario => ({ plots: [], startingInventory: {}, settings: defaultSettings() });

  it("a bare layout gives the site's default scenario on one plot, or on --plots", () => {
    const one = scenarioFromArgs(testCtx(), args([]), GLOOM).scenario;
    expect(one.plots).toHaveLength(1);
    expect(one.settings).toEqual(defaultSettings());
    expect(one.startingInventory).toEqual({});
    expect(scenarioFromArgs(testCtx(), args(["--plots", "3"]), GLOOM).scenario.plots.map((p) => p.id)).toEqual([1, 2, 3]);
    expect(scenarioFromArgs(testCtx(), args(["--layout", GLOOM, "--layout", PLACED]), undefined).scenario.plots).toHaveLength(2);
  });

  it("takes a layout JSON file, or a file holding a code, where a flows file is expected", () => {
    const layout = JSON.stringify({ inputs: { pumpkin: [[1, 1]], melon: [[0, 1], [2, 1]] }, targets: { gloomgourd: [[0, 0], [0, 2], [1, 0], [1, 2]] } });
    const ctx = testCtx({ files: { "l.json": layout, "code.txt": `${GLOOM}\n` } });
    const want = scenarioFromArgs(testCtx(), args(["--plots", "2"]), GLOOM).scenario;
    expect(scenarioFromArgs(ctx, args(["--plots", "2"]), "l.json").scenario).toEqual(want);
    expect(scenarioFromArgs(ctx, args(["--plots", "2"]), "code.txt").scenario).toEqual(want);
    expect(() => scenarioFromArgs(ctx, args([]), "nope.json")).toThrow(/does not exist/);
  });

  it("reads a flows file exactly as the Simulator's import does", () => {
    const file = {
      kind: "skyshards-greenhouse-flows",
      version: 2,
      plots: [{ id: 2, flow: { steps: [{ id: "a", layout: { code: GLOOM }, exits: [{ when: [{ kind: "cycles", n: 5 }] }] }], loop: true, startIndex: 0 }, script: { source: "function onTick() {}" } }],
      startingInventory: { magic_jellybean: 3 },
      settings: { seed: 99, activity: { kind: "everyN", n: 4, offset: 0 }, playerStats: { cropGrowth: 100 }, policies: { placedUpkeep: "replaceBeforeDecay" } },
    };
    const text = JSON.stringify(file);
    const got = scenarioFromArgs(testCtx({ files: { "f.json": text } }), args([]), "f.json").scenario;
    expect(got).toEqual(importFlows(base(), text));
    // PowerShell's UTF-8 BOM is tolerated.
    expect(scenarioFromArgs(testCtx({ files: { "f.json": `\uFEFF${text}` } }), args([]), "f.json").scenario).toEqual(got);
  });

  it("ignores the optional sections of a version 1 file, as the site does", () => {
    const v1 = JSON.stringify({ kind: "skyshards-greenhouse-flows", version: 1, plots: [{ id: 1, flow: { steps: [{ id: "a", layout: { code: GLOOM }, exits: [] }], loop: false, startIndex: 0 } }], startingInventory: { wheat: 5 }, settings: { seed: 4 } });
    const got = scenarioFromArgs(testCtx({ files: { "f.json": v1 } }), args([]), "f.json").scenario;
    expect(got.settings.seed).toBe(12345);
    expect(got.startingInventory).toEqual({});
  });

  it("layers options over the file: schedule, seed, stats, policies, config, stock, profile", () => {
    const ctx = testCtx({ files: { "stats.json": JSON.stringify({ playerStats: { cropGrowth: 120, farmingFortune: 1500, armorSet: "fermento" }, items: { magic_jellybean: 7, wheat: 2 } }) } });
    const sc = scenarioFromArgs(
      ctx,
      args(["--every", "4", "--seed", "7", "--stats", "stats.json", "--stat", "overbloom=50", "--policy", "placedUpkeep=replaceBeforeDecay", "--policy", "gate.clearRoots=false", "--config", "chorusOverflow=false", "--stock", "owned", "--stock", "fermento=9", "--profile", "normal"]),
      PLACED
    ).scenario;
    expect(sc.settings.activity).toEqual({ kind: "everyN", n: 4, offset: 0 });
    expect(sc.settings.seed).toBe(7);
    expect(sc.settings.playerStats).toEqual({ ...DEFAULT_PLAYER_STATS, cropGrowth: 120, farmingFortune: 1500, armorSet: "fermento", overbloom: 50 });
    expect(sc.settings.policies).toEqual({ ...DEFAULT_POLICIES, placedUpkeep: "replaceBeforeDecay", gateInteractions: { ...DEFAULT_POLICIES.gateInteractions, clearRoots: false } });
    expect(sc.settings.config.chorusOverflow).toBe(false);
    expect(sc.startingInventory).toEqual({ magic_jellybean: 7, wheat: 2, fermento: 9 });
    expect(sc.settings.profile).toBe("normal");
  });

  it("--stock owned refuses a stats file that lists no items, instead of running empty", () => {
    const ctx = testCtx({ files: { "none.json": JSON.stringify({ playerStats: { cropGrowth: 100 }, items: {} }), "off.json": JSON.stringify({ playerStats: { cropGrowth: 100 }, items: null }) } });
    expect(() => scenarioFromArgs(ctx, args(["--stats", "none.json", "--stock", "owned"]), PLACED)).toThrow(/lists no greenhouse items/);
    expect(() => scenarioFromArgs(ctx, args(["--stats", "off.json", "--stock", "owned"]), PLACED)).toThrow(/has no "items"/);
    expect(() => scenarioFromArgs(ctx, args(["--stock", "owned"]), PLACED)).toThrow(/needs --stats/);
  });

  it("--stock N stocks exactly the paid items the layouts place", () => {
    const sc = scenarioFromArgs(testCtx(), args(["--stock", "50", "--plots", "2"]), PLACED).scenario;
    expect(placedItemsOf(sc)).toEqual({ magic_jellybean: 2 });
    expect(sc.startingInventory).toEqual({ magic_jellybean: 50 });
    expect(scenarioFromArgs(testCtx(), args(["--stock", "50", "--stock", "none"]), PLACED).scenario.startingInventory).toEqual({});
    const plenty = scenarioFromArgs(testCtx(), args(["--stock", "plenty"]), PLACED);
    expect(plenty.scenario.startingInventory).toEqual({ magic_jellybean: 1_000_000 });
    expect(plenty.describe.stock).toBe("plenty of magic_jellybean");
  });

  it("--tier and --online set what they say", () => {
    const sc = scenarioFromArgs(testCtx(), args(["--tier", "mid", "--online", "7-9,22-2", "--start-hour", "6"]), GLOOM).scenario;
    expect(sc.settings.playerStats).toMatchObject(TIER_STATS.mid);
    expect(sc.settings.activity).toEqual({ kind: "windows", windows: [{ from: 7, to: 9 }, { from: 22, to: 2 }] });
    expect(sc.settings.playerStats.startTimeOfDay).toBe(6);
  });

  it("--rules gives the leaderboard's scenario", () => {
    const plain = scenarioFromArgs(testCtx(), args([]), PLACED).scenario;
    const ruled = scenarioFromArgs(testCtx(), args(["--rules", "ironman-kit", "--every", "3", "--seed", "5", "--tier", "high"]), PLACED).scenario;
    expect(ruled).toEqual(applyRules({ ...plain, settings: { ...plain.settings, seed: 5 } }, "borrow", 3, 5, "high"));
    expect(() => scenarioFromArgs(testCtx(), args(["--rules", "normal", "--stock", "5"]), PLACED)).toThrow(/cannot be combined/);
  });

  it("names what is wrong: unknown keys, bad values, missing input, an invalid layout", () => {
    const run = (argv: string[], positional: string | null = GLOOM, files: Record<string, string> = {}) => () => scenarioFromArgs(testCtx({ files }), args(argv), positional ?? undefined);
    expect(run(["--stat", "cropGrowht=5"])).toThrow(/unknown key "cropGrowht"/);
    expect(run(["--policy", "placedUpkeep=sometimes"])).toThrow(/invalid placedUpkeep/);
    expect(run(["--every", "0"])).toThrow(/whole number from 1/);
    expect(run(["--every", "2", "--online", "1-2"])).toThrow(/one of --every, --every-hours and --online/);
    expect(run([], null)).toThrow(/flows file or a layout/);
    expect(run([], "missing.json")).toThrow(/does not exist/);
    const bad = JSON.stringify({ plots: [{ id: 1, flow: { steps: [{ id: "a", label: "Grow", layout: { code: "not-a-code" }, exits: [] }], loop: false, startIndex: 0 } }] });
    expect(run([], "bad.json", { "bad.json": bad })).toThrow(/Plot 1/);
  });

  it("describes the setup: only what differs from the defaults", () => {
    const d = scenarioFromArgs(testCtx(), args(["--every", "4", "--stat", "cropGrowth=100", "--stock", "5"]), PLACED).describe;
    expect(d).toMatchObject({ plots: 1, profile: "ironman", online: "every 4 cycles", seed: 12345, stats: { differFromMax: { cropGrowth: 100 } }, stock: { magic_jellybean: 5 } });
    expect(scenarioFromArgs(testCtx(), args([]), GLOOM).describe).toMatchObject({ stats: "max (the site's defaults)", stock: "empty", online: "every cycle" });
  });
});
