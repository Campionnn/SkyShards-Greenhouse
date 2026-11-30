/** Game data commands: the crops, mutations and effects the engine runs on (public/greenhouse/data.json). */
import { decayDaysOf, defaultNpcPrice, HARVEST_BOUNTY, minimumMutationsOf, RARE_CROP_ITEMS, SPAWN_POOL_FLOOR } from "../../simulator";
import DEFAULT_PRIORITIES from "../../../public/greenhouse/default_priorities.json";
import { CATALOG_IDS, catalogProducer, NO_PRODUCER, producerFlowsFile } from "../catalog";
import { data, EXTRA_ITEM_IDS, flagList, itemId, mutationId, pairs, usage, type Command } from "../core";
import { decodeLayout } from "../layout";

/** What `data show` says about a mutation's catalog producer. */
function catalogLayoutOf(id: string): Record<string, unknown> | string {
  const p = catalogProducer(id);
  if (!p) return NO_PRODUCER[id] ?? "none";
  if (p.kind === "flow") return { flow: true, about: p.note, getIt: `"data layouts --save ${id}=FILE" writes it as a one-plot flows file; "upkeep --mutation ${id}" measures it.` };
  return { code: p.code, targets: p.spots, designer: p.designer };
}

/** Paid or non-base-crop items a layout places (mutations, Dead Plants, Fermento, Fire), with counts. */
function specialInputs(code: string): string {
  const l = decodeLayout(code);
  return Object.entries(l.inputs).filter(([k]) => !(data.crops[k] && data.crops[k].growthStages !== null)).map(([k, cells]) => `${cells.length} ${k}`).join(", ");
}

const list: Command = {
  name: "data list",
  summary: "Every crop, mutation and other item id, with its name.",
  usage: ["data list", "data list --rarity legendary"],
  options: [{ flag: "--rarity common|uncommon|rare|epic|legendary", help: "Only mutations of this rarity." }],
  run(_ctx, args) {
    const rarity = typeof args.flags.rarity === "string" ? args.flags.rarity.toLowerCase() : null;
    const mutations: Record<string, Record<string, string>> = {};
    for (const id of data.mutationIds) {
      const m = data.mutations[id];
      if (rarity && m.rarity !== rarity) continue;
      (mutations[m.rarity] ??= {})[id] = m.name;
    }
    if (rarity) {
      if (!Object.keys(mutations).length) throw usage(`No mutations of rarity "${rarity}".`, "Rarities: common, uncommon, rare, epic, legendary.");
      return { mutations };
    }
    const crops: Record<string, string> = {};
    const placedOnly: Record<string, string> = {};
    for (const id of data.cropIds) (data.crops[id].growthStages === null ? placedOnly : crops)[id] = data.crops[id].name;
    return {
      baseCrops: crops,
      placedItemsThatAreNotMutations: placedOnly,
      mutations,
      otherItems: EXTRA_ITEM_IDS,
      effects: Object.fromEntries(Object.entries(data.effects).map(([id, e]) => [id, e.name])),
      grounds: ["farmland", "sand", "soul_sand", "mycelium", "netherrack", "end_stone"],
    };
  },
};

function describeKind(id: string): Record<string, unknown> {
  const crop = data.crops[id];
  const m = data.mutations[id];
  if (!crop && !m) {
    return { id, kind: "item", npcPrice: defaultNpcPrice(data, id), ...(RARE_CROP_ITEMS.includes(id) ? { note: "A Rare Crop: dropped by farming armor (and Ethereal Vine by mutations), scaled by Overbloom." } : {}) };
  }
  const def = (crop ?? m)!;
  const usedBy = data.mutationIds.filter((mid) => data.mutations[mid].requirements.some((r) => r.crop === id)).map((mid) => `${mid} (needs ${data.mutations[mid].requirements.find((r) => r.crop === id)!.count})`);
  const decayDays = decayDaysOf(def);
  const minimum = minimumMutationsOf(id, data);
  const neverDecays = decayDays === 0 || minimum === "infinite";
  const out: Record<string, unknown> = {
    id,
    name: def.name,
    kind: m ? "mutation" : crop.growthStages === null ? "placed item" : "base crop",
    ...(m ? { rarity: m.rarity } : {}),
    size: `${def.size} x ${def.size}`,
    ground: def.ground,
    growthStages: def.growthStages,
    ...(m
      ? {
          requirements: m.requirements.length ? Object.fromEntries(m.requirements.map((r) => [r.crop, r.count])) : "none",
          ...(m.special ? { special: m.special } : {}),
          spawnWeight: m.spawnWeight,
          spawnChanceNote: m.spawnWeight > 0 ? `Chance per roll = weight / max(${SPAWN_POOL_FLOOR}, sum of the weights of everything that can spawn on that cell), before Bioanalysis.` : "Never spawns from the weighted roll; it appears by its special rule.",
          requiresWatering: m.requiresWatering,
        }
      : {}),
    decay: neverDecays ? "never" : { days: decayDays, minimumMutationsFirst: minimum },
    givesEffects: [...def.positiveBuffs, ...def.negativeBuffs],
    lootMultiplier: def.multiplier,
    drops: m ? { [id]: 1, ...m.drops } : crop.drops,
    npcPrice: m ? 0 : defaultNpcPrice(data, id),
    ...(m?.harvestInfo ? { harvestInfo: m.harvestInfo } : {}),
    ...(m?.growingInfo ? { growingInfo: m.growingInfo } : {}),
    ...(usedBy.length ? { requiredBy: usedBy } : {}),
  };
  if (m) out.dropsNote = "A harvest gives the mutation item plus this crop bundle; the bundle scales with Farming Fortune and yield, the item count does not.";
  if (m) out.catalogLayout = catalogLayoutOf(id);
  return out;
}

