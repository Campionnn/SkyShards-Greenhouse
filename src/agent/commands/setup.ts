/**
 * Setup commands: `doctor` (what this machine can do right now, and how to fix what is missing),
 * `update` (replace this tool, or the whole agent skill when the tool runs from one, with the
 * published one, and the local solver with its latest release) and `skill install` (put the agent
 * skill in an agent's skills folder).
 */
import { AGENT_BUILT, AGENT_FILE, AGENT_FILE_URL, AGENT_INDEX_URL, AGENT_VERSION, API_URL, BAZAAR_URL, CliError, flag, flagOn, isRecord, LEADERBOARD_ENGINE, SKILL_NAME, SKILL_ZIP_URL, usage, type Command, type Ctx } from "../core";
import { installSkill, publishedSkill, SKILL_FOLDERS, skillFolderFor, skillRootOf, skillVersionIn } from "../skill";
import { compareVersions, installSolver, installStepsHere, latestSolverRelease, probePythons, PYTHON_NEED, solverStatus } from "../solverEnv";

const PROGRAM = "node greenhouse.mjs";
/** The command that runs this copy of the tool, with its full path, so a printed next step works from any folder. */
const prog = (ctx: Ctx): string => (ctx.selfPath ? `node "${ctx.selfPath}"` : PROGRAM);
const TIMEOUT_MS = 6000;
export const FLOWS_ENGINE_URL = `${API_URL}/flows?board=ironman&tier=max&every=1`;

interface Probe {
  ok: boolean;
  status?: number;
  body?: unknown;
  error?: string;
  ms: number;
}

async function probe(ctx: Ctx, url: string, timeoutMs = TIMEOUT_MS): Promise<Probe> {
  const t0 = ctx.now();
  try {
    const res = await ctx.fetch(url, { headers: { Accept: "application/json", "User-Agent": "skyshards-greenhouse-agent" }, signal: AbortSignal.timeout(timeoutMs) });
    let body: unknown = null;
    try {
      const text = await res.text();
      body = text ? JSON.parse(text) : null;
    } catch {
      body = null;
    }
    return { ok: res.ok, status: res.status, body, ms: ctx.now() - t0 };
  } catch (e) {
    const msg = e instanceof Error ? (e.name === "TimeoutError" || e.name === "AbortError" ? `no answer within ${timeoutMs / 1000} s` : e.message) : String(e);
    return { ok: false, error: msg, ms: ctx.now() - t0 };
  }
}

/** Where `update` keeps the newest tool: in the tool's own folder, never over a copy inside a skill. */
export const updatedToolPath = (ctx: Ctx): string => ctx.resolve(ctx.home, AGENT_FILE);

/** The version and build date in a tool file's banner ("// Version <hash> (<ISO date>), ..."), or null. */
export function toolFileVersion(ctx: Ctx, path: string): { version: string; built: string } | null {
  if (!ctx.exists(path)) return null;
  try {
    const m = /^\/\/ Version (\S+) \(([^)]+)\)/m.exec(ctx.readText(path).slice(0, 2000));
    return m ? { version: m[1], built: m[2] } : null;
  } catch {
    return null;
  }
}

const samePath = (a: string, b: string): boolean => a.replace(/\\/g, "/").toLowerCase() === b.replace(/\\/g, "/").toLowerCase();

// ---- doctor -------------------------------------------------------------------------------------

