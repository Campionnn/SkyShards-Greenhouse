/**
 * The "docs" command: the reference an AI agent reads before it writes a flows file or a script.
 * Every topic is built from the app's own tables where one exists (TRIGGER_KINDS, defaultTrigger,
 * CONFIG_META, DEFAULT_POLICIES, STAT_FIELDS, TIER_STATS, HOOKS, API, SCRIPT_EXAMPLES,
 * EFFORT_WEIGHTS, describeEvent), so the text cannot drift from what the engine does. Where the
 * app keeps the words in a React file (policy labels) or a doc comment (trigger meanings), the
 * table is written here and pinned by docs.test.ts.
 */
import { STAT_FIELDS } from "../../components/playerStats/statFields";
import { describeEvent } from "../../components/simulator/format";
import { defaultTrigger, FLOWS_FILE_KIND, TRIGGER_KINDS } from "../../components/simulator/scenarioEdit";
import { TIER_STATS, TIERS, YIELD_STATS } from "../../leaderboard/tiers";
import {
  API,
  ARMOR_SET_LABEL,
  ARMOR_SETS,
  CONFIG_META,
  DEFAULT_CONFIG,
  DEFAULT_PLAYER_STATS,
  DEFAULT_POLICIES,
  describeTrigger,
  EFFORT_WEIGHTS,
  HOOKS,
  MAX_PLOTS,
  SCRIPT_EXAMPLES,
  SCRIPT_PHASES,
  type EffortKind,
  type Policies,
  type TickEvent,
  type TickEventKind,
  type TriggerKind,
} from "../../simulator";
import { STEP_CHANGE_EFFORT_SCALE } from "../../simulator/config";
import { CONDITION_BUDGET, HOOK_BUDGET } from "../../simulator/script/runtime";
import { MAX_CALL_DEPTH } from "../../simulator/script/interpreter";
import { MAX_LOG_LINES, MAX_METRIC_SAMPLES } from "../../simulator/script/types";
import { encodeDesign } from "../../utilities/designEncoding";
import { CliError, flag, nearest, usage, type Command } from "../core";
import { DESTROYED_CAUSES } from "./debug";

// ---- flows -----------------------------------------------------------------------------------

