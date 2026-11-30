/**
 * Solver commands: install the SkyShards local solver (https://github.com/Campionnn/SkyShards-Solver)
 * on this computer, and run solves with it. Nothing here calls a solve endpoint of the site's
 * server: every solve runs in the player's own Python, through the release's `solve.py`.
 */
import { describeHttpError } from "../../services/solverErrors";
import type { LockDefinition, MutationGoal, SolveRequest, SolveResponse } from "../../types/greenhouse";
import { solverResultCells } from "../../utilities/layoutHandoff";
import { cellOf, CliError, data, dp, flag, flagList, flagOn, isRecord, kindId, mutationId, numFlag, readInput, readJson, sig, usage, type Args, type Command, type Ctx } from "../core";
import { describeLayout, type Cell, type LayoutJson } from "../layout";
import { installSolver, installStepsHere, runSolver, solverStatus, type SolverEvent, type SolverStatus } from "../solverEnv";

const PROGRAM = "node greenhouse.mjs";
const sizeOf = (kind: string): number => data.crops[kind]?.size ?? data.mutations[kind]?.size ?? 1;

/** Mutations whose special spawn rules the solver does not model (MutationTargets.tsx). */
export const UNSOLVABLE: Record<string, string> = {
  shellfruit: "Shellfruit spawns under a special condition the solver doesn't model, so it can't be solved for.",
  jerryflower: "Jerryflower spawns under a special condition the solver doesn't model, so it can't be solved for.",
};

/** The Calculator's Unique crops slider tops out here (components/calculator/uniqueCrops.ts MAX_UNIQUE_CROPS). */
export const MAX_UNIQUE_CROPS = 10;
const MAX_TARGETS = 50;
const MAX_EFFECT_WEIGHT = 100;

const CONTRIBUTE_OFF = "To stop sending layouts, add --no-contribute to a solve, or set \"contribute\": false in config.json inside the solver folder.";

// ---- solver install ------------------------------------------------------------------------------

const install: Command = {
  name: "solver install",
  summary: "Install the SkyShards local solver (Python + OR-Tools) on this computer, or repair it. Needed by \"solve\".",
  usage: ["solver install", "solver install --zip skyshards-solver.zip", "solver install --force --python \"py -3.13\""],
  options: [
    { flag: "--zip FILE", help: "Install from a release zip on disk instead of downloading the latest from GitHub. The environment variable SKYSHARDS_SOLVER_ZIP does the same." },
    { flag: "--force", help: "Reinstall the solver's files over an existing install (keeps its .venv and config.json; the Python packages are reinstalled only if they changed)." },
    { flag: "--python CMD", help: "Build the solver's environment with this Python (e.g. \"py -3.13\", python3.12, or a full path) instead of the first supported one found." },
  ],
  notes: [
    "Downloads the release zip (about 80 KB), unpacks it into the tool's data folder (.skyshards-greenhouse in the home folder, subfolder skyshards-solver; \"doctor\" prints the path, and the environment variable SKYSHARDS_SOLVER_DIR moves it), creates a Python virtual environment there and installs the solver's packages with pip (OR-Tools, about 100 MB; a few minutes the first time). Progress is on stderr.",
    "Needs 64-bit Python 3.10 to 3.14 (3.13 recommended). If none is found the error lists the exact commands to install one for this operating system.",
    "Safe to run again: when the solver is installed and works it does nothing; when its environment is broken or was built with an unsupported Python it rebuilds it.",
    "After each solve the solver offers the finished layout to the public SkyShards cache, so other players get better answers. --no-contribute on \"solve\" or \"contribute\": false in the solver's config.json turns that off.",
  ],
  async run(ctx, args) {
    const zip = flag(args, "zip") ?? ctx.env.SKYSHARDS_SOLVER_ZIP ?? undefined;
    const res = await installSolver(ctx, { zipPath: zip || undefined, force: flagOn(args, "force"), python: flag(args, "python"), command: `${PROGRAM} solver install` });
    return {
      installed: true,
      ...(res.alreadyInstalled ? { alreadyInstalled: "The solver was already installed and working; nothing was changed. Use --force to reinstall it." } : { done: res.steps }),
      folder: res.dir,
      solverVersion: res.version,
      python: res.python,
      ortools: res.ortools,
      contribute: res.contribute
        ? `On: after each solve the finished layout is offered to the public SkyShards cache (only the cells, targets, priorities, effect weights and the layout are sent). ${CONTRIBUTE_OFF}`
        : "Off: config.json in the solver folder has \"contribute\": false, so solves are not sent anywhere.",
      next: `${PROGRAM} solve --target gloomgourd --time-limit 20`,
    };
  },
};

