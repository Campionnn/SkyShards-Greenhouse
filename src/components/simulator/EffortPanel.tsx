import React from "react";
import { EFFORT_WEIGHTS, type RunSummary } from "../../simulator";
import { STEP_CHANGE_EFFORT_SCALE } from "../../simulator/config";
import { summaryEffort } from "../../leaderboard/effort";
import { EffortBars } from "../flows/FlowVisuals";
import { EFFORT_LABEL, EFFORT_TIERS, effortLevel, effortNumber, effortRows } from "../flows/flowsDisplay";
import { cn } from "../ui/cn";
import { formatCount, formatRate } from "./format";
import { ResultCard } from "./page/ResultCard";

/** "Watering 1, Harvests 1, ..." in the engine's order, for the help text. */
const WEIGHT_LIST = Object.entries(EFFORT_WEIGHTS)
  .filter(([, w]) => w > 0)
  .map(([k, w]) => `${EFFORT_LABEL[k] ?? k} ${w}`)
  .join(", ");

/** One grey ramp, heaviest share lightest. Kinds past the ramp are summed into "Other". */
const RAMP = ["#e2e8f0", "#94a3b8", "#64748b", "#475569", "#334155"];

const Num: React.FC<{ value: string; label: string; title?: string }> = ({ value, label, title }) => (
  <div title={title}>
    <div className="text-hero font-semibold leading-none tabular-nums text-fg">{value}</div>
    <div className="mt-1.5 text-meta text-fg-meta">{label}</div>
  </div>
);

/**
 * How much work the run takes per day: the same effort numbers the leaderboard ranks by
 * (`RunSummary.effort`; per day = the weighted actions of every login / days simulated,
 * leaderboard/effort.ts), so a flow's effort can be read here before it is submitted. Also per login
 * and the heaviest login. Follows the run live, like the other report panels.
 */
export const EffortPanel: React.FC<{ summary: RunSummary; className?: string }> = ({ summary, className }) => {
  const e = summaryEffort(summary);
  const level = effortLevel(e ? e.perDay : null);

  const kinds = e ? effortRows(e.perLogin, e.loginsPerDay).map((r) => ({ ...r, label: EFFORT_LABEL[r.k] ?? r.k })) : [];
  const total = kinds.reduce((s, r) => s + r.w, 0);
  const shown = kinds.length > RAMP.length ? kinds.slice(0, RAMP.length - 1) : kinds;
  const rest = kinds.slice(shown.length);
  const segments = [
    ...shown,
    ...(rest.length ? [{ k: "other", label: "Other", n: rest.reduce((s, r) => s + r.n, 0), w: rest.reduce((s, r) => s + r.w, 0), of: rest.map((r) => r.label).join(", ") }] : []),
  ];

  return (
    <ResultCard
      title="Effort"
      className={className}
      hint={
        <>
          <p>How much work the player does a day, over every login. The leaderboard shows and ranks by the same number.</p>
          <p>
            A weighted count of what the player does while online: {WEIGHT_LIST}. Watering a plot counts once per login, however many plants need it, and a Noctilume
            time change once per login for all plots. Everything a step change does (breaking the old layout, placing the new one, changing its ground blocks) counts at{" "}
            {STEP_CHANGE_EFFORT_SCALE}× weight, since rebuilding in one go is easier. Something put down and broken again in the same login (a crop replanted, then
            cleared by a step change) counts for neither.
          </p>
          <p>Levels: {EFFORT_TIERS.map((t) => `${t.label} ${t.range}`).join(", ")}.</p>
        </>
      }
      hintTitle="How effort is counted"
      hintWidth={340}
      meta={e ? `${formatCount(e.perLogin.sessions)} logins · ${formatRate(e.loginsPerDay)} a day` : undefined}
    >
      {!e ? (
        <p className="text-body text-fg-meta">No logins yet. Run the simulation, or check the online schedule in Settings.</p>
      ) : (
        <>
          <div className="flex flex-wrap items-end gap-x-7 gap-y-2">
            <Num value={effortNumber(e.perDay)} label="a day" />
            <Num value={effortNumber(e.perLogin.avg)} label="per login" />
            <Num value={formatCount(e.perLogin.peak)} label="heaviest login" />
            <span className="ml-auto inline-flex items-center gap-1.5 pb-px" title="The leaderboard's effort level for this much work a day">
              <EffortBars bars={level.bars} bar={level.bar} />
              <span className={cn("text-secondary font-semibold", level.tone)}>{level.label}</span>
            </span>
          </div>
          {segments.length > 0 ? (
            <>
              <div className="mt-3.5 mb-2.5 flex h-1.5 gap-0.5 overflow-hidden rounded-full" aria-hidden>
                {segments.map((s, i) => (
                  <span key={s.k} className="h-full first:rounded-l-full last:rounded-r-full" style={{ width: `${(s.w / total) * 100}%`, background: RAMP[i] }} />
                ))}
              </div>
              <ul className="flex flex-wrap gap-x-3.5 gap-y-1 text-meta text-fg-meta" aria-label="Effort by action, per day">
                {segments.map((s, i) => (
                  <li
                    key={s.k}
                    className="flex items-center gap-1.5"
                    title={`${"of" in s ? `${s.of}: ` : `${s.label}: `}${formatRate(s.n)} a day, ${Math.round((s.w / total) * 100)}% of the work`}
                  >
                    <span className="size-2 shrink-0 rounded-full" style={{ background: RAMP[i] }} aria-hidden />
                    {s.label} <span className="tabular-nums text-fg-body">{formatRate(s.n)}</span>
                  </li>
                ))}
              </ul>
            </>
          ) : (
            <p className="mt-3 text-secondary text-fg-meta">No actions recorded.</p>
          )}
        </>
      )}
    </ResultCard>
  );
};
