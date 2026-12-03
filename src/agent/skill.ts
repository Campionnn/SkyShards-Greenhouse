/**
 * The agent skill this tool ships in: a folder of instructions (SKILL.md, references/, assets/)
 * with this tool at scripts/greenhouse.mjs and the skill's version in VERSION. The site publishes
 * it as /agent/skyshards-greenhouse.zip (scripts/build-agent.mjs) and lists its version, size and
 * SHA-256 in /agent/index.json under "skill".
 *
 * "skill install" puts it in an agent's skills folder; "update" and "doctor" use skillRootOf() to
 * notice that the running tool is the copy inside an installed skill, and then refresh the whole
 * folder, so the instructions and the tool stay from the same build.
 */
import { AGENT_INDEX_URL, CliError, isRecord, SKILL_NAME, SKILL_ZIP_URL, type Ctx } from "./core";
import { stripTopFolder, unzip } from "./solverEnv";

/** What /agent/index.json says about the skill (older deploys have no "skill" entry). */
export interface PublishedSkill {
  version: string | null;
  url: string;
  bytes: number | null;
  sha256: string | null;
}

export function publishedSkill(index: unknown): PublishedSkill | null {
  if (!isRecord(index) || !isRecord(index.skill)) return null;
  const s = index.skill;
  return {
    version: typeof s.version === "string" ? s.version : null,
    url: typeof s.url === "string" && s.url.startsWith("https://") ? s.url : SKILL_ZIP_URL,
    bytes: typeof s.bytes === "number" ? s.bytes : null,
    sha256: typeof s.sha256 === "string" ? s.sha256.toLowerCase() : null,
  };
}

/** True when `folder` holds this skill (its SKILL.md names it). */
export function isThisSkill(ctx: Ctx, folder: string): boolean {
  const md = ctx.resolve(folder, "SKILL.md");
  if (!ctx.exists(md)) return false;
  try {
    return new RegExp(`^name:\\s*${SKILL_NAME}\\s*$`, "m").test(ctx.readText(md).slice(0, 1000));
  } catch {
    return false;
  }
}

/** The installed skill's folder when the running tool is its scripts/greenhouse.mjs, else null. */
export function skillRootOf(ctx: Ctx): string | null {
  if (!ctx.selfPath || !/[\\/]scripts[\\/]greenhouse\.mjs$/i.test(ctx.selfPath)) return null;
  const root = ctx.resolve(ctx.selfPath, "..", "..");
  return isThisSkill(ctx, root) ? root : null;
}

/** The version in a skill folder's VERSION file (null for a copy made before it had one). */
export function skillVersionIn(ctx: Ctx, folder: string): string | null {
  const file = ctx.resolve(folder, "VERSION");
  if (!ctx.exists(file)) return null;
  try {
    return ctx.readText(file).trim() || null;
  } catch {
    return null;
  }
}

/** Skills folders of the common harnesses, under the user's home folder. */
export const SKILL_FOLDERS: Record<string, { parts: string[]; harnesses: string }> = {
  claude: { parts: [".claude", "skills"], harnesses: "Claude Code" },
  agents: { parts: [".agents", "skills"], harnesses: "Codex, Gemini CLI, Cursor, GitHub Copilot, OpenCode and most other harnesses that support Agent Skills" },
};
const FOR_ALIASES: Record<string, string> = { "claude-code": "claude", codex: "agents", gemini: "agents", "gemini-cli": "agents", cursor: "agents", copilot: "agents", opencode: "agents" };

/** "--for claude" / "--dir PATH" to the skill's own folder (<skills folder>/skyshards-greenhouse). */
export function skillFolderFor(ctx: Ctx, opts: { for?: string; dir?: string }): string {
  if (opts.dir !== undefined) {
    const raw = opts.dir.trim();
    if (!raw) throw new CliError("--dir needs a folder: the skills folder your agent reads, e.g. --dir ~/.claude/skills.");
    // "~" is not expanded by every shell (PowerShell and cmd pass it through), so expand it here.
    const dir = /^~([\\/]|$)/.test(raw) ? ctx.resolve(ctx.userHome, raw.slice(2)) : ctx.resolve(raw);
    // Given the skill's own folder (".../skills/skyshards-greenhouse"): use it as it is.
    return dir.replace(/[\\/]+$/, "").split(/[\\/]/).pop() === SKILL_NAME ? dir : ctx.resolve(dir, SKILL_NAME);
  }
  const key = (opts.for ?? "").trim().toLowerCase();
  const known = SKILL_FOLDERS[FOR_ALIASES[key] ?? key];
  if (!known) {
    throw new CliError(`--for ${opts.for ?? ""}: unknown agent.`, {
      hint: `Use --for claude (Claude Code: ~/.claude/skills) or --for agents (${SKILL_FOLDERS.agents.harnesses}: ~/.agents/skills), or give the folder with --dir.`,
    });
  }
  return ctx.resolve(ctx.userHome, ...known.parts, SKILL_NAME);
}