// ---- Building a request --------------------------------------------------------------------------

const ALL_CELLS: Cell[] = Array.from({ length: 100 }, (_, i) => [Math.floor(i / 10), i % 10] as Cell);
const key = (c: Cell) => `${c[0]},${c[1]}`;

/** Unlocked cells from --cells and --rect. */
export function cellsFromArgs(ctx: Ctx, args: Args): Cell[] {
  const raw = flag(args, "cells");
  const rects = flagList(args, "rect");
  const set = new Map<string, Cell>();
  const add = (c: Cell) => set.set(key(c), c);
  if (raw === undefined) {
    if (!rects.length) ALL_CELLS.forEach(add);
  } else if (raw.trim().toLowerCase() === "all") ALL_CELLS.forEach(add);
  else if (/^[\s\d,:;()[\]]+$/.test(raw) && !ctx.exists(ctx.resolve(raw))) {
    for (const part of raw.split(/[\s;]+/).filter(Boolean)) add(cellOf(part, "--cells cell"));
  } else {
    const text = readInput(ctx, raw, "cells file").trim();
    if (text.startsWith("[")) {
      let list: unknown;
      try {
        list = JSON.parse(text);
      } catch (e) {
        throw new CliError(`The cells file ${raw} is not valid JSON.`, { hint: e instanceof Error ? e.message : undefined });
      }
      if (!Array.isArray(list)) throw new CliError(`The cells file ${raw} must hold a list of [row, col].`);
      list.forEach((c, i) => {
        if (!Array.isArray(c) || c.length !== 2 || !c.every((n) => Number.isInteger(n) && n >= 0 && n <= 9)) throw new CliError(`The cells file ${raw}: entry ${i} must be [row, col] with both from 0 to 9.`);
        add([c[0], c[1]]);
      });
    } else {
      const lines = text.split(/\r?\n/).map((l) => l.replace(/\s+/g, "")).filter(Boolean);
      if (lines.length !== 10 || lines.some((l) => l.length !== 10)) {
        throw new CliError(`The cells file ${raw} must be JSON [[row, col], ...] or a picture of 10 lines of 10 characters ("#" for an unlocked cell, "." for a locked one).`, { hint: `It has ${lines.length} non-empty lines${lines.length ? ` of ${[...new Set(lines.map((l) => l.length))].join("/")} characters` : ""}.` });
      }
      lines.forEach((l, r) => [...l].forEach((ch, c) => ch !== "." && add([r, c])));
    }
  }
  for (const r of rects) {
    const m = /^\s*(\d)\s*,\s*(\d)\s*:\s*(\d)\s*,\s*(\d)\s*$/.exec(r);
    if (!m) throw usage(`--rect "${r}" must look like R0,C0:R1,C1 (two corner cells, both included), e.g. --rect 0,0:4,4 for the top-left 5 x 5.`);
    const [r0, c0, r1, c1] = m.slice(1).map(Number);
    for (let row = Math.min(r0, r1); row <= Math.max(r0, r1); row++) for (let col = Math.min(c0, c1); col <= Math.max(c0, c1); col++) add([row, col]);
  }
  const cells = [...set.values()].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  if (!cells.length) throw usage("No unlocked cells: the solver needs at least one.", "Leave out --cells for the whole 10 x 10 plot, or give --cells / --rect.");
  return cells;
}

/** The cells as 10 strings: "#" unlocked, "." locked, "L" covered by a --lock. */
export function cellsPicture(cells: Cell[], locks: LockDefinition[] = []): string[] {
  const grid = Array.from({ length: 10 }, () => Array<string>(10).fill("."));
  for (const [r, c] of cells) grid[r][c] = "#";
  for (const l of locks) for (let dr = 0; dr < l.size; dr++) for (let dc = 0; dc < l.size; dc++) if (grid[l.position[0] + dr]?.[l.position[1] + dc] !== undefined) grid[l.position[0] + dr][l.position[1] + dc] = "L";
  return grid.map((r) => r.join(""));
}

