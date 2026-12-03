// Tests for doctor and update (commands/setup.ts), with fake network answers and a fake spawn.
import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { AGENT_FILE_URL, AGENT_INDEX_URL, API_URL, BAZAAR_URL, LEADERBOARD_ENGINE, type SpawnResult } from "../core";
import { pythonInstallSteps, SOLVER_RELEASE_API } from "../solverEnv";
import { cli, testCtx, type TestCtx, type TestCtxOptions } from "../testCtx";
import { FLOWS_ENGINE_URL } from "./setup";

// Loose JSON for reading results in assertions.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type J = Record<string, any>;

const DIR = "/home/skyshards-solver";
const VPY = `${DIR}/.venv/bin/python`;

const installedFiles = {
  [`${DIR}/engine.py`]: "#",
  [`${DIR}/solve.py`]: "#",
  [`${DIR}/requirements.txt`]: "ortools\n",
  [`${DIR}/VERSION`]: "2026.11.19.1\n",
  [VPY]: "python",
};

const solverSpawn = (command: string, args: string[]): SpawnResult => {
  if (command === VPY && args[1] === "--version") return { code: 0, stdout: JSON.stringify({ name: "skyshards-local-solver", version: "2026.11.19.1", ortools: "9.15.6755", python: "3.13.1" }), stderr: "" };
  if (command === "python3.13") return { code: 0, stdout: JSON.stringify({ version: "3.13.1", bits: 64, machine: "x86_64", impl: "CPython", executable: "/usr/bin/python3.13" }), stderr: "" };
  return { code: null, stdout: "", stderr: "ENOENT" };
};

const online = (over: Record<string, unknown> = {}): NonNullable<TestCtxOptions["fetch"]> => ({
  [AGENT_INDEX_URL]: { version: "dev", built: "2026-11-21T00:00:00Z" },
  [`${API_URL}/`]: { ok: true },
  [BAZAAR_URL]: { success: true },
  [FLOWS_ENGINE_URL]: { engineVersion: LEADERBOARD_ENGINE, entries: [] },
  [SOLVER_RELEASE_API]: { version: "2026.11.19.1", download_url: "https://example/zip", repo_url: "x" },
  ...over,
});

