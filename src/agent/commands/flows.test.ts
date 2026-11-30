// Tests for "flows show", "flows make" and "script check" (commands/flows.ts).
import { describe, expect, it } from "vitest";
import { exportFlows, importFlows } from "../../components/simulator/scenarioEdit";
import { withoutEditorUi } from "../../components/simulator/flowgraph/model";
import { defaultSettings, describeConditions, diagnoseScript, type Scenario } from "../../simulator";
import { encodeDesign } from "../../utilities/designEncoding";
import { cli, testCtx } from "../testCtx";

const GLOOM = encodeDesign(
  [
    { cropId: "pumpkin", position: [1, 1] },
    { cropId: "melon", position: [0, 1] },
    { cropId: "melon", position: [2, 1] },
  ],
  [
    { cropId: "gloomgourd", position: [0, 0] },
    { cropId: "gloomgourd", position: [0, 2] },
    { cropId: "gloomgourd", position: [1, 0] },
    { cropId: "gloomgourd", position: [1, 2] },
  ]
);
const JELLY = encodeDesign([{ cropId: "magic_jellybean", position: [4, 4] }, { cropId: "wheat", position: [4, 5] }], []);

const SCRIPT = 'function onSession() {\n  for (const p of plot.spawns("gloomgourd")) if (p.fullyGrown) p.harvest();\n}\n';

function twoStepFile(extra: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    kind: "skyshards-greenhouse-flows",
    version: 1,
    plots: [
      {
        id: 1,
        flow: {
          loop: false,
          startIndex: 0,
          steps: [
            { id: "grow", label: "Grow", layout: { code: GLOOM }, exits: [{ when: [{ kind: "targetsFilled", count: 0 }, { kind: "cycles", n: 10 }], match: "any", to: "rest", checkOnEntry: true }] },
            { id: "rest", label: "Rest", layout: { code: JELLY }, exits: [{ when: [{ kind: "cycles", n: 5 }] }], policies: { spawnedHarvest: "never" }, fullClear: true },
          ],
        },
        script: { source: SCRIPT },
      },
    ],
    ...extra,
  };
}

const ctxWith = (files: Record<string, unknown>) => testCtx({ files: Object.fromEntries(Object.entries(files).map(([k, v]) => [k, typeof v === "string" ? v : JSON.stringify(v)])) });

const imported = (file: unknown): Scenario => withoutEditorUi(importFlows({ plots: [], startingInventory: {}, settings: defaultSettings() }, JSON.stringify(file)));