function targetsFromArgs(args: Args): MutationGoal[] {
  const raw = flagList(args, "target").flatMap((v) => v.split(",")).map((s) => s.trim()).filter(Boolean);
  const out: MutationGoal[] = [];
  for (const t of raw) {
    const eq = t.indexOf("=");
    const id = mutationId(eq === -1 ? t : t.slice(0, eq));
    const goal = eq === -1 ? "max" : t.slice(eq + 1).trim().toLowerCase();
    if (UNSOLVABLE[id]) throw new CliError(`--target ${id}: ${UNSOLVABLE[id]}`, { hint: "Pick another mutation; \"data list\" prints them. To study it, build a layout by hand and use \"layout check\" or \"run\"." });
    if (out.some((g) => g.mutation === id)) throw usage(`--target ${id} is given twice.`);
    if (goal === "max" || goal === "maximize") out.push({ mutation: id, maximize: true, count: null });
    else {
      const n = Number(goal);
      if (!Number.isInteger(n) || n < 1 || n > 100) throw usage(`--target ${t}: the count must be a whole number from 1 to 100, or "max".`);
      out.push({ mutation: id, maximize: false, count: n });
    }
  }
  if (out.length > MAX_TARGETS) throw usage(`At most ${MAX_TARGETS} targets.`);
  return out;
}

function prioritiesFromArgs(args: Args): Record<string, number> {
  const out: Record<string, number> = {};
  for (const raw of flagList(args, "priority").flatMap((v) => v.split(",")).map((s) => s.trim()).filter(Boolean)) {
    const eq = raw.indexOf("=");
    if (eq <= 0) throw usage(`--priority "${raw}" must look like KIND=N, e.g. --priority wheat=50.`);
    const id = kindId(raw.slice(0, eq));
    const n = Number(raw.slice(eq + 1));
    if (!Number.isInteger(n) || n < 0 || n > 100) throw usage(`--priority ${raw}: the value must be a whole number from 0 to 100 (higher = use less of it).`);
    out[id] = n;
  }
  return out;
}

/** Weights the last weightsFromArgs call rounded (the solver and the site use two decimals). */
const rounded: string[] = [];

function weightsFromArgs(args: Args): Record<string, number> {
  rounded.length = 0;
  const out: Record<string, number> = {};
  const effects = Object.keys(data.effects);
  for (const raw of flagList(args, "weight").flatMap((v) => v.split(",")).map((s) => s.trim()).filter(Boolean)) {
    const eq = raw.indexOf("=");
    if (eq <= 0) throw usage(`--weight "${raw}" must look like EFFECT=N, e.g. --weight harvest_boost=0.3.`);
    const name = raw.slice(0, eq).trim().toLowerCase().replace(/[\s-]+/g, "_");
    const id = effects.includes(name) ? name : effects.find((e) => data.effects[e].name.toLowerCase().replace(/[\s-]+/g, "_") === name);
    if (!id) throw usage(`--weight: unknown effect "${raw.slice(0, eq)}".`, `Effects: ${effects.join(", ")} ("data effects" explains them).`);
    const n = Number(raw.slice(eq + 1));
    if (!Number.isFinite(n) || Math.abs(n) > MAX_EFFECT_WEIGHT) throw usage(`--weight ${raw}: the value must be a number from -${MAX_EFFECT_WEIGHT} to ${MAX_EFFECT_WEIGHT}.`);
    const w = Math.round(n * 100) / 100;
    if (Math.abs(w - n) > 1e-9) rounded.push(`${id} ${n} -> ${w}`);
    if (w === 0) delete out[id];
    else out[id] = w;
  }
  return out;
}

