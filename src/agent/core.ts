/**
 * The agent CLI's shared pieces (src/agent): the command type, argument parsing, errors, output
 * formatting and small helpers every command uses.
 *
 * The CLI is bundled by scripts/build-agent.mjs into one Node file, public/agent/greenhouse.mjs,
 * which the site serves at /agent/greenhouse.mjs. AI agents (and anyone with Node) download it and
 * run the site's own engine locally: no browser, no server. Nothing here is imported by the app,
 * and nothing under src/simulator or the leaderboard verify bundle imports it, so it never changes
 * a page or the leaderboard's ENGINE_VERSION.
 */
import { defaultGameData } from "../simulator/data/default";
import type { GameData } from "../simulator/data/types";

export const SITE_URL = "https://greenhouse.skyshards.com";
export const API_URL = "https://api.skyshards.com";
export const BAZAAR_URL = "https://api.hypixel.net/v2/skyblock/bazaar";
export const SOLVER_REPO = "https://github.com/Campionnn/SkyShards-Solver";
export const SOLVER_ZIP_URL = `${SOLVER_REPO}/releases/latest/download/skyshards-solver.zip`;
export const AGENT_FILE = "greenhouse.mjs";
export const AGENT_INDEX_URL = `${SITE_URL}/agent/index.json`;
export const AGENT_FILE_URL = `${SITE_URL}/agent/${AGENT_FILE}`;
/** The agent skill this tool ships in (agent-skill/skyshards-greenhouse in the site's repo). */
export const SKILL_NAME = "skyshards-greenhouse";
export const SKILL_ZIP_URL = `${SITE_URL}/agent/${SKILL_NAME}.zip`;

declare const __AGENT_VERSION__: string | undefined;
declare const __AGENT_BUILT__: string | undefined;
/** A hash of every source in the bundle ("dev" when run from source). */
export const AGENT_VERSION: string = typeof __AGENT_VERSION__ === "string" ? __AGENT_VERSION__ : "dev";
export const AGENT_BUILT: string = typeof __AGENT_BUILT__ === "string" ? __AGENT_BUILT__ : "";
declare const __LEADERBOARD_ENGINE__: string | undefined;
/** The leaderboard ENGINE_VERSION the bundled engine hashes to (scripts/engine-version.mjs). */
export const LEADERBOARD_ENGINE: string = typeof __LEADERBOARD_ENGINE__ === "string" ? __LEADERBOARD_ENGINE__ : "dev";

export const data: GameData = defaultGameData();

// ---- Errors --------------------------------------------------------------------------------------

/** A problem the caller can fix: printed as {"error", "hint"} with exit code `code` (2 = usage). */
export class CliError extends Error {
  readonly hint?: string;
  readonly code: number;
  readonly extra?: Record<string, unknown>;
  constructor(message: string, opts: { hint?: string; code?: number; extra?: Record<string, unknown> } = {}) {
    super(message);
    this.name = "CliError";
    this.hint = opts.hint;
    this.code = opts.code ?? 1;
    this.extra = opts.extra;
  }
}

export const usage = (message: string, hint?: string): CliError => new CliError(message, { hint, code: 2 });

// ---- The environment a command runs in (replaced in tests) ----------------------------------------

export interface SpawnResult {
  code: number | null;
  stdout: string;
  stderr: string;
}

export interface SpawnOptions {
  cwd?: string;
  /** Written to the child's stdin, which is then closed. */
  input?: string;
  /** Called with each complete stderr line as it arrives. */
  onStderrLine?: (line: string) => void;
  env?: Record<string, string | undefined>;
}

