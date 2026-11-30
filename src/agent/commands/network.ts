/**
 * Commands that read the network: current Bazaar prices (Hypixel's public Bazaar endpoint) and a
 * player's greenhouse stats (the SkyShards API's import, the one the site's "Import from Hypixel"
 * uses). Both are plain GET requests; nothing is ever sent on the player's behalf.
 */
import {
  DEFAULT_PLAYER_STATS,
  COMPACTED_CROPS,
  isBazaarItem,
  RARE_CROP_ITEMS,
  RARE_DROP_ITEMS,
  unitPrices,
  type PlayerStats,
} from "../../simulator";
import {
  IMPORT_FIELDS,
  importedFields,
  isValidUsername,
  manualAddAt,
  manualValue,
  normalizeResponse,
  profileLabel,
  statsPatchFromImport,
  type GreenhouseStatsResponse,
  type ManualChoices,
  type ManualSource,
  type ManualValue,
} from "../../services/playerImport";
import { nameOf } from "../../components/simulator/format";
import { API_URL, CliError, data, fetchJson, flag, flagList, flagOn, isRecord, itemId, pairs, sig, usage, type Args, type Command, type Ctx } from "../core";
import { fetchBazaar, pricingFromArgs, snapshotFromFile } from "../prices";

// ---- prices --------------------------------------------------------------------------------------

const SUPPLIES = ["dead_plant", "fermento"];

/** The items "prices" lists: every mutation and the placed supplies; `all` adds the crops and rare drops. */
function priceItems(args: Args): string[] {
  const raw = flag(args, "items");
  const base = [...data.mutationIds, ...SUPPLIES];
  if (raw === undefined) return base;
  if (raw.trim().toLowerCase() === "all") {
    const crops = data.cropIds.filter((id) => isBazaarItem(id) && !SUPPLIES.includes(id));
    return [...new Set([...base, ...crops, ...RARE_CROP_ITEMS, ...RARE_DROP_ITEMS].filter(isBazaarItem))];
  }
  const out: string[] = [];
  for (const part of raw.split(",").map((s) => s.trim()).filter(Boolean)) {
    const id = itemId(part);
    if (!isBazaarItem(id)) throw usage(`${id} is not sold on the Bazaar.`, "Fire, Jerryflower and All-in Aloe fragments have no Bazaar price.");
    if (!out.includes(id)) out.push(id);
  }
  if (!out.length) throw usage("--items needs at least one item, or \"all\".");
  return out;
}

const prices: Command = {
  name: "prices",
  summary: "Current Bazaar prices of greenhouse items: what one sells for and what one costs, and a file to repeat them later.",
  usage: ["prices", "prices --items chorus_fruit,shellfruit,wheat", "prices --items all --sell instant", "prices --save prices.json", "prices --prices prices.json --items stoplight_petal"],
  options: [
    { flag: "--items LIST", help: "Items to show, comma-separated ids or names (default: every mutation item and the placed supplies; \"all\" adds the crops and rare drops)." },
    { flag: "--buy instant|order", help: "What a purchase pays: an instant buy (default) or a buy order." },
    { flag: "--sell order|instant", help: "What a sale receives: a sell order (default) or an instant sell." },
    { flag: "--tax PERCENT", help: "Bazaar sales tax taken from every sale (default 1)." },
    { flag: "--save FILE", help: "Write the whole snapshot (every item) to FILE; pass it later as --prices FILE to get the same numbers again." },
    { flag: "--prices FILE", help: "Read a snapshot saved earlier instead of fetching: the prices a run with --prices FILE used." },
  ],
  notes: [
    "sell is what one unit brings after tax on the chosen sell side; buy is what one costs on the chosen buy side (purchases are untaxed). An empty side of the book falls back to the other side.",
    "sellFrom \"npc\" means the NPC price is higher than the Bazaar's and the simulator sells to the NPC instead; mutation items have no NPC price.",
    "Base crops are priced from their double-compacted Bazaar product (e.g. Enchanted Hay Bale for wheat) divided by 25,600, the crops in one, because raw crops barely trade on the Bazaar. The crops are never bought.",
    "Ironman runs never use these prices: they value everything at NPC prices, with mutation items worth 0.",
  ],
  async run(ctx, args) {
    if (args._.length) throw usage(`"prices" takes no arguments.`, `Use --items ${args._.join(",")}.`);
    const items = priceItems(args);
    const pricing = pricingFromArgs(args);
    const from = flag(args, "prices");
    const snap = from !== undefined && from !== "live" ? snapshotFromFile(ctx, from) : await fetchBazaar(ctx);
    const rows: Record<string, unknown> = {};
    const missing: string[] = [];
    for (const id of items) {
      if (!snap.quotes[id]) {
        missing.push(id);
        continue;
      }
      const u = unitPrices(data, id, snap.quotes, pricing);
      const crop = COMPACTED_CROPS[id];
      rows[id] = { sell: sig(u.sell, 4), sellFrom: u.sellFrom, ...(u.buy !== null && !crop ? { buy: sig(u.buy, 4) } : {}), ...(crop ? { from: `${crop.name} / ${crop.per.toLocaleString("en-US")}` } : {}) };
    }
    const out: Record<string, unknown> = {
      snapshotTime: snap.lastUpdated ? new Date(snap.lastUpdated).toISOString() : null,
      ...(from !== undefined && from !== "live" ? { source: `file ${from}` } : {}),
      pricing: { buy: pricing.buy === "instant" ? "instant buy" : "buy order", sell: pricing.sell === "order" ? "sell order" : "instant sell", taxPercent: pricing.taxPercent },
      items: rows,
    };
    if (missing.length) out.noQuote = missing.map((id) => `${id} (${nameOf(id)})`);
    const save = flag(args, "save");
    if (save !== undefined) {
      ctx.writeText(ctx.resolve(save), `${JSON.stringify({ kind: "skyshards-bazaar-snapshot", lastUpdated: snap.lastUpdated, quotes: snap.quotes }, null, 1)}\n`);
      out.saved = `Wrote the snapshot of ${Object.keys(snap.quotes).length} items to ${save}. Pass --prices ${save} to a command on the normal profile to value it at these prices again.`;
    }
    return out;
  },
};