describe("flows show", () => {
  it("describes plots, steps, exits (with describeConditions and step labels), scripts", async () => {
    const file = twoStepFile();
    const r = await cli(["flows", "show", "f.json"], ctxWith({ "f.json": file }));
    expect(r.code).toBe(0);
    const out = r.json as { file: string; plots: { flow: string; script: { hooks: string[] }; steps: { exits: string[]; policies?: unknown; fullClear?: boolean; layout: string }[] }[] };
    const plot = out.plots[0];
    expect(plot.flow).toContain("2 steps");
    expect(plot.flow).toContain("does not loop");
    expect(plot.script.hooks).toEqual(["onSession"]);
    const sc = imported(file);
    const want = describeConditions(sc.plots[0].flow.steps[0].exits[0].when, "any");
    expect(plot.steps[0].exits[0]).toBe(`[checked on arrival] when ${want} -> step 2 "Rest"`);
    expect(plot.steps[0].layout).toContain("4 targets (gloomgourd x4)");
    // The last step of a non-looping flow: an exit without "to" finishes the flow.
    expect(plot.steps[1].exits[0]).toContain("nowhere: the flow is finished");
    expect(plot.steps[1].policies).toEqual({ spawnedHarvest: "never" });
    expect(plot.steps[1].fullClear).toBe(true);
  });

  it("names a plot identical to an earlier one instead of repeating it, and a looping last exit goes back", async () => {
    const file = twoStepFile();
    const p = (file.plots as Record<string, unknown>[])[0];
    (p.flow as { loop: boolean }).loop = true;
    file.plots = [p, { ...p, id: 2 }];
    const out = (await cli(["flows", "show", "f.json"], ctxWith({ "f.json": file }))).json as { plots: Record<string, unknown>[] };
    expect(out.plots[1]).toEqual({ plot: 2, sameAs: "plot 1: the same flow, policies and script" });
    expect(JSON.stringify(out.plots[0])).toContain("(loops back)");
  });

  it("says plainly when a version 1 file's optional sections will be ignored, and when a v2 file's will be imported", async () => {
    const v1 = twoStepFile({ startingInventory: { magic_jellybean: 5 }, settings: { seed: 7 } });
    const one = (await cli(["flows", "show", "f.json"], ctxWith({ "f.json": v1 }))).json as { optionalSections: { importedBySite: string; seed: number } };
    expect(one.optionalSections.importedBySite).toMatch(/^NO: /);
    expect(one.optionalSections.seed).toBe(7);
    const v2 = { ...v1, version: 2 };
    const two = (await cli(["flows", "show", "f.json"], ctxWith({ "f.json": v2 }))).json as { optionalSections: { importedBySite: string } };
    expect(two.optionalSections.importedBySite).toMatch(/^yes/);
  });

  it("--step prints one step in full; --script prints the source as plain text", async () => {
    const ctx = ctxWith({ "f.json": twoStepFile() });
    const step = (await cli(["flows", "show", "f.json", "--step", "1:Rest"], ctx)).json as { id: string; layout: { code: string }; exitsJson: unknown[] };
    expect(step.id).toBe("rest");
    expect(step.layout.code).toBe(JELLY);
    expect((await cli(["flows", "show", "f.json", "--step", "1:2"], ctx)).json).toMatchObject({ id: "rest" });
    const src = await cli(["flows", "show", "f.json", "--script", "1"], ctx);
    expect(src.stdout).toBe(SCRIPT.replace(/\n$/, ""));
    expect(src.json).toBeNull();
    const bad = await cli(["flows", "show", "f.json", "--step", "1:nope"], ctx);
    expect(bad.code).toBe(2);
    expect((bad.json as { hint: string }).hint).toContain("1 grow");
    expect((await cli(["flows", "show", "f.json", "--script", "controller"], ctx)).code).toBe(1);
  });

  it("lists the site's errors, and refuses what the site's import refuses", async () => {
    const file = twoStepFile();
    const steps = ((file.plots as Record<string, unknown>[])[0].flow as { steps: Record<string, unknown>[] }).steps;
    steps[0].exits = [{ when: [{ kind: "cycles", n: 3 }], to: "missing" }];
    const out = (await cli(["flows", "show", "f.json"], ctxWith({ "f.json": file }))).json as { problems: { errors: string[] } };
    expect(out.problems.errors[0]).toContain("missing");
    const broken = await cli(["flows", "show", "g.json"], ctxWith({ "g.json": { plots: [{ id: 5, flow: { steps: [] } }] } }));
    expect(broken.code).toBe(1);
    expect((broken.json as { error: string }).error).toContain("id must be a unique 1, 2 or 3");
    expect((await cli(["flows", "show", "h.json"], ctxWith({ "h.json": { nope: 1 } }))).code).toBe(1);
  });
});