export interface Ctx {
  /** Progress and notes for the person or agent watching (stderr). Never part of the result. */
  note(line: string): void;
  readText(path: string): string;
  /** Reads all of stdin (the "-" file). */
  readStdin(): string;
  writeText(path: string, text: string): void;
  readBytes(path: string): Uint8Array;
  writeBytes(path: string, bytes: Uint8Array): void;
  /** Names in a folder ([] when it does not exist). */
  listDir(path: string): string[];
  /** Delete a file or a whole folder (no error when missing). */
  remove(path: string): void;
  /** Raw-deflate decompression (zip entries). */
  inflateRaw(bytes: Uint8Array): Uint8Array;
  sha256(bytes: Uint8Array): string;
  exists(path: string): boolean;
  mkdirp(path: string): void;
  /** Resolve a path the caller gave against the working directory. */
  resolve(...parts: string[]): string;
  /**
   * The tool's own folder for what it installs: `~/.skyshards-greenhouse`, or the environment
   * variable SKYSHARDS_HOME. The solver goes in `<home>/skyshards-solver` and `update` writes the
   * newest tool to `<home>/greenhouse.mjs`. It is not the folder the running file is in, which may
   * be read-only (a skill's folder).
   */
  home: string;
  /** The user's home folder (os.homedir()): where agent harnesses keep their skills folders. */
  userHome: string;
  /** Full path of the running CLI file (for self-update and worker threads); null when run from source. */
  selfPath: string | null;
  env: Record<string, string | undefined>;
  platform: string;
  /** e.g. "22.11.0". */
  nodeVersion: string;
  cpus: number;
  fetch: typeof fetch;
  spawn(command: string, args: string[], opts?: SpawnOptions): Promise<SpawnResult>;
  now(): number;
  /**
   * Run engine tasks, on worker threads when the CLI runs from its bundle and `jobs` > 1, else in
   * this thread. Results come back in task order. See pool.ts.
   */
  runTasks<T>(tasks: readonly unknown[], jobs: number, onDone?: (done: number, total: number) => void): Promise<T[]>;
}

// ---- Commands and arguments ----------------------------------------------------------------------

export interface Args {
  /** Positional arguments after the command name. */
  _: string[];
  flags: Record<string, string | true | string[]>;
}

export interface OptionDoc {
  /** e.g. "--cycles N". The flag name is read from it. */
  flag: string;
  help: string;
}

export interface Command {
  /** One or two words: "run", "layout show". */
  name: string;
  summary: string;
  usage: string[];
  options?: OptionDoc[];
  /** Names of option groups (see OPTION_GROUPS in main.ts) this command also accepts. */
  groups?: string[];
  notes?: string[];
  /** Returns the JSON-serialisable result (printed on stdout), or a string printed as is. */
  run(ctx: Ctx, args: Args): Promise<unknown> | unknown;
}

/** "--cycles N" -> { name: "cycles", takesValue: true }; "--pretty" -> takesValue false; "--stat K=V ..." repeats. */
export function flagSpec(flag: string): { name: string; takesValue: boolean; multi: boolean } {
  const m = /^--([a-z0-9-]+)(?:[ =](.+))?$/i.exec(flag.trim());
  if (!m) throw new Error(`bad option doc: ${flag}`);
  return { name: m[1], takesValue: !!m[2], multi: !!m[2] && m[2].trim().endsWith("...") };
}

/**
 * A hint for "too many arguments" errors: PowerShell splits an unquoted value at its commas
 * (0,0:4,4 becomes three arguments), which is the usual cause.
 */
export function extraArgsHint(extra: readonly string[]): string {
  // Numbers, key=value pairs, or bare lower-case words (event kinds, item ids): the tail of a split list.
  const looksSplit = extra.length > 0 && extra.every((a) => /^[-\d:=.]+$/.test(a) || a.length <= 3 || /^[\w.]+=[\w.]+$/.test(a) || /^[a-z][A-Za-z_]{0,30}$/.test(a));
  return looksSplit
    ? ` The extra argument${extra.length === 1 ? "" : "s"} (${extra.slice(0, 6).join(" ")}) look${extra.length === 1 ? "s" : ""} like part of an option's value: either a space was typed where key=value needs "=" (--stat cropGrowth=120), or PowerShell split a value at its commas, which quotes prevent (--stock 'a=1,b=2').`
    : "";
}

/**
 * Parse a command's arguments against its documented options. Unknown options are an error (with
 * the nearest valid name), so a typo never silently runs with a default.
 */