function locksFromArgs(args: Args, cells: Cell[]): LockDefinition[] {
  const open = new Set(cells.map(key));
  const taken = new Map<string, string>();
  const out: LockDefinition[] = [];
  for (const entry of flagList(args, "lock").flatMap((v) => v.split(/[;\s]+/)).filter(Boolean)) {
    const eq = entry.indexOf("=");
    if (eq <= 0 || eq === entry.length - 1) throw usage(`--lock "${entry}" must look like ROW,COL=KIND, e.g. --lock 4,5=wheat.`);
    const [row, col] = cellOf(entry.slice(0, eq), "--lock cell");
    const kind = kindId(entry.slice(eq + 1));
    const size = sizeOf(kind);
    for (let dr = 0; dr < size; dr++) {
      for (let dc = 0; dc < size; dc++) {
        const k = `${row + dr},${col + dc}`;
        if (row + dr > 9 || col + dc > 9) throw new CliError(`--lock ${entry}: a ${size} x ${size} ${kind} at [${row}, ${col}] reaches off the plot.`, { hint: "A larger plant is given by its top-left cell." });
        if (!open.has(k)) throw new CliError(`--lock ${entry}: cell [${row + dr}, ${col + dc}] is not one of the unlocked cells.`, { hint: "A lock must stand on unlocked cells (see --cells / --rect)." });
        if (taken.has(k)) throw new CliError(`--lock ${entry} overlaps the lock ${taken.get(k)}.`);
        taken.set(k, entry);
      }
    }
    out.push({ name: kind, size, position: [row, col] });
  }
  return out;
}

export interface BuiltRequest {
  request: SolveRequest;
  /** What the cells look like, for the reader to catch a mistake. */
  cellsPicture: string[];
}

/** The request the Calculator would send for the same inputs (CalculatorPage + submitSolveJob). */
export function buildRequest(ctx: Ctx, args: Args): BuiltRequest {
  const requestFile = flag(args, "request");
  const timeLimit = numFlag(args, "time-limit", undefined, 1, 86400);
  if (requestFile !== undefined) {
    for (const opt of ["target", "cells", "rect", "priority", "weight", "buff-crops", "lock", "unique"]) {
      if (opt in args.flags) throw usage(`--${opt} cannot be combined with --request.`, "Edit the request file instead, or leave out --request and give every option.");
    }
    let doc = readJson(ctx, requestFile, "request file");
    if (typeof doc === "string") {
      try {
        doc = JSON.parse(doc) as unknown;
      } catch {
        // reported below
      }
    }
    if (isRecord(doc) && typeof doc.request === "string") doc = JSON.parse(doc.request) as unknown; // a whole saved solve output
    if (isRecord(doc) && !("cells" in doc)) doc = isRecord(doc.params) ? doc.params : isRecord(doc.req) ? doc.req : doc;
    if (!isRecord(doc) || !Array.isArray(doc.cells) || !Array.isArray(doc.targets)) throw new CliError(`The request file ${requestFile} must be a solve request: an object with "cells" and "targets".`, { hint: "Every solve prints the request it sent under \"request\"; save that to a file to start from." });
    const request = { ...(doc as unknown as SolveRequest) };
    for (const t of request.targets) {
      if (isRecord(t) && typeof t.mutation === "string" && UNSOLVABLE[t.mutation]) throw new CliError(`The request targets ${t.mutation}: ${UNSOLVABLE[t.mutation]}`);
    }
    if (timeLimit !== undefined) request.time_limit = timeLimit;
    const cells = (request.cells as unknown[]).filter((c): c is Cell => Array.isArray(c) && c.length === 2 && c.every((n) => Number.isInteger(n) && n >= 0 && n <= 9));
    return { request, cellsPicture: cellsPicture(cells, Array.isArray(request.locks) ? request.locks : []) };
  }
  const targets = targetsFromArgs(args);
  if (!targets.length) throw usage("\"solve\" needs at least one --target (or --request FILE).", "Example: --target gloomgourd (as many as fit) or --target chorus_fruit=4 (exactly 4). Repeat --target for several.");
  const cells = cellsFromArgs(ctx, args);
  const priorities = prioritiesFromArgs(args);
  const effectWeights = weightsFromArgs(args);
  if (rounded.length) ctx.note(`solve: effect weights are kept to two decimals, as on the site: ${rounded.join(", ")}.`);
  const locks = locksFromArgs(args, cells);
  const buffRaw = flag(args, "buff-crops");
  let buffCrops: string[] | undefined;
  if (buffRaw !== undefined) {
    buffCrops = [];
    for (const part of buffRaw.split(",").map((s) => s.trim()).filter(Boolean)) {
      if (part.toLowerCase() === "none") continue;
      const id = kindId(part);
      if (targets.some((t) => t.mutation === id)) throw usage(`--buff-crops: ${id} is a target, so it cannot also be a free effect source.`);
      if (!buffCrops.includes(id)) buffCrops.push(id);
    }
  }
  const uniqueRaw = flag(args, "unique");
  let unique = 0;
  if (uniqueRaw !== undefined) {
    unique = Number(uniqueRaw);
    if (!Number.isInteger(unique) || unique < 0 || unique > MAX_UNIQUE_CROPS) throw usage(`--unique must be a whole number from 0 to ${MAX_UNIQUE_CROPS} (the site's Unique crops range; 0 = off).`);
  }
  // The same body submitSolveJob posts (greenhouseService.ts): priorities, locks and effect_weights
  // always present; buff_crops, unique_crops and time_limit only when set.
  const request: SolveRequest = {
    cells,
    targets,
    priorities,
    locks,
    effect_weights: effectWeights,
    ...(buffCrops ? { buff_crops: buffCrops } : {}),
    ...(unique ? { unique_crops: unique } : {}),
    ...(timeLimit ? { time_limit: timeLimit } : {}),
  };
  return { request, cellsPicture: cellsPicture(cells, locks) };
}

