/**
 * The agent CLI's Node side: the real `Ctx` (files, network, child processes) and the worker
 * threads that spread simulations over the machine's cores. Only this file and entry.ts touch
 * Node APIs; everything else takes a `Ctx`, so tests run commands without a process.
 */
import { spawn as spawnChild } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { inflateRawSync } from "node:zlib";
import { availableParallelism, homedir } from "node:os";
import { dirname, resolve } from "node:path";
import { isMainThread, parentPort, Worker } from "node:worker_threads";
import { decodeText, type Ctx, type SpawnOptions, type SpawnResult } from "./core";
import { runTask, type Task, type TaskResult } from "./tasks";

type WorkerRequest = { index: number; task: Task };
type WorkerReply = { index: number; result?: TaskResult; error?: string };

/** The worker side: run tasks as they arrive. Called by entry.ts when not on the main thread. */
export function workerLoop(): void {
  parentPort!.on("message", (msg: WorkerRequest) => {
    let reply: WorkerReply;
    try {
      reply = { index: msg.index, result: runTask(msg.task) };
    } catch (e) {
      reply = { index: msg.index, error: e instanceof Error ? e.message : String(e) };
    }
    parentPort!.postMessage(reply);
  });
}

export const onMainThread = (): boolean => isMainThread;

/** Give the event loop a turn, so progress notes reach stderr during a long inline batch. */
const breathe = () => new Promise<void>((r) => setImmediate(r));

async function runInline<T>(tasks: readonly Task[], onDone?: (done: number, total: number) => void): Promise<T[]> {
  const out: T[] = [];
  for (const task of tasks) {
    out.push(runTask(task) as T);
    onDone?.(out.length, tasks.length);
    await breathe();
  }
  return out;
}

function runOnWorkers<T>(file: string, tasks: readonly Task[], jobs: number, onDone?: (done: number, total: number) => void): Promise<T[]> {
  return new Promise<T[]>((resolveAll, rejectAll) => {
    const results = new Array<T>(tasks.length);
    const workers: Worker[] = [];
    let next = 0;
    let done = 0;
    let failed = false;
    const stop = () => {
      for (const w of workers) void w.terminate();
    };
    const fail = (e: Error) => {
      if (failed) return;
      failed = true;
      stop();
      rejectAll(e);
    };
    const feed = (w: Worker) => {
      if (next >= tasks.length) return;
      const index = next++;
      w.postMessage({ index, task: tasks[index] } satisfies WorkerRequest);
    };
    for (let i = 0; i < Math.min(jobs, tasks.length); i++) {
      const w = new Worker(file);
      workers.push(w);
      w.on("message", (msg: WorkerReply) => {
        if (failed) return;
        if (msg.error !== undefined) return fail(new Error(msg.error));
        results[msg.index] = msg.result as T;
        done++;
        onDone?.(done, tasks.length);
        if (done === tasks.length) {
          stop();
          resolveAll(results);
        } else feed(w);
      });
      w.on("error", fail);
      feed(w);
    }
  });
}

function spawn(command: string, args: string[], opts: SpawnOptions = {}): Promise<SpawnResult> {
  return new Promise((done) => {
    let child;
    try {
      child = spawnChild(command, args, { cwd: opts.cwd, env: opts.env ? { ...process.env, ...opts.env } : process.env, windowsHide: true, stdio: ["pipe", "pipe", "pipe"] });
    } catch (e) {
      done({ code: null, stdout: "", stderr: e instanceof Error ? e.message : String(e) });
      return;
    }
    let stdout = "";
    let stderr = "";
    let pending = "";
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (d: string) => (stdout += d));
    child.stderr.on("data", (d: string) => {
      stderr += d;
      if (!opts.onStderrLine) return;
      pending += d;
      const lines = pending.split(/\r?\n/);
      pending = lines.pop() ?? "";
      for (const line of lines) if (line.trim()) opts.onStderrLine(line);
    });
    // A missing program arrives here (ENOENT), not as a throw.
    child.on("error", (e) => done({ code: null, stdout, stderr: stderr + (e instanceof Error ? e.message : String(e)) }));
    child.on("close", (code) => {
      if (opts.onStderrLine && pending.trim()) opts.onStderrLine(pending);
      done({ code, stdout, stderr });
    });
    child.stdin.on("error", () => {});
    if (opts.input !== undefined) child.stdin.write(opts.input);
    child.stdin.end();
  });
}

/** The real environment. `selfPath` is the running bundle (null when run from source). */
export function nodeCtx(selfPath: string | null): Ctx {
  return {
    note: (line) => {
      process.stderr.write(`${line}\n`);
    },
    readText: (path) => decodeText(new Uint8Array(readFileSync(path))),
    readStdin: () => decodeText(new Uint8Array(readFileSync(0))),
    writeText: (path, text) => {
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, text, "utf8");
    },
    readBytes: (path) => new Uint8Array(readFileSync(path)),
    writeBytes: (path, bytes) => {
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, bytes);
    },
    listDir: (path) => (existsSync(path) ? readdirSync(path) : []),
    remove: (path) => {
      rmSync(path, { recursive: true, force: true });
    },
    inflateRaw: (bytes) => new Uint8Array(inflateRawSync(bytes)),
    sha256: (bytes) => createHash("sha256").update(bytes).digest("hex"),
    exists: (path) => existsSync(path),
    mkdirp: (path) => {
      mkdirSync(path, { recursive: true });
    },
    resolve: (...parts) => resolve(process.cwd(), ...parts),
    // Not next to the tool file: an agent skill's folder can be read-only, and the solver must
    // survive the tool being replaced or run from another copy.
    home: process.env.SKYSHARDS_HOME ? resolve(process.cwd(), process.env.SKYSHARDS_HOME) : resolve(homedir(), ".skyshards-greenhouse"),
    userHome: homedir(),
    selfPath,
    env: process.env,
    platform: process.platform,
    nodeVersion: process.versions.node,
    cpus: Math.max(1, availableParallelism()),
    fetch: (input, init) => fetch(input, init),
    spawn,
    now: () => Date.now(),
    runTasks: <T>(tasks: readonly unknown[], jobs: number, onDone?: (done: number, total: number) => void): Promise<T[]> => {
      const list = tasks as readonly Task[];
      if (!selfPath || jobs <= 1 || list.length <= 1) return runInline<T>(list, onDone);
      return runOnWorkers<T>(selfPath, list, jobs, onDone);
    },
  };
}
