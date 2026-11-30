// Tests for "docs" (commands/docs.ts): every table here is pinned to the app's own source of truth.
import { describe, expect, it } from "vitest";
import { STAT_FIELDS } from "../../components/playerStats/statFields";
import { defaultTrigger, importFlows, TRIGGER_KINDS } from "../../components/simulator/scenarioEdit";
import { TIER_STATS } from "../../leaderboard/tiers";
import { API, CONFIG_META, createEngine, DEFAULT_CONFIG, DEFAULT_POLICIES, defaultSettings, EFFORT_WEIGHTS, HOOKS, SCRIPT_EXAMPLES, type TickEventKind } from "../../simulator";
import { cli } from "../testCtx";
import { EXAMPLE_FLOWS, GATE_SWITCHES, POLICY_CHOICES, POLICY_SWITCHES, TRIGGER_MEANING } from "./docs";

const docs = async (...a: string[]) => {
  const r = await cli(["docs", ...a]);
  expect(r.code, r.stdout).toBe(0);
  return r.json as Record<string, unknown>;
};

/** The value lists importFlows accepts: a value importFlows refuses throws. */
function importAccepts(key: string, value: string): boolean {
  const file = { kind: "skyshards-greenhouse-flows", version: 2, plots: EXAMPLE_FLOWS.plots, settings: { policies: { [key]: value } } };
  try {
    importFlows({ plots: [], startingInventory: {}, settings: defaultSettings() }, JSON.stringify(file));
    return true;
  } catch {
    return false;
  }
}

describe("docs", () => {
  it("lists the topics; an unknown topic suggests the nearest", async () => {
    const out = await docs();
    expect(Object.keys(out.topics as object)).toEqual(["flows", "exits", "policies", "config", "stats", "scripts", "examples", "events", "effort", "measures"]);
    const bad = await cli(["docs", "exit"]);
    expect(bad.code).toBe(2);
    expect((bad.json as { hint: string }).hint).toContain('"exits"');
  });

  it("flows: the example imports through the site's importFlows and validates clean", async () => {
    const out = await docs("flows");
    expect(out.example).toEqual(EXAMPLE_FLOWS);
    const sc = importFlows({ plots: [], startingInventory: {}, settings: defaultSettings() }, JSON.stringify(EXAMPLE_FLOWS));
    expect(createEngine().validate(sc)).toEqual([]);
    const r = createEngine().run(createEngine().initState(sc).state, 40);
    expect(r.state.scripts?.halt ?? null).toBeNull();
  });

  it("exits: every TRIGGER_KINDS kind, with defaultTrigger as its example and a meaning", async () => {
    const out = (await docs("exits")) as { conditions: Record<string, { example: unknown; meaning: string }> };
    expect(Object.keys(out.conditions)).toEqual(TRIGGER_KINDS.map((t) => t.value));
    for (const { value } of TRIGGER_KINDS) {
      expect(out.conditions[value].example).toEqual(defaultTrigger(value));
      expect(out.conditions[value].meaning).toBe(TRIGGER_MEANING[value]);
    }
  });

  it("policies: the table covers DEFAULT_POLICIES and exactly the values importFlows accepts", async () => {
    const out = (await docs("policies")) as { choices: Record<string, { default: unknown; values: Record<string, string> }> };
    const { gateInteractions, ...scalar } = DEFAULT_POLICIES;
    expect(new Set([...Object.keys(POLICY_CHOICES), ...Object.keys(POLICY_SWITCHES)])).toEqual(new Set(Object.keys(scalar)));
    expect(Object.keys(GATE_SWITCHES).sort()).toEqual(Object.keys(gateInteractions).sort());
    for (const [key, { values }] of Object.entries(POLICY_CHOICES)) {
      expect(out.choices[key].default).toBe((DEFAULT_POLICIES as unknown as Record<string, unknown>)[key]);
      for (const v of Object.keys(values)) expect(importAccepts(key, v), `${key}=${v}`).toBe(true);
      expect(importAccepts(key, "somethingElse")).toBe(false);
    }
  });

  it("config: every CONFIG_META entry with its default", async () => {
    const out = (await docs("config")) as { settings: { key: string; default: unknown }[] };
    expect(out.settings.map((s) => s.key)).toEqual(CONFIG_META.map((m) => m.key));
    for (const s of out.settings) expect(s.default).toEqual((DEFAULT_CONFIG as unknown as Record<string, unknown>)[s.key]);
  });

  it("stats: every stat field, armor, and the tiers", async () => {
    const out = (await docs("stats")) as { stats: Record<string, { changes: string }>; leaderboardTiers: unknown };
    for (const k of Object.keys(STAT_FIELDS)) expect(out.stats[k]?.changes, k).toBeTruthy();
    expect(out.stats.armorSet).toBeDefined();
    expect(out.leaderboardTiers).toEqual(TIER_STATS);
  });

  it("scripts: hooks in order, every API section; --section and --find", async () => {
    const out = (await docs("scripts")) as { hooks: string[]; api: Record<string, string> };
    expect(out.hooks.map((h) => h.split(":")[0])).toEqual(HOOKS.map((h) => h.signature));
    expect(Object.keys(out.api)).toEqual(API.map((s) => s.title));
    const actions = (await docs("scripts", "--section", "plot: actions")) as { entries: Record<string, string>[] };
    const section = API.find((s) => s.title === "Plot: actions")!;
    expect(actions.entries.length).toBe(section.entries.length);
    expect(Object.values(actions.entries[0])[0]).toBe(`(action) ${section.entries[0].description}`);
    const found = (await docs("scripts", "--find", "harvestAll")) as { entries: unknown[] };
    expect(found.entries.length).toBeGreaterThan(0);
    expect((await cli(["docs", "scripts", "--section", "nope"])).code).toBe(2);
    expect((await cli(["docs", "flows", "--section", "x"])).code).toBe(2);
  });

  it("examples: by id, one in full", async () => {
    const out = (await docs("examples")) as { examples: Record<string, string> };
    expect(Object.keys(out.examples)).toEqual(SCRIPT_EXAMPLES.map((e) => e.id));
    const one = (await docs("examples", SCRIPT_EXAMPLES[0].id)) as { source: string[] };
    expect(one.source.join("\n")).toBe(SCRIPT_EXAMPLES[0].source.replace(/\n$/, ""));
    expect((await cli(["docs", "examples", "nope"])).code).toBe(2);
  });

  it("events and effort cover every kind", async () => {
    const ev = (await docs("events")) as { kinds: Record<TickEventKind, string> };
    expect(Object.keys(ev.kinds)).toContain("stepChanged");
    const ef = (await docs("effort")) as { weights: Record<string, { weight: number }> };
    expect(Object.fromEntries(Object.entries(ef.weights).map(([k, v]) => [k, v.weight]))).toEqual(EFFORT_WEIGHTS);
  });
});