const show: Command = {
  name: "data show",
  summary: "One crop's or mutation's data: size, ground, requirements, stages, decay, spawn weight, effects, drops, price.",
  usage: ["data show chorus_fruit", "data show \"All-in Aloe\" blastberry wheat"],
  notes: ["Give ids or names, one or several. Requirements count plants in the 8 cells around the target (its ring; larger for a 2 x 2 or 3 x 3 mutation). Effects pass between cells that share an edge."],
  run(_ctx, args) {
    if (!args._.length) throw usage(`"data show" needs at least one id or name.`, `"data list" prints them.`);
    const out = args._.map((a) => describeKind(itemId(a)));
    return out.length === 1 ? out[0] : out;
  },
};

const table: Command = {
  name: "data table",
  summary: "Every mutation on one line each: what it needs around it, size, ground, stages, decay, spawn weight, effects.",
  usage: ["data table", "data table --needs chloronite", "data table --rarity epic"],
  options: [
    { flag: "--rarity common|uncommon|rare|epic|legendary", help: "Only mutations of this rarity." },
    { flag: "--needs KIND", help: "Only mutations whose requirements include this crop or mutation." },
    { flag: "--gives EFFECT", help: "Only mutations that give this effect to their neighbours." },
  ],
  notes: [
    "Columns: needs = plants required in the ring of cells around the target (count each); size in cells per side; stages = growth stages (cycles to fully grown); decay = days on its timer, and when given, how many mutation spawns it must first help create before the timer can remove it (\"never\" = does not decay); weight = spawn weight; gives = effects it passes to the 4 cells sharing an edge.",
    "\"data show ID\" has the rest (drops, special rules, prices).",
  ],
  run(_ctx, args) {
    const rarity = typeof args.flags.rarity === "string" ? args.flags.rarity.toLowerCase() : null;
    const needs = typeof args.flags.needs === "string" ? itemId(args.flags.needs) : null;
    const gives = typeof args.flags.gives === "string" ? args.flags.gives.toLowerCase() : null;
    if (gives && !data.effects[gives]) throw usage(`Unknown effect "${gives}".`, `Effects: ${Object.keys(data.effects).join(", ")}.`);
    const rows: Record<string, string> = {};
    for (const id of data.mutationIds) {
      const m = data.mutations[id];
      if (rarity && m.rarity !== rarity) continue;
      if (needs && !m.requirements.some((r) => r.crop === needs)) continue;
      if (gives && !m.positiveBuffs.includes(gives) && !m.negativeBuffs.includes(gives)) continue;
      const decayDays = decayDaysOf(m);
      const minimum = minimumMutationsOf(id, data);
      const decay = decayDays === 0 || minimum === "infinite" ? "never" : `${decayDays}d${minimum ? ` after helping ${minimum}` : ""}`;
      const req = m.requirements.length ? m.requirements.map((r) => `${r.count} ${r.crop}`).join(" + ") : m.special ? `special: ${m.special}` : "nothing";
      const effectsGiven = [...m.positiveBuffs, ...m.negativeBuffs];
      rows[id] = `${m.rarity} | needs ${req}${m.requirements.length && m.special ? ` (special: ${m.special})` : ""} | ${m.size}x${m.size} ${m.ground} | stages ${m.growthStages} | decay ${decay} | weight ${m.spawnWeight} | gives ${effectsGiven.join(", ") || "nothing"}`;
    }
    if (!Object.keys(rows).length) throw usage("No mutation matches those filters.");
    return { mutations: rows, count: Object.keys(rows).length };
  },
};