const doctor: Command = {
  name: "doctor",
  summary: "Check this computer: tool version, Node, Python, the local solver, the network. Says what works and how to fix the rest. Run it first.",
  usage: ["doctor", "doctor --offline"],
  options: [{ flag: "--offline", help: "Skip every network check (newer tool version, SkyShards API, Hypixel Bazaar, leaderboard engine)." }],
  notes: [
    "\"ready\" says which kinds of work are possible now: simulating (always), solving (needs the local solver), and rankings, stats import and Bazaar prices (need the network). \"next\" lists the commands to run, in order, to fix what is missing.",
    "\"leaderboardEngine\" compares the simulator bundled in this tool with the one the leaderboard server runs; when they differ, numbers from this tool can differ from the leaderboard's until both are updated.",
  ],
  async run(ctx, args) {
    const offline = flagOn(args, "offline");
    const next: string[] = [];
    const notes: string[] = [];

    // The tool: the running copy, and the copy "update" downloaded earlier, if any. Run from an
    // installed skill, "update" refreshes the skill folder itself, so a saved copy plays no part.
    const tool: Record<string, unknown> = { version: AGENT_VERSION, built: AGENT_BUILT || null, runningFrom: ctx.selfPath ?? "(run from source)", dataFolder: ctx.home };
    const skillRoot = skillRootOf(ctx);
    const skillVersion = skillRoot ? skillVersionIn(ctx, skillRoot) : null;
    if (skillRoot) tool.skill = { folder: skillRoot, version: skillVersion };
    const updatedPath = updatedToolPath(ctx);
    const updated = skillRoot || (ctx.selfPath && samePath(ctx.selfPath, updatedPath)) ? null : toolFileVersion(ctx, updatedPath);
    const preferSaved = (why: string) => {
      tool.use = `node "${updatedPath}"`;
      tool.useNote = `${why} Run every command with that file instead of this one.`;
    };
    const net = offline
      ? null
      : await Promise.all([probe(ctx, AGENT_INDEX_URL), probe(ctx, `${API_URL}/`), probe(ctx, BAZAAR_URL, 10000), probe(ctx, FLOWS_ENGINE_URL, 10000)]);
    if (net) {
      const index = net[0];
      if (index.ok && isRecord(index.body) && typeof index.body.version === "string" && skillRoot) {
        // The skill: its instructions and its tool come and go together.
        const latest = index.body.version;
        const pub = publishedSkill(index.body);
        tool.published = latest;
        tool.upToDate = latest === AGENT_VERSION && (!pub?.version || pub.version === skillVersion);
        if (pub?.version) (tool.skill as Record<string, unknown>).published = pub.version;
        if (!tool.upToDate) next.push(`${prog(ctx)} update   (a newer release of this skill is published${pub?.version ? `: ${pub.version}` : ""}; update replaces ${skillRoot} with it, instructions and tool)`);
      } else if (index.ok && isRecord(index.body) && typeof index.body.version === "string") {
        const latest = index.body.version;
        tool.published = latest;
        tool.upToDate = latest === AGENT_VERSION;
        if (latest !== AGENT_VERSION) {
          tool.publishedBuilt = typeof index.body.built === "string" ? index.body.built : null;
          if (updated?.version === latest) {
            tool.upToDate = true;
            preferSaved(`The published version (${latest}) is already downloaded.`);
          } else next.push(`${prog(ctx)} update   (a different version of this tool is published: ${latest}${tool.publishedBuilt ? `, built ${String(tool.publishedBuilt).slice(0, 10)}` : ""}; it is saved to ${updatedPath})`);
        }
      } else if (index.status === 404) notes.push("The site does not publish this tool yet, so there is no newer version to compare with; this copy is the one to use.");
      else notes.push(`Could not learn the published tool version (${index.error ?? `HTTP ${index.status}`} from ${AGENT_INDEX_URL}).`);
    }
    // Without a published version to compare with, prefer a downloaded copy that is newer than this one.
    if (tool.published === undefined && updated && AGENT_BUILT && updated.built > AGENT_BUILT) preferSaved(`A newer copy of this tool (${updated.version}, built ${updated.built.slice(0, 10)}) was downloaded earlier.`);

    // Node.
    const node = ctx.nodeVersion;

    // Python and the solver.
    const solver = await solverStatus(ctx);
    const py = solver.ready ? null : await probePythons(ctx);
    const python: Record<string, unknown> = solver.ready
      ? { found: true, note: `The solver's own environment runs Python ${solver.python ?? "?"}.` }
      : py!.found
        ? { found: true, command: [py!.found.command, ...py!.found.args].join(" "), version: py!.found.version }
        : {
            found: false,
            needs: PYTHON_NEED,
            ...(py!.tried.some((t) => t.version) ? { unsupportedFound: py!.tried.filter((t) => t.version).map((t) => `${t.candidate}: ${t.rejected}`) } : {}),
            installSteps: installStepsHere(ctx),
          };
    const solverOut: Record<string, unknown> = {
      installed: solver.installed,
      folder: solver.dir,
      ...(solver.version ? { version: solver.version } : {}),
      ready: solver.ready,
      ...(solver.ready ? { ortools: solver.ortools, python: solver.python } : { problem: solver.problem }),
      ...(solver.installed && !solver.hasCli ? { note: "This solver release is older than the command-line mode (no solve.py); \"solve\" needs a newer release." } : {}),
    };
    if (!solver.ready) {
      if (!py!.found) next.push("Optional, for finding new layouts only (ask the player first): install Python 3.13 with the first of python.installSteps that applies to this computer, then open a new terminal.");
      // Optional: everything but finding new layouts works without it, and it downloads about 100 MB.
      next.push(`${prog(ctx)} solver install${solver.installed && !solver.hasCli ? " --force" : ""}   (optional: only needed to find new layouts; ask the player first, it downloads about 100 MB)`);
    }
    if (net && solver.installed && solver.version) {
      const latest = await latestSolverRelease(ctx, TIMEOUT_MS);
      if ("version" in latest) {
        solverOut.latestRelease = latest.version;
        if (compareVersions(latest.version, solver.version) !== 0) next.push(`${prog(ctx)} update   (solver ${solver.version} installed, ${latest.version} published)`);
      }
    }

    // Network.
    let network: Record<string, unknown> | string = "not checked (--offline)";
    let engine: Record<string, unknown> | string = "not checked (--offline)";
    let online = false;
    let bazaarOk = false;
    if (net) {
      const [, api, bazaar, flows] = net;
      const apiOk = api.status !== undefined && api.status < 500;
      bazaarOk = bazaar.ok;
      online = apiOk;
      const say = (p: Probe) => (p.status !== undefined ? (p.status < 500 ? `answers (${Math.round(p.ms)} ms)` : `answers with an error (HTTP ${p.status})`) : `unreachable (${p.error})`);
      network = { skyshardsApi: say(api), hypixelBazaar: bazaar.ok ? say(bazaar) : bazaar.status ? `answers with HTTP ${bazaar.status}` : `unreachable (${bazaar.error})`, usedFor: "stats import, leaderboard rankings and Bazaar prices only; simulating and solving work offline" };
      if (flows.ok && isRecord(flows.body) && typeof flows.body.engineVersion === "string") {
        const server = flows.body.engineVersion;
        engine = { bundled: LEADERBOARD_ENGINE, server, same: server === LEADERBOARD_ENGINE };
        if (server !== LEADERBOARD_ENGINE) {
          (engine as Record<string, unknown>).meaning = "The leaderboard server runs a different simulator version from the one in this tool, so a run here can give slightly different numbers from the leaderboard's.";
          if (tool.upToDate === false) (engine as Record<string, unknown>).fix = `${prog(ctx)} update (the published tool may carry the server's engine)`;
        }
      } else engine = `could not read the server's engine version (${flows.error ?? `HTTP ${flows.status}`})`;
      if (!apiOk) next.push("Check the internet connection (the SkyShards API did not answer); only rankings, stats import and prices need it.");
    }

    const ready = {
      simulating: true,
      solving: solver.ready,
      rankingsAndStatsImport: offline ? "not checked" : online,
      bazaarPrices: offline ? "not checked" : bazaarOk,
    };
    return {
      ready,
      ...(next.length ? { next } : { next: "Nothing to fix." }),
      tool,
      node,
      python,
      solver: solverOut,
      network,
      leaderboardEngine: engine,
      ...(notes.length ? { notes } : {}),
    };
  },
};

