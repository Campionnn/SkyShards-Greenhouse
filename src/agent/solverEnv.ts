/**
 * Where the local solver lives and whether it is ready: shared by `doctor` / `update`
 * (commands/setup.ts) and the solver commands (commands/solver.ts).
 *
 * The solver is the SkyShards-Solver release (https://github.com/Campionnn/SkyShards-Solver): a
 * Python package unzipped into `<folder of the CLI>/skyshards-solver`, with its own virtual
 * environment in `.venv`. The CLI runs its `solve.py` (one solve per process, no server).
 *
 * Python detection, the venv and the pip install mirror the release's own start.bat / start.sh, so
 * the CLI picks the same Python the package would.
 */
import { API_URL, CliError, isRecord, SOLVER_REPO, SOLVER_ZIP_URL, type Ctx, type SpawnResult } from "./core";

/** A Python the solver can use: 64-bit CPython 3.10 to 3.14 (OR-Tools has no build for others). */
export interface PythonInfo {
  /** The program to start, e.g. "py", "python3.13", or a full path. */
  command: string;
  /** Arguments before the script, e.g. ["-3.13"] for the Windows launcher. */
  args: string[];
  /** "3.13.1" */
  version: string;
  /** The interpreter's own path (sys.executable), when it reported one. */
  executable?: string;
}

export interface SolverStatus {
  /** The folder the solver is (or would be) installed in. */
  dir: string;
  /** The folder exists and holds the solver's files. */
  installed: boolean;
  /** The release's VERSION file, e.g. "2026.11.19.1". */
  version: string | null;
  /** The release has `solve.py` (the command-line mode; older releases only have the server). */
  hasCli: boolean;
  /** The virtual environment's Python, when it exists. */
  venvPython: string | null;
  /** Installed, has `solve.py`, and `solve.py --version` ran. */
  ready: boolean;
  /** OR-Tools version reported by `solve.py --version`, when ready. */
  ortools: string | null;
  /** Why it is not ready, in one sentence (null when ready). */
  problem: string | null;
  /** Python version of the virtual environment, reported by `solve.py --version`, when ready. */
  python?: string | null;
}

export const SOLVER_RELEASE_API = `${API_URL}/greenhouse/local-solver`;
export const SOLVER_GITHUB_LATEST = "https://api.github.com/repos/Campionnn/SkyShards-Solver/releases/latest";
export const PYTHON_NEED = "64-bit Python 3.10 to 3.14 (3.13 recommended)";

/** The solver's folder: `SKYSHARDS_SOLVER_DIR` if set, else `<ctx.home>/skyshards-solver` (the tool's data folder). */
export function solverDir(ctx: Ctx): string {
  const override = ctx.env.SKYSHARDS_SOLVER_DIR;
  return override ? ctx.resolve(override) : ctx.resolve(ctx.home, "skyshards-solver");
}

export function venvPythonPath(ctx: Ctx, dir: string = solverDir(ctx)): string {
  return ctx.platform === "win32" ? ctx.resolve(dir, ".venv", "Scripts", "python.exe") : ctx.resolve(dir, ".venv", "bin", "python");
}

// ---- Python -------------------------------------------------------------------------------------

/** Printed by every candidate; single quotes only, so no shell or Windows quoting can break it. */
const PROBE = "import sys,struct,platform,json;print(json.dumps({'version':platform.python_version(),'bits':struct.calcsize('P')*8,'machine':platform.machine(),'impl':platform.python_implementation(),'executable':sys.executable}))";

export interface PythonProbe {
  /** What was tried, e.g. "py -3.13". */
  candidate: string;
  /** The Python it started, when it started one. */
  version?: string;
  /** Why it does not fit (absent when it fits). */
  rejected?: string;
}

interface ProbeInfo {
  version: string;
  bits: number;
  machine: string;
  impl: string;
  executable: string;
}

function parseProbe(res: SpawnResult): ProbeInfo | null {
  if (res.code !== 0) return null;
  for (const line of res.stdout.split(/\r?\n/).reverse()) {
    const t = line.trim();
    if (!t.startsWith("{")) continue;
    try {
      const v = JSON.parse(t) as unknown;
      if (isRecord(v) && typeof v.version === "string") return { version: v.version, bits: Number(v.bits), machine: String(v.machine ?? ""), impl: String(v.impl ?? "CPython"), executable: String(v.executable ?? "") };
    } catch {
      // not the probe line
    }
  }
  return null;
}

