import { describe, expect, it } from "vitest";
import { effortPerDay, loginsPerDay, summaryEffort, summaryEffortPerDay, type EffortRun } from "./effort";
import { effortResult, type PrepInfo } from "./result";

const effort = (sessions: number, avg = 50) => ({ sessions, avg, peak: 300, byKind: { harvest: 20 } });
const run = (r: Partial<EffortRun> & { sessions: number; avg?: number }): EffortRun => ({ cycles: 2500, days: 180, effort: effort(r.sessions, r.avg), ...r });
const prep = (p: Partial<PrepInfo>): PrepInfo => ({ kit: { dustgrain: 36 }, cycles: 500, days: 40, done: true, mode: "stitched", credit: "timeline", ...p });

describe("effort per day", () => {
  it("is effort per login × logins per day: sessions / days for a plain run", () => {
    const r = run({ sessions: 2500, days: 182.35 });
    expect(loginsPerDay(r)).toBeCloseTo(2500 / 182.35, 9);
    expect(effortPerDay(r)).toBeCloseTo((50 * 2500) / 182.35, 9);
    // Logging in a third as often: a third of the logins a day.
    expect(loginsPerDay(run({ sessions: 834, days: 182.35 }))).toBeCloseTo(834 / 182.35, 9);
  });

  it("is unknown without logins or days", () => {
    expect(effortPerDay(run({ sessions: 0 }))).toBeNull();
    expect(effortPerDay(run({ sessions: 100, days: 0 }))).toBeNull();
    expect(effortPerDay(null)).toBeNull();
  });

  it("from nothing: the flow part's logins a day, whichever run the effort came from", () => {
    // Every cycle online; the builder took 500 cycles (40 days), the flow part 2000 cycles in 140 days.
    const flowRate = 2000 / 140;
    // Stitched: the effort is the borrow run's, over all 2500 cycles; days cover the builder too.
    expect(loginsPerDay(run({ sessions: 2500, days: 180, prep: prep({}) }))).toBeCloseTo(flowRate, 9);
    // Real: the effort is the run from the starting items, over the 2000 cycles after the builder.
    expect(loginsPerDay(run({ sessions: 2000, days: 180, prep: prep({ mode: "real" }) }))).toBeCloseTo(flowRate, 9);
    // Credit "flow": the result's days are the flow part's alone.
    expect(loginsPerDay(run({ sessions: 2000, days: 140, prep: prep({ mode: "real", credit: "flow" }) }))).toBeCloseTo(flowRate, 9);
    expect(loginsPerDay(run({ sessions: 2500, days: 140, prep: prep({ credit: "flow" }) }))).toBeCloseTo(flowRate, 9);
    // Credit "kit": the result is the run with the starting items itself.
    expect(loginsPerDay(run({ sessions: 2500, days: 182, prep: prep({ credit: "kit" }) }))).toBeCloseTo(2500 / 182, 9);
    // An empty kit (no builder): plain.
    expect(loginsPerDay(run({ sessions: 2500, days: 182, prep: prep({ cycles: 0, days: 0, kit: {} }) }))).toBeCloseTo(2500 / 182, 9);
    // Every 4 cycles: a quarter of it.
    expect(loginsPerDay(run({ sessions: 625, days: 180, prep: prep({}) }))).toBeCloseTo(flowRate / 4, 9);
  });

  it("from nothing, not made in time: the builder's cycle rate up to the author's length", () => {
    // The builder stopped at C = 2000 after 150 days; the effort is the borrow run's over 2500 cycles.
    const r = run({ sessions: 2500, days: 150, window: { from: 2000, to: 2500, cuts: 0 }, prep: prep({ cycles: 2000, days: 150, done: false }) });
    expect(loginsPerDay(r)).toBeCloseTo(2000 / 150, 9);
  });

  it("the simulator's number (total / days) equals the leaderboard's for the same run", () => {
    const e = { sessions: 1200, total: 61_000, peak: 420, counts: { harvest: 30_000, water: 1200 }, weighted: { harvest: 30_000, water: 1200 } };
    const elapsedSeconds = 87.5 * 86400;
    expect(summaryEffortPerDay({ effort: e, elapsedSeconds })).toBeCloseTo(61_000 / 87.5, 9);
    const asResult: EffortRun = { cycles: 1200, days: elapsedSeconds / 86400, effort: effortResult(e) };
    expect(effortPerDay(asResult)).toBeCloseTo(summaryEffortPerDay({ effort: e, elapsedSeconds })!, 9);
    const s = summaryEffort({ effort: e, elapsedSeconds })!;
    expect(s.loginsPerDay).toBeCloseTo(1200 / 87.5, 9);
    expect(s.perLogin.avg).toBeCloseTo(61_000 / 1200, 9);
    expect(summaryEffort({ effort: { ...e, sessions: 0 }, elapsedSeconds })).toBeNull();
    expect(summaryEffort({ effort: undefined, elapsedSeconds })).toBeNull();
  });
});
