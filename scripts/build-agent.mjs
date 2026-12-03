// Bundles the agent CLI (src/agent/entry.ts + the simulator engine + the leaderboard's test code +
// layout codes + public/greenhouse/data.json) into one self-contained Node script,
// public/agent/greenhouse.mjs, which the site then serves at /agent/greenhouse.mjs. AI agents (and
// anyone with Node 20+) download that one file and run the site's own engine on their machine: no
// browser, no install, no dependencies.
//
// Also writes, beside it:
// - skyshards-greenhouse.zip: the agent skill (agent-skill/skyshards-greenhouse, the instructions
//   an AI agent reads) with this greenhouse.mjs inside as scripts/greenhouse.mjs and the skill's
//   version in VERSION, so the skill and the tool in it always come from the same build.
// - install.md: agent-skill/INSTALL.md, the steps an agent follows to install the skill (the site's
//   /ai page gives players a prompt that points their agent at it).
// - index.json: the version, size and SHA-256 of both files, the leaderboard engine version the tool
//   was built from, and where the local solver lives. The CLI's `doctor` and `update` read it to
//   tell a stale copy from a current one.
// - README.txt: a pointer for whoever finds the folder.
//
// Runs as part of `pnpm build` (before `vite build`, which copies public/ into dist/), so the files
// always match the deployed site. No page links to them yet. All outputs are generated: public/agent
// is gitignored.
//
// Usage: pnpm build:agent