export interface SkillInstallResult {
  folder: string;
  version: string | null;
  previous: string | null;
  replaced: boolean;
  files: number;
  from: string;
}

/**
 * Put the published skill (or the zip at `zipPath`) in `folder`, replacing an older copy of this
 * skill there. Refuses a folder that holds something else. The download is checked against the
 * size and SHA-256 in index.json before anything is changed.
 */
export async function installSkill(ctx: Ctx, folder: string, opts: { zipPath?: string; index?: unknown } = {}): Promise<SkillInstallResult> {
  if (ctx.exists(folder) && ctx.listDir(folder).length > 0 && !isThisSkill(ctx, folder)) {
    throw new CliError(`${folder} already exists and is not the ${SKILL_NAME} skill, so nothing was changed.`, {
      hint: "Choose another folder with --dir, or move that folder away first.",
    });
  }
  let bytes: Uint8Array;
  let from: string;
  if (opts.zipPath !== undefined) {
    const path = ctx.resolve(opts.zipPath);
    if (!ctx.exists(path)) throw new CliError(`No file at ${path}.`, { hint: `Leave out --zip to download ${SKILL_ZIP_URL}.` });
    bytes = ctx.readBytes(path);
    from = path;
  } else {
    let index = opts.index;
    if (index === undefined) {
      try {
        const res = await ctx.fetch(AGENT_INDEX_URL, { headers: { "User-Agent": "skyshards-greenhouse-agent" }, signal: AbortSignal.timeout(15000) });
        index = res.ok ? await res.json() : null;
      } catch {
        index = null;
      }
    }
    const pub = publishedSkill(index);
    const url = pub?.url ?? SKILL_ZIP_URL;
    let res: Response;
    try {
      res = await ctx.fetch(url, { headers: { "User-Agent": "skyshards-greenhouse-agent" } });
    } catch (e) {
      throw new CliError("Could not download the skill.", { hint: `Check the internet connection (${url}; ${e instanceof Error ? e.message : String(e)}).` });
    }
    if (!res.ok) throw new CliError(`Downloading the skill answered HTTP ${res.status}.`, { hint: `Try again later (${url}).` });
    bytes = new Uint8Array(await res.arrayBuffer());
    const hash = ctx.sha256(bytes);
    if (pub && ((pub.bytes !== null && bytes.length !== pub.bytes) || (pub.sha256 !== null && hash !== pub.sha256))) {
      throw new CliError("The downloaded skill does not match the published size and SHA-256, so nothing was changed.", {
        hint: "The download was probably cut off, or the site was mid-deploy. Wait a minute and run the command again.",
        extra: { expected: { bytes: pub.bytes, sha256: pub.sha256 }, got: { bytes: bytes.length, sha256: hash } },
      });
    }
    from = url;
  }

  let entries;
  try {
    entries = stripTopFolder(unzip(bytes, ctx.inflateRaw));
  } catch (e) {
    if (e instanceof CliError) throw new CliError(e.message.replace(/solver zip/g, "skill zip"), { hint: "Download it again: a cut-off download looks like this. Nothing was changed." });
    throw e;
  }
  const names = new Set(entries.map((e) => e.path));
  if (!names.has("SKILL.md") || !names.has("scripts/greenhouse.mjs")) {
    throw new CliError(`${from} is not the ${SKILL_NAME} skill (it has no SKILL.md or scripts/greenhouse.mjs). Nothing was changed.`, { hint: `The skill is published at ${SKILL_ZIP_URL}.` });
  }
  const version = entries.find((e) => e.path === "VERSION");
  const previous = ctx.exists(folder) ? skillVersionIn(ctx, folder) : null;
  const replaced = ctx.exists(folder) && ctx.listDir(folder).length > 0;
  // A clean copy: files the new release dropped must not linger as stale instructions.
  ctx.remove(folder);
  ctx.mkdirp(folder);
  for (const e of entries) ctx.writeBytes(ctx.resolve(folder, ...e.path.split("/")), e.data);
  return { folder, version: version ? new TextDecoder().decode(version.data).trim() : null, previous, replaced, files: entries.length, from };
}
