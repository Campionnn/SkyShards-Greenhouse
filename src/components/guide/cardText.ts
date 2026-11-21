/**
 * Pure helpers for the plot cards' words and choices (PlotCard.tsx, cardParts.tsx): the headline,
 * the confirm button's label, which farms lose inputs, the farm's chores, and the stop line's
 * fallback when the page has no `cardTarget` for a card.
 */
import { farmTips, type CardTarget, type Explanation, type HeldProduct, type ItemCount, type PlotOutcome, type ScriptKnobs, type Verb, type WaitFor } from "../../guide";

/**
 * Farms whose placed inputs often decay or get destroyed between visits
 * (research/guide-rework/playtest/autoplay/SUMMARY.md §3a). On these the confirm button itself is
 * the claim: "All 8 Dead Plant there" or "Some missing", one tap either way (ux-review P0-1).
 */
/**
 * Farms where the autoplay study saw placed inputs lost most often (devourer roots, blasts, decay).
 * Since the replay (research/guide-rework/replay/report.md P1-2: 3 of 4 decays hit other farms),
 * every Keep card with paid inputs makes the claim on its button; this set only adds the "often
 * decay" line under the picture.
 */
export const LOSSY_FARMS: ReadonlySet<string> = new Set(["commons", "devourer", "blast-cheese", "blast-cheese-cheese", "chorus", "soggybud"]);

export const isLossy = (farmId: string): boolean => LOSSY_FARMS.has(farmId);

/** "a", "a and b", "a, b and c". */
export function listText(parts: string[]): string {
  if (parts.length <= 1) return parts[0] ?? "";
  return `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}`;
}

/** "8 Dead Plant", "8 Dead Plant and 6 Gloomgourd". */
export function countsText(items: ItemCount[], name: (id: string) => string): string {
  return listText(items.map((x) => `${x.count} ${name(x.item)}`));
}

/** "Plot 2", "Plots 2 and 3". */
export const plotList = (ids: number[]): string => (ids.length === 1 ? `Plot ${ids[0]}` : `Plots ${listText(ids.map(String))}`);

/** Sum of a count map, ignoring anything that isn't a positive number. */
export function totalOf(counts: Readonly<Record<string, number>> | undefined): number {
  return Object.values(counts ?? {}).reduce((s, n) => s + (Number.isFinite(n) && n > 0 ? n : 0), 0);
}

/**
 * "Also got here" for hand-entry players: what the farm the plot is on grows, plus Fermento (Jellybean
 * breaks drop it), minus what the card already counts elsewhere (a chore's own count, the Zombud
 * counter). Harvests made while doing the card that no other field asks about (replay visits 7–20).
 */
export function alsoGotItems(grows: string[], countedElsewhere: Iterable<string>): string[] {
  const skip = new Set(countedElsewhere);
  return [...new Set([...grows, "fermento"])].filter((item) => !skip.has(item));
}

export function tally(kinds: string[]): ItemCount[] {
  const map = new Map<string, number>();
  for (const k of kinds) map.set(k, (map.get(k) ?? 0) + 1);
  return [...map].map(([item, count]) => ({ item, count })).sort((a, b) => b.count - a.count);
}

/** "37 base crops", "31 base crops and 6 fire", "4 fire". */
export function freeLabel(free: ItemCount[]): string {
  const fire = free.filter((f) => f.item === "fire").reduce((n, f) => n + f.count, 0);
  const crops = free.filter((f) => f.item !== "fire").reduce((n, f) => n + f.count, 0);
  return [crops ? `${crops} base crop${crops === 1 ? "" : "s"}` : "", fire ? `${fire} fire` : ""].filter(Boolean).join(" and ");
}

/**
 * A kept farm that places items because inputs are gone (the player said so, and the stock covers
 * them): the card becomes "Re-place 8 Dead Plant" with "Re-placed them" (+ "Back" when the player
 * reported it on this card). A kept farm that harvests and places again on its own (Shellfruit popped
 * and re-primed) is not a repair.
 */
export function isRepair(verb: Verb, outcome: Pick<PlotOutcome, "spent" | "harvested">, missingTotal: number): boolean {
  return verb === "stay" && outcome.spent.length > 0 && (missingTotal > 0 || outcome.harvested.length === 0);
}

/** The card's instruction: "Re-place 8 Dead Plant" for a repair, explain()'s headline otherwise. */
export function cardHeadline(ex: Explanation, outcome: Pick<PlotOutcome, "spent">, repair: boolean, name: (id: string) => string): string {
  return repair ? `Re-place ${countsText(outcome.spent, name)}` : ex.headline;
}

