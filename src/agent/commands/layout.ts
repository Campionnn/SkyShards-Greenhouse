/**
 * Layout commands: read a layout from a code, link or JSON; check what it would do; change it.
 * Nothing here simulates time: "layout check" reads the first spawn roll of a freshly built plot.
 */
import { describeBlocker } from "../../components/simulator/sanityFormat";
import { defaultSettings, sanityCheck, staticFlow, type Scenario } from "../../simulator";
import { effectiveEffects, simulateEffects, sortEffects, type SimPlacement } from "../../utilities/effectSimulation";
import type { LayoutTransform } from "../../utilities/layoutTransform";
import { cellOf, choiceFlag, CliError, data, dp, flag, flagList, flagOn, kindId, mutationId, pairs, usage, type Args, type Command, type Ctx } from "../core";
import { CATALOG_LAYOUTS } from "../catalog";
import { coverage, decodeLayout, describeLayout, encodeLayout, layoutArg, layoutIssues, transformed, type Cell, type LayoutJson } from "../layout";
import { engine } from "../scenario";

const sizeOf = (kind: string): number => data.crops[kind]?.size ?? data.mutations[kind]?.size ?? 1;

function oneLayout(ctx: Ctx, args: Args, command: string): LayoutJson {
  if (args._.length !== 1) throw usage(`"${command}" takes one layout.`, `A layout is a share code, a link, a JSON file, or "-" for stdin. See "help layout".`);
  return layoutArg(ctx, args._[0]);
}

const show: Command = {
  name: "layout show",
  summary: "Read a layout (code, link or JSON) and print what is on it, its code and its links.",
  usage: ["layout show <layout>", "layout show <layout> --cells"],
  options: [{ flag: "--cells", help: "Also list every plant and target with its cells (the JSON form \"layout edit\" and other commands accept)." }],
  notes: [
    "The picture has plants in lower case and target cells in upper case; the legend names them. Use it to turn a layout JSON into a share code and links, and a code back into JSON.",
    "The \"designer\" link opens the layout in the site's Designer; \"simulator\" opens it as plot 1 of the Simulator.",
  ],
  run(ctx, args) {
    const layout = oneLayout(ctx, args, "layout show");
    const out = describeLayout(layout);
    const known = catalogMatch(layout);
    if (known) out.catalog = `This is the catalog's layout for ${data.mutations[known]?.name ?? known} ("data layouts"), possibly turned or mirrored.`;
    if (flagOn(args, "cells")) out.layout = layout;
    return out;
  },
};

/** The mutation whose catalog layout this is (also when turned or mirrored), or null. */
function catalogMatch(layout: LayoutJson): string | null {
  // The eight ways to turn and mirror a square.
  const codes = new Set<string>();
  let turned = layout;
  try {
    for (let quarter = 0; quarter < 4; quarter++) {
      codes.add(encodeLayout(turned));
      codes.add(encodeLayout(transformed(turned, { kind: "mirror", axis: "horizontal" })));
      turned = transformed(turned, { kind: "rotate", direction: "cw" });
    }
  } catch {
    // a layout that cannot be turned or encoded matches only what was added before
  }
  for (const [id, code] of Object.entries(CATALOG_LAYOUTS)) {
    try {
      if (codes.has(encodeLayout(decodeLayout(code)))) return id;
    } catch {
      // skip
    }
  }
  return null;
}