export function parseArgs(argv: readonly string[], options: readonly OptionDoc[]): Args {
  const specs = new Map(options.map((o) => [flagSpec(o.flag).name, flagSpec(o.flag)]));
  const out: Args = { _: [], flags: {} };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--") {
      out._.push(...argv.slice(i + 1));
      break;
    }
    if (!a.startsWith("--") || a === "-") {
      out._.push(a);
      continue;
    }
    const eq = a.indexOf("=");
    const name = (eq === -1 ? a.slice(2) : a.slice(2, eq)).toLowerCase();
    const spec = specs.get(name);
    if (!spec) {
      const near = nearest(name, [...specs.keys()]);
      throw usage(`Unknown option --${name}.`, near ? `Did you mean --${near}? Run the command with --help for its options.` : "Run the command with --help for its options.");
    }
    if (!spec.takesValue) {
      if (eq !== -1) throw usage(`--${name} takes no value.`);
      out.flags[name] = true;
      continue;
    }
    let value: string;
    if (eq !== -1) value = a.slice(eq + 1);
    else {
      const next = argv[i + 1];
      if (next === undefined) throw usage(`--${name} needs a value.`);
      value = next;
      i++;
    }
    // A PowerShell function that passes its arguments on (function gh { node ... @args }) splits an
    // unquoted value at its commas: --every 1,2,3 arrives as "1" "2" "3", --rect 0,0:4,4 as "0"
    // "0:4" "4", --set 4,5=wheat as "4" "5=wheat". Put the pieces back: a value made of numbers is
    // followed by more pieces made of numbers (the last may end in =word). No command takes a
    // positional argument that looks like that.
    if (/^-?\d[\d.:-]*$/.test(value)) {
      while (i + 1 < argv.length && /^-?\d[\d.:-]*(=[\w.-]+)?$/.test(argv[i + 1])) {
        value += `,${argv[++i]}`;
        if (value.includes("=")) break;
      }
    }
    if (spec.multi) {
      const list = (out.flags[name] as string[] | undefined) ?? [];
      list.push(value);
      out.flags[name] = list;
    } else {
      if (name in out.flags) throw usage(`--${name} was given twice.`);
      out.flags[name] = value;
    }
  }
  return out;
}

export const flag = (a: Args, name: string): string | undefined => {
  const v = a.flags[name];
  return typeof v === "string" ? v : undefined;
};
export const flagOn = (a: Args, name: string): boolean => a.flags[name] === true;
export const flagList = (a: Args, name: string): string[] => {
  const v = a.flags[name];
  return Array.isArray(v) ? v : typeof v === "string" ? [v] : [];
};

/** An integer option within [min, max], or `fallback` when absent. */
export function intFlag(a: Args, name: string, fallback: number, min: number, max: number): number {
  const raw = flag(a, name);
  if (raw === undefined) return fallback;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < min || n > max) throw usage(`--${name} must be a whole number from ${min} to ${max} (got "${raw}").`);
  return n;
}

export function numFlag(a: Args, name: string, fallback: number | undefined, min: number, max: number): number | undefined {
  const raw = flag(a, name);
  if (raw === undefined) return fallback;
  const n = Number(raw);
  if (!Number.isFinite(n) || n < min || n > max) throw usage(`--${name} must be a number from ${min} to ${max} (got "${raw}").`);
  return n;
}

/** "1,2,4" -> [1, 2, 4] (whole numbers within range, no duplicates). */
export function intListFlag(a: Args, name: string, fallback: readonly number[], min: number, max: number): number[] {
  const raw = flag(a, name);
  if (raw === undefined) return [...fallback];
  const out: number[] = [];
  for (const part of raw.split(",").map((s) => s.trim()).filter(Boolean)) {
    const n = Number(part);
    if (!Number.isInteger(n) || n < min || n > max) throw usage(`--${name}: "${part}" must be a whole number from ${min} to ${max}.`);
    if (!out.includes(n)) out.push(n);
  }
  if (!out.length) throw usage(`--${name} needs at least one number.`);
  return out;
}