// ---- Reading a result ------------------------------------------------------------------------------

const STATUS_MEANING: Record<string, string> = {
  OPTIMAL: "Proven best: no layout scores higher for these settings.",
  FEASIBLE: "The best layout found within the time limit, not proven best. It usually is the best there is; a longer --time-limit can confirm or improve it.",
  CANCELLED: "The solve was stopped early; this is the best layout found until then.",
};

function countBy<T>(list: T[], keyOf: (x: T) => string): Record<string, number> {
  const out: Record<string, number> = {};
  for (const x of list) out[keyOf(x)] = (out[keyOf(x)] ?? 0) + 1;
  return Object.fromEntries(Object.entries(out).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])));
}

function contributionText(c: unknown): string {
  if (!isRecord(c)) return "unknown";
  if (c.enabled === false) return "off for this solve (--no-contribute, or \"contribute\": false in the solver's config.json)";
  if (c.offered === false) return "not offered: the public cache only takes solves of the whole 100-cell plot, or gloomgourd-only Max solves, without locks or unique crops";
  if (c.accepted === true) return `accepted by the public cache: ${String(c.detail ?? "your layout beat the stored one")}`;
  if (c.accepted === false) return `offered, not stored (${String(c.detail ?? "the cache already has one at least as good")})`;
  return `offered; ${String(c.detail ?? "no answer")}`;
}

/** The result as the reader needs it, with the layout code built from the result plus the locks. */
export function describeResult(result: SolveResponse & { solver?: Record<string, unknown> }, request: SolveRequest): Record<string, unknown> {
  const locks = (request.locks ?? []).map((l) => ({ crop: l.name, position: l.position, size: l.size }));
  const cells = solverResultCells(result, locks);
  const layout: LayoutJson = { inputs: {}, targets: {} };
  for (const p of cells.inputs) (layout.inputs[p.cropId] ??= []).push([p.position[0], p.position[1]]);
  for (const t of cells.targets) (layout.targets[t.cropId] ??= []).push([t.position[0], t.position[1]]);
  const effects: Record<string, { spots: number; spotsWith?: Record<string, number>; spotsWithNoEffect?: number }> = {};
  for (const m of result.mutations ?? []) {
    const e = (effects[m.mutation] ??= { spots: 0 });
    e.spots++;
    if (m.effects?.length) for (const x of m.effects) (e.spotsWith ??= {})[x] = (e.spotsWith[x] ?? 0) + 1;
    else e.spotsWithNoEffect = (e.spotsWithNoEffect ?? 0) + 1;
  }
  for (const e of Object.values(effects)) if (e.spotsWith) e.spotsWith = Object.fromEntries(Object.entries(e.spotsWith).sort((a, b) => b[1] - a[1]));
  const solver = isRecord(result.solver) ? result.solver : {};
  const placed = (result.placements ?? []).filter((p) => !p.locked);
  const weighted = Object.values(request.effect_weights ?? {}).some((w) => w !== 0);
  const out: Record<string, unknown> = {
    status: result.status,
    meaning: STATUS_MEANING[result.status] ?? "The solver's status.",
    score: result.score !== undefined ? sig(result.score, 5) : null,
    ...(weighted && result.effect_value !== undefined ? { scoreFromEffects: sig(result.effect_value, 5) } : {}),
    ...(result.expected_spawns_per_tick !== undefined ? { expectedSpawnsPerCycle: sig(result.expected_spawns_per_tick, 5) } : {}),
    mutations: countBy(result.mutations ?? [], (m) => m.mutation),
    cropsPlaced: countBy(placed, (p) => p.crop),
    ...(locks.length ? { locked: countBy(locks, (l) => l.crop) } : {}),
    cellsUsed: result.total_cells_used ?? null,
    cellsUnlocked: request.cells.length,
    effectsOnTargets: effects,
    ...(result.unique_crops ? { uniqueCrops: result.unique_crops } : {}),
    layout: describeLayout(layout),
    seconds: typeof solver.seconds === "number" ? dp(solver.seconds, 1) : null,
    timeLimit: result.time_limit ?? (typeof solver.time_limit === "number" ? solver.time_limit : null),
    contribution: contributionText(solver.contribute),
    solver: { version: solver.version ?? null, ortools: solver.ortools ?? null, threads: solver.threads ?? null },
    request,
  };
  return out;
}

