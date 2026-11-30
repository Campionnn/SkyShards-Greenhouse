/**
 * Flows file commands: read one ("flows show"), write one ("flows make") and check its scripts
 * ("script check"). A flows file is what the Simulator's Flows > Export flows writes and
 * Import flows reads (components/simulator/scenarioEdit.ts); everything here goes through the
 * page's own importFlows / exportFlows so the CLI reads a file exactly as the site does.
 */
import { withoutEditorUi } from "../../components/simulator/flowgraph/model";
import { defaultTrigger, exportFlows, FLOWS_FILE_KIND, importFlows, TRIGGER_KINDS } from "../../components/simulator/scenarioEdit";
import {
  DEFAULT_CONFIG,
  DEFAULT_PLAYER_STATS,
  DEFAULT_POLICIES,
  defaultSettings,
  describeConditions,
  diagnoseScript,
  checkScriptExpression,
  HOOK_NAMES,
  mergePolicies,
  type Condition,
  type FlowStep,
  type Scenario,
  type ScenarioIssue,
  type ScenarioPlot,
  type ScriptDef,
  type StepExit,
} from "../../simulator";
import { identifierUses } from "../../simulator/script/check";
import { API, HOOKS } from "../../simulator/script/docs";
import { tokenize } from "../../simulator/script/lexer";
import { arrayMethodImpl, numberMethod, stringMethodImpl } from "../../simulator/script/stdlib";
import { compile } from "../../simulator/script/interpreter";
import { DEBUG_SCRIPT_APIS } from "../../simulator/script/overrides";
import { choiceFlag, CliError, flag, flagList, flagOn, isRecord, itemId, kindId, mutationId, prettyJson, readInput, usage, type Command, type Ctx } from "../core";
import { describeLayout, layoutCounts, layoutFromJson, picture, type LayoutJson } from "../layout";
import { engine, fullFlowsFile, scenarioFromArgs, warningsOf } from "../scenario";

// ---- reading a file --------------------------------------------------------------------------

/** The raw flows-file object from a path ("-" = stdin); a leaderboard detail's "payload" is unwrapped. */
function rawFlows(ctx: Ctx, path: string): Record<string, unknown> {
  const text = readInput(ctx, path, "flows file").trim();
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (e) {
    throw new CliError(`The flows file ${path} is not valid JSON.`, { hint: e instanceof Error ? e.message : undefined });
  }
  if (isRecord(raw) && isRecord(raw.payload) && Array.isArray(raw.payload.plots)) raw = raw.payload;
  if (!isRecord(raw) || !Array.isArray(raw.plots)) throw new CliError(`${path} is not a flows file: it has no "plots" list.`, { hint: `"docs flows" describes the format; "flows make <layout>" writes one from a layout.` });
  return raw;
}

/** The scenario the site would import from the file (into the site's default settings). */
function imported(raw: Record<string, unknown>, path: string): Scenario {
  try {
    return withoutEditorUi(importFlows({ plots: [], startingInventory: {}, settings: defaultSettings() }, JSON.stringify(raw)));
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    const exitsHint = /needs an id, a layout and an exits list/.test(message) ? `Every step needs all three, and a step that never leaves still needs "exits": []. ` : "";
    throw new CliError(`The site would refuse ${path}: ${message}`, { hint: `${exitsHint}"docs flows" describes the file format.` });
  }
}