/** What a fresh plot of this layout would roll at each target and each other empty cell. */
function checkLayout(layout: LayoutJson): Record<string, unknown> {
  const issues = layoutIssues(layout);
  if (issues.length) return { valid: false, issues };
  const code = encodeLayout(layout);
  // Stats don't change which mutations can spawn, only the size of the chance (Bioanalysis).
  const scenario: Scenario = { plots: [{ id: 1, flow: staticFlow(code) }], startingInventory: {}, settings: defaultSettings() };
  const state = engine.initState(scenario).state;

  const placements: SimPlacement[] = [
    ...Object.entries(layout.inputs).flatMap(([id, cells]) => cells.map((position) => ({ id, position, size: sizeOf(id) }))),
    ...Object.entries(layout.targets).flatMap(([id, cells]) => cells.map((position) => ({ id, position, size: sizeOf(id), isSlot: true }))),
  ];
  const effects = simulateEffects(placements);
  const pct = (p: number) => dp(p * 100, 2);

  const targets = Object.entries(layout.targets).flatMap(([mutation, cells]) =>
    cells.map(([row, col]) => {
      const res = sanityCheck(state, data, 1, row, col);
      const own = res.entries.find((e) => e.mutationId === mutation);
      const rivals = res.canSpawn.filter((e) => e.mutationId !== mutation).map((e) => ({ mutation: e.mutationId, chancePercent: pct(e.chance) }));
      const held = sortEffects(effectiveEffects(effects.heldOver([row, col], sizeOf(mutation))));
      return {
        target: mutation,
        cell: [row, col] as Cell,
        canSpawn: !!own?.canSpawn,
        chancePercent: pct(own?.chance ?? 0),
        ...(own && !own.canSpawn ? { why: own.blockers.map((b) => describeBlocker(b, mutation)) } : {}),
        ...(rivals.length ? { rivals } : {}),
        effects: held,
      };
    })
  );

  const taken = coverage(layout);
  const strays: { cell: Cell; mutation: string; chancePercent: number }[] = [];
  for (let row = 0; row < 10; row++) {
    for (let col = 0; col < 10; col++) {
      if (taken.has(`${row},${col}`)) continue;
      for (const e of sanityCheck(state, data, 1, row, col).canSpawn) strays.push({ cell: [row, col], mutation: e.mutationId, chancePercent: pct(e.chance) });
    }
  }
  const byMutation: Record<string, { cells: number; chancePercentEach: number[] }> = {};
  for (const s of strays) {
    const b = (byMutation[s.mutation] ??= { cells: 0, chancePercentEach: [] });
    b.cells++;
    if (!b.chancePercentEach.includes(s.chancePercent)) b.chancePercentEach.push(s.chancePercent);
  }

  const ok = targets.filter((t) => t.canSpawn).length;
  const summary: Record<string, { cells: number; canSpawn: number; chancePercent: number[]; effects: Record<string, number> }> = {};
  for (const t of targets) {
    const s = (summary[t.target] ??= { cells: 0, canSpawn: 0, chancePercent: [], effects: {} });
    s.cells++;
    if (t.canSpawn) s.canSpawn++;
    if (!s.chancePercent.includes(t.chancePercent)) s.chancePercent.push(t.chancePercent);
    for (const e of t.effects) s.effects[e] = (s.effects[e] ?? 0) + 1;
  }
  return {
    valid: true,
    targetsThatCanSpawn: `${ok} of ${targets.length}`,
    byTarget: summary,
    ...(targets.some((t) => !t.canSpawn || "rivals" in t) ? { problemTargets: targets.filter((t) => !t.canSpawn || "rivals" in t) } : {}),
    spawnsOutsideTargets: Object.keys(byMutation).length ? byMutation : "none",
    targets,
    code,
  };
}

const check: Command = {
  name: "layout check",
  summary: "Check a layout without simulating: can each target spawn, how likely, with which effects, and what else would spawn.",
  usage: ["layout check <layout>", "layout check <layout> --brief"],
  options: [{ flag: "--brief", help: "Leave out the per-target list (keep the totals and the problems)." }],
  notes: [
    "\"chancePercent\" is the chance per spawn roll (one roll per empty cell per cycle) on a freshly built plot at maximum stats, with every plant present. It is the site's Sanity Check, run for every cell.",
    "\"effects\" are the crop effects the target would hold once it stands there (after Immunity and the improved versions replace their base ones).",
    "\"rivals\" are other mutations that can spawn on a target cell. \"spawnsOutsideTargets\" lists mutations that can spawn on empty cells that are not targets. A target is only a label: any empty cell with the right ground and neighbours spawns. In the simulator a cell nothing was ever put on is air and spawns nothing, so on a fresh layout this is usually \"none\" unless ground is painted there; a cell emptied later (a harvested or destroyed plant) keeps its ground and can spawn.",
    "A layout that passes here can still lose uptime over time (decay, water, Devourer roots, explosions): simulate it with \"run\" to find out.",
  ],
  run(ctx, args) {
    const out = checkLayout(oneLayout(ctx, args, "layout check"));
    if (flagOn(args, "brief")) delete out.targets;
    return out;
  },
};

