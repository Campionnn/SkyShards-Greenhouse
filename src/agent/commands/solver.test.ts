// Tests for the local solver driver: Python detection, unzip, install, request building, result
// mapping and errors (solverEnv.ts, commands/solver.ts). No Python runs: `spawn` is a fake.
import { deflateRawSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import type { SolveRequest } from "../../types/greenhouse";
import { decodeDesign } from "../../utilities/designEncoding";
import { solverResultCells } from "../../utilities/layoutHandoff";
import { MAX_UNIQUE_CROPS as SITE_MAX_UNIQUE } from "../../components/calculator/uniqueCrops";
import type { SpawnOptions, SpawnResult } from "../core";
import { crc32, findPython, pythonInstallSteps, solverStatus, unzip } from "../solverEnv";
import { cli, testCtx, type TestCtx } from "../testCtx";
import { cellsPicture, MAX_UNIQUE_CROPS } from "./solver";

// ---- A zip built in the test ----------------------------------------------------------------

function makeZip(files: { name: string; data: string | Uint8Array; store?: boolean }[]): Uint8Array {
  const enc = new TextEncoder();
  const locals: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let offset = 0;
  for (const f of files) {
    const name = enc.encode(f.name);
    const raw = typeof f.data === "string" ? enc.encode(f.data) : f.data;
    const comp = f.store ? raw : new Uint8Array(deflateRawSync(raw));
    const crc = crc32(raw);
    const lh = new DataView(new ArrayBuffer(30));
    lh.setUint32(0, 0x04034b50, true);
    lh.setUint16(4, 20, true);
    lh.setUint16(8, f.store ? 0 : 8, true);
    lh.setUint32(14, crc, true);
    lh.setUint32(18, comp.length, true);
    lh.setUint32(22, raw.length, true);
    lh.setUint16(26, name.length, true);
    const local = new Uint8Array([...new Uint8Array(lh.buffer), ...name, ...comp]);
    const ch = new DataView(new ArrayBuffer(46));
    ch.setUint32(0, 0x02014b50, true);
    ch.setUint16(4, 20, true);
    ch.setUint16(6, 20, true);
    ch.setUint16(10, f.store ? 0 : 8, true);
    ch.setUint32(16, crc, true);
    ch.setUint32(20, comp.length, true);
    ch.setUint32(24, raw.length, true);
    ch.setUint16(28, name.length, true);
    ch.setUint32(42, offset, true);
    central.push(new Uint8Array([...new Uint8Array(ch.buffer), ...name]));
    locals.push(local);
    offset += local.length;
  }
  const cdSize = central.reduce((n, c) => n + c.length, 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, files.length, true);
  end.setUint16(10, files.length, true);
  end.setUint32(12, cdSize, true);
  end.setUint32(16, offset, true);
  const parts = [...locals, ...central, new Uint8Array(end.buffer)];
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let p = 0;
  for (const part of parts) {
    out.set(part, p);
    p += part.length;
  }
  return out;
}

const inflate = testCtx().inflateRaw;

describe("unzip", () => {
  it("reads stored and deflated entries in nested folders", () => {
    const big = "x".repeat(5000);
    const zip = makeZip([
      { name: "top/", data: "", store: true },
      { name: "top/a.txt", data: "hello", store: true },
      { name: "top/sub/deep/b.py", data: big },
    ]);
    const entries = unzip(zip, inflate);
    expect(entries.map((e) => e.path)).toEqual(["top/a.txt", "top/sub/deep/b.py"]);
    expect(new TextDecoder().decode(entries[0].data)).toBe("hello");
    expect(new TextDecoder().decode(entries[1].data)).toBe(big);
  });

  it("rejects an entry that escapes the folder", () => {
    expect(() => unzip(makeZip([{ name: "top/../../evil.txt", data: "x" }]), inflate)).toThrow(/outside its folder/);
    expect(() => unzip(makeZip([{ name: "/abs.txt", data: "x" }]), inflate)).toThrow(/outside its folder/);
    expect(() => unzip(makeZip([{ name: "C:/win.txt", data: "x" }]), inflate)).toThrow(/outside its folder/);
  });

  it("rejects a truncated file", () => {
    const zip = makeZip([{ name: "top/a.txt", data: "hello world ".repeat(100) }]);
    expect(() => unzip(zip.slice(0, zip.length - 30), inflate)).toThrow(/damaged or incomplete/);
    expect(() => unzip(zip.slice(0, 40), inflate)).toThrow(/damaged or incomplete/);
  });
});

// ---- Python detection -------------------------------------------------------------------------

type Py = { version: string; bits?: number; machine?: string };
/** A fake spawn: `table` maps "command args..." (before -c) to the Python it starts. */
function pythons(table: Record<string, Py>, extra?: (cmd: string, args: string[], o?: SpawnOptions) => SpawnResult | null) {
  return (command: string, args: string[], o?: SpawnOptions): SpawnResult => {
    const hit = extra?.(command, args, o);
    if (hit) return hit;
    const c = args.indexOf("-c");
    const key = [command, ...(c === -1 ? args : args.slice(0, c))].join(" ");
    const py = table[key];
    if (!py) return { code: null, stdout: "", stderr: `spawn ${command} ENOENT` };
    return { code: 0, stdout: `${JSON.stringify({ version: py.version, bits: py.bits ?? 64, machine: py.machine ?? "AMD64", impl: "CPython", executable: `C:/Py/${py.version}/python.exe` })}\n`, stderr: "" };
  };
}

describe("findPython", () => {
  const cases: { name: string; platform: string; table: Record<string, Py>; want: string | null }[] = [
    { name: "Windows py launcher with 3.13 and 3.11", platform: "win32", table: { "py -3.13": { version: "3.13.1" }, "py -3.11": { version: "3.11.4" }, python: { version: "3.11.4" } }, want: "py -3.13" },
    { name: "Windows py launcher with only 3.11", platform: "win32", table: { "py -3.11": { version: "3.11.4" } }, want: "py -3.11" },
    { name: "Windows without the launcher, python on PATH", platform: "win32", table: { python: { version: "3.12.2" } }, want: "python" },
    { name: "Windows with only 3.15", platform: "win32", table: { "py -3": { version: "3.15.0" }, python: { version: "3.15.0" } }, want: null },
    { name: "Windows with a 32-bit Python", platform: "win32", table: { "py -3.12": { version: "3.12.0", bits: 32 }, python: { version: "3.12.0", bits: 32 } }, want: null },
    { name: "Windows on ARM with an ARM64 Python", platform: "win32", table: { "py -3.13": { version: "3.13.0", machine: "ARM64" } }, want: null },
    { name: "Linux python3.12", platform: "linux", table: { "python3.12": { version: "3.12.3" }, python3: { version: "3.12.3" } }, want: "python3.12" },
    { name: "Linux with only python3 3.9", platform: "linux", table: { python3: { version: "3.9.2" } }, want: null },
    { name: "macOS ARM is fine", platform: "darwin", table: { python3: { version: "3.13.0", machine: "arm64" } }, want: "python3" },
    { name: "nothing at all", platform: "win32", table: {}, want: null },
  ];
  for (const c of cases) {
    it(c.name, async () => {
      const ctx = testCtx({ platform: c.platform, spawn: pythons(c.table) });
      const found = await findPython(ctx);
      expect(found ? [found.command, ...found.args].join(" ") : null).toBe(c.want);
    });
  }
});

describe("pythonInstallSteps", () => {
  it("names a package manager per platform and the python.org page", () => {
    expect(pythonInstallSteps("win32")[0]).toMatch(/winget install --id Python\.Python\.3\.13/);
    expect(pythonInstallSteps("darwin")[0]).toMatch(/brew install python@3\.13/);
    const linux = pythonInstallSteps("linux").join("\n");
    expect(linux).toMatch(/apt install -y python3 python3-venv/);
    expect(linux).toMatch(/dnf install -y python3\.13/);
    expect(linux).toMatch(/pacman -S --needed python/);
    for (const p of ["win32", "darwin", "linux"]) expect(pythonInstallSteps(p).join("\n")).toMatch(/python\.org\/downloads/);
  });
});

// ---- A fake installed solver -------------------------------------------------------------------

const DIR = "/home/skyshards-solver";
const VPY = `${DIR}/.venv/bin/python`;
const REQS = "ortools==9.15.6755\n";

function releaseZip(withCli = true, version = "2026.11.19.1"): Uint8Array {
  return makeZip([
    { name: "skyshards-solver/engine.py", data: "# engine" },
    { name: "skyshards-solver/requirements.txt", data: REQS },
    { name: "skyshards-solver/VERSION", data: `${version}\n` },
    { name: "skyshards-solver/config.json", data: '{"contribute": true}' },
    { name: "skyshards-solver/models/solver.py", data: "# models" },
    ...(withCli ? [{ name: "skyshards-solver/solve.py", data: "# solve" }] : []),
  ]);
}

interface FakeSolver {
  /** What `solve.py -` answers. */
  solve?: (input: unknown, args: string[]) => SpawnResult;
  python?: Record<string, Py>;
}

/** spawn for: system Pythons, `-m venv` (creates the venv python), pip, and solve.py. */
function solverSpawn(ctxRef: { ctx?: TestCtx }, fake: FakeSolver = {}) {
  return pythons(fake.python ?? { "python3.13": { version: "3.13.1" } }, (command, args, o) => {
    const ctx = ctxRef.ctx!;
    if (args.includes("venv")) {
      ctx.files.set(VPY, "venv python");
      return { code: 0, stdout: "", stderr: "" };
    }
    if (command !== VPY) return null;
    if (args[0] === "-c" && args[1].includes("pip")) return { code: 0, stdout: "", stderr: "Successfully installed ortools\n" };
    if (args[0] === "-c") return { code: 0, stdout: JSON.stringify({ version: "3.13.1", bits: 64, machine: "x86_64", impl: "CPython", executable: VPY }), stderr: "" };
    if (args[0].endsWith("solve.py") && args[1] === "--version") return { code: 0, stdout: JSON.stringify({ name: "skyshards-local-solver", version: "2026.11.19.1", ortools: "9.15.6755", python: "3.13.1" }), stderr: "" };
    if (args[0].endsWith("solve.py")) return fake.solve ? fake.solve(JSON.parse(o?.input ?? "null"), args) : { code: 1, stdout: '{"error":"x","kind":"internal"}', stderr: "" };
    return null;
  });
}

function installedCtx(fake: FakeSolver = {}, opts: { files?: Record<string, string | Uint8Array> } = {}): TestCtx {
  const ref: { ctx?: TestCtx } = {};
  const ctx = testCtx({
    spawn: solverSpawn(ref, fake),
    files: {
      [`${DIR}/engine.py`]: "#",
      [`${DIR}/solve.py`]: "#",
      [`${DIR}/requirements.txt`]: REQS,
      [`${DIR}/VERSION`]: "2026.11.19.1\n",
      [`${DIR}/config.json`]: '{"contribute": true}',
      [VPY]: "venv python",
      [`${DIR}/.venv/requirements.installed`]: REQS,
      ...opts.files,
    },
  });
  ref.ctx = ctx;
  return ctx;
}

describe("solver install", () => {
  it("installs from a zip: unpacks, builds .venv, pip-installs, checks --version", async () => {
    const ref: { ctx?: TestCtx } = {};
    const ctx = testCtx({ spawn: solverSpawn(ref), files: { "/work/rel.zip": releaseZip() } });
    ref.ctx = ctx;
    const res = await cli(["solver", "install", "--zip", "rel.zip"], ctx);
    expect(res.code, res.stdout).toBe(0);
    const out = res.json as Record<string, unknown>;
    expect(out.solverVersion).toBe("2026.11.19.1");
    expect(out.ortools).toBe("9.15.6755");
    expect(String(out.contribute)).toMatch(/^On:.*--no-contribute/);
    expect(new TextDecoder().decode(ctx.files.get(`${DIR}/models/solver.py`) as Uint8Array)).toBe("# models");
    expect(ctx.files.has(`${DIR}/.venv/requirements.installed`)).toBe(true);
    expect(ctx.spawned.some((s) => s.args.includes("venv") && s.command === "python3.13")).toBe(true);
  });

  it("honours SKYSHARDS_SOLVER_ZIP", async () => {
    const ref: { ctx?: TestCtx } = {};
    const ctx = testCtx({ spawn: solverSpawn(ref), env: { SKYSHARDS_SOLVER_ZIP: "/dl/rel.zip" }, files: { "/dl/rel.zip": releaseZip() } });
    ref.ctx = ctx;
    const res = await cli("solver install", ctx);
    expect(res.code, res.stdout).toBe(0);
    expect(ctx.fetched).toEqual([]);
  });

  it("does nothing when already installed and ready", async () => {
    const ctx = installedCtx();
    const res = await cli("solver install", ctx);
    expect(res.code).toBe(0);
    expect((res.json as Record<string, unknown>).alreadyInstalled).toMatch(/nothing was changed/);
    expect(ctx.fetched).toEqual([]);
    expect(ctx.spawned.every((s) => !s.args.includes("venv"))).toBe(true);
  });

  it("--force keeps config.json and .venv", async () => {
    const ctx = installedCtx({}, { files: { [`${DIR}/config.json`]: '{"contribute": false}', "/work/rel.zip": releaseZip() } });
    const res = await cli(["solver", "install", "--force", "--zip", "rel.zip"], ctx);
    expect(res.code, res.stdout).toBe(0);
    expect(ctx.files.get(`${DIR}/config.json`)).toBe('{"contribute": false}');
    expect(ctx.files.has(VPY)).toBe(true);
    expect(String((res.json as Record<string, unknown>).contribute)).toMatch(/^Off/);
  });

  it("rebuilds a .venv made with an unsupported Python", async () => {
    const ref: { ctx?: TestCtx } = {};
    const base = solverSpawn(ref);
    // The old venv is Python 3.15 (OR-Tools does not load) until `-m venv` rebuilds it.
    let old = true;
    const ctx = testCtx({
      spawn: (c, a, o) => {
        if (a.includes("venv")) old = false;
        if (old && c === VPY && a[0] === "-c") return { code: 0, stdout: JSON.stringify({ version: "3.15.0", bits: 64, machine: "x86_64", impl: "CPython", executable: VPY }), stderr: "" };
        if (old && c === VPY) return { code: 1, stdout: JSON.stringify({ error: "the solver could not be loaded: No module named 'ortools'", kind: "internal" }), stderr: "" };
        return base(c, a, o);
      },
      files: { [`${DIR}/engine.py`]: "#", [`${DIR}/solve.py`]: "#", [`${DIR}/requirements.txt`]: REQS, [`${DIR}/VERSION`]: "1", [VPY]: "old" },
    });
    ref.ctx = ctx;
    const before = await solverStatus(ctx);
    expect(before.problem).toMatch(/does not work: the solver could not be loaded/);
    const res = await cli("solver install", ctx);
    expect(res.code, res.stdout).toBe(0);
    expect(ctx.fetched).toEqual([]); // the files were fine: no download
    expect(ctx.notes.some((n) => /rebuilding \.venv \(Python 3\.15\.0 is too new/.test(n))).toBe(true);
  });

  it("explains a release without solve.py", async () => {
    const ctx = testCtx({ spawn: pythons({ "python3.13": { version: "3.13.1" } }), files: { "/work/old.zip": releaseZip(false, "2026.11.1.1") } });
    const res = await cli(["solver", "install", "--zip", "old.zip"], ctx);
    expect(res.code).toBe(1);
    expect((res.json as Record<string, string>).error).toMatch(/This solver release \(2026\.11\.1\.1\) is older than the command-line mode/);
    expect([...ctx.files.keys()].some((k) => k.startsWith(DIR))).toBe(false);
  });

  it("explains a missing Python with this platform's install commands", async () => {
    const ctx = testCtx({ platform: "win32", spawn: pythons({ "py -3": { version: "3.15.0" } }), files: { "/work/rel.zip": releaseZip() } });
    const res = await cli(["solver", "install", "--zip", "rel.zip"], ctx);
    expect(res.code).toBe(1);
    const out = res.json as Record<string, unknown>;
    expect(out.error).toMatch(/No supported Python/);
    expect(out.hint).toMatch(/then run "node greenhouse\.mjs solver install" again/);
    expect(out.installSteps).toEqual(pythonInstallSteps("win32", { arch: undefined }));
    expect(out.pythonsFoundButUnsupported).toEqual(["py -3: Python 3.15.0 is too new: OR-Tools has no build for 3.15 or newer yet"]);
  });

  it("shows pip's last lines when pip fails", async () => {
    const ref: { ctx?: TestCtx } = {};
    const base = solverSpawn(ref);
    const ctx = testCtx({
      spawn: (c, a, o) => (c === VPY && a[0] === "-c" && a.includes("-r") ? { code: 1, stdout: "", stderr: "Collecting ortools==9.15.6755\nERROR: No matching distribution found for ortools==9.15.6755\n" } : base(c, a, o)),
      files: { "/work/rel.zip": releaseZip() },
    });
    ref.ctx = ctx;
    const res = await cli(["solver", "install", "--zip", "rel.zip"], ctx);
    expect(res.code).toBe(1);
    expect((res.json as Record<string, string[]>).pipOutput).toContain("ERROR: No matching distribution found for ortools==9.15.6755");
  });
});

// ---- solve -----------------------------------------------------------------------------------------

/** A canned solve.py result: gloomgourds around a pumpkin and two melons, one locked wheat. */
const RESULT = {
  status: "OPTIMAL",
  total_cells_used: 8,
  placements: [
    { crop: "pumpkin", position: [1, 1], size: 1 },
    { crop: "melon", position: [0, 1], size: 1 },
    { crop: "melon", position: [2, 1], size: 1 },
    { crop: "wheat", position: [5, 5], size: 1, locked: true },
  ],
  mutations: [
    { mutation: "gloomgourd", position: [0, 0], size: 1, effects: ["harvest_boost"], value: 0.2 },
    { mutation: "gloomgourd", position: [0, 2], size: 1, effects: [], value: 0.1 },
    { mutation: "gloomgourd", position: [1, 0], size: 1, effects: ["harvest_boost"], value: 0.2 },
    { mutation: "gloomgourd", position: [1, 2], size: 1, effects: [], value: 0.1 },
  ],
  time_limit: 20,
  score: 0.6,
  effect_value: 0.2,
  expected_spawns_per_tick: 0.4,
  solver: { name: "skyshards-local-solver", version: "2026.11.19.1", ortools: "9.15.6755", threads: 8, seconds: 3.21, time_limit: 20, contribute: { enabled: true, offered: true, accepted: false, detail: "not stored: not better" } },
};

const ok = (doc: unknown): SpawnResult => ({ code: 0, stdout: JSON.stringify(doc), stderr: '{"event":"start","cells":100,"targets":1,"time_limit":20,"threads":8}\n{"event":"done","status":"OPTIMAL","seconds":3.2}\n' });

/** The body submitSolveJob posts for a Calculator state (greenhouseService.ts), reproduced to compare. */
function siteRequest(s: { cells: [number, number][]; targets: SolveRequest["targets"]; priorities?: Record<string, number>; locks?: SolveRequest["locks"]; effectWeights: Record<string, number>; unique?: number; timeLimit?: number }): Record<string, unknown> {
  const request: SolveRequest = {
    cells: s.cells,
    targets: s.targets,
    priorities: s.priorities && Object.keys(s.priorities).length > 0 ? s.priorities : undefined,
    locks: s.locks && s.locks.length > 0 ? s.locks : undefined,
    effect_weights: s.effectWeights,
    unique_crops: s.unique && s.unique > 0 ? s.unique : undefined,
  };
  return {
    cells: request.cells,
    targets: request.targets,
    priorities: request.priorities || {},
    locks: request.locks || [],
    effect_weights: request.effect_weights ?? {},
    ...(request.buff_crops ? { buff_crops: request.buff_crops } : {}),
    ...(request.unique_crops ? { unique_crops: request.unique_crops } : {}),
    ...(s.timeLimit ? { time_limit: s.timeLimit } : {}),
  };
}

async function sent(argv: string[], files: Record<string, string> = {}): Promise<{ input: unknown; out: Record<string, unknown>; code: number; ctx: TestCtx }> {
  let input: unknown = null;
  const ctx = installedCtx({ solve: (i) => ((input = i), ok(RESULT)) }, { files });
  const res = await cli(argv, ctx);
  return { input, out: res.json as Record<string, unknown>, code: res.code, ctx };
}

const ALL: [number, number][] = Array.from({ length: 100 }, (_, i) => [Math.floor(i / 10), i % 10]);

describe("solve request", () => {
  it("defaults: whole plot, max, no weights, like the site", async () => {
    const { input, code } = await sent(["solve", "--target", "gloomgourd"]);
    expect(code).toBe(0);
    expect(input).toEqual(siteRequest({ cells: ALL, targets: [{ mutation: "gloomgourd", maximize: true, count: null }], effectWeights: {} }));
  });

  it("counts, priorities, weights, locks, unique crops and the time limit", async () => {
    const { input, code, out } = await sent(["solve", "--target", "chorus_fruit=3", "--target", "Gloomgourd=max", "--priority", "wheat=40,melon=0", "--weight", "harvest_boost=0.3", "--weight", "harvest_loss=-0.2", "--lock", "4,4=wild_rose", "--unique", "5", "--time-limit", "30"]);
    expect(code, JSON.stringify(out)).toBe(0);
    expect(input).toEqual(
      siteRequest({
        cells: ALL,
        targets: [
          { mutation: "chorus_fruit", maximize: false, count: 3 },
          { mutation: "gloomgourd", maximize: true, count: null },
        ],
        priorities: { wheat: 40, melon: 0 },
        locks: [{ name: "wild_rose", size: 1, position: [4, 4] }],
        effectWeights: { harvest_boost: 0.3, harvest_loss: -0.2 },
        unique: 5,
        timeLimit: 30,
      })
    );
  });

  it("--buff-crops is sent as a list", async () => {
    const { input } = await sent(["solve", "--target", "gloomgourd", "--weight", "harvest_boost=0.2", "--buff-crops", "wheat,Sugar Cane"]);
    expect((input as Record<string, unknown>).buff_crops).toEqual(["wheat", "sugar_cane"]);
  });

  it("cells: a list, a JSON file, a picture file, and rectangles", async () => {
    const a = await sent(["solve", "--target", "gloomgourd", "--cells", "0,0 0,1 1,0"]);
    expect((a.input as Record<string, unknown>).cells).toEqual([[0, 0], [0, 1], [1, 0]]);
    const b = await sent(["solve", "--target", "gloomgourd", "--cells", "c.json"], { "/work/c.json": "[[2,3],[2,4]]" });
    expect((b.input as Record<string, unknown>).cells).toEqual([[2, 3], [2, 4]]);
    const pic = ["##........", ...Array(9).fill("..........")].join("\n");
    const c = await sent(["solve", "--target", "gloomgourd", "--cells", "c.txt"], { "/work/c.txt": pic });
    expect((c.input as Record<string, unknown>).cells).toEqual([[0, 0], [0, 1]]);
    const d = await sent(["solve", "--target", "gloomgourd", "--rect", "0,0:4,4"]);
    expect(((d.input as Record<string, unknown>).cells as unknown[]).length).toBe(25);
    expect(d.out.unlockedCells).toEqual(cellsPicture(ALL.filter(([r, cc]) => r < 5 && cc < 5)));
  });

  it("--request sends the file as is (time limit overridable)", async () => {
    const req = { cells: [[0, 0]], targets: [{ mutation: "gloomgourd", maximize: true, count: null }], effect_weights: {} };
    const { input } = await sent(["solve", "--request", "r.json", "--time-limit", "9"], { "/work/r.json": JSON.stringify(req) });
    expect(input).toEqual({ ...req, time_limit: 9 });
  });

  it("refuses Shellfruit and Jerryflower with the site's reason", async () => {
    for (const m of ["shellfruit", "jerryflower"]) {
      const res = await cli(["solve", "--target", m], installedCtx());
      expect(res.code).toBe(1);
      expect((res.json as Record<string, string>).error).toMatch(/special condition the solver doesn't model/);
    }
  });

  it("checks option ranges", async () => {
    const bad = [["--priority", "wheat=101"], ["--weight", "harvest_boost=101"], ["--weight", "nope=1"], ["--unique", "11"], ["--target", "gloomgourd=0"], ["--lock", "9,9=chorus_fruit"]];
    for (const extra of bad) {
      const args = extra[0] === "--target" ? ["solve", ...extra] : ["solve", "--target", "gloomgourd", ...extra];
      const res = await cli(args, installedCtx());
      expect(res.code, extra.join(" ")).not.toBe(0);
    }
    expect(MAX_UNIQUE_CROPS).toBe(SITE_MAX_UNIQUE);
  });
});

describe("solve result", () => {
  it("maps the result; the layout code decodes to exactly its placements, locks and mutations", async () => {
    const { out } = await sent(["solve", "--target", "gloomgourd", "--lock", "5,5=wheat", "--time-limit", "20"]);
    expect(out.status).toBe("OPTIMAL");
    expect(out.meaning).toMatch(/Proven best/);
    expect(out.mutations).toEqual({ gloomgourd: 4 });
    expect(out.cropsPlaced).toEqual({ melon: 2, pumpkin: 1 });
    expect(out.locked).toEqual({ wheat: 1 });
    expect(out.cellsUsed).toBe(8);
    expect(out.effectsOnTargets).toEqual({ gloomgourd: { spots: 4, spotsWith: { harvest_boost: 2 }, spotsWithNoEffect: 2 } });
    expect(out.seconds).toBe(3.2);
    expect(out.timeLimit).toBe(20);
    expect(out.contribution).toMatch(/offered, not stored/);
    const code = (out.layout as Record<string, string>).code;
    const decoded = decodeDesign(code);
    const want = solverResultCells(RESULT as never, [{ crop: "wheat", position: [5, 5], size: 1 }]);
    const norm = (l: { cropId: string; position: [number, number] }[]) => l.map((x) => `${x.cropId}@${x.position}`).sort();
    expect(norm(decoded.inputs)).toEqual(norm(want.inputs));
    expect(norm(decoded.targets)).toEqual(norm(want.targets));
    expect(norm(decoded.targets)).toEqual(norm(RESULT.mutations.map((m) => ({ cropId: m.mutation, position: m.position as [number, number] }))));
  });

  it("passes --no-contribute and --threads to solve.py", async () => {
    let seen: string[] = [];
    const ctx = installedCtx({ solve: (_i, a) => ((seen = a), ok(RESULT)) });
    await cli(["solve", "--target", "gloomgourd", "--no-contribute", "--threads", "4"], ctx);
    expect(seen).toContain("--no-contribute");
    expect(seen.slice(seen.indexOf("--threads"), seen.indexOf("--threads") + 2)).toEqual(["--threads", "4"]);
  });

  const failures: [number, string, string, RegExp, RegExp][] = [
    [2, "invalid_request", "buff_crops: unknown crop 'x'", /rejected the request: buff_crops/, /--buff-crops/],
    [3, "no_solution", "no layout satisfies the targets", /could not find any layout/, /Lower a --target count, or switch the target to max.*raise --time-limit/],
    [3, "no_solution", "no layout satisfies the targets (No layout fits 30 chorus_fruit)", /No layout satisfies the targets: No layout fits/, /switch the target to max/],
    [4, "cancelled", "cancelled before any layout was found", /stopped before any layout/, /--time-limit/],
    [1, "internal", "internal error: KeyError: 'x'", /The solver failed: internal error/, /solver install --force/],
  ];
  for (const [code, kind, error, msg, hint] of failures) {
    it(`exit code ${code} (${kind}: ${error.slice(0, 30)})`, async () => {
      const ctx = installedCtx({ solve: () => ({ code, stdout: JSON.stringify({ error, kind }), stderr: "" }) });
      const res = await cli(["solve", "--target", "gloomgourd"], ctx);
      expect(res.code).toBe(1);
      const out = res.json as Record<string, string>;
      expect(out.error).toMatch(msg);
      expect(out.hint).toMatch(hint);
      expect(out.kind).toBe(kind);
    });
  }

  it("fails with 'run solver install first' when not installed", async () => {
    const res = await cli(["solve", "--target", "gloomgourd"], testCtx());
    expect(res.code).toBe(1);
    expect((res.json as Record<string, string>).hint).toMatch(/solver install" first/);
  });

  it("says when the installed release has no solve.py", async () => {
    const ctx = installedCtx();
    ctx.files.delete(`${DIR}/solve.py`);
    const st = await solverStatus(ctx);
    expect(st.hasCli).toBe(false);
    expect(st.problem).toMatch(/older than the command-line mode/);
    const res = await cli(["solve", "--target", "gloomgourd"], ctx);
    expect((res.json as Record<string, string>).hint).toMatch(/solver install --force/);
  });

  it("never fetches anything", async () => {
    const { ctx } = await sent(["solve", "--target", "gloomgourd"]);
    expect(ctx.fetched).toEqual([]);
  });
});