const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 3)}...` : s);

/** "step 3 "Grow"" (label shortened). */
function stepTitle(steps: readonly FlowStep[], i: number): string {
  const label = steps[i].label?.trim();
  return label && label.toLowerCase() !== `step ${i + 1}` ? `step ${i + 1} "${clip(label, 40)}"` : `step ${i + 1}`;
}

function stepNamer(steps: readonly FlowStep[]): (id: string) => string {
  return (id) => {
    const i = steps.findIndex((s) => s.id === id);
    return i < 0 ? `missing step "${id}"` : stepTitle(steps, i);
  };
}

const countConditions = (list: readonly Condition[]): number => list.reduce((n, c) => n + (c.kind === "group" ? countConditions(c.of) : 1), 0);

/**
 * Many inventory conditions with one amount ("inventory ashwreath >= 1 and inventory choconut >= 1
 * and ..." 38 times) read as one phrase; null for anything else.
 */
function uniformList(list: readonly Condition[], match: StepExit["match"]): string | null {
  if (list.length < 5) return null;
  const groups = new Map<string, string[]>();
  for (const c of list) {
    if (c.kind !== "inventoryAtLeast" && c.kind !== "inventoryBelow" && c.kind !== "collectedAtLeast") return null;
    const verb = c.kind === "inventoryAtLeast" ? `inventory >= ${c.qty}` : c.kind === "inventoryBelow" ? `inventory < ${c.qty}` : `collected >= ${c.qty} in total`;
    groups.set(verb, [...(groups.get(verb) ?? []), c.item]);
  }
  const each = match === "any" ? "any" : "each";
  const parts = [...groups].map(([verb, items]) => `${verb} of ${items.length === 1 ? items[0] : `${each} of ${items.length} items (${items.slice(0, 4).join(", ")}${items.length > 4 ? ", ..." : ""})`}`);
  return `${parts.join(match === "any" ? " or " : " and ")} [${list.length} conditions; --step shows them all]`;
}

/** One exit in words: "when ... -> step 2 "Rest"". */
function exitText(plot: ScenarioPlot, index: number, exit: StepExit, max = 220): string {
  const steps = plot.flow.steps;
  const name = stepNamer(steps);
  const isLast = index === steps.length - 1;
  const target =
    exit.to !== undefined ? name(exit.to) : !isLast ? `${stepTitle(steps, index + 1)} (the following step)` : plot.flow.loop ? `${stepTitle(steps, 0)} (loops back)` : "nowhere: the flow is finished and stays on this step";
  const n = countConditions(exit.when);
  let cond = exit.when.length ? (max < 100000 ? uniformList(exit.when, exit.match) : null) ?? describeConditions(exit.when, exit.match, name) : "(no conditions: never taken)";
  if (cond.length > max) cond = `${cond.slice(0, max - 3)}... (${n} conditions in all)`;
  return `${exit.checkOnEntry ? "[checked on arrival] " : ""}when ${cond} -> ${target}`;
}

function layoutOf(step: FlowStep): LayoutJson | null {
  try {
    return layoutFromJson(step.layout);
  } catch {
    return null;
  }
}

/** "targets: chorus_fruit x16; inputs: 40 (wheat x20, ...)" */
function layoutSummary(layout: LayoutJson | null): string {
  if (!layout) return "unreadable layout";
  const { inputs, targets } = layoutCounts(layout);
  const list = (rec: Record<string, number>, cap: number) => {
    const e = Object.entries(rec).sort((a, b) => b[1] - a[1]);
    return e.slice(0, cap).map(([k, v]) => `${k} x${v}`).join(", ") + (e.length > cap ? `, +${e.length - cap} more kinds` : "");
  };
  const nT = Object.values(targets).reduce((a, b) => a + b, 0);
  const nI = Object.values(inputs).reduce((a, b) => a + b, 0);
  return `${nT ? `${nT} targets (${list(targets, 3)})` : "no targets"}; ${nI ? `${nI} plants (${list(inputs, 4)})` : "no plants"}`;
}

/** Hooks a script defines, or null when it does not parse. */
function hooksOf(source: string): string[] | null {
  try {
    return compile(source).topFunctions.filter((n) => HOOK_NAMES.includes(n));
  } catch {
    return null;
  }
}

function scriptBrief(def: ScriptDef | undefined, which: string): Record<string, unknown> | undefined {
  if (!def?.source.trim()) return undefined;
  const hooks = hooksOf(def.source);
  return {
    lines: def.source.replace(/\n$/, "").split("\n").length,
    source: `not shown here; "flows show FILE --script ${which}" prints it`,
    ...(hooks ? { hooks: hooks.length ? hooks : "none (only top-level code, which runs once at the start)" } : { problem: 'it has a syntax error: run "script check"' }),
    ...(def.enabled === false ? { enabled: false } : {}),
  };
}

const nonDefault = (value: Record<string, unknown>, defaults: Record<string, unknown>): Record<string, unknown> =>
  Object.fromEntries(Object.entries(value).filter(([k, v]) => JSON.stringify(v) !== JSON.stringify(defaults[k])));

/** The optional sections a raw file carries, briefly, and whether the site imports them. */
function optionalSections(raw: Record<string, unknown>): Record<string, unknown> | undefined {
  const out: Record<string, unknown> = {};
  const inv = raw.startingInventory;
  if (isRecord(inv)) {
    const e = Object.entries(inv).filter(([, n]) => typeof n === "number" && n > 0).sort((a, b) => (b[1] as number) - (a[1] as number));
    out.startingInventory = e.length ? { items: e.length, ...Object.fromEntries(e.slice(0, 8)), ...(e.length > 8 ? { more: `${e.length - 8} more items` } : {}) } : "empty";
  }
  const s = isRecord(raw.settings) ? raw.settings : null;
  if (s) {
    if (isRecord(s.playerStats)) {
      const { startTimeOfDay, ...stats } = s.playerStats;
      const diff = nonDefault(stats, DEFAULT_PLAYER_STATS as unknown as Record<string, unknown>);
      if (Object.keys(stats).length) out.playerStats = Object.keys(diff).length ? { differFromMax: diff } : "the maximums (the site's defaults)";
      if (startTimeOfDay !== undefined) out.startTimeOfDay = startTimeOfDay;
    }
    if (isRecord(s.activity)) {
      const a = s.activity;
      out.onlineSchedule = a.kind === "everyN" ? (a.n === 1 ? "every cycle" : `every ${String(a.n)} cycles${a.offset ? ` (offset ${String(a.offset)})` : ""}`) : a.kind === "windows" && Array.isArray(a.windows) ? `hours ${a.windows.map((w) => (isRecord(w) ? `${String(w.from)}-${String(w.to)}` : "?")).join(", ")}` : a;
    }
    if (s.playerActions === false) out.playerActions = "off (the player never comes online)";
    if (isRecord(s.policies)) {
      const { gateInteractions, ...rest } = s.policies;
      const diff = nonDefault(rest, DEFAULT_POLICIES as unknown as Record<string, unknown>);
      if (isRecord(gateInteractions)) for (const [g, v] of Object.entries(nonDefault(gateInteractions, DEFAULT_POLICIES.gateInteractions))) diff[`gate.${g}`] = v;
      out.defaultActions = Object.keys(diff).length ? diff : "the site's defaults";
    }
    if (isRecord(s.config)) {
      const diff = nonDefault(s.config, DEFAULT_CONFIG as unknown as Record<string, unknown>);
      out.advancedSettings = Object.keys(diff).length ? diff : "the site's defaults";
    }
    if (s.seed !== undefined) out.seed = s.seed;
  }
  if (!Object.keys(out).length) return undefined;
  const tagged = raw.kind === FLOWS_FILE_KIND && raw.version === 2;
  return {
    ...out,
    importedBySite: tagged
      ? "yes: the file is tagged version 2, so importing it replaces these settings"
      : `NO: the site imports these sections only from a file with "kind": "${FLOWS_FILE_KIND}" and "version": 2 (this one has ${raw.kind === FLOWS_FILE_KIND ? `version ${JSON.stringify(raw.version)}` : 'no "kind"'}), so they will be ignored. "flows make FILE" rewrites it as version 2.`,
  };
}

/** Find a step by id, label or 1-based number. */
function findStep(plot: ScenarioPlot, which: string): number {
  const steps = plot.flow.steps;
  let i = steps.findIndex((s) => s.id === which);
  if (i < 0) i = steps.findIndex((s) => s.label?.trim().toLowerCase() === which.trim().toLowerCase());
  if (i < 0 && /^\d+$/.test(which) && Number(which) >= 1 && Number(which) <= steps.length) i = Number(which) - 1;
  if (i < 0) throw usage(`Plot ${plot.id} has no step "${which}".`, `Give a step id, label or number from 1 to ${steps.length}. Its steps: ${steps.slice(0, 12).map((s, k) => `${k + 1} ${s.id}`).join(", ")}${steps.length > 12 ? ", ..." : ""}.`);
  return i;
}

function findPlot(sc: Scenario, which: string, option: string): ScenarioPlot {
  const p = sc.plots.find((x) => String(x.id) === which.trim());
  if (!p) throw usage(`--${option}: the file has no plot "${which}".`, `Its plots: ${sc.plots.map((x) => x.id).join(", ")}.`);
  return p;
}

function stepFull(plot: ScenarioPlot, i: number): Record<string, unknown> {
  const step = plot.flow.steps[i];
  const layout = layoutOf(step);
  return {
    plot: plot.id,
    step: i + 1,
    id: step.id,
    ...(step.label ? { label: step.label } : {}),
    ...(i === plot.flow.startIndex ? { start: true } : {}),
    layout: layout ? describeLayout(layout) : "unreadable layout",
    exits: step.exits.length ? step.exits.map((e) => exitText(plot, i, e, 100000)) : ["none: the plot stays on this step"],
    exitsJson: step.exits,
    ...(step.policies ? { policies: step.policies } : {}),
    ...(step.fullClear ? { fullClear: "every plant is broken on entry" } : {}),
    ...(step.watch ? { watch: step.watch.length ? step.watch : "no targets counted for uptime" } : {}),
  };
}

const MAX_STEPS_SHOWN = 40;

const show: Command = {
  name: "flows show",
  summary: "Describe a flows file: each plot's steps, layouts, exits in words, scripts, and which settings the site would import.",
  usage: ["flows show <flows>", "flows show <flows> --layouts", "flows show <flows> --step 1:grow", "flows show <flows> --script 1 > plot1.js"],
  options: [
    { flag: "--layouts", help: "Also print each step's layout picture (the code is always shown: the same code means the same layout)." },
    { flag: "--step PLOT:STEP", help: "Print one step in full (picture, code, links, exits in words and as JSON, policies). STEP is a step id, label or number from 1." },
    { flag: "--script PLOT|controller", help: "Print that script's source as plain text (redirect it to a file to edit it; \"flows make --script\" puts it back)." },
  ],
  notes: [
    "Reads the file as the site's Import flows would, without applying any option. Exits are listed in the order they are checked; the first that holds wins. \"[checked on arrival]\" marks exits that can skip a step before its layout is built.",
    "\"problems\" are what the Simulator would report (errors stop a run). \"optionalSections\" says whether importing the file would also change the player's settings.",
  ],
  run(ctx, args) {
    if (args._.length !== 1) throw usage(`"flows show" takes one flows file.`, `Give a file path, or "-" for stdin.`);
    const path = args._[0];
    const raw = rawFlows(ctx, path);
    const sc = imported(raw, path);

    const scriptArg = flag(args, "script");
    if (scriptArg !== undefined) {
      const def = scriptArg.toLowerCase() === "controller" ? sc.script : findPlot(sc, scriptArg, "script").script;
      if (!def?.source.trim()) throw new CliError(`${scriptArg.toLowerCase() === "controller" ? "The file has no controller script" : `Plot ${scriptArg} has no script`}.`);
      return def.source.replace(/\n$/, "");
    }
    const stepArg = flag(args, "step");
    if (stepArg !== undefined) {
      const m = /^\s*(\d)\s*[:/]\s*(.+)$/.exec(stepArg);
      if (!m) throw usage(`--step must be PLOT:STEP, e.g. --step 1:2 or --step 1:grow.`);
      const plot = findPlot(sc, m[1], "step");
      return stepFull(plot, findStep(plot, m[2]));
    }

    const withLayouts = flagOn(args, "layouts");
    const seen = new Map<string, number>();
    const plots = sc.plots.map((plot) => {
      const steps = plot.flow.steps;
      // A plot identical to an earlier one (the same flow, policies and script) is named, not repeated.
      const key = JSON.stringify({ flow: plot.flow, policies: plot.policies, script: plot.script });
      const twin = seen.get(key);
      if (twin !== undefined) return { plot: plot.id, sameAs: `plot ${twin}: the same flow, policies and script` };
      seen.set(key, plot.id);
      // An exit (same conditions, same target) found on 3 or more steps is listed once.
      const exitKey = (e: StepExit) => JSON.stringify(e);
      const uses = new Map<string, number>();
      for (const s of steps) for (const e of new Set(s.exits.map(exitKey))) uses.set(e, (uses.get(e) ?? 0) + 1);
      const shared = [...uses].filter(([, n]) => n >= 3 && steps.length >= 4).map(([k]) => k);
      const sharedText = new Map<string, string>();
      shared.forEach((k, j) => sharedText.set(k, `shared exit ${String.fromCharCode(65 + j)}`));
      const sharedExits = shared.map((k, j) => {
        const owner = steps.findIndex((s) => s.exits.some((e) => exitKey(e) === k));
        return `${String.fromCharCode(65 + j)} (on ${uses.get(k)} steps): ${exitText(plot, owner, JSON.parse(k) as StepExit)}`;
      });
      const shown = steps.slice(0, MAX_STEPS_SHOWN).map((step, i) => {
        const layout = layoutOf(step);
        const out: Record<string, unknown> = {
          step: `${i + 1}${i === plot.flow.startIndex ? " (start)" : ""}`,
          id: step.id,
          ...(step.label ? { label: clip(step.label, 80) } : {}),
          layout: layoutSummary(layout),
          exits: step.exits.length ? step.exits.map((e) => sharedText.get(exitKey(e)) ?? exitText(plot, i, e)) : ["none: the plot stays on this step"],
        };
        if (step.policies && Object.keys(step.policies).length) out.policies = step.policies;
        if (step.fullClear) out.fullClear = true;
        if (step.watch) out.watch = step.watch.length ? step.watch : "none";
        if (layout) {
          // The code is the layout's identity: two steps (or two files) with the same code have the same layout.
          const d = describeLayout(layout);
          if (d.code) out.code = d.code;
          if (withLayouts) out.picture = picture(layout).text.split("\n");
        }
        // A long flow reads as one line per step (--step PLOT:N has the rest).
        if (steps.length > 12 && !withLayouts) {
          const extras = [out.policies ? `policies ${JSON.stringify(out.policies)}` : "", step.fullClear ? "fullClear" : "", step.watch ? `watch ${step.watch.length ? step.watch.join(" ") : "none"}` : ""].filter(Boolean);
          return `${out.step} ${step.id}${step.label ? ` "${clip(step.label, 50)}"` : ""}: ${out.layout}. Exits: ${(out.exits as string[]).join("; ")}${extras.length ? `. ${extras.join(", ")}` : ""}`;
        }
        return out;
      });
      return {
        plot: plot.id,
        flow: `${steps.length} step${steps.length === 1 ? "" : "s"}, ${plot.flow.loop ? "loops (after the last step comes the first)" : "does not loop (stops on the last step)"}, starts on ${stepTitle(steps, plot.flow.startIndex)}`,
        ...(plot.policies && Object.keys(plot.policies).length ? { policies: plot.policies } : {}),
        ...(scriptBrief(plot.script, String(plot.id)) ? { script: scriptBrief(plot.script, String(plot.id)) } : {}),
        ...(sharedExits.length ? { sharedExits } : {}),
        steps: shown,
        ...(steps.length > MAX_STEPS_SHOWN ? { stepsLeftOut: `${steps.length - MAX_STEPS_SHOWN} more steps; use --step ${plot.id}:N` } : {}),
      };
    });

    let issues: ScenarioIssue[] = [];
    try {
      issues = engine.validate(sc);
    } catch (e) {
      issues = [{ level: "error", path: "Scenario", message: e instanceof Error ? e.message : String(e) }];
    }
    const errors = issues.filter((i) => i.level === "error").map((i) => `${i.path}: ${i.message}`);
    const warnings = warningsOf(sc, issues);
    const cap = (l: string[]) => (l.length > 10 ? [...l.slice(0, 10), `... and ${l.length - 10} more`] : l);
    const controller = raw.kind === FLOWS_FILE_KIND ? scriptBrief(sc.script, "controller") : undefined;
    const ignoredController = raw.kind !== FLOWS_FILE_KIND && isRecord(raw.script) ? `The file has a controller script but no "kind": "${FLOWS_FILE_KIND}", so the site ignores it.` : undefined;
    const sections = optionalSections(raw);
    return {
      file: `${raw.kind === FLOWS_FILE_KIND ? `flows file version ${String(raw.version)}` : 'untagged (no "kind"): the site reads its plots only'}, ${sc.plots.length} plot${sc.plots.length === 1 ? "" : "s"}`,
      ...(errors.length ? { problems: { errors: cap(errors), ...(warnings.length ? { warnings: cap(warnings) } : {}) } } : warnings.length ? { warnings: cap(warnings) } : {}),
      plots,
      ...(controller ? { controllerScript: controller } : {}),
      ...(ignoredController ? { controllerScript: ignoredController } : {}),
      ...(sections ? { optionalSections: sections } : {}),
    };
  },
};

// ---- flows make ------------------------------------------------------------------------------

/** "1=FILE" / "1:2=TEXT": the first "=" splits (values may contain "=" or ","). */
function plotValue(raw: string, option: string, example: string): [string, string] {
  const eq = raw.indexOf("=");
  if (eq <= 0) throw usage(`--${option}: "${raw}" must look like ${example}.`);
  return [raw.slice(0, eq).trim(), raw.slice(eq + 1)];
}

/** Script source from a file, with Windows line endings made plain and a missing final newline added. */
function readScriptFile(ctx: Ctx, path: string): string {
  const source = readInput(ctx, path, "script file").replace(/\r\n?/g, "\n");
  if (!source.trim()) throw new CliError(`The script file ${path} is empty.`, { hint: `Use "none" to remove a script.` });
  return source.endsWith("\n") ? source : `${source}\n`;
}

/** The flow editor positions of the input file's steps (dropped by the scenario import), to put back. */
function editorUi(ctx: Ctx, positional: string | undefined): Map<string, unknown> {
  const out = new Map<string, unknown>();
  if (positional === undefined || positional === "-" || !ctx.exists(ctx.resolve(positional))) return out;
  try {
    const raw = JSON.parse(readInput(ctx, positional).trim()) as unknown;
    const file = isRecord(raw) && isRecord(raw.payload) ? raw.payload : raw;
    if (!isRecord(file) || !Array.isArray(file.plots)) return out;
    for (const p of file.plots) {
      if (!isRecord(p) || !isRecord(p.flow) || !Array.isArray(p.flow.steps)) continue;
      for (const s of p.flow.steps) if (isRecord(s) && typeof s.id === "string" && isRecord(s.ui)) out.set(`${String(p.id)}/${s.id}`, s.ui);
    }
  } catch {
    // not JSON: a layout code file
  }
  return out;
}

const make: Command = {
  name: "flows make",
  summary: "Write a flows file the player can import on the site: from layouts or an existing flows file, with scripts, loops, labels and settings.",
  usage: [
    "flows make <layout> --plots 3 --every 4 --stock 500 --script 1=plot1.js --out my.flows.json",
    "flows make --layout <A> --layout <A> --layout <B> --out mixed.flows.json      (a different layout per plot)",
    "flows make <flows> --script all=none --out noscript.flows.json",
    "flows make <3-plot flows> --keep-plots 1,2 --out two-plots.flows.json",
    "flows make <flows> --drop-exit 3:dusk:1 --add-exit \"3:dusk=inventoryBelow,shadevine,15,to=shade\" --out fixed.flows.json",
    "flows make <flows> --script 2=better.js --controller none --out my.flows.json",
    "flows make <flows> --flows-only --out share.flows.json",
  ],
  groups: ["scenario"],
  options: [
    { flag: "--script PLOT=FILE ...", help: "Set that plot's script from a file of script source; PLOT=none removes it. PLOT may be all (every plot): --script all=none takes every plot script out, the first step when a script is suspected. Repeatable; one plot's own --script wins over all." },
    { flag: "--controller FILE|none", help: "Set the controller script (sees every plot) from a file, or remove it." },
    { flag: "--loop PLOT=true|false ...", help: "Make that plot's flow loop (after the last step comes the first) or not. Repeatable." },
    { flag: "--label PLOT=TEXT ...", help: "Rename a step: PLOT=TEXT renames the plot's first step, PLOT:STEP=TEXT a given step (id, label or number). Repeatable." },
    { flag: "--keep-plots LIST", help: "Keep only these plots of the file, renumbered from 1 in the order given, e.g. --keep-plots 1,2 for a player with two plots. Ranked flows are written for three plots; which to drop is worth a \"compare\"." },
    { flag: "--drop-exit PLOT:STEP:N ...", help: "Remove exit number N (from 1, as \"flows show\" lists them) of that step, or every exit with N = all. Applied before --add-exit, so the two together replace an exit. Repeatable." },
    { flag: "--add-exit PLOT:STEP=CONDITION ...", help: "Add an exit to a step. CONDITION is a kind and its values, comma-separated: cycles,150 | inventoryBelow,shadevine,15 | inventoryAtLeast,dustgrain,40 | fullyGrown,blastberry,16 | mutationHarvested,chorus_fruit,9 | layoutShort (\"docs exits\" lists every kind and its fields, in this order). Join conditions that must all hold with +. Add ,to=STEP to say where it goes (a step id, label or number; default the following step) and ,onEntry to also check it on arrival. Quote the whole value. Repeatable; exits are checked in order, so a new one comes after the step's existing exits." },
    { flag: "--step-policy WHERE:KEY=VALUE ...", help: "Set a player-action policy on one step, e.g. --step-policy 1:grow:spawnedHarvest=never (the step leaves its spawns standing). WHERE is PLOT:STEP (id, label or number), or all:STEP for that step number on every plot. \"docs policies\" lists the keys and values. Repeatable." },
    { flag: "--safety-exit WHERE=CYCLES ...", help: "Add a \"leave after CYCLES cycles in this step\" exit as a safety net, so a step whose own exit can no longer hold is left anyway. WHERE is PLOT:STEP (id, label or number), PLOT (every step of that plot) or all. It goes to the following step (the first, after the last step of a looping flow) and is added after the step's own exits; a step that already leaves on cycles within that time is left alone. Repeatable; a later, narrower WHERE wins, e.g. --safety-exit all=150 --safety-exit 1:1=30." },
    { flag: "--flows-only", help: "Write only the plots and scripts (the site's default export): importing it keeps the player's own settings and inventory. Default actions that differ from the site's (--policy, or the input file's) are kept as each plot's own policies, so the flow behaves the same. Default: also carry every setting and the starting inventory, so importing it reproduces this run." },
    { flag: "--print", help: "With --out: also print the whole flows file. Default with --out: a short receipt." },
  ],
  notes: [
    "Without --out the result printed IS the flows file; with --out FILE the file is written and a short receipt is printed (--print prints the file as well). The player imports it on the site with Simulator > Flows > Import flows (drop the file or paste its text). Importing replaces their plots; the full form also replaces their settings and starting inventory.",
    "The file is checked like the site checks a scenario before writing; a file with errors is refused with the list. Scenario options (--every, --stats, --stock, --policy, --config, --seed...) go into the full form. --profile is not part of a flows file (the site keeps it per browser), and --rules cannot be written (use \"leaderboard test\").",
  ],
  run(ctx, args) {
    if (args._.length > 1) throw usage(`"flows make" takes one flows file or one layout (or --layout per plot).`);
    if (flag(args, "rules") !== undefined) throw usage("--rules cannot be written into a flows file: the leaderboard sets those itself.", `To test a flow under the leaderboard's rules, use "leaderboard test".`);
    const positional = args._[0];
    const setup = scenarioFromArgs(ctx, args, positional, { allowErrors: true });
    let sc: Scenario = structuredClone(setup.scenario);
    const changed: string[] = [];
    if (/put together/.test(setup.source)) changed.push(`${setup.source}: each plot keeps its steps, exits, policies and script ("flows diff" against the source confirms it)`);

    // --keep-plots: before anything that names a plot, so the other options use the new numbers.
    const keep = flag(args, "keep-plots");
    if (keep !== undefined) {
      const ids = keep.split(",").map((s) => Number(s.trim()));
      if (!ids.length || ids.some((n) => !Number.isInteger(n)) || new Set(ids).size !== ids.length) throw usage(`--keep-plots needs plot numbers without repeats, e.g. 1,2 (got "${keep}").`);
      const kept = ids.map((id) => {
        const plot = sc.plots.find((p) => p.id === id);
        if (!plot) throw usage(`--keep-plots ${keep}: the file has no plot ${id} (it has ${sc.plots.map((p) => p.id).join(", ")}).`);
        return plot;
      });
      sc = { ...sc, plots: kept.map((p, i) => ({ ...structuredClone(p), id: i + 1 })) };
      changed.push(`kept plot${ids.length === 1 ? "" : "s"} ${ids.join(", ")}${ids.some((id, i) => id !== i + 1) ? ` as plot${ids.length === 1 ? "" : "s"} ${ids.map((_, i) => i + 1).join(", ")}` : ""}, dropped the rest (a controller script or an exit that names a dropped plot is not rewritten: "check" the result)`);
    }

    // "all" first, so a later --script 2=other.js for one plot wins.
    const scriptArgs = [...flagList(args, "script")].sort((a, b) => Number(!/^all\s*=/i.test(a)) - Number(!/^all\s*=/i.test(b)));
    for (const raw of scriptArgs) {
      const [p, file] = plotValue(raw, "script", "1=plot1.js, 1=none or all=none");
      const plots = p.toLowerCase() === "all" ? sc.plots : [findPlot(sc, p, "script")];
      const none = file.trim().toLowerCase() === "none";
      let source = "";
      if (!none) {
        source = readScriptFile(ctx, file.trim());
        if (source.trim().startsWith("{") && /"plots"\s*:/.test(source)) throw usage(`--script ${raw}: ${file} is a flows file, not a script.`, `Give a file of script source ("flows show FILE --script 1" prints one).`);
      }
      for (const plot of plots) {
        if (none) {
          if (!plot.script) continue;
          delete plot.script;
          changed.push(`removed plot ${plot.id}'s script`);
        } else {
          plot.script = { source };
          changed.push(`plot ${plot.id} script from ${file.trim()}`);
        }
      }
    }
    const controller = flag(args, "controller");
    if (controller !== undefined) {
      if (controller.trim().toLowerCase() === "none") {
        delete sc.script;
        changed.push("removed the controller script");
      } else {
        sc.script = { source: readScriptFile(ctx, controller) };
        changed.push(`controller script from ${controller}`);
      }
    }
    for (const raw of flagList(args, "loop")) {
      const [p, v] = plotValue(raw, "loop", "1=true");
      const plot = findPlot(sc, p, "loop");
      if (v !== "true" && v !== "false") throw usage(`--loop ${raw}: the value must be true or false.`);
      plot.flow.loop = v === "true";
      changed.push(`plot ${plot.id} ${plot.flow.loop ? "loops" : "does not loop"}`);
    }
    for (const raw of flagList(args, "label")) {
      const [where, text] = plotValue(raw, "label", "1=Grow Chorus or 1:2=Rest");
      const [p, s] = where.split(":");
      const plot = findPlot(sc, p, "label");
      const i = s === undefined ? 0 : findStep(plot, s);
      if (!text.trim()) throw usage(`--label ${raw}: the label is empty.`);
      plot.flow.steps[i].label = text.trim();
    }

    // --step-policy PLOT:STEP:KEY=VALUE.
    for (const raw of flagList(args, "step-policy")) {
      const m = /^\s*([^:=]+):([^=]+):([A-Za-z.]+)=(.+)$/.exec(raw);
      if (!m) throw usage(`--step-policy: "${raw}" must look like 1:grow:spawnedHarvest=never or all:1:spawnedHarvest=never.`);
      const [, plotArg, stepArg, key, value] = m;
      const scalar = Object.keys(DEFAULT_POLICIES).filter((k) => k !== "gateInteractions");
      const gates = Object.keys(DEFAULT_POLICIES.gateInteractions);
      const isGate = /^gate\./i.test(key);
      const name = isGate ? key.slice(5) : key;
      if (!(isGate ? gates : scalar).includes(name)) throw usage(`--step-policy: unknown policy "${key}".`, `Policies: ${scalar.join(", ")}; gate switches as gate.NAME (${gates.join(", ")}). "docs policies" explains them.`);
      const parsed: unknown = value === "true" ? true : value === "false" ? false : value;
      const plotsFor = plotArg.trim().toLowerCase() === "all" ? sc.plots : [findPlot(sc, plotArg, "step-policy")];
      for (const plot of plotsFor) {
        const i = /^\d+$/.test(stepArg.trim()) && plotArg.trim().toLowerCase() === "all" ? Number(stepArg) - 1 : findStep(plot, stepArg);
        const step = plot.flow.steps[i];
        if (!step) throw usage(`--step-policy ${raw}: plot ${plot.id} has no step ${stepArg}.`);
        const own = { ...((step.policies ?? {}) as Record<string, unknown>) };
        if (isGate) own.gateInteractions = { ...((own.gateInteractions as Record<string, unknown> | undefined) ?? {}), [name]: parsed };
        else own[name] = parsed;
        step.policies = own as FlowStep["policies"];
      }
      changed.push(`${key}=${value} on step ${stepArg} of ${plotArg.trim().toLowerCase() === "all" ? "every plot" : `plot ${plotArg.trim()}`}`);
    }

    // --drop-exit PLOT:STEP:N|all, highest numbers first so the numbers given stay those "flows show" printed.
    const drops = flagList(args, "drop-exit").map((raw) => {
      const m = /^\s*([^:]+):(.+):\s*(all|\d+)\s*$/i.exec(raw);
      if (!m) throw usage(`--drop-exit: "${raw}" must look like 3:dusk:1 or 3:2:all.`);
      const plot = findPlot(sc, m[1], "drop-exit");
      return { raw, plot, step: findStep(plot, m[2].trim()), n: m[3].toLowerCase() === "all" ? null : Number(m[3]) };
    });
    for (const d of drops.sort((a, b) => (b.n ?? Infinity) - (a.n ?? Infinity))) {
      const step = d.plot.flow.steps[d.step];
      if (d.n === null) {
        changed.push(`removed all ${step.exits.length} exits of step ${step.id} on plot ${d.plot.id}`);
        step.exits = [];
      } else {
        if (d.n < 1 || d.n > step.exits.length) throw usage(`--drop-exit ${d.raw}: step ${step.id} has ${step.exits.length} exit${step.exits.length === 1 ? "" : "s"}.`, `"flows show FILE --step ${d.plot.id}:${d.step + 1}" lists them.`);
        step.exits.splice(d.n - 1, 1);
        changed.push(`removed exit ${d.n} of step ${step.id} on plot ${d.plot.id}`);
      }
    }
    // --add-exit PLOT:STEP=kind,value,...[+kind,...][,to=STEP][,onEntry]
    for (const raw of flagList(args, "add-exit")) {
      const eq = raw.indexOf("=");
      const where = /^\s*([^:]+):(.+)$/.exec(eq > 0 ? raw.slice(0, eq) : "");
      if (!where) throw usage(`--add-exit: "${raw}" must look like 3:dusk=inventoryBelow,shadevine,15,to=shade.`);
      const plot = findPlot(sc, where[1], "add-exit");
      const stepIndex = findStep(plot, where[2].trim());
      const step = plot.flow.steps[stepIndex];
      let to: string | undefined;
      let onEntry = false;
      const when: Condition[] = [];
      for (const part of raw.slice(eq + 1).split("+")) {
        const bits = part.split(",").map((s) => s.trim()).filter(Boolean);
        const args2: string[] = [];
        for (const b of bits) {
          if (/^to=/i.test(b)) to = plot.flow.steps[findStep(plot, b.slice(3).trim())].id;
          else if (/^onEntry$/i.test(b)) onEntry = true;
          else args2.push(b);
        }
        if (!args2.length) continue;
        const kind = TRIGGER_KINDS.find((k) => k.value.toLowerCase() === args2[0].toLowerCase())?.value;
        if (!kind) throw usage(`--add-exit ${raw}: unknown condition "${args2[0]}".`, `Kinds: ${TRIGGER_KINDS.map((k) => k.value).join(", ")}. "docs exits" explains each.`);
        const example = defaultTrigger(kind) as unknown as Record<string, unknown>;
        const fields = [...Object.keys(example).filter((k) => k !== "kind"), ...(kind === "fullyGrown" ? ["count"] : kind === "stepVisits" ? ["sinceStep"] : [])];
        const required = Object.keys(example).length - 1;
        const values = kind === "script" ? [args2.slice(1).join(",")] : args2.slice(1);
        if (values.length < required || values.length > fields.length) {
          throw usage(`--add-exit ${raw}: "${kind}" takes ${fields.length ? fields.join(", ") : "no values"}${fields.length > required ? ` (the last is optional)` : ""}.`, `For example: ${[kind, ...Object.values(example).slice(1).map(String)].join(",")}`);
        }
        const cond: Record<string, unknown> = { kind };
        values.forEach((v, i) => {
          const key = fields[i];
          if (["n", "qty", "count", "stage", "withinCycles"].includes(key)) {
            const num = Number(v);
            if (!Number.isFinite(num) || num < 0) throw usage(`--add-exit ${raw}: ${key} must be a number of 0 or more (got "${v}").`);
            cond[key] = num;
          } else if (key === "item") cond[key] = itemId(v);
          else if (key === "mutationId") cond[key] = mutationId(v);
          else if (key === "kindId") cond[key] = kindId(v);
          else if (key === "sinceStep") cond[key] = plot.flow.steps[findStep(plot, v)].id;
          else cond[key] = v;
        });
        when.push(cond as unknown as Condition);
      }
      if (!when.length) throw usage(`--add-exit ${raw}: give at least one condition, e.g. cycles,150.`);
      const next = plot.flow.steps[stepIndex + 1] ?? (plot.flow.loop ? plot.flow.steps[0] : undefined);
      if (to === undefined && !next) throw usage(`--add-exit ${raw}: step ${step.id} is the last step of a flow that does not loop, so say where the exit goes with ,to=STEP.`);
      step.exits.push({ when, ...(to !== undefined ? { to } : {}), ...(onEntry ? { checkOnEntry: true } : {}) });
      changed.push(`added an exit to step ${step.id} on plot ${plot.id}: ${exitText(plot, stepIndex, step.exits[step.exits.length - 1])}`);
    }

    // --safety-exit: a cycles exit after each named step's own exits. Narrower targets are applied last.
    const safety = new Map<string, number>(); // "plotId/stepIndex" -> cycles
    const rank = (where: string) => (where.toLowerCase() === "all" ? 0 : where.includes(":") ? 2 : 1);
    for (const raw of [...flagList(args, "safety-exit")].sort((a, b) => rank(a.split("=")[0]) - rank(b.split("=")[0]))) {
      const [where, value] = plotValue(raw, "safety-exit", "all=150, 1=150 or 1:2=150");
      const n = Number(value);
      if (!Number.isInteger(n) || n < 1) throw usage(`--safety-exit ${raw}: the number of cycles must be a whole number of 1 or more.`);
      const targets: [ScenarioPlot, number][] = [];
      if (where.toLowerCase() === "all") for (const p of sc.plots) p.flow.steps.forEach((_, i) => targets.push([p, i]));
      else {
        const [p, s] = where.split(":");
        const plot = findPlot(sc, p, "safety-exit");
        if (s === undefined) plot.flow.steps.forEach((_, i) => targets.push([plot, i]));
        else targets.push([plot, findStep(plot, s)]);
      }
      for (const [plot, i] of targets) safety.set(`${plot.id}/${i}`, n);
    }
    let added = 0;
    for (const plot of sc.plots) {
      plot.flow.steps.forEach((step, i) => {
        const n = safety.get(`${plot.id}/${i}`);
        if (n === undefined) return;
        const next = plot.flow.steps[i + 1] ?? (plot.flow.loop ? plot.flow.steps[0] : undefined);
        // Nowhere to go (the last step of a flow that does not loop, or a one-step flow), or it already leaves on cycles in time.
        if (!next || next === step) return;
        const already = step.exits.some((e) => e.when.length === 1 && e.when[0].kind === "cycles" && e.when[0].n <= n);
        if (already) return;
        step.exits.push({ when: [{ kind: "cycles", n }], to: next.id });
        added++;
      });
    }
    if (safety.size) changed.push(added ? `added a cycles safety exit to ${added} step${added === 1 ? "" : "s"}` : "no safety exit added (every named step already leaves on cycles in time, or has no following step)");

    // Put back the flow editor's node positions the scenario import dropped.
    const ui = editorUi(ctx, positional);
    if (ui.size) sc = { ...sc, plots: sc.plots.map((p) => ({ ...p, flow: { ...p.flow, steps: p.flow.steps.map((st) => (ui.has(`${p.id}/${st.id}`) ? { ...st, ui: ui.get(`${p.id}/${st.id}`) as FlowStep["ui"] } : st)) } })) };

    const issues = engine.validate(withoutEditorUi(sc));
    const errors = issues.filter((i) => i.level === "error").map((i) => `${i.path}: ${i.message}`);
    if (errors.length) {
      throw new CliError(`Not written: the flows have ${errors.length === 1 ? "an error" : `${errors.length} errors`}: ${errors[0]}${errors.length > 1 ? ` (and ${errors.length - 1} more)` : ""}`, {
        hint: `Fix them and run again. "script check" shows script problems with their lines; "docs flows" and "docs exits" describe the format.`,
        extra: { errors },
      });
    }
    for (const w of warningsOf(withoutEditorUi(sc), issues)) ctx.note(`Warning: ${w}`);
    const flowsOnly = flagOn(args, "flows-only");
    // A flows-only file has no settings. Default actions that differ from the site's would be lost
    // on import and the flow would behave differently, so they go onto each plot's own policies
    // (a plot's or a step's own value still wins: the result is the same flow).
    if (flowsOnly) {
      const moved: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(sc.settings.policies)) {
        if (k === "gateInteractions") {
          const gates = Object.fromEntries(Object.entries(v as Record<string, boolean>).filter(([g, on]) => on !== (DEFAULT_POLICIES.gateInteractions as Record<string, boolean>)[g]));
          if (Object.keys(gates).length) moved.gateInteractions = gates;
        } else if (v !== (DEFAULT_POLICIES as unknown as Record<string, unknown>)[k]) moved[k] = v;
      }
      if (Object.keys(moved).length) {
        sc = {
          ...sc,
          plots: sc.plots.map((p) => {
            const own = (p.policies ?? {}) as Record<string, unknown>;
            const gates = { ...((moved.gateInteractions as Record<string, boolean> | undefined) ?? {}), ...((own.gateInteractions as Record<string, boolean> | undefined) ?? {}) };
            return { ...p, policies: { ...moved, ...own, ...(Object.keys(gates).length ? { gateInteractions: gates } : {}) } as ScenarioPlot["policies"] };
          }),
        };
        changed.push(`kept the default actions that differ from the site's (${Object.keys(moved).join(", ")}) as each plot's own policies, since a flows-only file carries no settings`);
      }
    }
    const file = flowsOnly ? exportFlows(sc) : fullFlowsFile(sc);
    if (flagList(args, "stock").some((s) => /(^|,)\s*\d+\s*(,|$)/.test(s)) && !Object.keys(sc.startingInventory).length) {
      ctx.note("Note: --stock N gave an empty inventory: the layouts place no paid items (base crops and fire are free). Use --stock ITEM=N for other items.");
    }
    if (setup.scenario.settings.profile === "normal") ctx.note("Note: --profile normal is not saved in a flows file; the player picks Ironman or Normal on the site.");
    ctx.note(
      `Flows file: ${sc.plots.length} plot${sc.plots.length === 1 ? "" : "s"} (${sc.plots.map((p) => `plot ${p.id}: ${p.flow.steps.length} step${p.flow.steps.length === 1 ? "" : "s"}${p.script ? " + script" : ""}`).join("; ")})${sc.script ? " + controller script" : ""}, ${flowsOnly ? "plots and scripts only (the player keeps their own settings)" : "with every setting and the starting inventory"}.${changed.length ? ` Changed: ${changed.join("; ")}.` : ""}`
    );
    ctx.note("To use it: on the site open Simulator > Flows > Import flows, then drop the file or paste its text.");
    const outPath = typeof args.flags.out === "string" ? args.flags.out : null;
    if (outPath && !flagOn(args, "print")) {
      // main.ts writes the returned value to --out; here the file is the value, so write it and print a receipt.
      ctx.writeText(ctx.resolve(outPath), `${flagOn(args, "compact") ? JSON.stringify(file) : prettyJson(file)}\n`);
      delete args.flags.out;
      return {
        wrote: outPath,
        plots: sc.plots.map((p) => ({ plot: p.id, steps: p.flow.steps.length, ...(p.flow.steps.length > 1 ? { loops: p.flow.loop } : {}), ...(p.script ? { script: true } : {}) })),
        ...(sc.script ? { controllerScript: true } : {}),
        carries: flowsOnly ? "plots and scripts only: importing it keeps the player's own settings and inventory" : "plots, scripts, every setting and the starting inventory: importing it reproduces this scenario",
        ...(changed.length ? { changed } : {}),
        next: `"flows show ${outPath}" reads it back in words; the player imports it with Simulator > Flows > Import flows.`,
      };
    }
    return file;
  },
};