describe("doctor", () => {
  it("everything missing: no Python, no solver, no network", async () => {
    const ctx = testCtx({ platform: "linux" });
    const res = await cli("doctor", ctx);
    expect(res.code).toBe(0);
    const out = res.json as J;
    expect(out.ready).toEqual({ simulating: true, solving: false, rankingsAndStatsImport: false, bazaarPrices: false });
    expect(out.python.found).toBe(false);
    expect(out.python.installSteps).toEqual(pythonInstallSteps("linux"));
    expect(out.solver).toMatchObject({ installed: false, ready: false });
    expect(out.next[0]).toMatch(/Optional, for finding new layouts only \(ask the player first\): install Python 3\.13/);
    expect(out.next[1]).toMatch(/^node greenhouse\.mjs solver install {3}\(optional: only needed to find new layouts; ask the player first/);
    expect(out.next.some((n: string) => /internet connection/.test(n))).toBe(true);
    expect(out.notes[0]).toMatch(/published tool version/);
  });

  it("everything present", async () => {
    const ctx = testCtx({ spawn: solverSpawn, files: installedFiles, fetch: online() });
    const out = (await cli("doctor", ctx)).json as J;
    expect(out.ready).toEqual({ simulating: true, solving: true, rankingsAndStatsImport: true, bazaarPrices: true });
    expect(out.next).toBe("Nothing to fix.");
    expect(out.solver).toMatchObject({ installed: true, ready: true, version: "2026.11.19.1", ortools: "9.15.6755", latestRelease: "2026.11.19.1" });
    expect(out.leaderboardEngine).toEqual({ bundled: LEADERBOARD_ENGINE, server: LEADERBOARD_ENGINE, same: true });
    expect(out.tool.upToDate).toBe(true);
  });

  it("says what to update and flags an engine mismatch", async () => {
    const ctx = testCtx({ spawn: solverSpawn, files: installedFiles, fetch: online({ [AGENT_INDEX_URL]: { version: "abc" }, [FLOWS_ENGINE_URL]: { engineVersion: "other" }, [SOLVER_RELEASE_API]: { version: "2026.12.1.1" } }) });
    const out = (await cli("doctor", ctx)).json as J;
    expect(out.next.filter((n: string) => n.startsWith("node greenhouse.mjs update")).length).toBe(2);
    expect(out.leaderboardEngine.same).toBe(false);
    expect(out.leaderboardEngine.meaning).toMatch(/different simulator version/);
  });

  it("flags an installed release without solve.py", async () => {
    const files: Record<string, string> = { ...installedFiles };
    delete files[`${DIR}/solve.py`];
    const out = (await cli("doctor --offline", testCtx({ spawn: solverSpawn, files }))).json as J;
    expect(out.solver.note).toMatch(/older than the command-line mode/);
    expect(out.next.some((n: string) => n.startsWith("node greenhouse.mjs solver install --force   (optional"))).toBe(true);
  });

  it("--offline makes no request", async () => {
    const ctx = testCtx({ spawn: solverSpawn, files: installedFiles });
    const out = (await cli("doctor --offline", ctx)).json as J;
    expect(ctx.fetched).toEqual([]);
    expect(out.ready.solving).toBe(true);
    expect(out.ready.bazaarPrices).toBe("not checked");
    expect(out.network).toMatch(/--offline/);
  });
});

describe("update", () => {
  const file = new TextEncoder().encode("#!/usr/bin/env node\n// Version new1 (2027-01-01T00:00:00.000Z), leaderboard engine x.\n");
  const sha = createHash("sha256").update(file).digest("hex");
  // The running copy sits in a skill folder; downloads go to the tool's own folder (ctx.home = /home).
  const withSelf = (ctx: TestCtx) => Object.assign(ctx, { selfPath: "/skill/scripts/greenhouse.mjs" });
  const SAVED = "/home/greenhouse.mjs";

  it("saves the new tool to its own folder when size and SHA-256 match, leaving the running copy alone", async () => {
    const ctx = withSelf(testCtx({ files: { "/skill/scripts/greenhouse.mjs": "running" }, fetch: { [AGENT_INDEX_URL]: { version: "new1", bytes: file.length, sha256: sha, url: AGENT_FILE_URL }, [AGENT_FILE_URL]: () => new Response(file) } }));
    const res = await cli("update", ctx);
    expect(res.code, res.stdout).toBe(0);
    expect((res.json as J).tool).toMatchObject({ updated: true, to: "new1", file: SAVED, use: `node "${SAVED}"` });
    expect(ctx.files.get(SAVED)).toEqual(file);
    expect(ctx.files.get("/skill/scripts/greenhouse.mjs")).toBe("running");
    expect((res.json as J).solver.installed).toBe(false);
    // A second update finds the download and fetches nothing but the index.
    ctx.fetched.length = 0;
    const again = (await cli("update", ctx)).json as J;
    expect(again.tool).toMatchObject({ upToDate: true, version: "new1", use: `node "${SAVED}"` });
    expect(ctx.fetched.filter((u) => u === AGENT_FILE_URL)).toEqual([]);
    // And doctor says which copy to run.
    const doc = (await cli("doctor", ctx)).json as J;
    expect(doc.tool).toMatchObject({ runningFrom: "/skill/scripts/greenhouse.mjs", dataFolder: "/home", published: "new1", upToDate: true, use: `node "${SAVED}"` });
    expect(JSON.stringify(doc.next)).not.toContain("update   (a different version of this tool");
  });

  it("works from source too, since it never touches the running copy", async () => {
    const ctx = testCtx({ fetch: { [AGENT_INDEX_URL]: { version: "new1", bytes: file.length, sha256: sha, url: AGENT_FILE_URL }, [AGENT_FILE_URL]: () => new Response(file) } });
    expect(((await cli("update", ctx)).json as J).tool).toMatchObject({ updated: true, file: SAVED });
    expect(ctx.files.get(SAVED)).toEqual(file);
  });

  it("doctor: a site that does not publish the tool yet is a note, not a pending update", async () => {
    const ctx = withSelf(testCtx({ fetch: { [AGENT_INDEX_URL]: () => new Response("not found", { status: 404 }) } }));
    const doc = (await cli("doctor", ctx)).json as J;
    expect(doc.notes.join(" ")).toMatch(/does not publish this tool yet/);
    expect(JSON.stringify(doc.next)).not.toContain("greenhouse.mjs update");
    expect(doc.tool.use).toBeUndefined();
  });

  it("refuses a download whose hash does not match, and keeps the file", async () => {
    const ctx = withSelf(testCtx({ files: { [SAVED]: "old" }, fetch: { [AGENT_INDEX_URL]: { version: "new1", bytes: file.length, sha256: "0".repeat(64), url: AGENT_FILE_URL }, [AGENT_FILE_URL]: () => new Response(file) } }));
    const res = await cli("update", ctx);
    expect(res.code).toBe(1);
    expect((res.json as Record<string, string>).error).toMatch(/does not match the published size and SHA-256/);
    expect(ctx.files.get(SAVED)).toBe("old");
  });

  it("--check only reports; up to date does nothing", async () => {
    const ctx = withSelf(testCtx({ fetch: { [AGENT_INDEX_URL]: { version: "new1", bytes: 1, sha256: sha } } }));
    const out = (await cli("update --check", ctx)).json as J;
    expect(out.tool).toMatchObject({ upToDate: false, published: "new1" });
    expect(ctx.fetched).toEqual([AGENT_INDEX_URL]);
    const same = (await cli("update", withSelf(testCtx({ fetch: { [AGENT_INDEX_URL]: { version: "dev" } } })))).json as J;
    expect(same.tool).toEqual({ upToDate: true, version: "dev" });
  });


  it("reports an installed solver as up to date when its VERSION matches", async () => {
    const ctx = withSelf(testCtx({ spawn: solverSpawn, files: installedFiles, fetch: { [AGENT_INDEX_URL]: { version: "dev" }, [SOLVER_RELEASE_API]: { version: "2026.11.19.1" } } }));
    const out = (await cli("update", ctx)).json as J;
    expect(out.solver).toEqual({ upToDate: true, version: "2026.11.19.1" });
  });

  it("--check names a newer solver release", async () => {
    const ctx = withSelf(testCtx({ spawn: solverSpawn, files: installedFiles, fetch: { [AGENT_INDEX_URL]: { version: "dev" }, [SOLVER_RELEASE_API]: { version: "2026.12.1.1" } } }));
    const out = (await cli("update --check", ctx)).json as J;
    expect(out.solver).toMatchObject({ upToDate: false, installed: "2026.11.19.1", latest: "2026.12.1.1" });
  });
});