// ---- stats import --------------------------------------------------------------------------------

const UUID_RE = /^[0-9a-f]{8}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{12}$/i;

async function fetchStats(ctx: Ctx, name: string, profileId?: string): Promise<GreenhouseStatsResponse> {
  const query = profileId ? `?${new URLSearchParams({ profile: profileId })}` : "";
  const url = `${API_URL}/skyshards/greenhouse-stats/${encodeURIComponent(name)}${query}`;
  let body: unknown;
  try {
    body = await fetchJson(ctx, url, "the SkyShards stats API");
  } catch (e) {
    if (!(e instanceof CliError)) throw e;
    const status = e.extra?.status;
    if (status === 404) {
      throw /profile/i.test(e.message)
        ? new CliError(`${name} has no SkyBlock profile${profileId ? ` with id ${profileId}` : "s"}.`, { hint: profileId ? "Run without --profile to see the profiles." : "Check the spelling, or try another player." })
        : new CliError(`Player "${name}" not found.`, { hint: "Check the Minecraft username's spelling." });
    }
    if (status === 429) throw new CliError("Too many imports right now.", { hint: "Wait a minute and try again." });
    if (status === 502) throw new CliError("Hypixel did not answer the SkyShards server.", { hint: "Try again in a moment." });
    if (status === 503) throw new CliError("Importing stats is unavailable right now.", { hint: "Try again later, or enter stats by hand with --stat KEY=VALUE." });
    throw e;
  }
  if (!isRecord(body)) throw new CliError("The SkyShards stats API sent an unreadable answer.");
  return normalizeResponse(body as Partial<GreenhouseStatsResponse>, name);
}

/** How much a source adds at a value, as one number to order its settings by (fortune, Overbloom, Evergreen in percent). */
function addSize(s: ManualSource, value: ManualValue): number {
  const add = manualAddAt(s, value);
  return (add.farmingFortune ?? 0) + (add.overbloom ?? 0) + (add.evergreenChip ?? 0) * 100 + Object.values(add.cropFortune ?? {}).reduce((a, b) => a + (b ?? 0), 0) + ((add.hyperchargeMultiplier ?? 1) - 1) * 100;
}

/** The setting of a source that adds least: "off", none, or the weaker of two states that have no off. */
export function lowestSetting(s: ManualSource): ManualValue {
  if (s.input === "number") return s.number!.min;
  return s.options!.reduce((best, o) => (addSize(s, o.value) < addSize(s, best.value) ? o : best)).value;
}

/**
 * --manual ID=VALUE pairs, each checked against the response's sources. --no-temporary first puts
 * every source of the "temporary" group at the setting that adds least; a --manual for one of them
 * still wins.
 */