// ---- script check ----------------------------------------------------------------------------

interface ScriptReport {
  script: string;
  ok: boolean;
  problems?: { level: string; line: number; col: number; code: string; message: string }[];
  hooks?: string[] | string;
  notes?: string[];
  enabled?: false;
}

/** Debug tools and pause(): fine while debugging, refused on the leaderboard. */
function debugNotes(source: string): string[] {
  const uses = identifierUses(source, [...DEBUG_SCRIPT_APIS, "pause"]);
  const byName = new Map<string, number[]>();
  for (const u of uses) byName.set(u.name, [...(byName.get(u.name) ?? []), u.line]);
  return [...byName].map(([name, lines]) => {
    const what = name === "debug" ? "debug.*" : `${name}()`;
    const why = name === "pause" ? "stops the run; fine while debugging, but the leaderboard fails a run a script pauses" : "is a debugging tool: fine for testing, but the leaderboard refuses a flow that uses it";
    return `${what} on line${lines.length > 1 ? "s" : ""} ${[...new Set(lines)].join(", ")} ${why}.`;
  });
}

/**
 * JavaScript globals the script language does not have, with what to use instead. Naming one
 * passes the syntax check but stops the run with `"X" is not defined` when the line is reached.
 * (Pinned by a test that runs each through the interpreter.)
 */