export function choiceFlag<T extends string>(a: Args, name: string, choices: readonly T[], fallback: T): T {
  const raw = flag(a, name);
  if (raw === undefined) return fallback;
  const v = raw.toLowerCase() as T;
  if (!choices.includes(v)) throw usage(`--${name} must be one of: ${choices.join(", ")} (got "${raw}").`);
  return v;
}

/** "key=value" pairs from a repeated option and from comma-separated lists inside one value. */
export function pairs(values: readonly string[], option: string): [string, string][] {
  const out: [string, string][] = [];
  for (const v of values) {
    for (const part of v.split(",").map((s) => s.trim()).filter(Boolean)) {
      const eq = part.indexOf("=");
      if (eq <= 0) throw usage(`--${option}: "${part}" must look like key=value.`);
      out.push([part.slice(0, eq).trim(), part.slice(eq + 1).trim()]);
    }
  }
  return out;
}

// ---- Ids and names -------------------------------------------------------------------------------

function editDistance(a: string, b: string): number {
  const prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let last = prev[0];
    prev[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const keep = prev[j];
      prev[j] = Math.min(prev[j] + 1, prev[j - 1] + 1, last + (a[i - 1] === b[j - 1] ? 0 : 1));
      last = keep;
    }
  }
  return prev[b.length];
}

/** The closest of `candidates` to `word`, if any is close enough to be a typo. */
export function nearest(word: string, candidates: readonly string[]): string | null {
  let best: string | null = null;
  let bestD = Infinity;
  for (const c of candidates) {
    const d = editDistance(word.toLowerCase(), c.toLowerCase());
    if (d < bestD) {
      bestD = d;
      best = c;
    }
  }
  return best !== null && bestD <= Math.max(2, Math.floor(word.length / 3)) ? best : null;
}

const slug = (s: string) => s.trim().toLowerCase().replace(/['’]/g, "").replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "");

/** Every plant kind id (crops, then mutations, data.json order). */
export const KIND_IDS: readonly string[] = [...data.cropIds, ...data.mutationIds];

/** Items that are not plants but can sit in the inventory. */
export const EXTRA_ITEM_IDS: readonly string[] = [
  "seeds", "all_in_aloe_fragment", "cropie", "squash", "helianthus", "ethereal_vine", "burrowing_spores", "overgrown_grass", "overclocker_3000", "iridium", "evergreen_chip", "synthesis_chip",
];

/**
 * A plant kind id from what the caller typed: an id ("chorus_fruit"), or its name in any case
 * ("Chorus Fruit", "all-in aloe"). Throws a usage error naming the nearest id.
 */
export function kindId(input: string, among: readonly string[] = KIND_IDS, what = "plant"): string {
  const s = slug(input);
  if (among.includes(s)) return s;
  for (const id of among) {
    const def = data.crops[id] ?? data.mutations[id];
    if (def && slug(def.name) === s) return id;
  }
  const near = nearest(s, among);
  throw usage(`Unknown ${what} "${input}".`, near ? `Did you mean ${near}? "data list" prints every id.` : `"data list" prints every id.`);
}

export const mutationId = (input: string): string => kindId(input, data.mutationIds, "mutation");
export const itemId = (input: string): string => kindId(input, [...KIND_IDS, ...EXTRA_ITEM_IDS], "item");

/** "4,7" or "4:7" -> [4, 7], checked against the 10 x 10 plot. */
export function cellOf(input: string, what = "cell"): [number, number] {
  const m = /^\s*\(?\s*(\d+)\s*[,:]\s*(\d+)\s*\)?\s*$/.exec(input);
  const row = m ? Number(m[1]) : NaN;
  const col = m ? Number(m[2]) : NaN;
  if (!m || row > 9 || col > 9) throw usage(`Bad ${what} "${input}".`, "Cells are row,col with both from 0 to 9; row 0 is the top row, col 0 the left column.");
  return [row, col];
}

// ---- Numbers -------------------------------------------------------------------------------------

/** Round to `digits` significant digits (whole numbers stay whole above 10^digits). */
export function sig(n: number, digits = 4): number {
  if (!Number.isFinite(n) || n === 0) return Number.isFinite(n) ? 0 : n;
  const mag = Math.floor(Math.log10(Math.abs(n)));
  if (mag >= digits - 1) return Math.round(n);
  const f = 10 ** (digits - 1 - mag);
  return Math.round(n * f) / f;
}

/** Round to `places` decimals. */
export const dp = (n: number, places = 2): number => {
  const f = 10 ** places;
  return Math.round(n * f) / f;
};

/**
 * A 0..1 ratio as a percent with one decimal, floored like the site's uptime figures
 * (components/simulator/format.ts `formatPercent`): it never reads better than the run was, and
 * 100 only for exactly 1.
 */
export function percentFloor(ratio: number): number {
  if (!Number.isFinite(ratio) || ratio <= 0) return 0;
  if (ratio >= 1) return 100;
  return Math.min(999, Math.floor(ratio * 1000 + 1e-9)) / 10;
}

/** A count map with every value rounded by `sig`, zero entries dropped, largest first. */
export function sigMap(rec: Readonly<Record<string, number>> | undefined, digits = 4): Record<string, number> {
  const out: Record<string, number> = {};
  for (const [k, v] of Object.entries(rec ?? {}).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))) {
    if (v) out[k] = sig(v, digits);
  }
  return out;
}