/** A small real layout pair for the example: Gloomgourd targets around a pumpkin and two melons, then a lone wheat. */
const EXAMPLE_GROW = encodeDesign(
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
const EXAMPLE_REST = encodeDesign([{ cropId: "wheat", position: [0, 0] }], []);

/** The example flows file of "docs flows" (exported for the test, which imports and validates it). */
export const EXAMPLE_FLOWS = {
  kind: FLOWS_FILE_KIND,
  version: 1,
  plots: [
    {
      id: 1,
      flow: {
        loop: true,
        startIndex: 0,
        steps: [
          { id: "grow", label: "Grow Gloomgourds", layout: { code: EXAMPLE_GROW }, exits: [{ when: [{ kind: "targetsFilled", count: 0 }, { kind: "cycles", n: 10 }], match: "any", to: "rest" }] },
          { id: "rest", label: "Rest", layout: { code: EXAMPLE_REST }, exits: [{ when: [{ kind: "cycles", n: 5 }] }], policies: { spawnedHarvest: "beforeDecay" } },
        ],
      },
      script: { source: 'function onSession() {\n  for (const p of plot.spawns("gloomgourd")) if (p.fullyGrown) p.harvest();\n}\n' },
    },
  ],
};

function flowsTopic(): unknown {
  return {
    file: {
      kind: `"${FLOWS_FILE_KIND}" (required for the site to read "script" and, with version 2, the optional sections)`,
      version: "1 = plots and scripts only. 2 = also import the optional sections present (startingInventory, settings). Any other number is refused.",
      plots: `1 to ${MAX_PLOTS} plots.`,
      script: 'Optional controller script { "source": "...", "enabled": true } (sees every plot). A tagged file without one clears the player\'s controller script on import.',
      startingInventory: "Version 2 only: { item: amount }.",
      settings: 'Version 2 only, every part optional: { "playerStats": {...}, "activity": {...}, "playerActions": true, "policies": {...}, "config": {...}, "seed": 12345 }. activity is { "kind": "everyN", "n": 4, "offset": 0 } or { "kind": "windows", "windows": [{ "from": 18, "to": 23 }] } (hours of the day; startTimeOfDay in playerStats is the hour at cycle 0).',
    },
    plot: {
      id: "1, 2 or 3, unique.",
      flow: '{ "steps": [...], "loop": true|false, "startIndex": 0 } (startIndex = the step the plot starts on, 0-based).',
      policies: 'Optional overrides of the default actions for this plot ("docs policies").',
      script: 'Optional plot script { "source": "...", "enabled": true } ("docs scripts").',
    },
    step: {
      id: "Text, unique within the plot. Exits name steps by id.",
      label: "Optional display name.",
      layout: '{ "code": "SHARECODE" } (the normal form; "layout show <layout>" prints the code of any layout) or { "plants": [{ "kindId", "row", "col" }], "slots": [{ "mutationId", "row", "col" }] } (slots = target cells, left empty for the mutation to spawn; cells are 0 to 9, row 0 at the top, a larger plant by its top-left cell). Base crops and fire in "plants" are free; a mutation, Fermento or Dead Plant there is placed from the shared inventory, so the run needs it in stock (startingInventory or --stock), or its cell stays empty.',
      exits: "Ways out of the step, checked in order (see below). [] = the plot stays on this step for ever.",
      policies: "Optional overrides for this step (on top of the plot's).",
      fullClear: "true = break every plant on entry, instead of keeping plants of the same kind at the same cell.",
      watch: 'Optional list of target anchors "row,col" whose uptime is counted. Missing = every target; [] = none.',
      ui: "Flow editor position and notes. Ignored by the simulator; safe to leave out.",
    },
    exit: {
      when: 'A list of conditions ("docs exits"). An empty list never holds.',
      match: '"all" (default: every condition) or "any" (at least one).',
      to: "Optional step id. Missing = the following step (see the rules for the last step). May be the step's own id: the step is re-entered (layout rebuilt, its counters reset).",
      checkOnEntry: "true = also check this exit when the plot arrives at the step, before its layout is built: if it already holds, the step is skipped (no layout, no cycle spent) and the plot goes on to the exit's target. Chains through several steps; a step already passed in the same change stops the chain.",
    },
    rules: [
      "Exits are checked in order; the first one whose conditions hold and that has somewhere to go wins.",
      "An exit without \"to\" on the last step: in a looping flow it goes to the first step (index 0, not startIndex); in a non-looping flow it has nowhere to go, so when it holds the plot is marked finished and stays on that step (later exits of the step are still checked and can still move it).",
      "Exits are checked every cycle, but a step change only happens while the player is online. One that comes due offline waits, with its target remembered, for the next online cycle.",
      "Within an online cycle the step change comes after watering, gates, harvesting and base-crop upkeep, and before re-placing missing plants.",
      "\"cycles\", \"mutationSpawned\", \"mutationHarvested\" and \"plantDecayed\" count since the plot entered the step; re-entering resets them.",
      "On a step change, plants of the same kind at the same cell are kept (unless fullClear), natural spawns standing outside the new layout's plant cells are kept, the rest is broken (harvested where it can be) and the new layout's plants are placed. Placed mutation items come from the inventory.",
      "Step ids must be unique within a plot, and every \"to\" and \"sinceStep\" must name a step of the same plot: both are errors that stop the run. Plots never refer to each other's steps; they share only the inventory.",
      "A step with no exits is fine as the last step of a non-looping flow (a static layout); anywhere else it is a warning (the plot stays there for ever).",
      "Optional sections are imported only from a file with \"kind\": \"" + FLOWS_FILE_KIND + "\" and \"version\": 2. A version 1 file, or one without \"kind\", gives only its plots and plot scripts; without \"kind\" the controller script is ignored too.",
      "Importing on the site (Simulator > Flows > Import flows, then drop the file or paste its text) replaces the player's plots; settings the file does not carry stay as the player had them.",
    ],
    example: EXAMPLE_FLOWS,
    exampleNotes: [
      "Plot 1 loops: \"grow\" until every target is filled or 10 cycles have passed, then \"rest\" for 5 cycles, then back to \"grow\" (the last step's exit has no \"to\", and the flow loops).",
      "The \"rest\" step harvests natural spawns only right before they decay; the plot script harvests fully grown Gloomgourds itself.",
      "Check a file you wrote with \"flows show FILE\" and \"script check FILE\" before handing it over; \"flows make FILE\" rewrites it as a complete, checked file.",
    ],
  };
}

// ---- exits -----------------------------------------------------------------------------------

/** One sentence per condition kind, from the doc comments in simulator/flow/types.ts and triggers.ts. */
export const TRIGGER_MEANING: Record<TriggerKind, string> = {
  cycles: "At least n cycles have passed since the plot entered this step.",
  inventoryAtLeast: "The shared inventory holds at least qty of item.",
  inventoryBelow: "The shared inventory holds fewer than qty of item.",
  collectedAtLeast: "At least qty of item collected in total since the run started (starting stock + everything produced + items added); spending never lowers it.",
  layoutShort: "The inventory cannot fill what this step's layout is missing: for some placed item (not base crops or fire) more cells lack it than the inventory holds. With checkOnEntry it reads \"can't build this layout\". On the normal profile an item the Bazaar sells never counts as short (it is bought), so this is an ironman condition in practice.",
  allFullyGrown: "Every base crop and natural spawn on the plot is fully grown, and there is at least one (placed items do not count).",
  noneFullyGrown: "No base crop or natural spawn on the plot is fully grown.",
  fullyGrown: "At least count (default 1) natural spawns of mutationId stand fully grown on the plot.",
  decayImminent: "Some plant (not a Dead Plant) would actually decay within withinCycles cycles: its timer runs out and its minimum mutations are met.",
  plantDecayed: "A plant of kindId decayed on this plot since it entered the step.",
  mutationSpawned: "At least count natural spawns of mutationId on this plot since it entered the step.",
  mutationHarvested: "At least count natural spawns of mutationId harvested on this plot since it entered the step.",
  lowestStageAtLeast: "Every plant of mutationId on the plot (Dead Plants excluded) is at growth stage stage or higher; needs at least one.",
  lowestStageBelow: "Some plant of mutationId is below growth stage stage, or there is none (the exact opposite of lowestStageAtLeast).",
  highestStageAtLeast: "Some plant of mutationId on the plot (Dead Plants excluded) is at growth stage stage or higher.",
  highestStageBelow: "Every plant of mutationId is below growth stage stage, or there is none (the exact opposite of highestStageAtLeast).",
  targetsFilled: "Target cells of this step's layout holding their mutation (growing or fully grown): count 0 = every target, otherwise at least count.",
  stepVisits: "The plot has entered this step at least count times (this visit included) since it last entered step sinceStep, or since the run started.",
  script: "A script expression is true, evaluated in the plot's script scope (its variables and functions). Read-only: actions are refused; an error stops the run.",
};

const FIELD_DOC: Record<string, string> = {
  n: "whole number, at least 1",
  item: "item id (a crop, a mutation, seeds, a rare crop...)",
  qty: "number, 0 or more",
  mutationId: "mutation id",
  kindId: "plant id (crop or mutation)",
  count: "whole number",
  stage: "growth stage, 0 or more",
  withinCycles: "cycles, 0 or more",
  sinceStep: "optional step id of this plot",
  expr: "script expression (\"docs scripts\")",
};

/** Optional fields that defaultTrigger leaves out. */
const OPTIONAL_FIELDS: Partial<Record<TriggerKind, string[]>> = { fullyGrown: ["count"], stepVisits: ["sinceStep"] };

function exitsTopic(): unknown {
  const kinds: Record<string, unknown> = {};
  for (const { value, label } of TRIGGER_KINDS) {
    const example = defaultTrigger(value);
    const fields = Object.fromEntries(
      [...Object.keys(example).filter((k) => k !== "kind"), ...(OPTIONAL_FIELDS[value] ?? [])].map((k) => [k, `${(OPTIONAL_FIELDS[value] ?? []).includes(k) ? "optional; " : ""}${FIELD_DOC[k] ?? ""}`])
    );
    kinds[value] = { meaning: TRIGGER_MEANING[value], ...(Object.keys(fields).length ? { fields } : {}), example, reads: describeTrigger(example), siteLabel: label };
  }
  return {
    conditions: kinds,
    groups: {
      form: '{ "kind": "group", "match": "all"|"any", "of": [conditions...] }: an AND / OR group, nestable. An empty group never holds.',
      example: { when: [{ kind: "group", match: "any", of: [{ kind: "targetsFilled", count: 0 }, { kind: "cycles", n: 40 }] }, { kind: "inventoryAtLeast", item: "chloronite", qty: 5 }] },
      reads: "(every target filled or 40 cycles in step) and inventory chloronite >= 5",
    },
    match: 'An exit\'s "match" ("all", the default, or "any") combines its top-level "when" list; a group\'s "match" combines its "of" list.',
    notes: [
      "Ids are lower case with underscores (chorus_fruit); \"data list\" prints them. Unknown ids are errors.",
      "Every condition looks at its own plot only, never another plot. \"fullyGrown\", \"mutationSpawned\" and \"mutationHarvested\" count natural spawns only (not plants the layout placed). The four stage conditions (\"lowestStage...\", \"highestStage...\") count every plant of that kind on the plot, placed ones included, and a placed mutation stands fully grown, so a layout that places the kind it watches meets a stage condition at once.",
      "Inventory conditions read the shared inventory, which every plot draws on.",
    ],
  };
}

// ---- policies --------------------------------------------------------------------------------

type ChoiceKey = "spawnedHarvest" | "layoutInputSpawns" | "baseCropUpkeep" | "watering" | "placedUpkeep";
type BoolKey = "replaceDecayed" | "fixGround" | "clearTargetBlockers" | "onlyReplaceForEmptyTargets";
type GateKey = keyof Policies["gateInteractions"];

/** Labels and value meanings (the site keeps them in policyFields.tsx, a React file). Pinned by docs.test.ts. */
export const POLICY_CHOICES: Record<ChoiceKey, { label: string; values: Record<string, string> }> = {
  spawnedHarvest: {
    label: "Natural spawns",
    values: {
      whenFullyGrown: "Harvest each natural spawn once it is fully grown (All-in Aloe at its best stage, Magic Jellybean only fully grown).",
      beforeDecay: "Leave it standing; harvest it in the last online cycle before it would decay.",
      never: "Never harvest natural spawns in the session (a step change that breaks one still harvests it if it can).",
    },
  },
  layoutInputSpawns: {
    label: "Spawns used as layout inputs (hybrid)",
    values: {
      keep: "A natural spawn standing where the layout places the same mutation is kept as that input; harvested only if fully grown and about to decay before the next online cycle.",
      harvest: "Treat it like any other spawn (spawnedHarvest); the input is then re-placed from inventory.",
    },
  },
  baseCropUpkeep: {
    label: "Base crops",
    values: {
      leaveUntilDecay: "Leave base crops alone until they decay (replaceDecayed then replants them).",
      harvestWhenGrown: "Harvest and replant each base crop as soon as it can be harvested.",
      harvestBeforeDecay: "Harvest and replant a base crop only when it would decay before the next online cycle.",
    },
  },
  watering: {
    label: "Watering",
    values: { toMax: "Water every plant to full each online cycle (Soggybud can't be watered).", never: "Never water (plants dry out and halt at -100 water)." },
  },
  placedUpkeep: {
    label: "Placed mutations",
    values: {
      leaveUntilDecay: "Let placed layout items decay; replaceDecayed clears the Dead Plant and places a new one.",
      replaceBeforeDecay: "Swap one that would decay before the next online cycle for a fresh one from inventory, so its neighbours never lose it (only when in stock).",
    },
  },
};

export const POLICY_SWITCHES: Record<BoolKey, string> = {
  replaceDecayed: "Clear Dead Plants and re-place layout plants that are missing, from inventory.",
  fixGround: "Swap a target cell's ground back to what its mutation needs (e.g. End Stone left by Chorus Fruit).",
  clearTargetBlockers: "Break natural spawns of another kind standing on a target cell (harvested if fully grown), e.g. leftovers from the previous step.",
  onlyReplaceForEmptyTargets: "Only re-place a placed input a neighbouring target needs while at least one target it feeds is empty (e.g. leave a growing Devourer's ring for its roots, rebuild it once the Devourer is gone).",
};

export const GATE_SWITCHES: Record<GateKey, string> = {
  wakeSnoozling: "Wake Snoozlings.",
  vacuumRat: "Vacuum Cheesebite rats.",
  dischargeThunderling: "Discharge Thunderlings (charge back to 0).",
  noctilumeTime: "Change the time of day for Noctilume.",
  feedFleshtrap: "Feed Fleshtraps.",
  clearRoots: "Break Devourer roots.",
};

function policiesTopic(): unknown {
  const choices = Object.fromEntries(Object.entries(POLICY_CHOICES).map(([k, v]) => [k, { label: v.label, default: (DEFAULT_POLICIES as unknown as Record<string, unknown>)[k], values: v.values }]));
  const switches = Object.fromEntries(Object.entries(POLICY_SWITCHES).map(([k, v]) => [k, { default: (DEFAULT_POLICIES as unknown as Record<string, unknown>)[k], does: v }]));
  const gates = Object.fromEntries(Object.entries(GATE_SWITCHES).map(([k, v]) => [k, { default: DEFAULT_POLICIES.gateInteractions[k as GateKey], does: v }]));
  return {
    what: "What the player does while online. Everything here happens only on online cycles.",
    choices,
    switches,
    gateInteractions: gates,
    whereSet: [
      'Defaults for every plot: "settings.policies" in a version 2 flows file, or --policy KEY=VALUE (gate switches: --policy gate.clearRoots=false).',
      'A plot\'s "policies" and a step\'s "policies" override them: partial objects, merged defaults, then plot, then step ("gateInteractions" key by key).',
      "A script can override them too: plot.setPolicy({ spawnedHarvest: \"never\" }).",
      '"settings.playerActions": false means the player is never online.',
    ],
    example: { policies: { spawnedHarvest: "beforeDecay", gateInteractions: { clearRoots: false } } },
  };
}

// ---- config ----------------------------------------------------------------------------------

function configTopic(): unknown {
  const settings = CONFIG_META.map((m) => ({
    key: m.key,
    label: m.label,
    kind: m.input.type === "number" ? `number${m.input.min !== undefined || m.input.max !== undefined ? ` ${m.input.min ?? ""}..${m.input.max ?? ""}` : ""}` : m.input.type === "boolean" ? "true|false" : m.input.options.join("|"),
    default: (DEFAULT_CONFIG as unknown as Record<string, unknown>)[m.key],
    description: m.description,
  }));
  return {
    settings,
    alsoAccepted: {
      plotOrder: `Plot order (default ${JSON.stringify(DEFAULT_CONFIG.plotOrder)}): plots act, and draw on the shared inventory, in this order. Must list every plot in use.`,
      forcedEffects: 'Debugging only: { "kind": ["effect", ...] } effects every plant of that kind always holds. Not allowed on the leaderboard.',
    },
    whereSet: '"settings.config" in a version 2 flows file, or --config KEY=VALUE on any simulating command.',
  };
}

// ---- stats -----------------------------------------------------------------------------------

/** What each stat changes, checked against the engine (growth/clock.ts, sim/harvest.ts, spawn, sim/serendipity.ts, economy/sowdust.ts). */
const STAT_EFFECT: Record<string, string> = {
  cropGrowth: "cycle length",
  speedAttribute: "cycle length",
  growthUpgradeTier: "cycle length",
  floraShard: "cycle length and crop drops (counts as unique crops)",
  farmingFortune: "crop drops",
  plantYieldUpgrade: "crop drops",
  evergreenChip: "crop drops",
  miningFortune: "mutation items (Chloronite count only)",
  overbloom: "rare crops",
  armorSet: "rare crops",
  mutationChanceBonus: "spawn chance",
  mutationSerendipity: "spawn chance (re-mutation on harvest)",
  farmingWisdom: "XP",
  startTimeOfDay: "online schedule (time windows)",
};

function statsTopic(): unknown {
  const stats: Record<string, unknown> = {};
  for (const f of Object.values(STAT_FIELDS)) {
    const range = f.kind === "number" ? `${f.min} to ${f.max}` : f.kind === "select" ? Object.fromEntries(f.options.map((o) => [String(o.value), o.label])) : `fraction, e.g. 0.6 = +60% (Rare ${f.chip.perLevel.rare}, Epic ${f.chip.perLevel.epic}, Legendary ${f.chip.perLevel.legendary} per level)`;
    stats[f.key] = { label: f.label, [f.kind === "select" ? "options" : "range"]: range, default: (DEFAULT_PLAYER_STATS as unknown as Record<string, unknown>)[f.key], changes: STAT_EFFECT[f.key] };
  }
  stats.armorSet = { label: "Farming armor (4/4)", options: Object.fromEntries(ARMOR_SETS.map((a) => [a, ARMOR_SET_LABEL[a]])), default: DEFAULT_PLAYER_STATS.armorSet, changes: STAT_EFFECT.armorSet };
  return {
    stats,
    defaults: "The defaults are the maximums (the wiki's best values); farmingWisdom defaults to 0 and startTimeOfDay to 0.",
    whatChanges: {
      "cycle length": "Seconds per cycle = 14400 / (1 + 0.0025 x cropGrowth + 0.001 x speedAttribute + upgrade + 0.025 x unique crops), upgrade = 0.05 per tier, 0.5 at tier 9; unique crops = crop groups standing on all plots + floraShard, at most 10.",
      "crop drops": "Crop bundles x (1 + farmingFortune / 100) x (1 + plantYieldUpgrade + 0.025 x unique crops + harvest effects) x (1 + evergreenChip). Mutation items are not scaled.",
      "mutation items": "One per harvest; Chloronite gives more with miningFortune (up to 4 at 2000).",
      "rare crops": "armorSet picks which Rare Crops roll on each harvest; their chance (and Ethereal Vine's) x (1 + overbloom / 100).",
      "spawn chance": "mutationChanceBonus multiplies every mutation's spawn weight by (1 + bonus); mutationSerendipity gives a harvested natural spawn a 0.1% per level chance to re-mutate in place.",
      XP: "Farming XP x (1 + farmingWisdom / 100). No effect on items or coins.",
    },
    leaderboardTiers: Object.fromEntries(TIERS.map((t) => [t, TIER_STATS[t]])),
    leaderboardYieldStats: YIELD_STATS,
    tierNote: "The leaderboard runs every flow at these four tiers; the yield stats are the same at every tier. --tier max|high|mid|low uses them.",
    alsoAccepted: 'In a stats file or "settings.playerStats": cropFortune { crop: fortune } (added to farmingFortune for that crop) and tools [{ name, fortune: { crop: n }, farmingFortune? }] (each harvest uses the best tool).',
    whereSet: '"settings.playerStats" in a version 2 flows file, --stats FILE, --stat KEY=VALUE, --tier.',
  };
}

// ---- scripts ---------------------------------------------------------------------------------

const LIMITS = [
  `A hook call may take ${HOOK_BUDGET.toLocaleString("en-US")} steps and an exit condition ${CONDITION_BUDGET.toLocaleString("en-US")}; more stops the run ("Is there an endless loop?"). try/catch cannot catch it.`,
  `Function calls nest at most ${MAX_CALL_DEPTH} deep; arrays and strings hold at most 1,000,000 items or characters; at most 1000 messages (send) per cycle; the console keeps the last ${MAX_LOG_LINES} lines; each metric keeps ${MAX_METRIC_SAMPLES} samples, at most 100 metric names.`,
];

const QUIRKS = [
  "A JavaScript subset: let/const/var, functions and arrows (defaults, rest, destructuring), if, while, do-while, for, for-of, for-in, switch, break/continue, try/catch/finally, throw, template strings, spread, optional chaining (?.), ??, logical assignment (??= ||= &&=).",
  "Not supported (a syntax error says so): new, class, this, import/export, async/await, generators, instanceof, void, with, regex literals, labels, getters/setters. Use plain objects and arrays.",
  "Math works like JavaScript but has no Math.random: use random(), randomInt(min, max) or chance(p) (seeded by the run, so runs repeat).",
  "Top-level code runs once, at the start (before onStart); top-level variables keep their values between cycles. Code inside hooks runs when the hook fires.",
  "Only plain values, arrays, objects, plants, plots and functions declared at the top level can be kept in top-level variables; a function made inside another function stored there stops the run.",
  "A misspelled hook name (onTik) never runs: \"script check\" warns about it.",
  "Kind ids in strings are the game ids (\"magic_jellybean\"); \"data show ID\" gives a kind's growth stages and from which stage it can be harvested (p.harvestable tells at run time).",
  "Plot scripts have `plot`; the controller script has no `plot` (use plots, getPlot(id) or for (const plot of plots)).",
  "Actions (marked below) only work while the player is online (`online`); offline they do nothing and return false. A step change asked for offline waits for the next online cycle.",
  "An exit condition of kind \"script\" is a single expression, e.g. plot.count(\"rose\") >= 4 && shared.ready. It can read the plot script's variables and functions but must not act: actions, pause(), metric(), send(), plot.hold(), plot.setPolicy() are errors there.",
  "Any script error stops the whole run at the end of that cycle. pause() stops it too (the run can be continued); the leaderboard fails a run that a script pauses.",
  "The debug tools (debug.*, forceEffects, unforceEffects, resetForcedEffects) are for testing only: the leaderboard refuses a flow that uses them.",
];

function hookList(full: boolean): unknown[] {
  return HOOKS.map((h) => (full ? { hook: h.signature, when: h.when, ...(h.scope !== "both" ? { only: h.scope === "plot" ? "plot scripts" : "controller" } : {}) } : `${h.signature}: ${h.when}`));
}

function sectionFull(s: (typeof API)[number]): unknown {
  return {
    section: s.title,
    ...(s.intro ? { intro: s.intro } : {}),
    entries: s.entries.map((e) => ({ [e.signature]: `${e.action ? "(action) " : ""}${e.description}` })),
  };
}

/** Names the site's table mentions only inside another entry's description, added to the one-line summary so they can be found. */
const SUMMARY_SIGNATURE: Record<string, string> = { "Plant.stage": "p.stage / p.growthStages / p.readyStage" };

function scriptsTopic(section: string | undefined, find: string | undefined): unknown {
  if (section !== undefined) {
    const titles = API.map((s) => s.title);
    const hit = API.find((s) => s.title.toLowerCase() === section.toLowerCase()) ?? API.filter((s) => s.title.toLowerCase().includes(section.toLowerCase()));
    const list = Array.isArray(hit) ? hit : [hit];
    if (section.toLowerCase() === "hooks") return { hooks: hookList(true) };
    // The other top-level parts of "docs scripts", so any key it prints can be asked for by name.
    const part = section.toLowerCase().replace(/[^a-z]/g, "");
    if (part === "sessionphases") return { sessionPhases: SCRIPT_PHASES, meaning: "The built-in player's phases of one online cycle on one plot, in the order they run. plot.disable(\"harvest\") stops one, plot.enable puts it back, plot.run(\"harvest\") runs one now. A plot script's onSession runs before them and its afterSession after them." };
    if (part === "limits") return { limits: LIMITS };
    if (part === "language") return { language: QUIRKS };
    if (!list.length) {
      const near = nearest(section, titles);
      throw usage(`No script reference section "${section}".`, `${near ? `Did you mean "${near}"? ` : ""}Sections: hooks, sessionPhases, limits, language, ${titles.map((t) => `"${t}"`).join(", ")}.`);
    }
    return list.length === 1 ? sectionFull(list[0]) : { sections: list.map(sectionFull) };
  }
  if (find !== undefined) {
    const w = find.toLowerCase();
    const hooks = HOOKS.filter((h) => `${h.name} ${h.when}`.toLowerCase().includes(w)).map((h) => ({ [h.signature]: h.when }));
    const entries = API.flatMap((s) => s.entries.filter((e) => `${e.name} ${e.signature} ${e.description}`.toLowerCase().includes(w)).map((e) => ({ section: s.title, [e.signature]: `${e.action ? "(action) " : ""}${e.description}` })));
    const quirks = [...QUIRKS, ...LIMITS].filter((q) => q.toLowerCase().includes(w));
    if (!hooks.length && !entries.length && !quirks.length) throw new CliError(`Nothing in the script reference mentions "${find}".`, { hint: `"docs scripts" lists every hook and entry; try a shorter word.` });
    return { ...(hooks.length ? { hooks } : {}), ...(entries.length ? { entries } : {}), ...(quirks.length ? { rules: quirks } : {}) };
  }
  return {
    language: QUIRKS,
    limits: LIMITS,
    hooks: hookList(false),
    hookOrder: "Hooks are listed in the order they run within a cycle. Define a hook as a top-level function: function onSession() { ... }.",
    api: Object.fromEntries(API.map((s) => [s.title, s.entries.map((e) => `${SUMMARY_SIGNATURE[`${s.title}.${e.name}`] ?? e.signature}${e.action ? " [action]" : ""}`).join("  |  ")])),
    sessionPhases: SCRIPT_PHASES,
    more: 'Descriptions: "docs scripts --section NAME" (e.g. --section "Plot: actions", --section hooks) or "docs scripts --find WORD". Examples: "docs examples".',
  };
}

// ---- examples --------------------------------------------------------------------------------

function examplesTopic(id: string | undefined): unknown {
  if (id === undefined) return { examples: Object.fromEntries(SCRIPT_EXAMPLES.map((e) => [e.id, `${e.title} (${e.target} script): ${e.description}`])), more: '"docs examples ID" prints one in full.' };
  const ex = SCRIPT_EXAMPLES.find((e) => e.id === id.toLowerCase());
  if (!ex) {
    const near = nearest(id, SCRIPT_EXAMPLES.map((e) => e.id));
    throw usage(`No script example "${id}".`, `${near ? `Did you mean ${near}? ` : ""}Examples: ${SCRIPT_EXAMPLES.map((e) => e.id).join(", ")}.`);
  }
  return { id: ex.id, title: ex.title, target: `${ex.target} script`, description: ex.description, source: ex.source.split("\n").filter((l, i, a) => i < a.length - 1 || l !== "") };
}

// ---- events ----------------------------------------------------------------------------------

/** One sample of every engine event kind, so each sentence comes from the app's describeEvent. */
const SAMPLE_EVENTS: Record<TickEventKind, TickEvent> = {
  advanced: { kind: "advanced", plantId: 1, kindId: "wheat", stage: 3 },
  fullyGrown: { kind: "fullyGrown", plantId: 1, kindId: "chorus_fruit", row: 4, col: 5 },
  growthBlocked: { kind: "growthBlocked", plantId: 1, kindId: "snoozling", gate: "asleep" },
  growthSkipped: { kind: "growthSkipped", plantId: 1, kindId: "wheat", reason: "water" },
  reset: { kind: "reset", plantId: 1, kindId: "all_in_aloe", row: 4, col: 5, fromStage: 9 },
  exploded: { kind: "exploded", plantId: 1, row: 4, col: 5 },
  rootSpread: { kind: "rootSpread", row: 4, col: 6, fromRow: 4, fromCol: 5 },
  converted: { kind: "converted", from: "all_in_aloe_fragment", to: "all_in_aloe", count: 1 },
  decayed: { kind: "decayed", plantId: 1, kindId: "chorus_fruit", row: 4, col: 5 },
  decayExtended: { kind: "decayExtended", plantId: 1, kindId: "wheat", row: 4, col: 5, mutatesRemaining: 2, combined: null },
  driedOut: { kind: "driedOut", plantId: 1, kindId: "wheat", row: 4, col: 5 },
  harvested: { kind: "harvested", plantId: 1, kindId: "chorus_fruit", row: 4, col: 5, origin: "spawned", drops: { chorus_fruit: 1 }, coinValue: 0, rival: false },
  spawned: { kind: "spawned", plantId: 1, mutationId: "chorus_fruit", row: 4, col: 5, rival: false, slotTarget: "chorus_fruit" },
  placed: { kind: "placed", plantId: 1, kindId: "magic_jellybean", row: 4, col: 5, origin: "placed", replacement: true },
  removed: { kind: "removed", plantId: 1, kindId: "wheat", row: 4, col: 5, reason: "step change" },
  groundFixed: { kind: "groundFixed", row: 4, col: 5, from: "end_stone", to: "farmland", mutationId: "gloomgourd" },
  destroyed: { kind: "destroyed", plantId: 1, kindId: "wheat", row: 4, col: 5, by: "blastberry explosion" },
  teleported: { kind: "teleported", plantId: 1, kindId: "chorus_fruit", fromRow: 4, fromCol: 5, row: 6, col: 7 },
  debt: { kind: "debt", item: "magic_jellybean", row: 4, col: 5, needed: 1, available: 0 },
  borrowed: { kind: "borrowed", item: "magic_jellybean", row: 4, col: 5, qty: 1, stock: -1 },
  bought: { kind: "bought", item: "magic_jellybean", row: 4, col: 5, qty: 1 },
  stepChanged: { kind: "stepChanged", fromStep: "grow", toStep: "rest", stepIndex: 1 },
  playerSession: { kind: "playerSession" },
};

function eventsTopic(): unknown {
  return {
    kinds: Object.fromEntries(Object.entries(SAMPLE_EVENTS).map(([k, e]) => [k, describeEvent({ ...e, cycle: 0, plotId: 1 })])),
    destroyedCauses: DESTROYED_CAUSES,
    notes: [
      "Each line is an example of the sentence the event reads as (the site's own event log wording).",
      "advanced (a growth stage) is by far the most frequent kind; leave it out unless you need it.",
      "A destroyed plant is lost without drops; its sentence ends with the cause (destroyedCauses). \"(re-mutated)\" after a cause is the stage-1 plant Mutation Serendipity put back after a harvest, broken for the same reason. A re-mutation itself is a \"spawned\" event reading \"re-mutated (Mutation Serendipity)\": find them with --text re-mutated.",
    ],
  };
}

// ---- effort ----------------------------------------------------------------------------------

const EFFORT_MEANING: Record<EffortKind, string> = {
  water: "Watering a plot, once per plot per online cycle (only if something needed water).",
  harvest: "Each harvest.",
  minigame: "Each harvest that is a minigame in game (PlantBoy Advance, Stoplight Petal, Phantomleaf), instead of harvest.",
  replant: "Each base crop replanted.",
  place: "Each item placed outside the starting setup.",
  remove: "Each plant broken or cleared (a Dead Plant, a blocker).",
  replace: "Each placed item swapped before it decays (break + place).",
  roots: "Clearing Devourer roots, once per plot per online cycle.",
  ground: "Each ground block fixed or changed.",
  gate: "Each gate interaction (wake, vacuum, discharge, feed).",
  noctilume: "A Noctilume time change, once per online cycle for all plots.",
  stepChange: "Counted, but weighs nothing itself: the rebuild's own actions carry the work.",
  bazaar: "A Bazaar visit, once per online cycle anything was bought or sold (Normal profile).",
};

function effortTopic(): unknown {
  return {
    what: "Effort is the work the player does to run the flow: a weighted count of their actions, scripts' actions included. It never changes what the simulation does.",
    weights: Object.fromEntries(Object.entries(EFFORT_WEIGHTS).map(([k, w]) => [k, { weight: w, counts: EFFORT_MEANING[k as EffortKind] }])),
    rules: [
      `Everything a step change does (breaking the old layout, placing the new one, the harvests right after) counts at ${STEP_CHANGE_EFFORT_SCALE} of its usual weight.`,
      "A plant put down and broken again in the same online cycle counts for neither.",
      "Per online cycle the weighted total is that session's effort; the average over online cycles (per login) and the largest one (peak) are reported too.",
      "The headline is effort per day: the weighted total of every login divided by the days simulated (per login × logins a day). The site's effort levels are per day: Relaxed under 100, Light 100-200, Moderate 200-400, Busy 400-800, Intense 800+.",
    ],
  };
}

// ---- the command -----------------------------------------------------------------------------

const TOPICS: Record<string, string> = {
  flows: "The flows file format: every field of the file, a plot, a step and an exit, the rules, and an example.",
  exits: "Every exit condition kind with its fields, meaning and an example; AND / OR groups.",
  policies: "The player's default actions (harvest, upkeep, watering, gates), their values and defaults.",
  config: "Every advanced simulator setting: key, kind, default, what it does.",
  stats: "Every player stat (range, default), the leaderboard tiers, and what each stat changes.",
  scripts: "The script language: hooks, the API (--section NAME, --find WORD), limits and quirks.",
  examples: "The site's example scripts; \"docs examples ID\" prints one.",
  events: "Every simulator event kind, with the sentence it reads as.",
  effort: "What the effort number counts and how each action is weighted.",
  measures: "What --by measures: coins, a crop collection, Sowdust, Farming XP and the item counts, with how each is counted.",
};

/** The commands whose help "docs --find" also searches; set by the registry (commands/index.ts) to avoid an import cycle. */
let helpSource: () => readonly Command[] = () => [];
export function setHelpSource(fn: () => readonly Command[]): void {
  helpSource = fn;
}

const docs: Command = {
  name: "docs",
  summary: "Reference: the flows file format, exit conditions, policies, settings, stats, the script language and more.",
  usage: ["docs", "docs flows", "docs scripts --section \"Plot: actions\"", "docs scripts --find harvest", "docs --find clearTarget", "docs examples break-at-stage"],
  options: [
    { flag: "--section NAME", help: "With \"docs scripts\": one API section in full (descriptions included), or \"hooks\"." },
    { flag: "--find WORD", help: "Every line mentioning WORD: in one topic (\"docs policies --find target\"), or in all of them when no topic is given (\"docs --find teleport\")." },
  ],
  notes: ["Read \"docs flows\" and \"docs exits\" before writing a flows file, and \"docs scripts\" before writing a script. Everything is built from the site's own tables."],
  run(_ctx, args) {
    const [topicRaw, extra, ...rest] = args._;
    if (topicRaw === undefined) {
      const word = flag(args, "find");
      if (word === undefined) return { topics: TOPICS, usage: "docs TOPIC", search: "docs --find WORD searches every topic" };
      // No topic: search them all, and say where each match is.
      const out: Record<string, unknown> = {};
      for (const topic of Object.keys(TOPICS)) {
        const hits = topic === "scripts" ? scriptsHits(word) : findIn(topicBody(topic, undefined), word);
        if (hits.length) out[topic] = hits.length > 8 ? [...hits.slice(0, 8), `... and ${hits.length - 8} more: "docs ${topic} --find ${word}"`] : hits;
      }
      // The commands' own help: option descriptions and notes, where most output fields are explained.
      const w = word.toLowerCase();
      const help: Record<string, string[]> = {};
      for (const c of helpSource()) {
        const hits = [...(c.options ?? []).filter((o) => `${o.flag} ${o.help}`.toLowerCase().includes(w)).map((o) => `${o.flag}: ${o.help}`), ...(c.notes ?? []).filter((n) => n.toLowerCase().includes(w))].map((s) => (s.length > 320 ? `${s.slice(0, 317)}...` : s));
        if (hits.length) help[`help ${c.name}`] = hits.slice(0, 3);
      }
      if (!Object.keys(out).length && !Object.keys(help).length) throw new CliError(`Nothing in the reference or the commands' help mentions "${word}".`, { hint: `Try a shorter word, or "data show ID" for one mutation's data.` });
      return { find: word, ...(Object.keys(out).length ? { matchesByTopic: out } : {}), ...(Object.keys(help).length ? { inCommandHelp: Object.fromEntries(Object.entries(help).slice(0, 8)) } : {}) };
    }
    const topic = topicRaw.toLowerCase();
    if (!(topic in TOPICS)) {
      const near = nearest(topic, Object.keys(TOPICS));
      throw usage(`No docs topic "${topicRaw}".`, `${near ? `Did you mean "${near}"? ` : ""}Topics: ${Object.keys(TOPICS).join(", ")}.`);
    }
    const section = flag(args, "section");
    const find = flag(args, "find");
    if (section !== undefined && topic !== "scripts") throw usage("--section only works with \"docs scripts\".");
    if (find !== undefined && topic !== "scripts") {
      // Any other topic: the lines of its own text that mention the word.
      const hits = findIn(topicBody(topic, extra), find);
      if (!hits.length) throw new CliError(`Nothing in "docs ${topic}" mentions "${find}".`, { hint: `"docs --find ${find}" searches every topic.` });
      return { topic, matches: hits };
    }
    if (section !== undefined && find !== undefined) throw usage("Give --section or --find, not both.");
    if (rest.length || (extra !== undefined && topic !== "examples")) throw usage(`"docs ${topic}" takes no further arguments${topic === "scripts" ? " (use --section NAME or --find WORD)" : ""}.`);
    if (topic === "scripts") return scriptsTopic(section, find);
    return topicBody(topic, extra);
  },
};

/** One topic's whole body (every topic but "scripts", which has its own sections and search). */
function topicBody(topic: string, extra: string | undefined): unknown {
  switch (topic) {
    case "flows":
      return flowsTopic();
    case "exits":
      return exitsTopic();
    case "policies":
      return policiesTopic();
    case "config":
      return configTopic();
    case "stats":
      return statsTopic();
    case "examples":
      return examplesTopic(extra);
    case "events":
      return eventsTopic();
    case "measures":
      return measuresTopic();
    default:
      return effortTopic();
  }
}

function measuresTopic(): unknown {
  return {
    what: "--by chooses what a command counts per simulated day. \"help metric\" lists the commands that take it.",
    measures: {
      coins: "Profit. Ironman: crops at NPC prices, mutation items worth 0, minus replaced supplies. Normal: everything at Bazaar prices, purchases subtracted.",
      "collection --crop ITEM": "Items of one crop harvested (wheat, cactus, wild_rose, ...). Planted base crops count only when they are harvested: the default policy baseCropUpkeep \"leaveUntilDecay\" leaves them standing, so by default only what mutations drop is counted. --policy baseCropUpkeep=harvestWhenGrown counts the planted crop too.",
      sowdust: "Sowdust, the Greenhouse currency a harvest gives. Per crop item of a harvest's unscaled bundle: 5 x round(base / (5 x crop multiplier)) x (1 + Farming Fortune / 100). Only Farming Fortune scales it: not yield, Evergreen or the Jellybean and Aloe stage multiplier.",
      xp: "Farming XP. Per harvest: 1600 x the kind's loot multiplier x XP effects (Improved XP Boost +30% or XP Boost +20%, XP Loss -20%) x (1 + Farming Wisdom / 100), the same at any Aloe or Jellybean stage.",
      "made | used | harvested | spawned --item ITEM": "A count of one item: items gained, items placed or used up, plants harvested, or natural spawns (run, sweep and compare only).",
    },
    readWith: "A flow can top a count and lose money (the top Sowdust flow on the Normal board lost 867M coins a day): with a measure other than coins, sweep, compare and rank also print \"coinsPerDay\".",
  };
}

/** Every leaf of a topic's body whose key or text mentions the word, as "path: text" lines (text clipped). */
function findIn(body: unknown, word: string): string[] {
  const w = word.toLowerCase();
  const out: string[] = [];
  const walk = (v: unknown, path: string): void => {
    if (v === null || v === undefined) return;
    if (Array.isArray(v)) return v.forEach((x, i) => walk(x, typeof x === "object" ? `${path}[${i}]` : path));
    if (typeof v === "object") {
      for (const [k, x] of Object.entries(v as Record<string, unknown>)) {
        const here = path ? `${path}.${k}` : k;
        // A key that matches brings its whole value along, if that is short.
        if (k.toLowerCase().includes(w) && typeof x === "object" && x !== null && JSON.stringify(x).length <= 400) out.push(`${here}: ${JSON.stringify(x)}`);
        else walk(x, here);
      }
      return;
    }
    const text = String(v);
    const last = path.split(".").pop() ?? "";
    if (text.toLowerCase().includes(w) || last.toLowerCase().includes(w)) out.push(`${path}: ${text.length > 300 ? `${text.slice(0, 297)}...` : text}`);
  };
  walk(body, "");
  return [...new Set(out)];
}

/** The script reference's matches for a word, as lines. */
function scriptsHits(word: string): string[] {
  try {
    const r = scriptsTopic(undefined, word) as { hooks?: Record<string, string>[]; entries?: Record<string, string>[]; rules?: string[] };
    return [
      ...(r.hooks ?? []).map((h) => Object.entries(h).map(([k, v]) => `${k}: ${v}`).join("")),
      ...(r.entries ?? []).map((e) => Object.entries(e).filter(([k]) => k !== "section").map(([k, v]) => `${k}: ${v}`).join("")),
      ...(r.rules ?? []),
    ].map((s) => (s.length > 300 ? `${s.slice(0, 297)}...` : s));
  } catch {
    return [];
  }
}

export const DOCS_COMMANDS: Command[] = [docs];