export const MISSING_GLOBALS: Record<string, string> = {
  Object: "use keys(o), values(o), entries(o), fromEntries(pairs), assign(target, source) or copy(o)",
  Array: "use isArray(x), range(n) or an array literal",
  console: "use log(...), warn(...) or error(...)",
  Date: "there is no clock; count with cycle",
  Set: "use an array, or an object used as a set",
  Map: "use an object",
  WeakMap: "use an object",
  Symbol: "not available",
  RegExp: "not available; use the string methods",
  Promise: "not available; hooks run to the end, nothing is asynchronous",
  setTimeout: "not available; count cycles in a variable",
  setInterval: "not available; onTick runs every cycle",
  Error: "use fail(message) to stop the run with an error",
  BigInt: "not available",
  structuredClone: "use copy(value)",
  globalThis: "not available; top-level variables and shared hold state",
  window: "not available",
  document: "not available",
  require: "not available",
  process: "not available",
  performance: "not available",
  fetch: "not available",
  eval: "not available",
  Function: "not available",
};

/** Uses of JavaScript globals the language lacks, and of Math.random (refused: it would not be repeatable). */
function missingGlobalProblems(source: string): { level: string; line: number; col: number; message: string }[] {
  const out = identifierUses(source, Object.keys(MISSING_GLOBALS)).map((u) => ({
    level: "error",
    line: u.line,
    col: u.col,
    message: `"${u.name}" does not exist in the script language (${MISSING_GLOBALS[u.name]}). The run stops with an error when this line is reached.`,
  }));
  // Math.random: found in the text with comments blanked out (a property name is not an identifier use).
  const bare = source.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, " ")).replace(/\/\/[^\n]*/g, (m) => " ".repeat(m.length));
  for (const m of bare.matchAll(/\bMath\s*\.\s*random\b/g)) {
    const before = bare.slice(0, m.index);
    out.push({ level: "error", line: before.split("\n").length, col: m.index - before.lastIndexOf("\n"), message: "Math.random() is refused (the run stops with an error): use random() or chance(p), which use the simulation's seed so runs repeat." });
  }
  return out.sort((a, b) => a.line - b.line || a.col - b.col);
}