/** The claim on a lossy farm's button: "All 8 Dead Plant there", "All 60 inputs there". */
export function claimText(cost: ItemCount[], name: (id: string) => string): string {
  if (cost.length === 1) return `All ${cost[0].count} ${name(cost[0].item)} there`;
  return `All ${totalOf(Object.fromEntries(cost.map((c) => [c.item, c.count])))} inputs there`;
}

export interface ConfirmText {
  /** The short label on the button. */
  text: string;
  /** Its accessible name: says which plot and what is true afterwards. */
  aria: string;
}

/**
 * The confirm button (approved renames, 2026-11-20): Done → "Checked Plot N", Did it → "Built it";
 * a repair says "Re-placed them"; a lossy Keep's button is the claim itself.
 */
export function confirmText(
  verb: Verb,
  plotId: number,
  farmName: string,
  opts: { repair?: boolean; claim?: string; spent?: string } = {},
): ConfirmText {
  if (verb === "stay") {
    if (opts.repair) return { text: "Re-placed them", aria: `Re-placed them: Plot ${plotId}${opts.spent ? `, ${opts.spent} back on ${farmName}` : ""}` };
    if (opts.claim) return { text: opts.claim, aria: `Checked Plot ${plotId}: ${opts.claim.charAt(0).toLowerCase()}${opts.claim.slice(1)} on ${farmName}` };
    return { text: `Checked Plot ${plotId}`, aria: `Checked Plot ${plotId}: it stays on ${farmName}` };
  }
  if (verb === "switch" || verb === "rebuild") return { text: "Built it", aria: `Built it: Plot ${plotId} is on ${farmName}` };
  if (verb === "clear") return { text: "Cleared it", aria: `Cleared it: Plot ${plotId} is empty farmland` };
  return { text: `Checked Plot ${plotId}`, aria: `Checked Plot ${plotId}: left as it is` };
}

/** The badge beside "Plot N". */
export function badgeOf(verb: Verb, repair: boolean): { label: string; warn: boolean } {
  switch (verb) {
    case "stay":
      return repair ? { label: "Repair", warn: true } : { label: "Keep", warn: false };
    case "switch":
      return { label: "Switch", warn: false };
    case "rebuild":
      return { label: "Rebuild", warn: true };
    case "clear":
      return { label: "Clear", warn: false };
    case "wait":
      return { label: "Wait", warn: false };
    case "supplies":
      return { label: "Needs supplies", warn: true };
    default:
      return { label: "Done", warn: false };
  }
}

// ---------------------------------------------------------------- chores

/** A chore whose count adds stock on confirm (Jellybeans broken, Aloe fragments, Shellfruit popped). */
export interface CountChore {
  kind: "count";
  id: "jelly" | "aloe" | "shellfruit";
  /** The item the count adds to the stock. */
  item: string;
  title: string;
  hint: string;
  /** The stepper's visible label. */
  label: string;
  initial: number;
  /** Of the count, placed again on this plot this visit (already credited by the confirm). */
  selfFunded: number;
}

export type Chore = CountChore | { kind: "zombud" } | { kind: "devourer" } | { kind: "tip"; text: string };

export interface ChoreArgs {
  /** The destination farm's products and placed inputs. */
  products: string[];
  cost: string[];
  knobs: ScriptKnobs;
  /** The plot keeps its farm (the farm's own chores only apply to a standing farm). */
  keep: boolean;
  outcome: Pick<PlotOutcome, "harvested" | "selfFunded">;
  /** Zombuds per harvest on this farm when the plot keeps a Zombud farm (`zombudYield`), else 0. */
  zombudPerHarvest: number;
  /** A kept Devourer farm: ask whether it was harvested or decayed. */
  devourer: boolean;
}

/**
 * The farm's chores as card steps, above the stop line. Chores that add stock get a count of their
 * own (so a mid-visit harvest has a home on the card, no second import); the others stay text.
 */