// ---- Errors -------------------------------------------------------------------------------------

/** solve.py's exit code and { error, kind } -> a CliError that says what to change. */
export function solverError(code: number | null, doc: unknown, stderrTail: string[], timeLimit: number | null | undefined): CliError {
  const kind = isRecord(doc) && typeof doc.kind === "string" ? doc.kind : code === 2 ? "invalid_request" : code === 3 ? "no_solution" : code === 4 ? "cancelled" : "internal";
  const message = isRecord(doc) && typeof doc.error === "string" ? doc.error : "";
  if (code === null) {
    return new CliError("The solver could not be started.", { hint: `Run "${PROGRAM} solver install --force" to repair it, then "${PROGRAM} doctor".`, extra: { details: stderrTail } });
  }
  if (kind === "no_solution") {
    const proven = /No layout fits|Not enough free cells/i.test(message);
    const site = describeHttpError(503, "No solution found");
    const unique = /unique crops/i.test(message);
    if (unique) {
      const u = describeHttpError(400, message);
      return new CliError(`${u.title}: ${message}`, { code: 1, hint: "Lower --unique, lower the target counts, or unlock more cells.", extra: { kind } });
    }
    return new CliError(proven ? `No layout satisfies the targets: ${message.replace(/^no layout satisfies the targets\s*/i, "").replace(/^\(|\)$/g, "")}` : site.message, {
      hint: [
        "Lower a --target count, or switch the target to max (--target NAME=max) so the solver places as many as fit.",
        "Unlock more cells (--cells / --rect) or remove --lock placements that take room.",
        ...(proven ? [] : [`If the setup is large, raise --time-limit (it was ${timeLimit ? `${timeLimit} s` : "the solver's default"}): a first layout can take longer to find.`]),
      ].join(" "),
      extra: { kind, ...(message ? { solverSaid: message } : {}) },
    });
  }
  if (kind === "cancelled") {
    return new CliError("The solve was stopped before any layout was found.", { hint: "Run it again and let it finish; a higher --time-limit gives it longer.", extra: { kind } });
  }
  if (kind === "invalid_request") {
    const site = describeHttpError(400, message);
    return new CliError(`The solver rejected the request: ${site.message}`, { code: 1, hint: `Check the targets, --lock placements, --priority / --weight names and --buff-crops. If the request came from --request FILE, compare it with one this command builds. If it should be valid, update the solver ("${PROGRAM} update").`, extra: { kind } });
  }
  return new CliError(`The solver failed: ${message || `exit code ${code}`}`, { hint: `Try once more; if it repeats run "${PROGRAM} solver install --force" and report the details to the SkyShards Discord.`, extra: { kind, details: stderrTail } });
}

// ---- solve ----------------------------------------------------------------------------------------