/** Every member name the script reference mentions (after a dot in a signature or description), plus the list and text methods. */
let knownMembers: Set<string> | null = null;
function scriptMembers(): Set<string> {
  if (knownMembers) return knownMembers;
  // Math's members, and the keys of the objects scripts read whole (config, stats, policies).
  const names = new Set<string>(["length", ..."abs ceil floor round trunc sign min max pow sqrt cbrt exp log log2 log10 hypot sin cos tan atan atan2 PI E".split(" ")]);
  for (const k of [...Object.keys(DEFAULT_CONFIG), ...Object.keys(DEFAULT_PLAYER_STATS), ...Object.keys(DEFAULT_POLICIES), ...Object.keys(DEFAULT_POLICIES.gateInteractions)]) names.add(k);
  // Every word of the reference: return shapes are described in prose ("{ mutation, filled }"), not always after a dot.
  const take = (text: string) => {
    for (const m of text.matchAll(/[A-Za-z_]\w*/g)) names.add(m[0]);
  };
  for (const section of API) {
    for (const e of section.entries) {
      names.add(e.name);
      take(e.signature);
      take(e.description);
    }
    if (section.intro) take(section.intro);
  }
  for (const h of HOOKS) take(`${h.signature} ${h.when}`);
  return (knownMembers = names);
}