/** 39_300_000 -> "39.3M" (for sentences; the JSON carries the number too). */
export function coins(n: number): string {
  const abs = Math.abs(n);
  const sign = n < 0 ? "-" : "";
  if (abs >= 1e9) return `${sign}${(abs / 1e9).toFixed(2)}B`;
  if (abs >= 1e6) return `${sign}${(abs / 1e6).toFixed(1)}M`;
  if (abs >= 1e4) return `${sign}${(abs / 1e3).toFixed(0)}k`;
  if (abs >= 1e3) return `${sign}${(abs / 1e3).toFixed(1)}k`;
  return `${sign}${Math.round(abs)}`;
}

// ---- Output --------------------------------------------------------------------------------------

/**
 * JSON for reading: nested, but any object or array whose one-line form fits `width` stays on one
 * line, so a list of cells or a table row doesn't take a line per number.
 */
export function prettyJson(value: unknown, width = 140): string {
  const walk = (v: unknown, indent: string): string => {
    if (v === null || typeof v !== "object") return JSON.stringify(v) ?? "null";
    const flat = JSON.stringify(v);
    if (flat === undefined) return "null";
    if (flat.length + indent.length <= width) return spaced(v);
    const inner = indent + "  ";
    if (Array.isArray(v)) return `[\n${v.map((x) => inner + walk(x === undefined ? null : x, inner)).join(",\n")}\n${indent}]`;
    const entries = Object.entries(v as Record<string, unknown>).filter(([, x]) => x !== undefined);
    return `{\n${entries.map(([k, x]) => `${inner}${JSON.stringify(k)}: ${walk(x, inner)}`).join(",\n")}\n${indent}}`;
  };
  /** One-line JSON with a space after each comma and colon. */
  const spaced = (v: unknown): string => {
    if (v === null || typeof v !== "object") return JSON.stringify(v) ?? "null";
    if (Array.isArray(v)) return `[${v.map((x) => spaced(x === undefined ? null : x)).join(", ")}]`;
    const entries = Object.entries(v as Record<string, unknown>).filter(([, x]) => x !== undefined);
    return entries.length ? `{ ${entries.map(([k, x]) => `${JSON.stringify(k)}: ${spaced(x)}`).join(", ")} }` : "{}";
  };
  return walk(value, "");
}

/** Read a file the caller named ("-" = stdin), with a clear error when it is missing. */
export function readInput(ctx: Ctx, path: string, what = "file"): string {
  if (path === "-") return ctx.readStdin();
  const full = ctx.resolve(path);
  if (!ctx.exists(full)) throw new CliError(`The ${what} ${path} does not exist.`, { hint: `Looked at ${full}.` });
  // PowerShell writes a UTF-8 BOM with Set-Content -Encoding utf8.
  return ctx.readText(full).replace(/^\uFEFF/, "");
}

