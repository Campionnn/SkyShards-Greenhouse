/**
 * Bazaar prices for the agent CLI. Normal-profile coins need them; ironman never does.
 *
 * Prices come from Hypixel's public Bazaar endpoint (the one the Simulator page reads, no key) or
 * from a file saved by the `prices` command, so a comparison can be repeated at the same prices.
 */
import { DEFAULT_BAZAAR_PRICING, parseBazaar, type BazaarPricing, type BazaarQuote, type BazaarSnapshot } from "../simulator/economy/bazaar";
import { BAZAAR_URL, choiceFlag, CliError, flag, flagList, isRecord, itemId, numFlag, pairs, readJson, type Args, type Ctx, type OptionDoc } from "./core";

export type Quotes = Record<string, BazaarQuote>;

export const PRICE_OPTIONS: OptionDoc[] = [
  { flag: "--prices live|FILE", help: "Normal profile: Bazaar prices to value the run with. \"live\" (default) fetches Hypixel's Bazaar now; a file saved by the \"prices\" command repeats earlier prices." },
  { flag: "--buy instant|order", help: "Normal profile: what a purchase pays, an instant buy (default) or a buy order." },
  { flag: "--sell order|instant", help: "Normal profile: what a sale receives, a sell order (default) or an instant sell." },
  { flag: "--tax PERCENT", help: "Normal profile: Bazaar sales tax (default 1)." },
  { flag: "--price ITEM=COINS ...", help: "Normal profile: a what-if price for one item, on top of the prices used: ITEM=2700000 sets what one costs and what one sells for (before tax), ITEM=x0.85 scales today's price (15% lower). Repeatable. For \"how far can the price fall before another pick wins\"." },
];

export interface Priced {
  quotes: Quotes;
  pricing: BazaarPricing;
  /** For the result: where the prices came from and how old they are. */
  describe: { source: string; lastUpdated: string | null; buy: string; sell: string; taxPercent: number; whatIf?: Record<string, string> };
}

export function pricingFromArgs(args: Args): BazaarPricing {
  return {
    buy: choiceFlag(args, "buy", ["instant", "order"] as const, DEFAULT_BAZAAR_PRICING.buy),
    sell: choiceFlag(args, "sell", ["order", "instant"] as const, DEFAULT_BAZAAR_PRICING.sell),
    taxPercent: numFlag(args, "tax", DEFAULT_BAZAAR_PRICING.taxPercent, 0, 100)!,
  };
}

export async function fetchBazaar(ctx: Ctx): Promise<BazaarSnapshot> {
  let res: Response;
  try {
    res = await ctx.fetch(BAZAAR_URL, { headers: { "User-Agent": "skyshards-greenhouse-agent" } });
  } catch (e) {
    throw new CliError("Could not reach Hypixel's Bazaar API.", { hint: `Check the network, or pass --prices FILE with prices saved earlier by "prices --out FILE". (${e instanceof Error ? e.message : String(e)})` });
  }
  if (!res.ok) throw new CliError(`Hypixel's Bazaar API answered ${res.status}.`, { hint: "Try again in a minute, or pass --prices FILE." });
  try {
    return parseBazaar(await res.json());
  } catch {
    throw new CliError("Hypixel's Bazaar API sent an answer that is not a Bazaar listing.");
  }
}

/** A snapshot from a file: one saved by `prices`, a raw Bazaar response, or { item: {buy, sell} }. */
export function snapshotFromFile(ctx: Ctx, path: string): BazaarSnapshot {
  const raw = readJson(ctx, path, "prices file");
  if (!isRecord(raw)) throw new CliError(`The prices file ${path} must hold a JSON object.`);
  if (raw.success === true && raw.products) return parseBazaar(raw);
  const body = isRecord(raw.quotes) ? raw.quotes : raw;
  const quotes: Quotes = {};
  for (const [item, q] of Object.entries(body)) {
    if (!isRecord(q)) continue;
    const num = (v: unknown) => (typeof v === "number" && v > 0 ? v : null);
    // The saved form uses the engine's names; { buy, sell } is the API snapshot's form.
    quotes[item] = { lowestSellOffer: num(q.lowestSellOffer ?? q.buy), highestBuyOrder: num(q.highestBuyOrder ?? q.sell) };
  }
  if (!Object.keys(quotes).length) throw new CliError(`The prices file ${path} has no prices in it.`, { hint: `Save one with "prices --out FILE".` });
  return { lastUpdated: typeof raw.lastUpdated === "number" ? raw.lastUpdated : 0, quotes };
}

/** Prices for a normal-profile valuation, from --prices (default live). */
export async function pricesFromArgs(ctx: Ctx, args: Args): Promise<Priced> {
  const source = flag(args, "prices") ?? "live";
  const pricing = pricingFromArgs(args);
  const snap = source === "live" ? await fetchBazaar(ctx) : snapshotFromFile(ctx, source);
  // --price ITEM=COINS | ITEM=xFACTOR: what-if prices on top of the snapshot.
  const overrides: Record<string, string> = {};
  const quotes: Quotes = { ...snap.quotes };
  for (const [k, v] of pairs(flagList(args, "price").flatMap((s) => s.split(",")).map((s) => s.trim()).filter(Boolean), "price")) {
    const item = itemId(k);
    const scale = /^x\s*(\d+(?:\.\d+)?)$/i.exec(v.trim());
    const fixed = scale ? null : Number(v);
    if (!scale && !(Number.isFinite(fixed) && (fixed as number) > 0)) throw new CliError(`--price ${k}=${v}: give coins (2700000) or a factor (x0.85).`, { code: 2 });
    const q = quotes[item];
    if (scale) {
      if (!q) throw new CliError(`--price ${k}=${v}: ${item} has no Bazaar price to scale.`, { code: 2, hint: "Give coins instead of a factor." });
      const f = Number(scale[1]);
      quotes[item] = { lowestSellOffer: q.lowestSellOffer === null ? null : q.lowestSellOffer * f, highestBuyOrder: q.highestBuyOrder === null ? null : q.highestBuyOrder * f };
      overrides[item] = `today's price x ${f}`;
    } else {
      quotes[item] = { lowestSellOffer: fixed, highestBuyOrder: fixed };
      overrides[item] = `${fixed} coins (to buy, and to sell before tax)`;
    }
  }
  return {
    quotes,
    pricing,
    describe: {
      source: source === "live" ? "Hypixel Bazaar, fetched now" : `file ${source}`,
      lastUpdated: snap.lastUpdated ? new Date(snap.lastUpdated).toISOString() : null,
      buy: pricing.buy === "instant" ? "instant buy" : "buy order",
      sell: pricing.sell === "order" ? "sell order" : "instant sell",
      taxPercent: pricing.taxPercent,
      ...(Object.keys(overrides).length ? { whatIf: overrides } : {}),
    },
  };
}

/** Prices when the scenario is on the normal profile (ironman needs none: null). */
export async function pricedFor(ctx: Ctx, args: Args, profile: string | undefined): Promise<Priced | null> {
  if (profile === "normal") return pricesFromArgs(ctx, args);
  for (const name of ["prices", "buy", "sell", "tax", "price"]) {
    if (name in args.flags) throw new CliError(`--${name} only applies on the normal profile.`, { code: 2, hint: "Add --profile normal, or drop the option: ironman is valued at NPC prices." });
  }
  return null;
}