/**
 * Properties a script reads that the script reference does not have (p.age, plot.plantz). Reading
 * one gives undefined, which shows only later as a wrong result or a run-time error. Names the
 * script sets itself (object keys, x.name = ...) are its own and are left alone.
 */
function unknownMemberNotes(source: string): string[] {
  let tokens: ReturnType<typeof tokenize>;
  try {
    tokens = tokenize(source);
  } catch {
    return [];
  }
  const known = scriptMembers();
  const own = new Set<string>();
  const isName = (t: (typeof tokens)[number] | undefined) => t?.type === "name";
  const punct = (t: (typeof tokens)[number] | undefined, v: string) => t?.type === "punct" && t.value === v;
  tokens.forEach((t, i) => {
    // { key: ... }, { key, ... } and x.key = ...: the script's own fields.
    if (isName(t) && (punct(tokens[i + 1], ":") || ((punct(tokens[i - 1], "{") || punct(tokens[i - 1], ",")) && (punct(tokens[i + 1], ",") || punct(tokens[i + 1], "}"))))) own.add(t.value);
    if (isName(t) && (punct(tokens[i - 1], ".") || punct(tokens[i - 1], "?.")) && punct(tokens[i + 1], "=")) own.add(t.value);
    // { "key": ... } (data pasted in as JSON) and x["key"] = ...
    if (t.type === "str" && (punct(tokens[i + 1], ":") || (punct(tokens[i - 1], "[") && punct(tokens[i + 1], "]")))) own.add(t.value);
  });
  const seen = new Map<string, number>();
  tokens.forEach((t, i) => {
    if (!isName(t) || !(punct(tokens[i - 1], ".") || punct(tokens[i - 1], "?."))) return;
    const n = t.value;
    if (known.has(n) || own.has(n) || seen.has(n)) return;
    if (arrayMethodImpl(n) || stringMethodImpl(n) || numberMethod(0, n)) return;
    seen.set(n, t.line);
  });
  return [...seen].map(([n, line]) => `line ${line}: ".${n}" is not in the script reference. If it is not a field of an object this script builds itself, it reads as undefined ("docs scripts --find ${n.slice(0, 4)}" searches the reference for the right name).`);
}