function manualChoices(args: Args, sources: readonly ManualSource[]): ManualChoices {
  const out: ManualChoices = {};
  if (flagOn(args, "no-temporary")) for (const s of sources) if (s.group === "temporary") out[s.id] = lowestSetting(s);
  for (const [id, raw] of pairs(flagList(args, "manual"), "manual")) {
    const s = sources.find((x) => x.id === id) ?? sources.find((x) => x.id.toLowerCase() === id.toLowerCase());
    if (!s) throw usage(`--manual: this player's import has no source "${id}".`, sources.length ? `Sources: ${sources.map((x) => x.id).join(", ")}.` : "This import has no manual sources.");
    let value: ManualValue | undefined;
    if (s.input === "select") {
      value = s.options!.find((o) => String(o.value).toLowerCase() === raw.toLowerCase())?.value;
      if (value === undefined) throw usage(`--manual ${s.id}: "${raw}" is not one of its options.`, `Options: ${s.options!.map((o) => `${o.value} (${o.label})`).join(", ")}.`);
    } else {
      const n = Number(raw);
      const spec = s.number!;
      if (!Number.isFinite(n) || n < spec.min || n > spec.max) throw usage(`--manual ${s.id}: "${raw}" must be a number from ${spec.min} to ${spec.max}.`);
      value = n;
    }
    out[s.id] = value;
  }
  return out;
}

function manualOut(s: ManualSource, choices: ManualChoices): Record<string, unknown> {
  const current = manualValue(s, choices);
  return {
    id: s.id,
    label: s.label,
    group: s.group,
    ...(s.condition ? { when: s.condition } : {}),
    current,
    ...(s.input === "select"
      ? { options: s.options!.map((o) => `${String(o.value)} = ${o.label}`).join(" | ") }
      : { range: `${s.number!.min} to ${s.number!.max}${s.number!.unit ? ` ${s.number!.unit}` : ""}` }),
    ...(s.hint ? { hint: s.hint } : {}),
  };
}

/** What a line of `missing` means for the numbers. */
function missingNote(fieldsRead: readonly string[]): string | null {
  const importable = IMPORT_FIELDS.map((f) => f.key).filter((k) => k in DEFAULT_PLAYER_STATS);
  const notRead = importable.filter((k) => !fieldsRead.includes(k));
  const never = Object.keys(DEFAULT_PLAYER_STATS).filter((k) => k !== "startTimeOfDay" && !importable.includes(k));
  const parts: string[] = [];
  if (notRead.length) parts.push(`Not read for this player, so kept at the site's maximum: ${notRead.join(", ")}.`);
  if (never.length) parts.push(`The import never sets ${never.join(", ")} (kept at the site's default: ${never.map((k) => `${k} ${JSON.stringify((DEFAULT_PLAYER_STATS as unknown as Record<string, unknown>)[k])}`).join(", ")}).`);
  if (!parts.length) return null;
  parts.push("If the player's are lower, ask them and set --stat KEY=VALUE in the simulation commands.");
  return parts.join(" ");
}