/** Why this Python cannot run the solver, or null when it can. */
export function pythonProblem(info: { version: string; bits: number; machine: string; impl?: string }, platform: string): string | null {
  const [major, minor] = info.version.split(".").map(Number);
  if (major !== 3 || !(minor >= 10)) return `Python ${info.version} is too old (the solver needs 3.10 or newer)`;
  if (minor > 14) return `Python ${info.version} is too new: OR-Tools has no build for 3.15 or newer yet`;
  if (info.bits !== 64) return `Python ${info.version} is ${info.bits}-bit; OR-Tools needs 64-bit Python`;
  if (info.impl && info.impl !== "CPython") return `${info.impl} ${info.version} is not CPython; OR-Tools needs CPython`;
  if (platform === "win32" && !["amd64", "x86_64"].includes(info.machine.toLowerCase())) return `Python ${info.version} is built for ${info.machine}; on Windows OR-Tools only has x86-64 (AMD64) builds`;
  return null;
}

/** The candidates start.bat / start.sh try, in their order (plus common Homebrew paths on macOS). */
export function pythonCandidates(platform: string): { command: string; args: string[] }[] {
  if (platform === "win32") {
    return [
      ...["3.13", "3.12", "3.11", "3.14", "3.10"].map((v) => ({ command: "py", args: [`-${v}`] })),
      { command: "py", args: ["-3"] },
      { command: "python", args: [] },
      { command: "python3", args: [] },
    ];
  }
  const names = ["python3.13", "python3.12", "python3.11", "python3.14", "python3.10", "python3", "python"];
  const out = names.map((command) => ({ command, args: [] as string[] }));
  if (platform === "darwin") for (const prefix of ["/opt/homebrew/bin", "/usr/local/bin"]) out.push({ command: `${prefix}/python3.13`, args: [] });
  return out;
}

const label = (c: { command: string; args: string[] }) => [c.command, ...c.args].join(" ");

/** Start one candidate and judge it. */
export async function probePython(ctx: Ctx, command: string, args: string[]): Promise<{ info: PythonInfo | null; probe: PythonProbe }> {
  const candidate = label({ command, args });
  let res: SpawnResult;
  try {
    res = await ctx.spawn(command, [...args, "-c", PROBE]);
  } catch (e) {
    return { info: null, probe: { candidate, rejected: `could not start it (${e instanceof Error ? e.message : String(e)})` } };
  }
  const info = parseProbe(res);
  if (!info) {
    const why = res.code === null ? "not found" : `did not run (exit code ${res.code}${firstLine(res.stderr || res.stdout) ? `: ${firstLine(res.stderr || res.stdout)}` : ""})`;
    return { info: null, probe: { candidate, rejected: why } };
  }
  const problem = pythonProblem(info, ctx.platform);
  if (problem) return { info: null, probe: { candidate, version: info.version, rejected: problem } };
  return { info: { command, args, version: info.version, ...(info.executable ? { executable: info.executable } : {}) }, probe: { candidate, version: info.version } };
}

const firstLine = (s: string) => s.split(/\r?\n/).map((l) => l.trim()).find(Boolean)?.slice(0, 160) ?? "";

/** Every candidate tried until one fits; `found` is that one or null. */
export async function probePythons(ctx: Ctx): Promise<{ found: PythonInfo | null; tried: PythonProbe[] }> {
  const tried: PythonProbe[] = [];
  for (const c of pythonCandidates(ctx.platform)) {
    const { info, probe } = await probePython(ctx, c.command, c.args);
    tried.push(probe);
    if (info) return { found: info, tried };
  }
  return { found: null, tried };
}

/** The first supported Python on this machine, or null. */
export async function findPython(ctx: Ctx): Promise<PythonInfo | null> {
  return (await probePythons(ctx)).found;
}