/** Turn solve.py's stderr events into short notes: on improvement, and otherwise every 5 seconds. */
function progressRelay(ctx: Ctx): (e: SolverEvent) => void {
  let lastAt = -Infinity;
  let lastSolutions = -1;
  return (e) => {
    if (e.event === "start") {
      ctx.note(`solve: started (${e.cells} cells, ${e.targets} target${e.targets === 1 ? "" : "s"}, ${typeof e.time_limit === "number" ? `time limit ${e.time_limit} s` : "the solver's default time limit"}, ${e.threads} threads)`);
      return;
    }
    if (e.event === "progress") {
      const now = ctx.now();
      const solutions = typeof e.solutions === "number" ? e.solutions : 0;
      if (solutions === lastSolutions && now - lastAt < 5000) return;
      lastAt = now;
      lastSolutions = solutions;
      const parts = [`${e.elapsed ?? "?"} s${typeof e.time_limit === "number" ? ` of ${e.time_limit}` : ""}`, `${solutions} layout${solutions === 1 ? "" : "s"} found`];
      if (typeof e.best_score === "number") parts.push(`best score ${sig(e.best_score, 4)}${typeof e.score_bound === "number" ? ` (bound ${sig(e.score_bound, 4)})` : ""}`);
      if (typeof e.best_mutations === "number") parts.push(`${e.best_mutations} mutations`);
      if (typeof e.stage === "string" && e.stage) parts.push(e.stage === "tie_breaking" ? "score settled, trimming crops and cells" : e.stage);
      else if (typeof e.phase === "string" && e.phase) parts.push(e.phase);
      ctx.note(`solve: ${parts.join(", ")}`);
      return;
    }
    if (e.event === "contribute") ctx.note(`solve: contribution ${e.accepted === true ? "accepted" : e.accepted === false ? "not stored" : "sent"}${e.detail ? ` (${String(e.detail)})` : ""}`);
    if (e.event === "done") ctx.note(`solve: done, ${e.status} in ${e.seconds} s`);
    if (e.event === "warning") ctx.note(`solve: warning: ${String(e.message ?? "")}`);
  };
}

/** The status, or a CliError saying how to get the solver ready. */
export async function readySolver(ctx: Ctx): Promise<SolverStatus> {
  const st = await solverStatus(ctx);
  if (st.ready) return st;
  const extra: Record<string, unknown> = { solverFolder: st.dir };
  let hint = `Run "${PROGRAM} solver install" first (it installs or repairs the solver), then this command again.`;
  if (st.installed && !st.hasCli) hint = `Run "${PROGRAM} solver install --force" to replace it with the latest release (which must have the command-line mode). ${hint}`;
  if (/could not be started|not found|ENOENT/i.test(st.problem ?? "")) extra.ifPythonIsMissing = installStepsHere(ctx);
  throw new CliError(`The local solver is not ready: ${st.problem}`, { hint, extra });
}