function checkSource(name: string, def: ScriptDef, kind: "plot" | "controller"): ScriptReport {
  const lines = def.source.split("\n");
  const found = diagnoseScript(def.source, kind);
  // Only look further when the script parses (a syntax error is the one thing to fix first).
  const diags = found.some((d) => d.level === "error") ? found : [...found, ...missingGlobalProblems(def.source)];
  const problems = diags.map((d) => ({ level: d.level, line: d.line, col: d.col, code: clip((lines[d.line - 1] ?? "").trim(), 120), message: d.message }));
  const hooks = hooksOf(def.source);
  const notes = [...debugNotes(def.source), ...(diags.some((d) => d.level === "error") ? [] : unknownMemberNotes(def.source))];
  return {
    script: name,
    ok: !diags.some((d) => d.level === "error"),
    ...(problems.length ? { problems } : {}),
    ...(hooks ? { hooks: hooks.length ? hooks : "none: only top-level code, which runs once at the start" } : {}),
    ...(notes.length ? { notes } : {}),
    ...(def.enabled === false ? { enabled: false as const } : {}),
  };
}

function scriptConditions(list: readonly Condition[]): string[] {
  return list.flatMap((c) => (c.kind === "group" ? scriptConditions(c.of) : c.kind === "script" ? [c.expr] : []));
}

const scriptCheck: Command = {
  name: "script check",
  summary: "Check script source without running it: syntax, misspelled hooks, debug tools; a flows file has every script and script exit condition checked.",
  usage: ["script check plot1.js", "script check controller.js --as controller", "script check my.flows.json"],
  options: [{ flag: "--as plot|controller", help: "For a script source file: check it as a plot script (default) or as the controller script." }],
  notes: [
    "\"ok\" is false when a script has an error: a syntax error, or a JavaScript global the script language does not have (Object, Array, console, Date, Set, Map, Math.random and the like), which stops the run when that line is reached; the message says what to use instead. Warnings (a misspelled hook that would never run, `plot` in the controller) do not stop a run but are almost always mistakes. Lines and columns start at 1.",
    "\"notes\" flag debug.*, forceEffects() and pause(): fine while debugging, but the leaderboard refuses them. They also flag a property the script reference does not have (p.age), which reads as undefined. Problems that only show while running (a wrong id, an action offline) need \"run\".",
  ],
  run(ctx, args) {
    if (args._.length !== 1) throw usage(`"script check" takes one file: a script source file or a flows file.`);
    const path = args._[0];
    const text = readInput(ctx, path, "script file");
    let raw: unknown = null;
    if (text.trim().startsWith("{")) {
      try {
        raw = JSON.parse(text);
      } catch {
        raw = null;
      }
    }
    if (isRecord(raw) && isRecord(raw.payload) && Array.isArray(raw.payload.plots)) raw = raw.payload;
    if (!(isRecord(raw) && Array.isArray(raw.plots))) {
      const kind = choiceFlag(args, "as", ["plot", "controller"] as const, "plot");
      if (!text.trim()) throw new CliError(`${path} is empty.`);
      return checkSource(`${kind === "controller" ? "controller" : "plot"} script ${path}`, { source: text }, kind);
    }
    if (flag(args, "as") !== undefined) throw usage("--as only applies to a script source file; a flows file says which script is which.");
    const sc = imported(raw, path);
    const scripts: ScriptReport[] = [];
    if (sc.script?.source.trim()) scripts.push(checkSource("controller script", sc.script, "controller"));
    for (const p of sc.plots) if (p.script?.source.trim()) scripts.push(checkSource(`plot ${p.id} script`, p.script, "plot"));
    const conditions: Record<string, unknown>[] = [];
    for (const p of sc.plots) {
      p.flow.steps.forEach((s, i) => {
        s.exits.forEach((e, k) => {
          for (const expr of scriptConditions(e.when)) {
            const problem = checkScriptExpression(expr);
            const notes = debugNotes(expr);
            conditions.push({ where: `plot ${p.id}, ${stepTitle(p.flow.steps, i)}, exit ${k + 1}`, expression: clip(expr, 200), ok: !problem, ...(problem ? { problem } : {}), ...(notes.length ? { notes } : {}) });
          }
        });
      });
    }
    const bad = scripts.filter((s) => !s.ok).length + conditions.filter((c) => !c.ok).length;
    const warned = scripts.filter((s) => s.problems?.length && s.ok).length;
    return {
      ok: bad === 0,
      summary: !scripts.length && !conditions.length ? "The file has no scripts and no script exit conditions." : `${scripts.length} script${scripts.length === 1 ? "" : "s"}, ${conditions.length} script exit condition${conditions.length === 1 ? "" : "s"}: ${bad ? `${bad} with errors` : "no errors"}${warned ? `, ${warned} with warnings` : ""}.`,
      ...(scripts.length ? { scripts } : {}),
      ...(conditions.length ? { conditions } : {}),
    };
  },
};

