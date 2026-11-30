/**
 * Normal profile: the coins the player is down at the worst moment of a run. Cash is what has come
 * in (crops and drops sold, mutation items sold) minus what was paid (the first layouts, inputs
 * bought), cycle by cycle; items still held count for nothing. This, not the build cost, is the
 * money needed to start. Plain data in and out, so a worker thread can track it too.
 */
import { priceRun } from "../components/simulator/bazaarFormat";
import type { BazaarPricing, RunSummary } from "../simulator";

type Quotes = Parameters<typeof priceRun>[1];

export interface CashSpec {
  quotes: NonNullable<Quotes>;
  pricing: BazaarPricing;
}

export interface CashResult {
  /** The deepest the balance fell below where it started (0 when it never did). */
  needed: number;
  /** The simulated day of that lowest point. */
  lowestDay: number;
  /** The day the balance was back at the starting level after the lowest point; null when it never was. */
  backDay: number | null;
  /** The balance at the end of the run. */
  end: number;
}

export function cashTracker(spec: CashSpec): { onCycle: (s: { summary: RunSummary; elapsedSeconds: number }) => void; result: () => CashResult | null } {
  let lowest = 0;
  let lowestDay = 0;
  let backDay: number | null = null;
  let last: number | null = null;
  const cashOf = (summary: RunSummary): number | null => {
    const v = priceRun(summary, spec.quotes, spec.pricing);
    return v ? v.revenue.crops + v.revenue.rareCrops + v.revenue.rareDrops + v.sold - v.bought - v.buildCost : null;
  };
  return {
    onCycle: (s) => {
      const cash = cashOf(s.summary);
      if (cash === null) return;
      last = cash;
      const day = s.elapsedSeconds / 86400;
      if (cash < lowest) {
        lowest = cash;
        lowestDay = day;
        backDay = null;
      } else if (backDay === null && cash >= 0 && lowest < 0) backDay = day;
    },
    result: () => (last === null ? null : { needed: -lowest, lowestDay, backDay, end: last }),
  };
}