const solve: Command = {
  name: "solve",
  summary: "Find the best layout for target mutations with the local solver (the site's Calculator, on this computer).",
  usage: [
    "solve --target gloomgourd --time-limit 20",
    "solve --target chorus_fruit=4 --target gloomgourd --rect 0,0:4,4",
    "solve --target duskbloom --weight harvest_boost=0.3 --lock 4,4=wild_rose",
    "solve --request request.json --time-limit 120",
  ],
  options: [
    { flag: "--target MUTATION[=max|COUNT] ...", help: "A mutation to solve for: =max (the default) places as many as fit, =COUNT exactly that many (1 to 100). Repeatable. Required unless --request is given." },
    { flag: "--cells all|FILE|CELLS", help: "The unlocked cells of the player's greenhouse: all (the default, the whole 10 x 10 plot), a file (JSON [[row, col], ...] or 10 lines of 10 characters, \"#\" unlocked and \".\" locked), or \"R,C R,C ...\"." },
    { flag: "--rect R0,C0:R1,C1 ...", help: "Add a rectangle of unlocked cells, corners included (--rect 0,0:4,4 is the top-left 5 x 5). Repeatable. With --rect and no --cells, only the rectangles are unlocked." },
    { flag: "--priority KIND=N ...", help: "Crop priority 0 to 100: higher means use less of it (0 no preference, 100 avoid). Replaces that crop's default; every other crop keeps its default. Repeatable or comma-separated." },
    { flag: "--weight EFFECT=N ...", help: "Effect weight: what one target spot holding EFFECT is worth, in plain target spots (0.3 makes it count as 1.3 spots). Negative for unwanted effects (harvest_loss=-0.2). -100 to 100. Repeatable." },
    { flag: "--buff-crops LIST", help: "Comma list of plants the solver may place anywhere as effect sources (only used with --weight). Default: every base crop that gives an effect, plus mutations whose priority is 0. \"none\" allows none." },
    { flag: "--lock R,C=KIND ...", help: "A plant fixed on the grid (top-left cell for larger kinds); the solver works around it and counts it toward requirements. Repeatable." },
    { flag: "--unique N", help: `Unique crops goal: at least N of the 12 crop groups on the grid (0 to ${MAX_UNIQUE_CROPS}, the site's range; 0 = off).` },
    { flag: "--time-limit SECONDS", help: "How long the solver may search (default: its own budget, 30 to 90 s depending on the setup). Longer can find better layouts." },
    { flag: "--threads N", help: "Search threads (default: solver_threads in the solver's config.json, 8)." },
    { flag: "--no-contribute", help: "Do not offer the finished layout to the public SkyShards cache for this solve." },
    { flag: "--request FILE", help: "Send this solve request JSON as is (the \"request\" a previous solve printed, edited). Cannot be combined with the options that build one." },
  ],
  notes: [
    "Runs the SkyShards local solver installed by \"solver install\" (same solver as the site's Calculator). It never uses the site's server to solve.",
    "\"score\" is what the solver maximizes: expected spawns per greenhouse cycle summed over the Max targets' spots, plus the effect value: for every target spot, the weight of each effect it holds times that spot's spawn rate (so a weight of 0.2 on a spot that spawns 25% of the time adds 0.05). With only Count targets and no weights it is 0. Ties are broken by fewer priority points, then fewer cells. \"expectedSpawnsPerCycle\" counts every target spot.",
    "Default priorities are the site's (\"data priorities\" prints them: e.g. chorus_fruit 10, blastberry 75, legendaries 100; base crops 0). --priority replaces one value and leaves the others at their defaults.",
    "\"effectsOnTargets\" counts the target spots holding each effect once spawned. \"layout\" has the picture, share code and Designer/Simulator links; pass the code to \"layout check\" or \"run\".",
    "Shellfruit and Jerryflower cannot be solved for (their special spawn rules are not modelled). Progress is on stderr; a big setup can need --time-limit 60 or more.",
    "By default the layout is offered to the public cache after the solve (\"contribution\" says what happened). --no-contribute turns that off for one solve.",
    "\"request\" is the exact request sent, as one line of JSON: write it to a file, edit it if needed, and pass --request FILE to run the same solve again (e.g. with a longer --time-limit).",
  ],
  async run(ctx, args) {
    const built = buildRequest(ctx, args);
    const threads = flag(args, "threads") !== undefined ? Number(flag(args, "threads")) : undefined;
    if (threads !== undefined && (!Number.isInteger(threads) || threads < 1 || threads > 256)) throw usage("--threads must be a whole number from 1 to 256.");
    const status = await readySolver(ctx);
    ctx.note(`solve: unlocked cells (# = unlocked, L = locked plant):\n${built.cellsPicture.map((r) => `  ${r}`).join("\n")}`);
    const relay = progressRelay(ctx);
    const lastBound: { score?: number; bound?: number } = {};
    const onEvent = (e: SolverEvent) => {
      if (e.event === "progress" && typeof e.best_score === "number") {
        lastBound.score = e.best_score;
        lastBound.bound = typeof e.score_bound === "number" ? e.score_bound : undefined;
      }
      relay(e);
    };
    const run = await runSolver(ctx, status, built.request, { threads, noContribute: flagOn(args, "no-contribute"), onEvent });
    if (run.code !== 0 || !isRecord(run.doc) || typeof run.doc.status !== "string") throw solverError(run.code, run.doc, run.stderrTail, built.request.time_limit);
    const { request, ...out } = describeResult(run.doc as unknown as SolveResponse & { solver?: Record<string, unknown> }, built.request);
    if (out.status === "FEASIBLE" && typeof lastBound.score === "number" && typeof lastBound.bound === "number" && lastBound.bound - lastBound.score <= 1e-6 * Math.max(1, Math.abs(lastBound.bound))) {
      out.meaning = "The score is proven best (it reached its upper bound); only the tie-breaks after it (fewer priority points, then fewer cells) were not proven within the time limit.";
    }
    return {
      ...out,
      unlockedCells: built.request.cells.length === 100 && !(built.request.locks ?? []).length ? "all 100" : built.cellsPicture,
      // One line, so 100 cells do not take 100 lines: save it to a file and pass --request FILE to repeat or adjust the solve.
      request: JSON.stringify(request),
    };
  },
};

export const SOLVER_COMMANDS: Command[] = [install, solve];
