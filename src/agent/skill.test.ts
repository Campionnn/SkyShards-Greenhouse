// The agent skill (agent-skill/skyshards-greenhouse) ships beside the tool in one zip. These checks
// keep the two from drifting: every relative link in the skill resolves, every flows file in its
// assets passes "check", and every command the skill tells the agent to run exists in the tool.
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it, vi } from "vitest";
import { INSTALL_PROMPT, INSTALL_URL, SKILL_ZIP_PATH } from "../components/agent/agentLinks";
import { COMMANDS } from "./commands";
import { AGENT_FILE_URL, AGENT_INDEX_URL, SITE_URL, SKILL_ZIP_URL } from "./core";
import { cli, testCtx } from "./testCtx";

vi.setConfig({ testTimeout: 30_000 });

type J = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

const SKILL = resolve(dirname(fileURLToPath(import.meta.url)), "../../agent-skill/skyshards-greenhouse");

function files(dir: string, prefix = ""): string[] {
  return readdirSync(dir)
    .sort()
    .flatMap((name) => {
      const rel = prefix ? `${prefix}/${name}` : name;
      return statSync(join(dir, name)).isDirectory() ? files(join(dir, name), rel) : [rel];
    });
}

const all = files(SKILL);
const markdown = all.filter((f) => f.endsWith(".md"));
const flows = all.filter((f) => f.endsWith(".flows.json"));

describe("the agent skill", () => {
  it("has its SKILL.md with a name and description, and no built tool checked in", () => {
    const head = readFileSync(join(SKILL, "SKILL.md"), "utf8").replace(/\r\n/g, "\n").split("\n").slice(0, 6).join("\n");
    expect(head).toMatch(/^---\nname: skyshards-greenhouse\ndescription: \S/);
    expect(all).not.toContain("scripts/greenhouse.mjs");
  });

  it("links only to files that exist (scripts/greenhouse.mjs is added by the build)", () => {
    const broken: string[] = [];
    for (const md of markdown) {
      const text = readFileSync(join(SKILL, md), "utf8");
      for (const m of text.matchAll(/\]\(((?!https?:|#|mailto:)[^)#\s]+)(#[^)]*)?\)/g)) {
        const target = resolve(dirname(join(SKILL, md)), m[1]);
        if (!existsSync(target) && !target.endsWith(join("scripts", "greenhouse.mjs"))) broken.push(`${md}: ${m[1]}`);
      }
    }
    expect(broken).toEqual([]);
  });

  it.each(flows)("%s passes check", async (file) => {
    const ctx = testCtx({ files: { "f.json": readFileSync(join(SKILL, file), "utf8") } });
    const out = (await cli("check f.json", ctx)).json as J;
    // The example files are faulty on purpose (their faults are in the flows, not the format).
    expect(out.error, file).toBeUndefined();
    expect(out.ok, file).toBe(true);
  });

  it("names only commands the tool has", () => {
    const known = new Set<string>(COMMANDS.list.map((c) => c.name));
    for (const name of [...known]) known.add(name.split(" ")[0]); // "flows" for "flows make"
    for (const extra of ["help", "docs", "update", "doctor", "version"]) known.add(extra);
    const unknown = new Set<string>();
    for (const md of markdown) {
      const text = readFileSync(join(SKILL, md), "utf8");
      for (const m of text.matchAll(/`gh ([a-z]+)(?: ([a-z]+))?/g)) {
        const two = m[2] ? `${m[1]} ${m[2]}` : null;
        if (!(two && known.has(two)) && !known.has(m[1])) unknown.add(`${md}: gh ${m[1]}`);
      }
    }
    expect([...unknown]).toEqual([]);
  });

  it("INSTALL.md (served as /agent/install.md) uses the tool's real commands and the published URLs, and the /ai page points at it", () => {
    const text = readFileSync(resolve(SKILL, "..", "INSTALL.md"), "utf8");
    expect(text).toContain(`fetch('${AGENT_FILE_URL}')`);
    expect(text).toContain(AGENT_INDEX_URL);
    const names = new Set(COMMANDS.list.map((c) => c.name));
    for (const cmd of ["skill install", "doctor", "update"]) {
      expect(names.has(cmd), cmd).toBe(true);
      expect(text).toContain(cmd);
    }
    for (const opt of ["--for claude", "--for agents", "--dir"]) expect(text).toContain(opt);
    expect(INSTALL_URL).toBe(`${SITE_URL}/agent/install.md`);
    expect(INSTALL_PROMPT).toContain(INSTALL_URL);
    expect(`${SITE_URL}${SKILL_ZIP_PATH}`).toBe(SKILL_ZIP_URL);
  });
});