describe("flows make", () => {
  it("writes the full form, which the site's importFlows reads back as the same scenario", async () => {
    const ctx = ctxWith({ "p1.js": SCRIPT });
    const r = await cli(["flows", "make", GLOOM, "--plots", "3", "--every", "4", "--stock", "magic_jellybean=9", "--seed", "77", "--script", "1=p1.js", "--loop", "2=true", "--label", "3=Third"], ctx);
    expect(r.code).toBe(0);
    const file = r.json as Record<string, unknown>;
    expect(file.version).toBe(2);
    const sc = imported(file);
    expect(sc.plots.map((p) => p.id)).toEqual([1, 2, 3]);
    expect(sc.plots[0].script).toEqual({ source: SCRIPT });
    expect(sc.plots[1].flow.loop).toBe(true);
    expect(sc.plots[2].flow.steps[0].label).toBe("Third");
    expect(sc.startingInventory).toEqual({ magic_jellybean: 9 });
    expect(sc.settings.activity).toEqual({ kind: "everyN", n: 4, offset: 0 });
    expect(sc.settings.seed).toBe(77);
    // The whole round trip: exporting the imported scenario again gives the same file.
    expect(exportFlows(sc, { startingInventory: true, playerSettings: true, onlineSchedule: true, actionDefaults: true, advancedSettings: true, seed: true })).toEqual(file);
    expect(ctx.notes.join("\n")).toContain("Import flows");
  });

  it("--flows-only writes plots and scripts only (the site's default export)", async () => {
    const ctx = ctxWith({ "f.json": twoStepFile(), "c.js": "function afterSession() { log(cycle) }" });
    const file = (await cli(["flows", "make", "f.json", "--flows-only", "--controller", "c.js", "--every", "3"], ctx)).json as Record<string, unknown>;
    expect(file.version).toBe(1);
    expect(file.settings).toBeUndefined();
    const sc = imported(file);
    expect(sc.script?.source).toContain("afterSession");
    expect(file).toEqual(exportFlows(sc));
  });

  it("changes an existing flows file: removes a script, keeps the flow editor positions", async () => {
    const file = twoStepFile();
    const steps = ((file.plots as Record<string, unknown>[])[0].flow as { steps: Record<string, unknown>[] }).steps;
    steps[0].ui = { x: 10, y: 20 };
    const out = (await cli(["flows", "make", "f.json", "--script", "1=none"], ctxWith({ "f.json": file }))).json as { plots: { script?: unknown; flow: { steps: { ui?: unknown }[] } }[] };
    expect(out.plots[0].script).toBeUndefined();
    expect(out.plots[0].flow.steps[0].ui).toEqual({ x: 10, y: 20 });
  });

  it("refuses to write a file with errors and lists them", async () => {
    const r = await cli(["flows", "make", GLOOM, "--script", "1=bad.js"], ctxWith({ "bad.js": "function onSession( {" }));
    expect(r.code).toBe(1);
    const err = r.json as { error: string; errors: string[] };
    expect(err.error).toMatch(/^Not written/);
    expect(err.errors[0]).toContain("Plot 1");
    expect((await cli(["flows", "make", GLOOM, "--script", "4=x.js"], ctxWith({ "x.js": "log(1)" }))).code).toBe(2);
    expect((await cli(["flows", "make", GLOOM, "--rules", "ironman"])).code).toBe(2);
  });
});

describe("script check", () => {
  it("a script file: ok, hooks, problems with line, column and the source line (diagnoseScript)", async () => {
    const src = "let n = 0\nfunction onSesion() {\n  n++\n}\n";
    const r = (await cli(["script", "check", "s.js"], ctxWith({ "s.js": src }))).json as { ok: boolean; problems: { line: number; col: number; code: string; message: string }[] };
    const d = diagnoseScript(src, "plot");
    expect(r.ok).toBe(true);
    expect(r.problems).toEqual(d.map((x) => ({ level: x.level, line: x.line, col: x.col, code: "function onSesion() {", message: x.message })));
    const bad = (await cli(["script", "check", "s.js"], ctxWith({ "s.js": "function onSession() {\n  let = 3\n}" }))).json as { ok: boolean; problems: { line: number }[] };
    expect(bad.ok).toBe(false);
    expect(bad.problems[0].line).toBe(diagnoseScript("function onSession() {\n  let = 3\n}", "plot")[0].line);
  });

  it("--as controller warns about plot; debug tools and pause() are notes", async () => {
    const r = (await cli(["script", "check", "c.js", "--as", "controller"], ctxWith({ "c.js": "function afterSession() {\n  if (plot.id) pause('x')\n  debug.give('wheat', 1)\n}\n" }))).json as { ok: boolean; problems: { message: string }[]; notes: string[] };
    expect(r.ok).toBe(true);
    expect(r.problems[0].message).toContain("no `plot`");
    expect(r.notes.join(" ")).toContain("pause() on line 2");
    expect(r.notes.join(" ")).toContain("debug.* on line 3");
  });

  it("a flows file: every script and every script exit condition, by plot and step", async () => {
    const file = twoStepFile({ script: { source: "function onTick() {}" } });
    const steps = ((file.plots as Record<string, unknown>[])[0].flow as { steps: Record<string, unknown>[] }).steps;
    steps[1].exits = [{ when: [{ kind: "group", match: "any", of: [{ kind: "script", expr: "plot.count(\"wheat\") >=" }] }] }];
    const r = (await cli(["script", "check", "f.json"], ctxWith({ "f.json": file }))).json as { ok: boolean; scripts: { script: string }[]; conditions: { where: string; ok: boolean; problem: string }[] };
    expect(r.ok).toBe(false);
    expect(r.scripts.map((s) => s.script)).toEqual(["controller script", "plot 1 script"]);
    expect(r.conditions[0].where).toBe('plot 1, step 2 "Rest", exit 1');
    expect(r.conditions[0].problem).toContain("syntax error");
    expect((await cli(["script", "check", "f.json", "--as", "plot"], ctxWith({ "f.json": file }))).code).toBe(2);
  });
});