// ---- update -------------------------------------------------------------------------------------

const update: Command = {
  name: "update",
  summary: "Download the published version of this tool when it differs (checked by size and SHA-256), and update the local solver to its latest release.",
  usage: ["update", "update --check"],
  options: [{ flag: "--check", help: "Only report what would be updated; change nothing." }],
  notes: [
    "Run from an installed agent skill (<skills folder>/skyshards-greenhouse/scripts/greenhouse.mjs), it replaces that whole skill folder with the published release: the instructions and the tool together. Read SKILL.md again afterwards; it may have changed.",
    "Run from anywhere else, the new tool is saved in the tool's own folder (shown as \"dataFolder\" by doctor: .skyshards-greenhouse in the home folder), not over the copy that is running, which may sit in a read-only place. The result gives the full path: run every later command with that file.",
    "The solver is updated only when it is installed and its version differs from the latest release; its .venv and config.json are kept, and its Python packages are reinstalled only when they changed.",
  ],
  async run(ctx, args) {
    const check = flagOn(args, "check");
    const out: Record<string, unknown> = {};

    // The tool.
    const idx = await probe(ctx, AGENT_INDEX_URL, 15000);
    const index = isRecord(idx.body) ? idx.body : {};
    const latest = idx.ok && typeof index.version === "string" ? index.version : null;
    const skillRoot = skillRootOf(ctx);
    if (skillRoot && latest !== null) {
      // An installed skill: replace the whole folder, so the instructions match the tool.
      const installed = skillVersionIn(ctx, skillRoot);
      const pub = publishedSkill(index);
      const current = latest === AGENT_VERSION && (!pub?.version || pub.version === installed);
      if (current) out.skill = { upToDate: true, folder: skillRoot, version: installed, tool: AGENT_VERSION };
      else if (check) out.skill = { upToDate: false, folder: skillRoot, installed, published: pub?.version ?? null, action: `run "${prog(ctx)} update" to replace the skill folder with it` };
      else {
        const r = await installSkill(ctx, skillRoot, { index });
        out.skill = {
          updated: true,
          folder: r.folder,
          from: r.previous ?? installed ?? AGENT_VERSION,
          to: r.version,
          note: "The skill's instructions and tool were replaced with the published release. Read SKILL.md again before going on: it may have changed. Run the tool as before.",
        };
      }
    } else if (latest === null) {
      out.tool = {
        checked: false,
        version: AGENT_VERSION,
        problem: idx.status === undefined ? `Could not reach ${AGENT_INDEX_URL} (${idx.error}); check the internet connection.` : `${AGENT_INDEX_URL} answered HTTP ${idx.status}, so no published version could be read; this copy was left as it is.`,
      };
    } else if (latest === AGENT_VERSION) out.tool = { upToDate: true, version: AGENT_VERSION };
    else if (toolFileVersion(ctx, updatedToolPath(ctx))?.version === latest) {
      out.tool = { upToDate: true, version: latest, file: updatedToolPath(ctx), use: `node "${updatedToolPath(ctx)}"`, note: "The published version is already downloaded. Run every command with that file." };
    } else if (check) out.tool = { upToDate: false, running: AGENT_VERSION, published: latest, publishedBuilt: index.built ?? null, action: `run "${prog(ctx)} update" to download it to ${updatedToolPath(ctx)}` };
    else {
      let res: Response;
      try {
        res = await ctx.fetch(typeof index.url === "string" && index.url.startsWith("https://") ? index.url : AGENT_FILE_URL, { headers: { "User-Agent": "skyshards-greenhouse-agent" } });
      } catch (e) {
        throw new CliError("Could not download the new version of this tool.", { hint: `Check the internet connection (${AGENT_FILE_URL}; ${e instanceof Error ? e.message : String(e)}).` });
      }
      if (!res.ok) throw new CliError(`Downloading the new version answered HTTP ${res.status}.`, { hint: `Try again later (${AGENT_FILE_URL}).` });
      const bytes = new Uint8Array(await res.arrayBuffer());
      const hash = ctx.sha256(bytes);
      if ((typeof index.bytes === "number" && bytes.length !== index.bytes) || (typeof index.sha256 === "string" && hash !== index.sha256.toLowerCase())) {
        throw new CliError("The downloaded tool does not match the published size and SHA-256, so it was not saved. Nothing was changed.", {
          hint: "The download was probably cut off, or the site was mid-deploy. Wait a minute and run update again.",
          extra: { expected: { bytes: index.bytes, sha256: index.sha256 }, got: { bytes: bytes.length, sha256: hash } },
        });
      }
      const target = updatedToolPath(ctx);
      ctx.writeBytes(target, bytes);
      const inPlace = !!ctx.selfPath && samePath(ctx.selfPath, target);
      out.tool = { updated: true, from: AGENT_VERSION, to: latest, file: target, use: `node "${target}"`, note: inPlace ? "Run your next command as usual; it uses the new version." : "Run every command with that file from now on; the copy you just ran is unchanged." };
    }

    // The solver.
    const st = await solverStatus(ctx);
    if (!st.installed) out.solver = { installed: false, note: `Not installed; "${prog(ctx)} solver install" installs the latest release.` };
    else {
      const rel = await latestSolverRelease(ctx, 15000);
      if (!("version" in rel)) out.solver = { installed: st.version, latest: null, note: `Could not learn the latest solver release (${rel.error}).` };
      else if (st.version && compareVersions(st.version, rel.version) === 0 && (st.ready || !st.hasCli)) {
        out.solver = { upToDate: true, version: st.version, ...(st.ready ? {} : { note: st.problem }) };
      } else if (check) out.solver = { upToDate: false, installed: st.version, latest: rel.version, action: `run "${prog(ctx)} update"` };
      else {
        ctx.note(`update: solver ${st.version ?? "?"} -> ${rel.version}`);
        const r = await installSolver(ctx, { url: rel.zip, force: true, command: `${prog(ctx)} update` });
        out.solver = { updated: true, from: st.version, to: r.version, python: r.python, ortools: r.ortools };
      }
    }
    return out;
  },
};