export function farmChores({ products, cost, knobs, keep, outcome, zombudPerHarvest, devourer }: ChoreArgs): Chore[] {
  const chores: Chore[] = [];
  const has = (id: string) => products.includes(id);
  const handled = new Set<string>();
  let placed = cost;
  const popped = outcome.harvested.find((h) => h.item === "shellfruit")?.count ?? 0;
  if (popped > 0) {
    chores.push({
      kind: "count",
      id: "shellfruit",
      item: "shellfruit",
      title: "Pop the Shellfruit: break the Blastberries, then harvest the Shellfruit",
      hint: "Wait until every placed Blastberry is primed (one cycle after placing). Each Turtlellini caught in two blasts becomes a Shellfruit.",
      label: "Shellfruit harvested",
      initial: popped,
      selfFunded: outcome.selfFunded.find((s) => s.item === "shellfruit")?.count ?? 0,
    });
    handled.add("shellfruit");
    placed = cost.filter((c) => c !== "blastberry" && c !== "turtlellini");
  }
  if (keep && has("magic_jellybean")) {
    chores.push({
      kind: "count",
      id: "jelly",
      item: "magic_jellybean",
      title: `Break Magic Jellybeans at stage ${knobs.jellyStage} or higher`,
      hint: `Each Jellybean gives 1 at stage ${knobs.jellyStage}. Don't wait for stage 120: the plan never needs it.`,
      label: "Broken this visit",
      // Drops are the player's to count: start at 0 ("never add random harvests").
      initial: 0,
      selfFunded: 0,
    });
    handled.add("magic_jellybean");
  }
  if (keep && has("all_in_aloe")) {
    chores.push({
      kind: "count",
      id: "aloe",
      item: "all_in_aloe_fragment",
      title: `Break All-in Aloe at stage ${knobs.aloeStage} or higher`,
      hint: "Each harvest drops fragments, and 9 fragments make 1 All-in Aloe.",
      label: "Fragments this visit",
      initial: 0,
      selfFunded: 0,
    });
    handled.add("all_in_aloe");
  }
  if (keep && zombudPerHarvest > 0) {
    chores.push({ kind: "zombud" });
    handled.add("zombud");
  }
  if (keep && devourer) chores.push({ kind: "devourer" });
  if (keep) for (const text of farmTips(products.filter((p) => !handled.has(p)), placed, knobs)) chores.push({ kind: "tip", text });
  return chores;
}

// ---------------------------------------------------------------- the stop line

/**
 * The stop line when the page has no `cardTarget` for a card: the script's own hold list
 * (`outcome.waitFor`), slowest first by the share still to go. No consumers, stay or plan uses.
 */
export function stopFromWaitFor(plotId: number, farm: string, waitFor: WaitFor[]): CardTarget {
  const held: HeldProduct[] = waitFor
    .filter((w) => w.target > 0 && w.target > w.have)
    .map((w) => ({ item: w.item, have: w.have, mark: w.target, toGo: w.target - w.have, cyclesToGo: 0, sinceLast: null, consumers: [], spare: 0, usesAfter: null }))
    .sort((a, b) => b.toGo / b.mark - a.toGo / a.mark || b.toGo - a.toGo || a.item.localeCompare(b.item));
  return { plotId, farm, kind: held.length ? "until" : "none", binding: held[0] ?? null, held, done: [], stay: null };
}

/** A product's change since the previous visit: the model's own, else from the stock the page kept. */
export function sinceLastOf(h: HeldProduct, previous?: Readonly<Record<string, number>>): number | null {
  if (h.sinceLast !== null) return h.sinceLast;
  if (!previous) return null;
  return h.have - Math.max(0, previous[h.item] ?? 0);
}

/** "+7 since last visit", "+0 since last visit", "−3 since last visit". */
export function sinceText(n: number): string {
  return `${n < 0 ? "−" : "+"}${Math.abs(n)} since last visit`;
}

/** "~2 days", "~1 day", "~14 h". */
export function stayText(days: number): string {
  if (days >= 1.5) return `~${Math.round(days)} days`;
  if (days >= 0.9) return "~1 day";
  return `~${Math.max(1, Math.round(days * 24))} h`;
}

/**
 * "102 Choconut covers the next Creambloom + Chocoberry (55 a build) and Blastberry + Cheesebite
 * (12 a build). Most runs build them again later (134 in all)."
 */
export function coversText(b: HeldProduct, name: (id: string) => string): string {
  if (!b.consumers.length) return "";
  const list = listText(b.consumers.map((c) => `${c.name} (${c.perBuild} a build)`));
  const again = b.usesAfter !== null && b.usesAfter > b.mark - b.spare ? ` Most runs build ${b.consumers.length === 1 ? "it" : "them"} again later (${b.usesAfter} in all).` : "";
  return `${b.mark} ${name(b.item)} covers the next ${list}.${again}`;
}
