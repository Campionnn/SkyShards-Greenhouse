import type { RunSummary } from "../simulator/sim/state";
import { effortResult, type EffortResult, type RunResult } from "./result";

/**
 * Effort per day (2026-12): the work a flow takes per simulated day, i.e. the weighted player
 * actions of every login in a day (`RunSummary.effort`, sim/effort.ts). It replaced effort per
 * login as the headline: per login rose the less often you log in, so the same flow looked busier
 * the more relaxed you played it; per day is the actual workload.
 *
 * Derived from what the server already stores (effort per login, logins, days), so it needs no
 * engine change and old cells have it too. Not part of the verify bundle (only view.ts, the
 * simulator page and the components import it).
 */

/** The fields of a result the per-day effort is read from. */
export type EffortRun = Pick<RunResult, "cycles" | "days" | "effort" | "window" | "prep">;

/**
 * Logins per simulated day behind a result's `effort` (null without a login or days).
 *
 * Normally `sessions / days`. A "from nothing" result (verify.ts `runIronman`) needs care: its
 * effort is the flow's own run (the borrow run's when stitched, over all `cycles`; the real run's
 * from the starting items, over the cycles after the builder), while its `days` covers the
 * builder too (credit "timeline"), only the flow part (credit "flow"), or the whole borrow run
 * (credit "kit": the result is that run). The rate is the flow part's logins per day.
 */
export function loginsPerDay(r: EffortRun): number | null {
  const e = r.effort;
  if (!e || !(e.sessions > 0) || !(r.days > 0)) return null;
  const plain = e.sessions / r.days;
  const p = r.prep && typeof r.prep === "object" ? r.prep : null;
  if (!p || p.credit === "kit" || !(p.cycles > 0)) return plain;
  if (p.done === false) {
    // The builder alone ran to the author's length (`window.from`); the effort is the borrow run's over every cycle.
    const C = r.window?.from ?? r.cycles;
    return r.cycles > 0 && C > 0 ? (e.sessions / r.cycles) * (C / r.days) : plain;
  }
  const flowCycles = r.cycles - p.cycles;
  const flowDays = p.credit === "flow" ? r.days : r.days - (p.days ?? 0);
  const effortCycles = p.mode === "real" ? flowCycles : r.cycles;
  if (!(flowCycles > 0 && flowDays > 0 && effortCycles > 0)) return plain;
  return (e.sessions / effortCycles) * (flowCycles / flowDays);
}

/** Weighted effort per simulated day of a stored result (null when unknown: no login, no days). */
export function effortPerDay(r: EffortRun | null | undefined): number | null {
  if (!r) return null;
  const logins = loginsPerDay(r);
  return logins === null ? null : r.effort.avg * logins;
}

/** A run summary's effort as the per-login result plus its logins per day (null before the first login). */
export function summaryEffort(s: Pick<RunSummary, "effort" | "elapsedSeconds">): { perLogin: EffortResult; loginsPerDay: number; perDay: number } | null {
  const e = s.effort;
  const days = s.elapsedSeconds / 86400;
  if (!e || !(e.sessions > 0) || !(days > 0)) return null;
  return { perLogin: effortResult(e), loginsPerDay: e.sessions / days, perDay: e.total / days };
}

/** Weighted effort per simulated day of a run summary (null before the first login). */
export function summaryEffortPerDay(s: Pick<RunSummary, "effort" | "elapsedSeconds">): number | null {
  return summaryEffort(s)?.perDay ?? null;
}