const statsImport: Command = {
  name: "stats import",
  summary: "A player's greenhouse stats from Hypixel (the site's \"Import from Hypixel\"), as a stats file the simulation commands accept.",
  usage: ["stats import <username>", "stats import <username> --profile Banana --save me.json", "stats import <username> --manual gardenFortuneUpgrade=6 --manual harvestHarbinger=off"],
  options: [
    { flag: "--profile NAME|ID", help: "Which SkyBlock profile: its fruit name (e.g. Banana) or its id. Default: the one Hypixel marks selected." },
    { flag: "--manual ID=VALUE ...", help: "Set a source the API can't read (the list is in the output under manualSources), e.g. --manual gardenFortuneUpgrade=6. Repeatable." },
    { flag: "--no-temporary", help: "Count no temporary buff (potions, cakes, Pesthunter, mixins, the day's Solar Power and the like): every source of the \"temporary\" group is set to what adds least. The realistic choice for a player who does not keep them up; a --manual for one of them still wins." },
    { flag: "--save FILE", help: "Write the result to FILE; use it as --stats FILE (and --stock owned for the items) in the simulation commands." },
  ],
  notes: [
    "playerStats is the complete stats object the simulator would use: the site's defaults (the maximum of every stat) with the imported values on top, exactly as the page's import sets them. Stats the API cannot see stay at their maximum, and so do the manual sources until you set them with --manual: ask the player for those.",
    "The manual sources include temporary buffs, and by default every one counts as always on, which can add several hundred Farming Fortune: an upper bound. \"temporaryBuffs\" in the output says how much they add; --no-temporary gives the figure without them.",
    "items lists the greenhouse items the player owns (sacks, ender chest, backpacks, inventory) when their Inventory API is on; \"--stock owned\" starts a simulation from them.",
    "The request goes to the SkyShards API (which reads Hypixel); nothing is sent on the player's behalf.",
  ],
  async run(ctx, args) {
    if (args._.length !== 1) throw usage(`"stats import" takes one Minecraft username.`);
    const name = args._[0].trim();
    if (!isValidUsername(name)) throw usage(`"${args._[0]}" is not a Minecraft username.`, "A username has letters, digits and _, up to 25 characters.");
    const wanted = flag(args, "profile")?.trim();
    let resp = await fetchStats(ctx, name, wanted && UUID_RE.test(wanted) ? wanted : undefined);
    if (wanted && !UUID_RE.test(wanted)) {
      const hit = resp.profiles.find((p) => p.cuteName.toLowerCase() === wanted.toLowerCase());
      if (!hit) throw new CliError(`${resp.username} has no profile named "${wanted}".`, { hint: `Profiles: ${resp.profiles.map((p) => `${profileLabel(p)} (${p.profileId})`).join(", ") || "none"}.` });
      if (hit.profileId !== resp.profileId) resp = await fetchStats(ctx, name, hit.profileId);
    }
    const choices = manualChoices(args, resp.manual ?? []);
    const patch = statsPatchFromImport(resp, undefined, choices);
    const playerStats: PlayerStats = { ...DEFAULT_PLAYER_STATS, ...patch };
    const fields = importedFields(resp, choices);
    const used = resp.profiles.find((p) => p.profileId === resp.profileId);
    const others = resp.profiles.filter((p) => p.profileId !== resp.profileId).map((p) => `${profileLabel(p)} (${p.profileId})`);
    const out: Record<string, unknown> = {
      username: resp.username,
      profile: used ? { name: profileLabel(used), id: used.profileId } : { id: resp.profileId },
      ...(others.length ? { otherProfiles: others } : {}),
      playerStats,
      imported: Object.fromEntries(fields.map((f) => [f.field.key, f.display])),
    };
    if (resp.missing?.length) out.missing = resp.missing;
    const note = missingNote(fields.map((f) => f.field.key));
    if (note) out.notImported = note;
    const sources = resp.manual ?? [];
    if (sources.length) {
      out.manualSources = sources.map((s) => manualOut(s, choices));
      out.manualNote = `These ${sources.length} sources can't be read from the API and count at their maximum unless set with --manual ID=VALUE${Object.keys(choices).length ? ` (set here: ${Object.keys(choices).join(", ")})` : ""}.`;
      const temporary = sources.filter((s) => s.group === "temporary");
      if (temporary.length) {
        // What the temporary group adds as set now, against its lowest settings (general Farming Fortune only: the headline stat).
        const ff = (pick: (s: ManualSource) => ManualValue) => temporary.reduce((n, s) => n + (manualAddAt(s, pick(s)).farmingFortune ?? 0), 0);
        const now = ff((s) => manualValue(s, choices));
        const least = ff(lowestSetting);
        out.temporaryBuffs = flagOn(args, "no-temporary")
          ? `Off (--no-temporary): the ${temporary.length} temporary sources count at their lowest setting (${sig(now, 4)} Farming Fortune from them).`
          : `The ${temporary.length} temporary sources count as always on: ${sig(now - least, 4)} Farming Fortune more than with all of them off. That is an upper bound; for a player who does not keep them up, import again with --no-temporary.`;
      }
    }
    if (resp.items === null) out.items = null;
    else if (resp.items) out.items = Object.fromEntries(Object.entries(resp.items).sort((a, b) => b[1] - a[1]));
    if (resp.items === null) out.itemsNote = "The player's Inventory API is off, so their items can't be read (\"--stock owned\" won't work with this file).";
    const save = flag(args, "save");
    if (save !== undefined) {
      ctx.writeText(ctx.resolve(save), `${JSON.stringify(out, null, 2)}\n`);
      out.saved = `Wrote ${save}. Use --stats ${save}${resp.items ? ` (and --stock owned for the items)` : ""} in "run", "sweep", "compare" and the other simulation commands, or "leaderboard list --stats ${save}".`;
    }
    return out;
  },
};

export const NETWORK_COMMANDS: Command[] = [prices, statsImport];