export function readJson(ctx: Ctx, path: string, what = "file"): unknown {
  const text = readInput(ctx, path, what);
  try {
    return JSON.parse(text);
  } catch (e) {
    throw new CliError(`The ${what} ${path} is not valid JSON.`, { hint: e instanceof Error ? e.message : undefined });
  }
}

export const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

// ---- Network -------------------------------------------------------------------------------------

/**
 * GET a URL and parse JSON. `what` names the service for the error ("the SkyShards API"). A
 * response that is not 2xx throws a CliError carrying the server's `detail` when it sent one;
 * `allow` lists statuses to hand back instead (as { status, body }).
 */
export async function fetchJson(ctx: Ctx, url: string, what: string, opts: { hint?: string; headers?: Record<string, string> } = {}): Promise<unknown> {
  let res: Response;
  try {
    res = await ctx.fetch(url, { headers: { Accept: "application/json", "User-Agent": "skyshards-greenhouse-agent", ...(opts.headers ?? {}) } });
  } catch (e) {
    throw new CliError(`Could not reach ${what}.`, { hint: `${opts.hint ? `${opts.hint} ` : ""}Check the network connection (${url}; ${e instanceof Error ? e.message : String(e)}).` });
  }
  const text = await res.text();
  let body: unknown = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    if (res.ok) throw new CliError(`${what} sent an answer that is not JSON.`, { hint: url });
  }
  if (!res.ok) {
    const detail = isRecord(body) && typeof body.detail === "string" ? body.detail : null;
    throw new CliError(`${what} answered ${res.status}${detail ? `: ${detail}` : ""}.`, { hint: opts.hint, extra: { status: res.status } });
  }
  return body;
}

// ---- Long work -----------------------------------------------------------------------------------

export const JOBS_OPTION: OptionDoc = { flag: "--jobs N", help: "Simulations to run at once (default: the machine's cores minus one, at most 8). Results do not depend on it." };

/** How many simulations to run at once. */
export function jobsFlag(ctx: Ctx, args: Args): number {
  const fallback = Math.max(1, Math.min(8, ctx.cpus - 1));
  return intFlag(args, "jobs", fallback, 1, 64);
}

/** A callback for `ctx.runTasks` that notes progress on stderr at most every two seconds, and at the end. */
export function progressNotes(ctx: Ctx, label: string): (done: number, total: number) => void {
  const started = ctx.now();
  let last = started;
  return (done, total) => {
    const now = ctx.now();
    if (done < total && now - last < 2000) return;
    last = now;
    ctx.note(`${label}: ${done} of ${total} runs (${Math.round((now - started) / 1000)} s)`);
  };
}

// ---- Text files ----------------------------------------------------------------------------------

/**
 * Bytes of a text file as a string: UTF-8 (with or without a byte-order mark), or UTF-16 when it
 * starts with a UTF-16 mark or is clearly UTF-16 (every other byte zero). Windows PowerShell 5.1
 * writes UTF-16 when output is redirected to a file with ">" or Out-File.
 */
export function decodeText(bytes: Uint8Array): string {
  const b = bytes;
  if (b.length >= 2 && b[0] === 0xff && b[1] === 0xfe) return new TextDecoder("utf-16le").decode(b.subarray(2));
  if (b.length >= 2 && b[0] === 0xfe && b[1] === 0xff) return new TextDecoder("utf-16be").decode(b.subarray(2));
  if (b.length >= 3 && b[0] === 0xef && b[1] === 0xbb && b[2] === 0xbf) return new TextDecoder("utf-8").decode(b.subarray(3));
  // No mark: UTF-16 text in a Latin script has a zero in every other byte.
  if (b.length >= 4 && b.length % 2 === 0) {
    const n = Math.min(b.length, 200);
    let oddZero = 0;
    let evenZero = 0;
    for (let i = 0; i < n; i++) {
      if (b[i] !== 0) continue;
      if (i % 2) oddZero++;
      else evenZero++;
    }
    if (oddZero > n * 0.4 && evenZero === 0) return new TextDecoder("utf-16le").decode(b);
    if (evenZero > n * 0.4 && oddZero === 0) return new TextDecoder("utf-16be").decode(b);
  }
  return new TextDecoder("utf-8").decode(b);
}