// ---- skill install ------------------------------------------------------------------------------

const skillInstall: Command = {
  name: "skill install",
  summary: "Put the agent skill (its instructions and this tool) in an agent's skills folder, or replace an older copy there.",
  usage: ["skill install --for claude", "skill install --for agents", "skill install --dir ~/my-agent/skills"],
  options: [
    { flag: "--for claude|agents", help: `claude: Claude Code (~/.claude/skills). agents: ${SKILL_FOLDERS.agents.harnesses} (~/.agents/skills).` },
    { flag: "--dir DIR", help: `Any other skills folder; the skill goes in DIR/${SKILL_NAME}. A leading ~ is the home folder.` },
    { flag: "--zip FILE", help: `Install from a downloaded ${SKILL_NAME}.zip instead of downloading it.` },
  ],
  notes: [
    `Downloads ${SKILL_ZIP_URL}, checks it against the size and SHA-256 in ${AGENT_INDEX_URL}, and unpacks it to <skills folder>/${SKILL_NAME}. An older copy of the skill there is replaced; a folder that holds anything else is left alone and the command stops.`,
    "Install in one folder only: a harness that reads both ~/.claude/skills and ~/.agents/skills would list the skill twice. Most harnesses list a new skill from their next session.",
    `Later, "update" run with the installed tool replaces the skill folder with the published release.`,
  ],
  async run(ctx, args) {
    const dir = flag(args, "dir");
    const forWho = flag(args, "for");
    if ((dir === undefined) === (forWho === undefined)) {
      throw usage("Say where the skill goes: --for claude, --for agents or --dir DIR (one of them).", `claude is Claude Code (~/.claude/skills); agents is ${SKILL_FOLDERS.agents.harnesses} (~/.agents/skills).`);
    }
    const folder = skillFolderFor(ctx, { for: forWho, dir });
    const r = await installSkill(ctx, folder, { zipPath: flag(args, "zip") });
    const tool = `node "${ctx.resolve(folder, "scripts", "greenhouse.mjs")}"`;
    return {
      installed: true,
      folder: r.folder,
      version: r.version,
      ...(r.replaced ? { replaced: r.previous ? `version ${r.previous}` : "an older copy" } : {}),
      files: r.files,
      from: r.from,
      tool,
      next: [`${tool} doctor`, "Start a new session of the agent so it lists the skill (Gemini CLI: /skills reload)."],
    };
  },
};

export const SETUP_COMMANDS: Command[] = [doctor, update, skillInstall];
