// The leaderboard's ENGINE_VERSION: a hash of every source file the verifier bundle
// (src/leaderboard/verify-entry.ts) is built from. scripts/build-verify.mjs bakes it into the
// verifier; scripts/build-agent.mjs bakes it into the agent CLI so `doctor` can tell whether the
// local engine is the one the leaderboard server runs. One function, so the two can never differ.

import { build } from "esbuild";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

/**
 * Hash the files of an esbuild metafile's inputs (paths relative to `repoRoot`), sorted by path.
 * The raw bytes by default: that is the verifier's ENGINE_VERSION, and changing it would make the
 * server re-verify every flow. `{ content: true }` turns CRLF into LF first, so the same source
 * hashes the same on any checkout (Windows with autocrlf, a Linux build server, ...).
 */
export function hashInputs(repoRoot, inputs, { content = false } = {}) {
  const hash = createHash("sha256");
  for (const file of [...inputs].sort()) {
    hash.update(file);
    hash.update("\0");
    const bytes = readFileSync(resolve(repoRoot, file));
    hash.update(content ? Buffer.from(bytes.toString("latin1").replace(/\r\n/g, "\n"), "latin1") : bytes);
    hash.update("\0");
  }
  return hash.digest("hex").slice(0, 16);
}

/**
 * The engine the leaderboard server runs, as last synced (scripts/sync-verify.mjs writes it):
 * its ENGINE_VERSION and the line-ending-free hash of the same source. Committed, so a build on
 * another machine can tell that its engine source is the server's even though its raw bytes, and
 * so its raw hash, differ.
 */
export const PUBLISHED_ENGINE_FILE = "scripts/engine-version.json";

/** The verifier bundle's inputs and the version they hash to. */
export async function engineVersion(repoRoot) {
  const probe = await build({
    entryPoints: [resolve(repoRoot, "src/leaderboard/verify-entry.ts")],
    bundle: true,
    platform: "node",
    format: "esm",
    target: "node20",
    write: false,
    metafile: true,
    logLevel: "silent",
    define: { __ENGINE_VERSION__: '"probe"' },
  });
  const inputs = Object.keys(probe.metafile.inputs).sort();
  return { version: hashInputs(repoRoot, inputs), contentHash: hashInputs(repoRoot, inputs, { content: true }), inputs };
}