function applyEdits(layout: LayoutJson, args: Args): LayoutJson {
  let out: LayoutJson = { inputs: Object.fromEntries(Object.entries(layout.inputs).map(([k, v]) => [k, [...v]])), targets: Object.fromEntries(Object.entries(layout.targets).map(([k, v]) => [k, [...v]])), ground: layout.ground ? [...layout.ground] : undefined };
  const removeAt = (row: number, col: number): boolean => {
    const hit = coverage(out).get(`${row},${col}`);
    if (!hit) return false;
    const rec = hit.target ? out.targets : out.inputs;
    rec[hit.kind] = rec[hit.kind].filter(([r, c]) => !(r === hit.anchor[0] && c === hit.anchor[1]));
    if (!rec[hit.kind].length) delete rec[hit.kind];
    return true;
  };
  for (const raw of flagList(args, "clear")) for (const part of raw.split(/\s+|;/).filter(Boolean)) {
    const [row, col] = cellOf(part);
    if (!removeAt(row, col)) throw new CliError(`--clear ${part}: that cell is already empty.`);
  }
  const place = (option: "set" | "target") => {
    for (const entry of flagList(args, option).flatMap((v) => v.split(/[;\s]+/)).filter(Boolean)) {
      const eq = entry.indexOf("=");
      if (eq <= 0 || eq === entry.length - 1) throw usage(`--${option}: "${entry}" must look like ROW,COL=KIND, e.g. 4,5=${option === "target" ? "chorus_fruit" : "wheat"}.`);
      const [row, col] = cellOf(entry.slice(0, eq));
      const kindText = entry.slice(eq + 1);
      const kind = option === "target" ? mutationId(kindText) : kindId(kindText);
      const size = sizeOf(kind);
      for (let dr = 0; dr < size; dr++) for (let dc = 0; dc < size; dc++) removeAt(row + dr, col + dc);
      ((option === "target" ? out.targets : out.inputs)[kind] ??= []).push([row, col]);
    }
  };
  place("set");
  place("target");
  for (const raw of flagList(args, "swap")) {
    const swaps = pairs([raw], "swap");
    if (swaps.length !== 1) throw usage(`--swap: "${raw}" must be one FROM=TO pair; repeat --swap for more.`);
    const [[from, to]] = swaps;
    const a = kindId(from);
    const b = kindId(to);
    if (sizeOf(a) !== sizeOf(b)) throw new CliError(`--swap ${raw}: ${a} is ${sizeOf(a)} x ${sizeOf(a)} and ${b} is ${sizeOf(b)} x ${sizeOf(b)}.`);
    let moved = 0;
    for (const rec of [out.inputs, out.targets]) {
      if (!rec[a]) continue;
      if (rec === out.targets && !data.mutations[b]) throw new CliError(`--swap ${raw}: ${b} is not a mutation, so it cannot be a target.`, { hint: `--swap keeps targets as targets. To plant ${b} on those cells instead, use --set ROW,COL=${b} for each cell, or write a layout JSON ("layout show <layout> --cells" prints one to edit).` });
      moved += rec[a].length;
      rec[b] = [...(rec[b] ?? []), ...rec[a]];
      delete rec[a];
    }
    if (!moved) throw new CliError(`--swap ${raw}: the layout has no ${a}.`);
  }
  const transforms: LayoutTransform[] = [];
  if (flag(args, "rotate") !== undefined) transforms.push({ kind: "rotate", direction: choiceFlag(args, "rotate", ["cw", "ccw"] as const, "cw") });
  if (flag(args, "mirror") !== undefined) transforms.push({ kind: "mirror", axis: choiceFlag(args, "mirror", ["horizontal", "vertical"] as const, "horizontal") });
  const nudge = flag(args, "nudge");
  if (nudge !== undefined) {
    const m = /^\s*(-?\d+)\s*,\s*(-?\d+)\s*$/.exec(nudge);
    if (!m) throw usage("--nudge needs ROWS,COLS, e.g. --nudge=-1,0 for one row up.");
    transforms.push({ kind: "nudge", dRow: Number(m[1]), dCol: Number(m[2]) });
  }
  for (const t of transforms) out = transformed(out, t);
  if (!out.ground?.length) delete out.ground;
  return out;
}

const edit: Command = {
  name: "layout edit",
  summary: "Change a layout (place, remove or swap plants and targets; rotate, mirror, nudge) and print the new code.",
  usage: [
    "layout edit <layout> --set 4,5=blastberry --clear 0,0",
    "layout edit <layout> --target 3,3=chorus_fruit --swap cindershade=duskbloom",
    "layout edit <layout> --rotate cw",
  ],
  options: [
    { flag: "--clear ROW,COL ...", help: "Empty the cell (removes the whole plant or target covering it). Repeatable." },
    { flag: "--set ROW,COL=KIND ...", help: "Put a plant there (top-left cell for larger kinds), replacing what it covers. Repeatable." },
    { flag: "--target ROW,COL=MUTATION ...", help: "Make the cell a target for that mutation, replacing what it covers. Repeatable." },
    { flag: "--swap KIND=KIND ...", help: "Replace every plant or target of the first kind with the second (same size). Repeatable." },
    { flag: "--rotate cw|ccw", help: "Rotate the whole layout a quarter turn." },
    { flag: "--mirror horizontal|vertical", help: "Mirror left-right (horizontal) or top-bottom (vertical)." },
    { flag: "--nudge ROWS,COLS", help: "Move everything, e.g. --nudge=1,0 one row down. Fails if something would leave the plot." },
    { flag: "--cells", help: "Also print the edited layout as JSON." },
  ],
  notes: ["Edits apply in this order: --clear, --set, --target, --swap, then --rotate, --mirror, --nudge. For many changes at once, write a layout JSON file instead (\"layout show --cells\" prints one to start from)."],
  run(ctx, args) {
    const before = oneLayout(ctx, args, "layout edit");
    const after = applyEdits(before, args);
    const out = describeLayout(after);
    if (flagOn(args, "cells")) out.layout = after;
    return out;
  },
};

export const LAYOUT_COMMANDS: Command[] = [show, check, edit];