/** "debian" | "fedora" | "arch" from /etc/os-release, else null. */
export function linuxDistro(ctx: Ctx): "debian" | "fedora" | "arch" | null {
  try {
    if (ctx.platform !== "linux" || !ctx.exists("/etc/os-release")) return null;
    const text = ctx.readText("/etc/os-release");
    const ids = [/^ID=(.*)$/m, /^ID_LIKE=(.*)$/m].map((re) => re.exec(text)?.[1]?.replace(/"/g, "") ?? "").join(" ").toLowerCase().split(/\s+/);
    if (ids.some((i) => ["debian", "ubuntu", "linuxmint", "pop", "raspbian"].includes(i))) return "debian";
    if (ids.some((i) => ["fedora", "rhel", "centos", "rocky", "almalinux"].includes(i))) return "fedora";
    if (ids.some((i) => ["arch", "manjaro", "endeavouros"].includes(i))) return "arch";
  } catch {
    // unreadable: show every distribution
  }
  return null;
}

/**
 * How to install a supported Python on this platform: shell commands an agent can run, most direct
 * first. Each entry is "where: command" or a plain sentence for the manual route. `distro` narrows
 * Linux to one family; `arch` "arm64" on Windows picks the x86-64 build (OR-Tools has no ARM build).
 */
export function pythonInstallSteps(platform: string, opts: { distro?: "debian" | "fedora" | "arch" | null; arch?: string } = {}): string[] {
  if (platform === "win32") {
    const arm = (opts.arch ?? "").toLowerCase() === "arm64";
    return [
      `Windows (winget): winget install --id Python.Python.3.13 -e --source winget${arm ? " --architecture x64" : ""} --accept-package-agreements --accept-source-agreements`,
      "Then open a new terminal so the new Python (and the py launcher) is on PATH.",
      `Manual: download "Windows installer (64-bit)" for Python 3.13 from https://www.python.org/downloads/windows/ and run it (it can sit next to another Python).${arm ? " On Windows for ARM take the 64-bit (x86-64) installer, not ARM64: OR-Tools has no ARM build for Windows." : ""}`,
    ];
  }
  if (platform === "darwin") {
    return [
      "macOS (Homebrew): brew install python@3.13",
      'No Homebrew yet: /bin/bash -c "$(curl -fsSL https://raw.githubusercontent.com/Homebrew/install/HEAD/install.sh)" then brew install python@3.13',
      'Manual: download the "macOS 64-bit universal2 installer" for Python 3.13 from https://www.python.org/downloads/macos/ and run it.',
    ];
  }
  const debian = [
    "Debian/Ubuntu: sudo apt update && sudo apt install -y python3 python3-venv python3-pip",
    "Debian/Ubuntu whose python3 is older than 3.10 (Ubuntu only): sudo add-apt-repository -y ppa:deadsnakes/ppa && sudo apt install -y python3.13 python3.13-venv",
  ];
  const fedora = ["Fedora: sudo dnf install -y python3.13"];
  const arch = ["Arch: sudo pacman -S --needed python"];
  const manual = "Manual: Python 3.13 source and installers are at https://www.python.org/downloads/ (or your distribution's own python3.13 package).";
  if (opts.distro === "debian") return [...debian, manual];
  if (opts.distro === "fedora") return [...fedora, manual];
  if (opts.distro === "arch") return [...arch, manual];
  return [...debian, ...fedora, ...arch, manual];
}

/** The install steps for the machine the CLI runs on. */
export function installStepsHere(ctx: Ctx): string[] {
  return pythonInstallSteps(ctx.platform, { distro: linuxDistro(ctx), arch: ctx.env.PROCESSOR_ARCHITEW6432 ?? ctx.env.PROCESSOR_ARCHITECTURE });
}

/** The error for "no supported Python": what is needed, what was found, and the commands to fix it. */
export function noPythonError(ctx: Ctx, tried: PythonProbe[], command: string): CliError {
  const steps = installStepsHere(ctx);
  const seen = tried.filter((t) => t.version).map((t) => `${t.candidate}: ${t.rejected}`);
  return new CliError(`No supported Python was found on this computer. The solver needs ${PYTHON_NEED}; OR-Tools, its solver library, has no build for Python 3.15 or newer, for 32-bit Python, or for ARM Python on Windows.`, {
    hint: `Install Python 3.13 with the first of installSteps that applies, then run "${command}" again.`,
    extra: { installSteps: steps, ...(seen.length ? { pythonsFoundButUnsupported: seen } : {}) },
  });
}

// ---- Status ------------------------------------------------------------------------------------

export interface SolverVersionInfo {
  version: string;
  ortools: string;
  python: string;
}

/** Run `solve.py --version` with the venv's Python. */
export async function solverVersion(ctx: Ctx, dir: string, venvPython: string): Promise<{ ok: true; info: SolverVersionInfo } | { ok: false; error: string }> {
  let res: SpawnResult;
  try {
    res = await ctx.spawn(venvPython, [ctx.resolve(dir, "solve.py"), "--version"], { cwd: dir, env: { PYTHONUTF8: "1" } });
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
  const doc = lastJson(res.stdout);
  if (res.code === 0 && isRecord(doc) && typeof doc.ortools === "string") {
    return { ok: true, info: { version: String(doc.version ?? ""), ortools: doc.ortools, python: String(doc.python ?? "") } };
  }
  const why = isRecord(doc) && typeof doc.error === "string" ? doc.error : res.code === null ? `its Python could not be started (${firstLine(res.stderr)})` : lastLines(res.stderr, 1)[0] || `exit code ${res.code}`;
  return { ok: false, error: why };
}

/** The state of the solver installation. Never throws. */
export async function solverStatus(ctx: Ctx): Promise<SolverStatus> {
  const dir = solverDir(ctx);
  const base: SolverStatus = { dir, installed: false, version: null, hasCli: false, venvPython: null, ready: false, ortools: null, problem: null };
  try {
    const installed = ctx.exists(ctx.resolve(dir, "engine.py")) && ctx.exists(ctx.resolve(dir, "requirements.txt"));
    if (!installed) return { ...base, problem: ctx.exists(dir) && ctx.listDir(dir).length ? `The folder ${dir} exists but does not hold the solver's files.` : "The solver is not installed." };
    const versionFile = ctx.resolve(dir, "VERSION");
    const version = ctx.exists(versionFile) ? ctx.readText(versionFile).trim() || null : null;
    const hasCli = ctx.exists(ctx.resolve(dir, "solve.py"));
    const vpy = venvPythonPath(ctx, dir);
    const venvPython = ctx.exists(vpy) ? vpy : null;
    const st: SolverStatus = { ...base, installed, version, hasCli, venvPython };
    if (!hasCli) return { ...st, problem: `The installed solver release${version ? ` (${version})` : ""} is older than the command-line mode: it has no solve.py.` };
    if (!venvPython) return { ...st, problem: "The solver's Python environment (.venv) has not been created yet." };
    const v = await solverVersion(ctx, dir, venvPython);
    if (!v.ok) return { ...st, problem: `The solver's Python environment does not work: ${v.error}` };
    return { ...st, ready: true, ortools: v.info.ortools, python: v.info.python, problem: null };
  } catch (e) {
    return { ...base, problem: `Could not inspect the solver folder: ${e instanceof Error ? e.message : String(e)}` };
  }
}

// ---- Output helpers ----------------------------------------------------------------------------

/** The one JSON document a Python tool printed on stdout (the last JSON line if there is noise). */
export function lastJson(stdout: string): unknown {
  const t = stdout.trim();
  if (!t) return null;
  try {
    return JSON.parse(t);
  } catch {
    for (const line of t.split(/\r?\n/).reverse()) {
      const l = line.trim();
      if (!l.startsWith("{")) continue;
      try {
        return JSON.parse(l);
      } catch {
        // keep looking
      }
    }
  }
  return null;
}

/** The last `n` non-empty lines of a text. */
export function lastLines(text: string, n: number): string[] {
  return text.split(/\r?\n/).map((l) => l.trimEnd()).filter((l) => l.trim()).slice(-n);
}

// ---- Zip ---------------------------------------------------------------------------------------

export interface ZipEntry {
  /** Path inside the zip, "/"-separated, checked to stay inside the folder. */
  path: string;
  data: Uint8Array;
}

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

export function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

const damaged = (why: string) => new CliError(`The solver zip is damaged or incomplete (${why}).`, { hint: "Download it again (a cut-off download looks like this), or pass a good copy with --zip FILE." });

/** A safe relative path for a zip entry name, or an error naming the bad entry. */
export function safeEntryPath(name: string): string {
  const p = name.replace(/\\/g, "/");
  if (p.startsWith("/") || /^[A-Za-z]:/.test(p) || p.split("/").some((seg) => seg === "..") || p.includes("\0")) {
    throw new CliError(`The solver zip contains an entry that would be written outside its folder: "${name}". Nothing was installed.`, { hint: "Only install a zip from the official release: https://github.com/Campionnn/SkyShards-Solver/releases" });
  }
  return p.split("/").filter((seg) => seg && seg !== ".").join("/");
}

/**
 * Every file in a zip (stored or deflated), read through its central directory. Folder entries are
 * skipped (files carry their folders). Throws a CliError for a damaged zip or an unsafe path.
 */
export function unzip(bytes: Uint8Array, inflateRaw: (b: Uint8Array) => Uint8Array): ZipEntry[] {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const u16 = (o: number) => {
    if (o + 2 > bytes.length) throw damaged("it ends early");
    return view.getUint16(o, true);
  };
  const u32 = (o: number) => {
    if (o + 4 > bytes.length) throw damaged("it ends early");
    return view.getUint32(o, true);
  };
  let eocd = -1;
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 22 - 0xffff); i--) {
    if (view.getUint32(i, true) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw damaged("no zip directory at its end; it is not a zip file or it was cut off");
  const count = u16(eocd + 10);
  const cdOffset = u32(eocd + 16);
  if (count === 0xffff || cdOffset === 0xffffffff) throw damaged("it is a ZIP64 archive, which this tool does not read");
  const decoder = new TextDecoder();
  const out: ZipEntry[] = [];
  let p = cdOffset;
  for (let n = 0; n < count; n++) {
    if (u32(p) !== 0x02014b50) throw damaged("a directory entry is broken");
    const flags = u16(p + 8);
    const method = u16(p + 10);
    const crc = u32(p + 16);
    const compSize = u32(p + 20);
    const size = u32(p + 24);
    const nameLen = u16(p + 28);
    const extraLen = u16(p + 30);
    const commentLen = u16(p + 32);
    const local = u32(p + 42);
    if (p + 46 + nameLen > bytes.length) throw damaged("it ends early");
    const name = decoder.decode(bytes.subarray(p + 46, p + 46 + nameLen));
    p += 46 + nameLen + extraLen + commentLen;
    const path = safeEntryPath(name);
    if (name.endsWith("/") || name.endsWith("\\") || !path) continue;
    if (flags & 1) throw damaged(`${name} is encrypted`);
    if (u32(local) !== 0x04034b50) throw damaged(`the data of ${name} is missing`);
    const start = local + 30 + u16(local + 26) + u16(local + 28);
    if (start + compSize > bytes.length) throw damaged(`${name} is cut off`);
    const raw = bytes.subarray(start, start + compSize);
    let data: Uint8Array;
    if (method === 0) data = raw.slice();
    else if (method === 8) {
      try {
        data = inflateRaw(raw);
      } catch (e) {
        throw damaged(`${name} does not decompress: ${e instanceof Error ? e.message : String(e)}`);
      }
    } else throw damaged(`${name} uses compression method ${method}; only stored and deflated entries are supported`);
    if (data.length !== size || crc32(data) !== crc) throw damaged(`${name} fails its checksum`);
    out.push({ path, data });
  }
  return out;
}

/** Strip the one top-level folder every entry sits in ("skyshards-solver/"), when there is one. */
export function stripTopFolder(entries: ZipEntry[]): ZipEntry[] {
  const tops = new Set(entries.map((e) => (e.path.includes("/") ? e.path.split("/")[0] : "")));
  if (tops.size !== 1 || tops.has("")) return entries;
  const [top] = [...tops];
  return entries.map((e) => ({ path: e.path.slice(top.length + 1), data: e.data }));
}

// ---- Install -----------------------------------------------------------------------------------

export interface InstallOptions {
  /** Install from this zip on disk (else download `url`). */
  zipPath?: string;
  /** Download URL when no zip is given (default: the latest release). */
  url?: string;
  /** Replace the files even when an install is there (keeps .venv and config.json). */
  force?: boolean;
  /** Use this Python ("py -3.13", "python3.12", a full path). */
  python?: string;
  /** The command to name in "run this again" messages. */
  command: string;
}

export interface InstallResult {
  alreadyInstalled: boolean;
  dir: string;
  version: string | null;
  python: string | null;
  ortools: string | null;
  /** What was done, in order. */
  steps: string[];
  /** contribute setting of config.json (true when missing). */
  contribute: boolean;
}

const REQUIRED_FILES = ["solve.py", "engine.py", "requirements.txt"];

async function zipBytes(ctx: Ctx, opts: InstallOptions): Promise<{ bytes: Uint8Array; from: string }> {
  if (opts.zipPath) {
    const full = ctx.resolve(opts.zipPath);
    if (!ctx.exists(full)) throw new CliError(`The solver zip ${opts.zipPath} does not exist.`, { hint: `Looked at ${full}.${ctx.env.SKYSHARDS_SOLVER_ZIP ? " It came from the SKYSHARDS_SOLVER_ZIP environment variable." : ""}` });
    return { bytes: ctx.readBytes(full), from: full };
  }
  const url = opts.url ?? SOLVER_ZIP_URL;
  ctx.note(`solver install: downloading ${url}`);
  let res: Response;
  try {
    res = await ctx.fetch(url, { headers: { "User-Agent": "skyshards-greenhouse-agent" } });
  } catch (e) {
    throw new CliError("Could not download the solver from GitHub.", { hint: `Check the network connection (${url}; ${e instanceof Error ? e.message : String(e)}), or download the zip yourself and pass --zip FILE.` });
  }
  if (!res.ok) throw new CliError(`GitHub answered ${res.status} for the solver download.`, { hint: `${url}. Try again later, or download the zip from ${SOLVER_REPO}/releases and pass --zip FILE.` });
  return { bytes: new Uint8Array(await res.arrayBuffer()), from: url };
}

/** The Python to build .venv with: --python, else the first supported one. */
async function pickPython(ctx: Ctx, opts: InstallOptions): Promise<PythonInfo> {
  if (opts.python) {
    const raw = opts.python.trim();
    const asPath = ctx.exists(ctx.resolve(raw));
    const parts = asPath ? [ctx.resolve(raw)] : raw.split(/\s+/);
    const { info, probe } = await probePython(ctx, parts[0], parts.slice(1));
    if (!info) {
      throw new CliError(`--python ${raw} cannot be used: ${probe.rejected}.`, { hint: `The solver needs ${PYTHON_NEED}. Leave out --python to let the tool search, or install Python 3.13: ${installStepsHere(ctx)[0]}`, extra: { installSteps: installStepsHere(ctx) } });
    }
    return info;
  }
  const { found, tried } = await probePythons(ctx);
  if (!found) throw noPythonError(ctx, tried, opts.command);
  return found;
}

/** Is the venv's Python one the solver can use? (start.bat's check) */
async function venvFits(ctx: Ctx, vpy: string): Promise<{ ok: boolean; why: string }> {
  if (!ctx.exists(vpy)) return { ok: false, why: "missing" };
  const { info, probe } = await probePython(ctx, vpy, []);
  return info ? { ok: true, why: "" } : { ok: false, why: probe.rejected ?? "does not run" };
}

const sameBytes = (a: Uint8Array, b: Uint8Array) => a.length === b.length && a.every((x, i) => x === b[i]);

/** Run pip with its output on stderr (streamed line by line), so long installs show progress. */
async function pip(ctx: Ctx, vpy: string, dir: string, args: string[], progress: boolean): Promise<SpawnResult> {
  const script = "import subprocess,sys;sys.exit(subprocess.call([sys.executable,'-m','pip']+sys.argv[1:],stdout=2))";
  let last = 0;
  // pip's own temp folder inside the solver folder, and no cache: an unwritable system temp or pip
  // cache folder makes Python's tempfile retry forever on Windows (pip then hangs with no output).
  const tmp = ctx.resolve(dir, ".venv", "pip-tmp");
  ctx.mkdirp(tmp);
  return ctx.spawn(vpy, ["-c", script, ...args], {
    cwd: dir,
    env: { PYTHONUTF8: "1", PIP_DISABLE_PIP_VERSION_CHECK: "1", PIP_NO_CACHE_DIR: "1", PIP_NO_INPUT: "1", TMP: tmp, TEMP: tmp, TMPDIR: tmp },
    onStderrLine: progress
      ? (line) => {
          const t = line.trim();
          if (!/^(Collecting|Downloading|Installing|Successfully|Building|ERROR|error:)/.test(t)) return;
          const now = ctx.now();
          if (/^(Downloading|Collecting)/.test(t) && now - last < 1500) return;
          last = now;
          ctx.note(`solver install: pip: ${t.slice(0, 160)}`);
        }
      : undefined,
  });
}

export function readContribute(ctx: Ctx, dir: string): boolean {
  try {
    const path = ctx.resolve(dir, "config.json");
    if (!ctx.exists(path)) return true;
    const cfg = JSON.parse(ctx.readText(path).replace(/^\uFEFF/, "")) as unknown;
    return !(isRecord(cfg) && cfg.contribute === false);
  } catch {
    return true;
  }
}

/**
 * Install (or repair) the solver: unpack the release, build .venv, pip-install its requirements,
 * prove it with `solve.py --version`. Does nothing when it is already ready (unless `force`).
 */
export async function installSolver(ctx: Ctx, opts: InstallOptions): Promise<InstallResult> {
  const dir = solverDir(ctx);
  const before = await solverStatus(ctx);
  const steps: string[] = [];
  if (before.ready && !opts.force) {
    return { alreadyInstalled: true, dir, version: before.version, python: before.python ?? null, ortools: before.ortools, steps: [], contribute: readContribute(ctx, dir) };
  }

  // 1. The files.
  const filesMissing = REQUIRED_FILES.some((f) => !ctx.exists(ctx.resolve(dir, f)));
  const needFiles = opts.force || filesMissing || !before.hasCli;
  let entries: ZipEntry[] | null = null;
  let zipFrom = "";
  if (needFiles) {
    const { bytes, from } = await zipBytes(ctx, opts);
    zipFrom = from;
    entries = stripTopFolder(unzip(bytes, ctx.inflateRaw));
    const names = new Set(entries.map((e) => e.path));
    const zipVersion = entries.find((e) => e.path === "VERSION");
    const ver = zipVersion ? new TextDecoder().decode(zipVersion.data).trim() : null;
    if (!names.has("engine.py") || !names.has("requirements.txt")) {
      throw new CliError(`${from} is not a SkyShards solver release (it has no engine.py or requirements.txt). Nothing was changed.`, { hint: `The release zip is ${SOLVER_ZIP_URL}.` });
    }
    if (!names.has("solve.py")) {
      // Say now whether Python is the next obstacle, so the reader learns of both in one go.
      const py = opts.python ? null : await probePythons(ctx);
      throw new CliError(`This solver release${ver ? ` (${ver})` : ""} is older than the command-line mode; it has no solve.py, so this tool cannot run it. Nothing was changed.`, {
        hint: `The command-line mode comes with the next release of ${SOLVER_REPO}. Run this command again once it is published (or pass a newer zip with --zip FILE or the SKYSHARDS_SOLVER_ZIP environment variable). Until then the player can solve in a browser on the website's Calculator page.`,
        extra: { from, releaseVersion: ver, ...(py && !py.found ? { alsoMissing: `No supported Python was found (${PYTHON_NEED}).`, pythonInstallSteps: installStepsHere(ctx) } : {}) },
      });
    }
  }

  // 2. A Python (only needed when .venv must be (re)built).
  const vpy = venvPythonPath(ctx, dir);
  const venv = await venvFits(ctx, vpy);
  const python = venv.ok ? null : await pickPython(ctx, opts);

  if (entries) {
    const keep = new Set([".venv", "config.json"]);
    const hadConfig = ctx.exists(ctx.resolve(dir, "config.json"));
    for (const name of ctx.listDir(dir)) if (!keep.has(name)) ctx.remove(ctx.resolve(dir, name));
    ctx.mkdirp(dir);
    for (const e of entries) {
      if (e.path === "config.json" && hadConfig) continue;
      if (e.path === ".venv" || e.path.startsWith(".venv/")) continue;
      ctx.writeBytes(ctx.resolve(dir, ...e.path.split("/")), e.data);
    }
    steps.push(`Unpacked ${entries.length} files from ${zipFrom} into ${dir}${hadConfig ? " (kept your config.json)" : ""}.`);
    ctx.note(`solver install: unpacked ${entries.length} files into ${dir}`);
  }

  // 3. The virtual environment.
  if (!venv.ok) {
    if (venv.why !== "missing") {
      ctx.note(`solver install: rebuilding .venv (${venv.why})`);
      ctx.remove(ctx.resolve(dir, ".venv"));
      steps.push(`Removed the old .venv (${venv.why}).`);
    }
    const py = python!;
    ctx.note(`solver install: creating .venv with ${label(py)} (Python ${py.version})`);
    const res = await ctx.spawn(py.command, [...py.args, "-m", "venv", ctx.resolve(dir, ".venv")], { cwd: dir });
    if (res.code !== 0 || !ctx.exists(vpy)) {
      const text = `${res.stdout}\n${res.stderr}`;
      const debian = /ensurepip|python3(\.\d+)?-venv/i.test(text);
      const minor = py.version.split(".").slice(0, 2).join(".");
      throw new CliError(`Creating the solver's virtual environment with ${label(py)} failed.`, {
        hint: debian ? `This Python lacks the venv module. Install it (Debian/Ubuntu: sudo apt install -y python${minor}-venv), then run "${opts.command}" again.` : `Run "${opts.command} --force", or choose another Python with --python.`,
        extra: { output: lastLines(text, 12) },
      });
    }
    steps.push(`Created .venv with ${label(py)} (Python ${py.version}).`);
  }

  // 4. Requirements.
  const req = ctx.readBytes(ctx.resolve(dir, "requirements.txt"));
  const marker = ctx.resolve(dir, ".venv", "requirements.installed");
  if (!(ctx.exists(marker) && sameBytes(ctx.readBytes(marker), req))) {
    ctx.note("solver install: installing the solver's Python packages with pip (OR-Tools is about 100 MB; this can take a few minutes)");
    await pip(ctx, vpy, dir, ["install", "--upgrade", "pip", "--progress-bar", "off"], false);
    const res = await pip(ctx, vpy, dir, ["install", "-r", ctx.resolve(dir, "requirements.txt"), "--progress-bar", "off"], true);
    ctx.remove(ctx.resolve(dir, ".venv", "pip-tmp"));
    if (res.code !== 0) {
      const tail = lastLines(`${res.stderr}\n${res.stdout}`, 15);
      const net = tail.some((l) => /Could not fetch|Max retries|NewConnectionError|Temporary failure|getaddrinfo|SSLError|ProxyError/i.test(l));
      throw new CliError(`pip could not install the solver's packages (exit code ${res.code}).`, {
        hint: net ? `pip could not reach the Python package index: check the internet connection, then run "${opts.command}" again.` : `Read pip's last lines below. Run "${opts.command}" again (it resumes); if it keeps failing, "${opts.command} --force" rebuilds from scratch.`,
        extra: { pipOutput: tail },
      });
    }
    ctx.writeBytes(marker, req);
    steps.push("Installed the Python packages from requirements.txt (OR-Tools and the solver's dependencies).");
  }

  // 5. Prove it.
  const v = await solverVersion(ctx, dir, vpy);
  if (!v.ok) {
    throw new CliError(`The solver was installed but does not start: ${v.error}`, { hint: `Run "${opts.command} --force" to rebuild it. If that fails too, the error above is the solver's own.` });
  }
  steps.push(`Checked it: solve.py --version answered (solver ${v.info.version}, OR-Tools ${v.info.ortools}).`);
  return { alreadyInstalled: false, dir, version: v.info.version || null, python: v.info.python || null, ortools: v.info.ortools, steps, contribute: readContribute(ctx, dir) };
}

// ---- Latest release ----------------------------------------------------------------------------

/** The newest published solver version and its zip: the site's API first, then GitHub. */
export async function latestSolverRelease(ctx: Ctx, timeoutMs = 8000): Promise<{ version: string; zip: string; source: string } | { error: string }> {
  const errors: string[] = [];
  try {
    const res = await ctx.fetch(SOLVER_RELEASE_API, { headers: { Accept: "application/json" }, signal: AbortSignal.timeout(timeoutMs) });
    if (res.ok) {
      const body = (await res.json()) as unknown;
      if (isRecord(body) && typeof body.version === "string") return { version: body.version, zip: typeof body.download_url === "string" ? body.download_url : SOLVER_ZIP_URL, source: SOLVER_RELEASE_API };
    }
    errors.push(`${SOLVER_RELEASE_API} answered ${res.status}`);
  } catch (e) {
    errors.push(`${SOLVER_RELEASE_API}: ${e instanceof Error ? e.message : String(e)}`);
  }
  try {
    const res = await ctx.fetch(SOLVER_GITHUB_LATEST, { headers: { Accept: "application/vnd.github+json", "User-Agent": "skyshards-greenhouse-agent" }, signal: AbortSignal.timeout(timeoutMs) });
    if (res.ok) {
      const body = (await res.json()) as unknown;
      if (isRecord(body) && typeof body.tag_name === "string") return { version: body.tag_name.replace(/^v/, ""), zip: SOLVER_ZIP_URL, source: SOLVER_GITHUB_LATEST };
    }
    errors.push(`GitHub answered ${res.status}`);
  } catch (e) {
    errors.push(`GitHub: ${e instanceof Error ? e.message : String(e)}`);
  }
  return { error: errors.join("; ") };
}

/** -1 / 0 / 1 for dotted versions ("2026.11.19.1"); non-numeric parts compare as text. */
export function compareVersions(a: string, b: string): number {
  const pa = a.split(/[.-]/);
  const pb = b.split(/[.-]/);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const x = pa[i] ?? "0";
    const y = pb[i] ?? "0";
    const nx = Number(x);
    const ny = Number(y);
    const d = Number.isFinite(nx) && Number.isFinite(ny) ? nx - ny : x.localeCompare(y);
    if (d) return d < 0 ? -1 : 1;
  }
  return 0;
}

// ---- Running a solve ---------------------------------------------------------------------------

export interface SolverEvent {
  event: string;
  [key: string]: unknown;
}

export interface SolverRun {
  /** solve.py's exit code (null when it could not be started). */
  code: number | null;
  /** The stdout document: the result, or { error, kind }. */
  doc: unknown;
  /** The last lines of stderr that were not JSON events (tracebacks, OR-Tools output). */
  stderrTail: string[];
  /** The "done" event, when it came. */
  done: SolverEvent | null;
}

/** Run `solve.py -` with the request on stdin. `onEvent` gets each JSON event line from stderr. */
export async function runSolver(ctx: Ctx, status: SolverStatus, request: unknown, opts: { threads?: number; noContribute?: boolean; onEvent?: (e: SolverEvent) => void } = {}): Promise<SolverRun> {
  if (!status.venvPython) throw new CliError("The solver is not ready.", { hint: "Run solver install first." });
  const args = [ctx.resolve(status.dir, "solve.py"), "-"];
  if (opts.threads !== undefined) args.push("--threads", String(opts.threads));
  if (opts.noContribute) args.push("--no-contribute");
  const plain: string[] = [];
  let done: SolverEvent | null = null;
  const res = await ctx.spawn(status.venvPython, args, {
    cwd: status.dir,
    input: JSON.stringify(request),
    env: { PYTHONUTF8: "1" },
    onStderrLine: (line) => {
      const t = line.trim();
      if (t.startsWith("{")) {
        try {
          const e = JSON.parse(t) as unknown;
          if (isRecord(e) && typeof e.event === "string") {
            if (e.event === "done") done = e as SolverEvent;
            opts.onEvent?.(e as SolverEvent);
            return;
          }
        } catch {
          // not an event
        }
      }
      plain.push(line);
      if (plain.length > 60) plain.shift();
    },
  });
  if (!done) {
    // A test double (or an old Node) may not stream lines: read the events from the whole stderr.
    for (const line of res.stderr.split(/\r?\n/)) {
      const t = line.trim();
      if (!t.startsWith("{")) continue;
      try {
        const e = JSON.parse(t) as unknown;
        if (isRecord(e) && e.event === "done") done = e as SolverEvent;
      } catch {
        // ignore
      }
    }
  }
  const tail = plain.length ? plain.slice(-15) : lastLines(res.stderr, 15).filter((l) => !l.trim().startsWith('{"event"'));
  return { code: res.code, doc: lastJson(res.stdout), stderrTail: tail, done };
}
