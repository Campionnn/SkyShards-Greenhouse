/**
 * A `Ctx` for tests: files in memory, no network, no processes. Tests hand in the pieces they
 * need (`fetch` answers, `spawn` answers) and read back what the command wrote.
 */
import { createHash } from "node:crypto";
import { inflateRawSync } from "node:zlib";
import { decodeText, type Ctx, type SpawnOptions, type SpawnResult } from "./core";
import { main, type MainResult } from "./main";
import { runTask, type Task } from "./tasks";

export interface TestCtx extends Ctx {
  /** path -> contents, for every file read or written. Paths are joined with "/" under /work. */
  files: Map<string, string | Uint8Array>;
  notes: string[];
  /** Every spawn call, in order. */
  spawned: { command: string; args: string[]; opts?: SpawnOptions }[];
  /** Every URL fetched, in order. */
  fetched: string[];
  stdin: string;
}

export interface TestCtxOptions {
  files?: Record<string, string | Uint8Array>;
  stdin?: string;
  /** url -> a JSON-able body, a Response, or a function of the request. Unlisted URLs fail like a dead network. */
  fetch?: Record<string, unknown | ((url: string, init?: RequestInit) => unknown)>;
  spawn?: (command: string, args: string[], opts?: SpawnOptions) => SpawnResult | Promise<SpawnResult>;
  platform?: string;
  env?: Record<string, string | undefined>;
  now?: number;
}

const norm = (p: string) => p.replace(/\\/g, "/").replace(/\/+/g, "/").replace(/\/$/, "") || "/";

function join(...parts: string[]): string {
  let out = "/work";
  for (const part of parts) {
    const p = part.replace(/\\/g, "/");
    out = p.startsWith("/") || /^[A-Za-z]:\//.test(p) ? p : `${out}/${p}`;
  }
  const stack: string[] = [];
  for (const seg of out.split("/")) {
    if (seg === "" || seg === ".") continue;
    if (seg === "..") stack.pop();
    else stack.push(seg);
  }
  return `/${stack.join("/")}`;
}

export function testCtx(opts: TestCtxOptions = {}): TestCtx {
  const files = new Map<string, string | Uint8Array>();
  for (const [k, v] of Object.entries(opts.files ?? {})) files.set(join(k), v);
  const notes: string[] = [];
  const spawned: TestCtx["spawned"] = [];
  const fetched: string[] = [];
  const text = (v: string | Uint8Array) => (typeof v === "string" ? v : decodeText(v));
  const bytes = (v: string | Uint8Array) => (typeof v === "string" ? new TextEncoder().encode(v) : v);
  const get = (path: string) => {
    const v = files.get(norm(path));
    if (v === undefined) throw new Error(`ENOENT: ${path}`);
    return v;
  };
  const ctx: TestCtx = {
    files,
    notes,
    spawned,
    fetched,
    stdin: opts.stdin ?? "",
    note: (line) => {
      notes.push(line);
    },
    readText: (path) => text(get(path)),
    readStdin: () => ctx.stdin,
    writeText: (path, t) => {
      files.set(norm(path), t);
    },
    readBytes: (path) => bytes(get(path)),
    writeBytes: (path, b) => {
      files.set(norm(path), b);
    },
    listDir: (path) => {
      const prefix = `${norm(path)}/`;
      const names = new Set<string>();
      for (const k of files.keys()) if (k.startsWith(prefix)) names.add(k.slice(prefix.length).split("/")[0]);
      return [...names].sort();
    },
    remove: (path) => {
      const p = norm(path);
      for (const k of [...files.keys()]) if (k === p || k.startsWith(`${p}/`)) files.delete(k);
    },
    inflateRaw: (b) => new Uint8Array(inflateRawSync(b)),
    sha256: (b) => createHash("sha256").update(b).digest("hex"),
    exists: (path) => {
      const p = norm(path);
      if (files.has(p)) return true;
      for (const k of files.keys()) if (k.startsWith(`${p}/`)) return true;
      return false;
    },
    mkdirp: () => {},
    resolve: (...parts) => join(...parts),
    home: "/home",
    userHome: "/users/me",
    selfPath: null,
    env: opts.env ?? {},
    platform: opts.platform ?? "linux",
    nodeVersion: "22.11.0",
    cpus: 4,
    fetch: (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      fetched.push(url);
      const table = opts.fetch ?? {};
      const hit = url in table ? table[url] : Object.entries(table).find(([k]) => k.endsWith("*") && url.startsWith(k.slice(0, -1)))?.[1];
      if (hit === undefined) throw new TypeError(`fetch failed: ${url} (not stubbed in this test)`);
      const body = typeof hit === "function" ? (hit as (u: string, i?: RequestInit) => unknown)(url, init) : hit;
      if (body instanceof Response) return body;
      if (body instanceof Uint8Array) return new Response(body);
      return new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } });
    }) as typeof fetch,
    spawn: async (command, args, o) => {
      spawned.push({ command, args, opts: o });
      if (!opts.spawn) return { code: null, stdout: "", stderr: `spawn ${command} ENOENT` };
      return opts.spawn(command, args, o);
    },
    now: () => opts.now ?? Date.UTC(2026, 10, 21, 12, 0, 0),
    runTasks: async <T>(tasks: readonly unknown[], _jobs: number, onDone?: (done: number, total: number) => void): Promise<T[]> => {
      const out: T[] = [];
      for (const t of tasks) {
        out.push(runTask(t as Task) as T);
        onDone?.(out.length, tasks.length);
      }
      return out;
    },
  };
  return ctx;
}

/** Run a command line in a test: `await cli("layout show CODE")` or `cli(["run", "f.json"], ctx)`. */
export async function cli(argv: string | readonly string[], ctx: Ctx = testCtx()): Promise<MainResult & { json: unknown }> {
  const list = typeof argv === "string" ? argv.split(/\s+/).filter(Boolean) : argv;
  const res = await main(list, ctx);
  let json: unknown = null;
  try {
    json = JSON.parse(res.stdout);
  } catch {
    // help text
  }
  return { ...res, json };
}