const priorities: Command = {
  name: "data priorities",
  summary: "The solver's default priority of every crop and mutation (how reluctant it is to use each as an input).",
  usage: ["data priorities"],
  notes: [
    "A priority is 0 to 100; higher means the solver uses less of that plant when two layouts score the same (0 = no preference, 100 = avoid). Anything not listed is 0: every base crop.",
    "\"solve --priority KIND=N\" replaces one value for one solve and leaves the others at these defaults.",
  ],
  run() {
    const byValue: Record<string, string[]> = {};
    for (const [id, n] of Object.entries(DEFAULT_PRIORITIES as Record<string, number>).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))) (byValue[String(n)] ??= []).push(id);
    // A list, highest first (an object with number keys would print lowest first).
    return { priorities: Object.entries(byValue).sort((a, b) => Number(b[0]) - Number(a[0])).map(([n, ids]) => ({ priority: Number(n), plants: ids })), everythingElse: 0 };
  },
};

const effects: Command = {
  name: "data effects",
  summary: "Every crop effect, what it does and which plants give it.",
  usage: ["data effects"],
  run() {
    const givers = (effect: string) => [...data.cropIds, ...data.mutationIds].filter((id) => {
      const d = data.crops[id] ?? data.mutations[id];
      return d.positiveBuffs.includes(effect) || d.negativeBuffs.includes(effect);
    });
    return {
      effects: Object.fromEntries(
        Object.entries(data.effects).map(([id, e]) => [id, { name: e.name, description: e.description, ...(data.negativeEffects.includes(id) ? { negative: true } : {}), ...(data.improvedOf[id] ? { replacedBy: data.improvedOf[id] } : {}), givenBy: givers(id) }])
      ),
      harvestBountyDrops: HARVEST_BOUNTY,
      notes: [
        "A plant gives its effects to the 4 cells sharing an edge with it. A plant that holds Effect Spread (it stands next to a Wild Rose or another plant that gives effect_spread; \"givenBy\" lists them) also passes on everything else it holds.",
        "Immunity removes every negative effect. An improved effect replaces its base effect; they do not add up.",
        "Yield effects are latched when a plant becomes fully grown (All-in Aloe reads them at harvest instead).",
      ],
    };
  },
};

const layouts: Command = {
  name: "data layouts",
  summary: "The catalog: one producer layout (or flow) per mutation, the plot design that grows it. --save writes one as a flows file.",
  usage: ["data layouts", "data layouts --save blastberry=blastberry.flows.json", "data layouts --save all_in_aloe=aloe.flows.json --save thunderling=th.flows.json"],
  options: [{ flag: "--save MUTATION=FILE ...", help: "Write that mutation's producer to FILE as a one-plot flows file (a layout becomes a one-step flow), to edit or run. Repeatable." }],
  notes: [
    "Each line: spots (target cells) | what it places that is not a base crop (mutation inputs must be grown on other plots or bought) | the layout code (give it to any command, or open https://greenhouse.skyshards.com/designer?layout=CODE).",
    "These are the layouts \"upkeep\" grows each input with. They are the best known dedicated design per mutation (2026-10 designs, re-checked 2026-11-21), each for one plot and meant for all 3. Blastberry and Shellfruit are flows, not layouts.",
  ],
  run(ctx, args) {
    const saves = pairs(flagList(args, "save"), "save");
    if (saves.length) {
      const written: Record<string, string> = {};
      for (const [k, file] of saves) {
        const id = mutationId(k);
        const p = catalogProducer(id);
        if (!p) throw usage(`${data.mutations[id].name} has no catalog producer.`, NO_PRODUCER[id] ?? `"data layouts" lists the ones there are.`);
        const path = ctx.resolve(file);
        ctx.writeText(path, `${JSON.stringify(producerFlowsFile(p), null, 1)}\n`);
        written[id] = path;
      }
      return { saved: written, next: "Each file is one plot; \"run FILE --plots 3 --stock plenty\" measures it, \"flows show FILE\" describes it." };
    }
    const rows: Record<string, string> = {};
    for (const id of CATALOG_IDS) {
      const p = catalogProducer(id)!;
      if (p.kind === "flow") {
        rows[id] = `flow | ${id === "blastberry" ? "batch harvest, 2 steps" : "3-step loop with a script"} | "--save ${id}=FILE" writes it`;
        continue;
      }
      const special = specialInputs(p.code);
      rows[id] = `${p.spots} spots | ${special || "base crops only"} | ${p.code}`;
    }
    return { producers: rows, count: CATALOG_IDS.length, noProducer: NO_PRODUCER };
  },
};

export const DATA_COMMANDS: Command[] = [list, table, show, effects, priorities, layouts];
