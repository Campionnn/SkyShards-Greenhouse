// "skill install", and "update" / "doctor" run from an installed skill: the zip is checked against
// index.json, unpacked into the right folder, an older copy is replaced whole, and a folder that is
// not this skill is never touched.
import { createHash } from "node:crypto";
import { deflateRawSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { cli, testCtx } from "./testCtx";

type J = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

const INDEX = "https://greenhouse.skyshards.com/agent/index.json";
const ZIP = "https://greenhouse.skyshards.com/agent/skyshards-greenhouse.zip";

const CRC = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
const crc32 = (b: Uint8Array) => {
  let c = 0xffffffff;
  for (const x of b) c = CRC[(c ^ x) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};

/** A minimal zip (deflate) of path -> text, the way scripts/build-agent.mjs writes the skill. */
function zip(files: Record<string, string>): Uint8Array {
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;
  for (const [path, text] of Object.entries(files)) {
    const data = Buffer.from(text);
    const packed = deflateRawSync(data);
    const name = Buffer.from(path);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(8, 8);
    local.writeUInt32LE(crc32(data), 14);
    local.writeUInt32LE(packed.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(name.length, 26);
    locals.push(local, name, packed);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(8, 10);
    central.writeUInt32LE(crc32(data), 16);
    central.writeUInt32LE(packed.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt32LE(offset, 42);
    centrals.push(central, name);
    offset += 30 + name.length + packed.length;
  }
  const dir = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(Object.keys(files).length, 8);
  end.writeUInt16LE(Object.keys(files).length, 10);
  end.writeUInt32LE(dir.length, 12);
  end.writeUInt32LE(offset, 16);
  return new Uint8Array(Buffer.concat([...locals, dir, end]));
}

const SKILL_MD = "---\nname: skyshards-greenhouse\ndescription: test\n---\n# Skill\n";
const skillZip = (version: string, extra: Record<string, string> = {}) =>
  zip({
    "skyshards-greenhouse/SKILL.md": SKILL_MD,
    "skyshards-greenhouse/references/tool.md": `tool reference ${version}`,
    "skyshards-greenhouse/scripts/greenhouse.mjs": `// Version tool-${version} (2026-12-01T00:00:00.000Z), leaderboard engine x.\n`,
    "skyshards-greenhouse/VERSION": `${version}\n`,
    ...extra,
  });
const sha = (b: Uint8Array) => createHash("sha256").update(b).digest("hex");
const index = (z: Uint8Array, version: string, toolVersion = "dev") => ({ version: toolVersion, skill: { version, url: ZIP, bytes: z.length, sha256: sha(z) } });

describe("skill install", () => {
  it("puts the skill in the harness's folder, checked against index.json", async () => {
    const z = skillZip("v2");
    const ctx = testCtx({ fetch: { [INDEX]: index(z, "v2"), [ZIP]: z } });
    const claude = (await cli("skill install --for claude", ctx)).json as J;
    expect(claude.folder).toBe("/users/me/.claude/skills/skyshards-greenhouse");
    expect(claude.version).toBe("v2");
    expect(claude.tool).toBe('node "/users/me/.claude/skills/skyshards-greenhouse/scripts/greenhouse.mjs"');
    expect(ctx.readText("/users/me/.claude/skills/skyshards-greenhouse/SKILL.md")).toBe(SKILL_MD);
    expect(ctx.readText("/users/me/.claude/skills/skyshards-greenhouse/VERSION").trim()).toBe("v2");
    // Codex and the other Agent Skills harnesses share ~/.agents/skills.
    expect(((await cli("skill install --for codex", ctx)).json as J).folder).toBe("/users/me/.agents/skills/skyshards-greenhouse");
    // --dir: "~" is expanded (PowerShell and cmd pass it through), and the skill's own folder is accepted as it is.
    expect(((await cli(["skill", "install", "--dir", "~/tools/skills"], ctx)).json as J).folder).toBe("/users/me/tools/skills/skyshards-greenhouse");
    expect(((await cli(["skill", "install", "--dir", "/x/skills/skyshards-greenhouse"], ctx)).json as J).folder).toBe("/x/skills/skyshards-greenhouse");
  });

  it("replaces an older copy whole, but never a folder that holds something else", async () => {
    const z = skillZip("v2");
    const ctx = testCtx({
      fetch: { [INDEX]: index(z, "v2"), [ZIP]: z },
      files: {
        "/users/me/.claude/skills/skyshards-greenhouse/SKILL.md": SKILL_MD,
        "/users/me/.claude/skills/skyshards-greenhouse/VERSION": "v1\n",
        "/users/me/.claude/skills/skyshards-greenhouse/references/old.md": "dropped in v2",
        "/users/me/.agents/skills/skyshards-greenhouse/notes.txt": "someone else's folder",
      },
    });
    const out = (await cli("skill install --for claude", ctx)).json as J;
    expect(out.replaced).toBe("version v1");
    expect(ctx.exists("/users/me/.claude/skills/skyshards-greenhouse/references/old.md")).toBe(false);
    const refused = (await cli("skill install --for agents", ctx)).json as J;
    expect(refused.error).toMatch(/already exists and is not the skyshards-greenhouse skill/);
    expect(ctx.readText("/users/me/.agents/skills/skyshards-greenhouse/notes.txt")).toBe("someone else's folder");
  });

  it("refuses a download that does not match index.json, and needs exactly one place to go", async () => {
    const z = skillZip("v2");
    const ctx = testCtx({ fetch: { [INDEX]: { version: "dev", skill: { version: "v2", url: ZIP, bytes: z.length, sha256: "0".repeat(64) } }, [ZIP]: z } });
    expect(((await cli("skill install --for claude", ctx)).json as J).error).toMatch(/does not match the published size and SHA-256/);
    expect(ctx.exists("/users/me/.claude/skills/skyshards-greenhouse")).toBe(false);
    expect(((await cli("skill install", ctx)).json as J).error).toMatch(/--for claude, --for agents or --dir DIR/);
    expect(((await cli("skill install --for claude --dir /x", ctx)).json as J).error).toMatch(/one of them/);
    expect(((await cli("skill install --for vim", ctx)).json as J).error).toMatch(/unknown agent/);
    const notSkill = zip({ "x/readme.txt": "hi" });
    const ctx2 = testCtx({ files: { "other.zip": notSkill } });
    expect(((await cli("skill install --for claude --zip other.zip", ctx2)).json as J).error).toMatch(/is not the skyshards-greenhouse skill/);
  });
});

describe("update and doctor from an installed skill", () => {
  const installed = (version: string) => ({
    "/users/me/.claude/skills/skyshards-greenhouse/SKILL.md": SKILL_MD,
    "/users/me/.claude/skills/skyshards-greenhouse/VERSION": `${version}\n`,
    "/users/me/.claude/skills/skyshards-greenhouse/scripts/greenhouse.mjs": "// old tool\n",
    "/users/me/.claude/skills/skyshards-greenhouse/references/gone.md": "only in v1",
  });

  it("doctor names the skill and says when a newer release is published", async () => {
    const z = skillZip("v2");
    const ctx = testCtx({ files: installed("v1"), fetch: { [INDEX]: index(z, "v2") } });
    ctx.selfPath = "/users/me/.claude/skills/skyshards-greenhouse/scripts/greenhouse.mjs";
    const out = (await cli("doctor", ctx)).json as J;
    expect(out.tool.skill).toEqual({ folder: "/users/me/.claude/skills/skyshards-greenhouse", version: "v1", published: "v2" });
    expect(out.tool.upToDate).toBe(false);
    expect(out.next.join(" ")).toMatch(/update .*replaces \/users\/me\/\.claude\/skills\/skyshards-greenhouse with it/);
    // The same release: nothing to do.
    const same = testCtx({ files: installed("v2"), fetch: { [INDEX]: index(z, "v2") } });
    same.selfPath = ctx.selfPath;
    expect(((await cli("doctor", same)).json as J).tool.upToDate).toBe(true);
  });

  it("update replaces the whole skill folder, instructions and tool", async () => {
    const z = skillZip("v2");
    const ctx = testCtx({ files: installed("v1"), fetch: { [INDEX]: index(z, "v2"), [ZIP]: z } });
    ctx.selfPath = "/users/me/.claude/skills/skyshards-greenhouse/scripts/greenhouse.mjs";
    const check = (await cli("update --check", ctx)).json as J;
    expect(check.skill).toMatchObject({ upToDate: false, installed: "v1", published: "v2" });
    expect(ctx.readText("/users/me/.claude/skills/skyshards-greenhouse/VERSION").trim()).toBe("v1");
    const out = (await cli("update", ctx)).json as J;
    expect(out.skill).toMatchObject({ updated: true, from: "v1", to: "v2", folder: "/users/me/.claude/skills/skyshards-greenhouse" });
    expect(out.skill.note).toMatch(/Read SKILL.md again/);
    expect(ctx.readText("/users/me/.claude/skills/skyshards-greenhouse/scripts/greenhouse.mjs")).toMatch(/tool-v2/);
    expect(ctx.exists("/users/me/.claude/skills/skyshards-greenhouse/references/gone.md")).toBe(false);
    // Nothing went to the data folder: the skill's own copy was replaced.
    expect(ctx.exists("/home/greenhouse.mjs")).toBe(false);
    expect(((await cli("update", ctx)).json as J).skill).toMatchObject({ upToDate: true, version: "v2" });
  });
});
