import { useMemo } from "react";
import type { FlowDetail } from "../../leaderboard/api";
import type { EffortResult } from "../../leaderboard/result";
import { EFFORT_WEIGHTS } from "../../simulator/config";
import type { EffortKind } from "../../simulator/sim/state";
import { rarityOf } from "../simulator/format";

/** Non-component helpers for the leaderboard components (kept apart for fast refresh). */

/**
 * The revenue split's three parts in the chart-series colours (index.css `--color-series-*`, data
 * only): crops leaf green, mutation items orange, rare crops and drops magenta. The legend names them.
 */
export const SPLIT_STYLE = {
  crops: { label: "crops", bar: "bg-series-crops", text: "text-fg-muted" },
  mutations: { label: "mutations", bar: "bg-series-mutations", text: "text-fg-muted" },
  rare: { label: "rare", bar: "bg-series-rare", text: "text-fg-muted" },
} as const;

export const EFFORT_LABEL: Record<string, string> = {
  water: "Watering",
  harvest: "Harvests",
  minigame: "Minigame harvests",
  replant: "Replants",
  place: "Placements",
  remove: "Removals",
  replace: "Swaps before decay",
  roots: "Root clearing",
  ground: "Ground fixes",
  gate: "Gate interactions",
  noctilume: "Noctilume time changes",
  // `stepChange` weighs nothing (the rebuild's own actions carry it); the label stays for old results.
  stepChange: "Step changes",
  bazaar: "Bazaar visits",
};

/**
 * Effort by action, heaviest first: `n` actions and `w` weighted effort per login, times `per`
 * (pass the logins per day, `loginsPerDay`, for per-day rows). Uses the engine's own weighted
 * totals when the result has them (step-change work counts at a reduced weight), else count ×
 * `EFFORT_WEIGHTS` (older results). Weightless kinds (step changes) are left out.
 */
export function effortRows(effort: EffortResult, per = 1): { k: string; n: number; w: number }[] {
  return Object.entries(effort.byKind)
    .map(([k, n]) => ({ k, n: (n ?? 0) * per, w: (effort.weightedByKind ? (effort.weightedByKind[k as EffortKind] ?? 0) : (n ?? 0) * (EFFORT_WEIGHTS[k as EffortKind] ?? 1)) * per }))
    .filter((r) => r.n > 0 && r.w > 0)
    .sort((a, b) => b.w - a.w);
}

/** The highest rarity among some mutations (for a row's rarity label). */
export function topRarity(ids: readonly string[]): string | null {
  const order = ["common", "uncommon", "rare", "epic", "legendary"];
  let best = -1;
  for (const id of ids) {
    const r = order.indexOf((rarityOf(id) ?? "").toLowerCase());
    if (r > best) best = r;
  }
  return best >= 0 ? order[best] : null;
}

/**
 * The effort tiers' lower bounds per day (`effortPerDay`), lightest first: each tier doubles the
 * last. Set on the live leaderboard (2026-12-03: the 65 flows' normal and with-starting-items cells,
 * max tier, every frequency): 17% of cells are Relaxed, 22% Light, 31% Moderate, 18% Busy, 12%
 * Intense. Online every cycle the typical flow is Moderate (~350 a day), every 12 cycles Light
 * (~155). The per-login tiers they replaced were 25 / 50 / 100 / 150.
 */
export const EFFORT_TIER_STARTS = [0, 100, 200, 400, 800] as const;

/**
 * Effort per day on a rough log scale: 5 bars, from a few harvests a day to rebuilding all day.
 * Each tier has its own colour on the `effort-*` data scale (green = relaxed → red = intense).
 */
export function effortLevel(perDay: number | null): { bars: number; label: string; tone: string; bar: string } {
  if (perDay === null) return { bars: 0, label: "unknown", tone: "text-fg-meta", bar: "bg-fg-muted" };
  if (perDay < EFFORT_TIER_STARTS[1]) return { bars: 1, label: "Relaxed", tone: "text-effort-1", bar: "bg-effort-1" };
  if (perDay < EFFORT_TIER_STARTS[2]) return { bars: 2, label: "Light", tone: "text-effort-2", bar: "bg-effort-2" };
  if (perDay < EFFORT_TIER_STARTS[3]) return { bars: 3, label: "Moderate", tone: "text-effort-3", bar: "bg-effort-3" };
  if (perDay < EFFORT_TIER_STARTS[4]) return { bars: 4, label: "Busy", tone: "text-effort-4", bar: "bg-effort-4" };
  return { bars: 5, label: "Intense", tone: "text-effort-5", bar: "bg-effort-5" };
}

/** What effort means, for the ranking's hints and key. */
export const EFFORT_HINT =
  "How much work the layout takes a day: harvests, replants, placements, watering, ground fixes and rebuilds, each weighted by how long it takes (a harvest counts 1, placing an item 3), over every login that day. Lower means less hands-on.";

/** Effort numbers: whole above 10, one decimal below. */
export const effortNumber = (n: number): string => (n >= 10 ? Math.round(n).toLocaleString("en-US") : n.toFixed(1).replace(/\.0$/, ""));

/** "Effort: 356 a day (26 per login, 290 at the heaviest login)": the effort meter's explanation. */
export function effortTitle(perDay: number | null, perLogin?: number | null, peak?: number | null): string {
  if (perDay === null) return "Effort unknown";
  const login = perLogin != null ? ` (${effortNumber(perLogin)} per login${peak != null ? `, ${effortNumber(peak)} at the heaviest login` : ""})` : "";
  return `Effort: ${effortNumber(perDay)} a day${login}`;
}

/** The five effort tiers with their ranges per day, lightest first (`EFFORT_TIER_STARTS`). */
export const EFFORT_TIERS = EFFORT_TIER_STARTS.map((from, i) => {
  const to = EFFORT_TIER_STARTS[i + 1];
  return { ...effortLevel(from), range: i === 0 ? `under ${to} a day` : to === undefined ? `${from}+ a day` : `${from}–${to} a day` };
});

/** Plot-level static numbers for the detail hero ("3 plots · 7 steps · scripted"). */
export function useFlowShape(detail: FlowDetail) {
  return useMemo(() => {
    const plots = detail.payload?.plots ?? [];
    const steps = plots.reduce((n, p) => n + p.flow.steps.length, 0);
    const scripted = !!detail.payload?.script?.source?.trim() || plots.some((p) => !!p.script?.source.trim());
    return { steps, scripted };
  }, [detail.payload]);
}