import { build } from "esbuild";
import { createHash } from "node:crypto";
import { mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { deflateRawSync } from "node:zlib";
import { engineVersion, hashInputs, PUBLISHED_ENGINE_FILE } from "./engine-version.mjs";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const entry = resolve(repoRoot, "src/agent/entry.ts");
// --out DIR builds somewhere else (a scratch copy for testing, without touching what the site serves).
const outArg = process.argv.indexOf("--out");
const outDir = resolve(repoRoot, outArg !== -1 && process.argv[outArg + 1] ? process.argv[outArg + 1] : "public/agent");
const outFile = resolve(outDir, "greenhouse.mjs");

const common = {
  entryPoints: [entry],
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node20",
  // Readable stack traces matter more than the last 100 KB: names are kept.
  minifyWhitespace: true,
  minifySyntax: true,
  legalComments: "none",
};
// The app's modules read these at import time; the CLI is never a dev build.
const env = { "import.meta.env.DEV": "false", "import.meta.env.PROD": "true", "import.meta.env.MODE": '"production"' };

// The leaderboard engine this tool carries. When its source is the one last synced to the server
// (same content, whatever the line endings of this checkout), that is the server's ENGINE_VERSION;
// otherwise this checkout's own hash, and "doctor" will rightly say the engines differ.
const local = await engineVersion(repoRoot);
const published = JSON.parse(readFileSync(resolve(repoRoot, PUBLISHED_ENGINE_FILE), "utf8"));
const leaderboard = { version: local.contentHash === published.contentHash ? published.version : local.version };
if (local.contentHash !== published.contentHash) {
  console.warn(`build-agent: the engine source differs from the one last synced to the server (${published.version}); the tool says engine ${local.version}.`);
}

// First pass: discover the inputs so the version hashes exactly what is bundled.
const probe = await build({
  ...common,
  write: false,
  metafile: true,
  logLevel: "silent",
  define: { ...env, __AGENT_VERSION__: '"probe"', __AGENT_BUILT__: '"probe"', __LEADERBOARD_ENGINE__: '"probe"' },
});
const inputs = Object.keys(probe.metafile.inputs).sort();
// Line endings left out, so the same source gives the same version on any checkout.
const version = hashInputs(repoRoot, inputs, { content: true });
const built = new Date().toISOString();

// Nothing from the page's React tree may be pulled in: it would mean a helper stopped being pure.
const banned = inputs.filter((f) => /node_modules\/(react|react-dom|framer-motion|@xyflow|codemirror|@codemirror)\//.test(f) || /\.(tsx|css)$/.test(f));
if (banned.length) {
  console.error(`build-agent: the bundle pulls in UI code:\n  ${banned.slice(0, 10).join("\n  ")}`);
  process.exit(1);
}

mkdirSync(outDir, { recursive: true });
const result = await build({
  ...common,
  outfile: outFile,
  logLevel: "warning",
  define: { ...env, __AGENT_VERSION__: JSON.stringify(version), __AGENT_BUILT__: JSON.stringify(built), __LEADERBOARD_ENGINE__: JSON.stringify(leaderboard.version) },
  banner: {
    js: [
      "#!/usr/bin/env node",
      "// SkyShards greenhouse tools: the greenhouse.skyshards.com simulator, layout codes and local-solver",
      "// driver in one file. Run `node greenhouse.mjs help`. Needs Node 20 or newer, nothing else.",
      `// Version ${version} (${built}), leaderboard engine ${leaderboard.version}.`,
      "// Generated by scripts/build-agent.mjs from https://github.com/Campionnn/SkyShards-Greenhouse; do not edit.",
    ].join("\n"),
  },
});
if (result.errors.length) process.exit(1);

const bytes = readFileSync(outFile);

// ---- The skill zip ----------------------------------------------------------------------------

const SKILL_NAME = "skyshards-greenhouse";
const skillDir = resolve(repoRoot, "agent-skill", SKILL_NAME);
const zipFile = resolve(outDir, `${SKILL_NAME}.zip`);

/** Every file under `dir`, as paths relative to it with forward slashes, sorted. */
function listFiles(dir, prefix = "") {
  const out = [];
  for (const name of readdirSync(dir).sort()) {
    const full = join(dir, name);
    const rel = prefix ? `${prefix}/${name}` : name;
    if (statSync(full).isDirectory()) out.push(...listFiles(full, rel));
    else out.push(rel);
  }
  return out;
}

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
function crc32(buf) {
  let c = 0xffffffff;
  for (const b of buf) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/** A plain zip (deflate, no extras) of [path, bytes] entries, every entry dated `date`. */
function zip(entries, date) {
  const time = (date.getUTCHours() << 11) | (date.getUTCMinutes() << 5) | (date.getUTCSeconds() >> 1);
  const day = ((date.getUTCFullYear() - 1980) << 9) | ((date.getUTCMonth() + 1) << 5) | date.getUTCDate();
  const locals = [];
  const centrals = [];
  let offset = 0;
  for (const [path, data] of entries) {
    const name = Buffer.from(path, "utf8");
    const packed = deflateRawSync(data, { level: 9 });
    const crc = crc32(data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4); // version needed
    local.writeUInt16LE(0x0800, 6); // UTF-8 names
    local.writeUInt16LE(8, 8); // deflate
    local.writeUInt16LE(time, 10);
    local.writeUInt16LE(day, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(packed.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(name.length, 26);
    locals.push(local, name, packed);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4); // made by
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x0800, 8);
    central.writeUInt16LE(8, 10);
    central.writeUInt16LE(time, 12);
    central.writeUInt16LE(day, 14);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(packed.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt32LE(offset, 42);
    centrals.push(central, name);
    offset += local.length + name.length + packed.length;
  }
  const dir = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(dir.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, dir, end]);
}

const skillFiles = listFiles(skillDir).filter((f) => f !== "scripts/greenhouse.mjs" && f !== "VERSION");
if (!skillFiles.includes("SKILL.md")) {
  console.error(`build-agent: ${relative(repoRoot, skillDir)} has no SKILL.md`);
  process.exit(1);
}
// The skill's version: its files and the tool's version, line endings left out. "doctor" and
// "update" compare it with the installed copy's VERSION, so a change to the instructions alone is
// an update too.
const skillHash = createHash("sha256");
for (const f of skillFiles) skillHash.update(`${f}\0${readFileSync(join(skillDir, f), "utf8").replace(/\r\n/g, "\n")}\0`);
skillHash.update(version);
const skillVersion = skillHash.digest("hex").slice(0, 16);
const zipBytes = zip(
  [...skillFiles.map((f) => [f, readFileSync(join(skillDir, f))]), ["scripts/greenhouse.mjs", bytes], ["VERSION", Buffer.from(`${skillVersion}\n`)]]
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([f, data]) => [`${SKILL_NAME}/${f}`, data]),
  new Date(built)
);
writeFileSync(zipFile, zipBytes);

// The install steps an agent follows (served as /agent/install.md).
const installSource = resolve(repoRoot, "agent-skill", "INSTALL.md");
writeFileSync(resolve(outDir, "install.md"), readFileSync(installSource, "utf8").replace(/\r\n/g, "\n"));

const index = {
  name: "skyshards-greenhouse-agent",
  version,
  built,
  file: "greenhouse.mjs",
  url: "https://greenhouse.skyshards.com/agent/greenhouse.mjs",
  bytes: bytes.length,
  sha256: createHash("sha256").update(bytes).digest("hex"),
  node: ">=20",
  leaderboardEngine: leaderboard.version,
  solver: {
    repo: "https://github.com/Campionnn/SkyShards-Solver",
    zip: "https://github.com/Campionnn/SkyShards-Solver/releases/latest/download/skyshards-solver.zip",
    python: "64-bit 3.10 to 3.14",
  },
  usage: "node greenhouse.mjs help",
  install: "https://greenhouse.skyshards.com/agent/install.md",
  skill: {
    version: skillVersion,
    file: `${SKILL_NAME}.zip`,
    url: `https://greenhouse.skyshards.com/agent/${SKILL_NAME}.zip`,
    bytes: zipBytes.length,
    sha256: createHash("sha256").update(zipBytes).digest("hex"),
    contains: `${SKILL_NAME}/SKILL.md and this greenhouse.mjs as ${SKILL_NAME}/scripts/greenhouse.mjs`,
  },
};
writeFileSync(resolve(outDir, "index.json"), `${JSON.stringify(index, null, 2)}\n`);

// A plain-text pointer for an agent (or person) who finds the folder: what the file is and how to start.
const readme = `SkyShards greenhouse tools for AI agents and the command line
==============================================================

greenhouse.mjs is the greenhouse.skyshards.com simulator, layout codes, flow tools and a driver
for the local solver, in one file. It runs on your own computer: no browser, nothing to install
besides Node.js 20 or newer (https://nodejs.org/).

  curl -fsSLO ${index.url}
  node greenhouse.mjs doctor        what works on this machine and what to install
  node greenhouse.mjs help          every command

Version ${version}, built ${built}. index.json in this folder has the size and SHA-256.

For an AI agent (Claude Code, Codex, Gemini CLI, Cursor and the like): ${index.skill.file} is a
skill folder with this tool inside. To install it, give the agent this prompt:

  Install the SkyShards Greenhouse skill by following the instructions at ${index.install}

Finding layouts uses the SkyShards local solver (${index.solver.repo},
Python ${index.solver.python}): "node greenhouse.mjs solver install" sets it up.

Source: https://github.com/Campionnn/SkyShards-Greenhouse (src/agent).
`;
writeFileSync(resolve(outDir, "README.txt"), readme);
console.log(`build-agent: ${relative(repoRoot, outFile)} (${(bytes.length / 1024).toFixed(0)} KB, ${inputs.length} inputs, version ${version}, leaderboard engine ${leaderboard.version}); ${relative(repoRoot, zipFile)} (${(zipBytes.length / 1024).toFixed(0)} KB, ${skillFiles.length + 2} files, skill version ${skillVersion})`);