/** A flows file argument for "flows diff": a path, or a ranked flow's id or link fetched earlier with "leaderboard get --save". */
const diff: Command = {
  name: "flows diff",
  summary: "What differs between two flows files: plots, steps, layouts, exits, policies, scripts and settings, in words.",
  usage: ["flows diff mine.flows.json theirs.flows.json"],
  notes: [
    "Plots are matched by number and steps by position. A layout is \"the same\" when its code is the same. Exits are compared in the words \"flows show\" prints. A script is the same when its source is, ignoring line endings; otherwise the number of changed lines is given (\"flows show FILE --script N\" prints each to compare).",
    "Policies are compared as they take effect on each step (the file's defaults, the plot's and the step's merged), so the same policy written in the settings of one file and on the plots of the other is not a difference.",
    "\"settings\" lists the stats, schedule, advanced settings and stock that a file carries and the other does not, or carries differently. A flows-only file carries none, so it differs from a full file there without the flows being different.",
    "To learn what each difference is worth, make one variant per difference from the first file (\"flows make\") and \"compare\" them.",
  ],
  run(ctx, args) {
    if (args._.length !== 2) throw usage(`"flows diff" takes two flows files.`, `For a ranked flow, save it first: "leaderboard get ID --save ranked.flows.json".`);
    const [pa, pb] = args._;
    const [ra, rb] = [rawFlows(ctx, pa), rawFlows(ctx, pb)];
    const [a, b] = [imported(ra, pa), imported(rb, pb)];
    const same = (x: unknown, y: unknown) => JSON.stringify(x ?? null) === JSON.stringify(y ?? null);
    const norm = (src: string | undefined) => (src ?? "").replace(/\r\n?/g, "\n").trim();
    const scriptDiff = (x: ScriptDef | undefined, y: ScriptDef | undefined): string | null => {
      const [sx, sy] = [norm(x?.source), norm(y?.source)];
      if (sx === sy) return (x?.enabled === false) === (y?.enabled === false) ? null : `${x?.enabled === false ? "off" : "on"} in the first, ${y?.enabled === false ? "off" : "on"} in the second`;
      if (!sx) return "only the second has one";
      if (!sy) return "only the first has one";
      const [lx, ly] = [sx.split("\n"), sy.split("\n")];
      const setY = new Set(ly);
      const setX = new Set(lx);
      return `different: ${lx.filter((l) => !setY.has(l)).length} lines only in the first, ${ly.filter((l) => !setX.has(l)).length} only in the second`;
    };
    const plots: Record<string, unknown>[] = [];
    for (const id of [...new Set([...a.plots.map((p) => p.id), ...b.plots.map((p) => p.id)])].sort((x, y) => x - y)) {
      const [p, q] = [a.plots.find((x) => x.id === id), b.plots.find((x) => x.id === id)];
      if (!p || !q) {
        plots.push({ plot: id, only: p ? "in the first file" : "in the second file" });
        continue;
      }
      const d: Record<string, unknown> = {};
      if (p.flow.loop !== q.flow.loop) d.loops = `${p.flow.loop ? "yes" : "no"} in the first, ${q.flow.loop ? "yes" : "no"} in the second`;
      if (p.flow.startIndex !== q.flow.startIndex) d.startsOn = `step ${p.flow.startIndex + 1} in the first, step ${q.flow.startIndex + 1} in the second`;
      if (p.flow.steps.length !== q.flow.steps.length) d.stepCount = `${p.flow.steps.length} in the first, ${q.flow.steps.length} in the second`;
      // Policies are compared as they take effect: the file's defaults, the plot's and the step's
      // merged. Where a value is written (settings, plot or step) does not change the flow.
      const effective = (sc: Scenario, plot: ScenarioPlot, step: FlowStep): Record<string, unknown> => {
        const m = mergePolicies(sc.settings.policies, plot.policies, step.policies) as unknown as Record<string, unknown>;
        return { ...m, ...Object.fromEntries(Object.entries((m.gateInteractions as Record<string, unknown>) ?? {}).map(([g, v]) => [`gate.${g}`, v])), gateInteractions: undefined };
      };
      const sd = scriptDiff(p.script, q.script);
      if (sd) d.script = sd;
      const steps: Record<string, unknown>[] = [];
      for (let i = 0; i < Math.max(p.flow.steps.length, q.flow.steps.length); i++) {
        const [s, t] = [p.flow.steps[i], q.flow.steps[i]];
        if (!s || !t) {
          steps.push({ step: i + 1, only: s ? `in the first file (${s.id})` : `in the second file (${t.id})` });
          continue;
        }
        const e: Record<string, unknown> = {};
        const [ls, lt] = [layoutOf(s), layoutOf(t)];
        const [cs, ct] = [ls ? describeLayout(ls).code : null, lt ? describeLayout(lt).code : null];
        if (cs !== ct) e.layout = { first: `${layoutSummary(ls)}${cs ? ` (${cs})` : ""}`, second: `${layoutSummary(lt)}${ct ? ` (${ct})` : ""}` };
        const [xs, xt] = [s.exits.map((x) => exitText(p, i, x)), t.exits.map((x) => exitText(q, i, x))];
        const onlyFirst = xs.filter((x) => !xt.includes(x));
        const onlySecond = xt.filter((x) => !xs.includes(x));
        if (onlyFirst.length || onlySecond.length) e.exits = { ...(onlyFirst.length ? { onlyInFirst: onlyFirst } : {}), ...(onlySecond.length ? { onlyInSecond: onlySecond } : {}) };
        else if (!same(xs, xt)) e.exits = "the same exits in a different order (they are checked in order)";
        const [ps, pt] = [effective(a, p, s), effective(b, q, t)];
        const differing = Object.keys(ps).filter((k) => ps[k] !== undefined && !same(ps[k], pt[k]));
        if (differing.length) e.policies = Object.fromEntries(differing.map((k) => [k, { first: ps[k], second: pt[k] }]));
        if (!!s.fullClear !== !!t.fullClear) e.fullClear = `${s.fullClear ? "on" : "off"} in the first, ${t.fullClear ? "on" : "off"} in the second`;
        if (!same(s.watch, t.watch)) e.watch = { first: s.watch ?? "default", second: t.watch ?? "default" };
        if ((s.label ?? "") !== (t.label ?? "") || s.id !== t.id) e.name = `"${s.label?.trim() || s.id}" in the first, "${t.label?.trim() || t.id}" in the second`;
        if (Object.keys(e).length) steps.push({ step: i + 1, id: s.id, ...e });
      }
      if (steps.length) d.steps = steps;
      plots.push(Object.keys(d).length ? { plot: id, ...d } : { plot: id, same: true });
    }
    const controller = scriptDiff(a.script, b.script);
    // What each file carries beside its flows.
    const carried = (raw: Record<string, unknown>): Record<string, unknown> => {
      const s = isRecord(raw.settings) ? raw.settings : {};
      const tagged = raw.version === 2;
      return tagged ? { ...(s.playerStats !== undefined ? { stats: s.playerStats } : {}), ...(s.activity !== undefined ? { online: s.activity } : {}), ...(s.config !== undefined ? { config: s.config } : {}), ...(s.seed !== undefined ? { seed: s.seed } : {}), ...(isRecord(raw.startingInventory) && Object.keys(raw.startingInventory).length ? { stock: raw.startingInventory } : {}) } : {};
    };
    const [ca, cb] = [carried(ra), carried(rb)];
    const settings: Record<string, unknown> = {};
    for (const k of new Set([...Object.keys(ca), ...Object.keys(cb)])) {
      if (same(ca[k], cb[k])) continue;
      if (isRecord(ca[k]) && isRecord(cb[k])) {
        const [x, y] = [ca[k] as Record<string, unknown>, cb[k] as Record<string, unknown>];
        const keys = [...new Set([...Object.keys(x), ...Object.keys(y)])].filter((kk) => !same(x[kk], y[kk]));
        settings[k] = Object.fromEntries(keys.map((kk) => [kk, { first: x[kk] ?? "not set", second: y[kk] ?? "not set" }]));
      } else settings[k] = { first: ca[k] ?? "not carried by the file", second: cb[k] ?? "not carried by the file" };
    }
    const flowsSame = plots.every((p) => p.same === true) && !controller;
    return {
      first: pa,
      second: pb,
      flows: flowsSame ? "the same: every plot has the same steps, layouts, exits, policies and script" : "different (see plots)",
      plots,
      ...(controller ? { controllerScript: controller } : {}),
      settings: Object.keys(settings).length ? settings : "the same, or carried by neither file",
      next: flowsSame && !Object.keys(settings).length ? "Nothing differs." : `To price a difference: "flows make ${pa} ..." one variant per difference, then "compare".`,
    };
  },
};

export const FLOWS_COMMANDS: Command[] = [show, diff, make, scriptCheck];
