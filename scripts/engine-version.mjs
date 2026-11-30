// The leaderboard's ENGINE_VERSION: a hash of every source file the verifier bundle
// (src/leaderboard/verify-entry.ts) is built from. scripts/build-verify.mjs bakes it into the
// verifier; scripts/build-agent.mjs bakes it into the agent CLI so `doctor` can tell whether the
// local engine is the one the leaderboard server runs. One function, so the two can never differ.

import { build } from "esbuild";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

/** Hash the files of an esbuild metafile's inputs (paths relative to `repoRoot`), sorted by path. */
export function hashInputs(repoRoot, inputs) {
  const hash = createHash("sha256");
  for (const file of [...inputs].sort()) {
    hash.update(file);
    hash.update("\0");
    hash.update(readFileSync(resolve(repoRoot, file)));
    hash.update("\0");
  }
  return hash.digest("hex").slice(0, 16);
}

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
  return { version: hashInputs(repoRoot, inputs), inputs };
}
