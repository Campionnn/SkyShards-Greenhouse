import React from "react";
import { ArrowRight, UserRound } from "lucide-react";
import type { FlowViewer } from "../../../hooks/useFlowViewer";
import { ALOE, aloeDropsAt, stageText, type ToolGroup } from "../../../leaderboard/flowGuide";
import { EVERY } from "../../../leaderboard/tiers";
import { toolFortune, type FarmingToolStats } from "../../../simulator/economy/fortune";
import { CropImage } from "../../shared";
import { formatCoins, nameOf } from "../../simulator/format";
import { LinkButton } from "../../ui/Card";
import { cn } from "../../ui/cn";
import { InfoHint } from "../../ui/InfoHint";
import { KitButton, Pill } from "../../ui/kit";
import { surface } from "../../ui/surface";
import { everyTime } from "../stats/statsSummary";
import type { FlowGuide } from "./guideModel";
import { H2 } from "./SectionTitle";

/**
 * The Harvesting tab: which farming tool to hold for each plant the flow harvests, the stage to
 * break All-in Aloe at (by login frequency), and the chores of the special mutations it grows.
 * Also the summary strip's one-line version (`HarvestRow`).
 */

/** The Aloe card's explanation; `respawn` = how fast this layout's Aloe cells regrow one (null: the default estimate). */
const aloeHint = (respawn: number | null, scripted: boolean) => (
  <>
    <p>
      An All-in Aloe can be broken at any stage, but only drops from stage 4. Each stage multiplies its drops (60× at 14), but every time it grows into a new
      stage it may reset to stage 1: 3% leaving stage 4, 3% more for every stage after.
    </p>
    <p className="mt-2">
      The stage shown makes the most Aloe over time for how often you log in and how fast its cell grows a new one
      {respawn !== null ? ` (this layout's Aloe cells: about ${Math.round(respawn * 100)}% a cycle with your Bioanalysis)` : ""}: the longer you're away, the
      more an Aloe left standing risks a reset, so it's taken earlier. The leaderboard's runs break them the same way.
    </p>
    {scripted && <p className="mt-2">This flow is scripted: its script may break some Aloe at its own stage. Check the description.</p>}
  </>
);

const TOOLS_HINT_STANDARD =
  "Each plant's drops get the most coins with the tool whose own crops are worth the most in them (every tool taken as equally upgraded). Import your profile to pick from the tools you actually own, with their real fortune.";
const TOOLS_HINT_OWN =
  "From the tools you imported: for each plant, the one that adds the most coins to its drops (its general Farming Fortune counts on every crop, its crop fortune on its own crops), as the simulator picks per harvest.";

/** "Sunflower, Moonflower" for a tool's boosted crops. */
const cropsText = (crops: readonly string[]) => crops.map((c) => nameOf(c)).join(", ");

const PlantChip: React.FC<{ id: string }> = ({ id }) => (
  <span className="inline-flex min-w-0 items-center gap-1 rounded-inner border border-line bg-surface-well px-1.5 py-0.5 text-secondary text-fg-body">
    <CropImage cropId={id} cropName={nameOf(id)} size="custom" width={16} height={16} showFallback />
    <span className="truncate whitespace-nowrap">{nameOf(id)}</span>
  </span>
);

/** "boosts Sunflower, Moonflower (+245 FF)": the crops a tool's own fortune counts on, with an imported tool's fortune there. */
function boostText(g: ToolGroup, own: readonly FarmingToolStats[] | null): string {
  if (!g.tool) return "no crop drops a tool boosts";
  const tool = own?.find((t) => t.name === g.tool);
  const ff = (n: number) => `+${Math.round(n).toLocaleString("en-US")} FF`;
  if (!g.boosts.length) return tool && (tool.farmingFortune ?? 0) > 0 ? `${ff(tool.farmingFortune ?? 0)} on every crop` : "general fortune only";
  if (!tool) return `boosts ${cropsText(g.boosts)}`;
  const values = [...new Set(g.boosts.map((c) => Math.round(toolFortune(tool, c))))];
  return `boosts ${cropsText(g.boosts)} (${values.length === 1 ? ff(values[0]) : values.map(ff).join(" / ")})`;
}

/** One row per tool: its name and the crops it boosts, the plants to break with it, their share of the crop coins. */
const ToolList: React.FC<{ groups: readonly ToolGroup[]; own: readonly FarmingToolStats[] | null }> = ({ groups, own }) => {
  const total = groups.reduce((s, g) => s + g.coinsPerDay, 0);
  if (!groups.length) return <p className="text-secondary text-fg-meta">Nothing harvested in this cell yet.</p>;
  const shares = groups.length > 1 && total > 0;
  return (
    <>
      {shares && (
        <p className="-mb-1 text-right text-meta text-fg-meta" title="Each tool's share of the coins from crop drops (what a tool's fortune multiplies), not counting mutation items">
          share of crop coins
        </p>
      )}
    <ul className="divide-y divide-line" aria-label="Tool for each plant" data-testid="tool-list">
      {groups.map((g) => (
        <li key={g.tool ?? "any"} className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-x-3 gap-y-1 py-2">
          <div className="min-w-0 space-y-1.5">
            <div className="flex min-w-0 flex-wrap items-baseline gap-x-2">
              <span className={cn("text-body font-semibold", g.tool ? "text-fg" : "text-fg-muted")}>{g.tool ?? "Any tool"}</span>
              <span className="text-meta text-fg-meta">{boostText(g, own)}</span>
            </div>
            <div className="flex flex-wrap gap-1">
              {g.kinds.map((k) => (
                <PlantChip key={k} id={k} />
              ))}
            </div>
          </div>
          {shares && g.coinsPerDay > 0 && (
            <span className="text-right text-secondary tabular-nums text-fg-muted" title={`${formatCoins(g.coinsPerDay)} / day from these plants' crop drops`}>
              {Math.max(1, Math.round((g.coinsPerDay / total) * 100))}%
            </span>
          )}
        </li>
      ))}
    </ul>
    </>
  );
};

/** The Aloe answer: the stage at the viewer's frequency, large, with the drops, then every frequency. */
export const AloeStageCard: React.FC<{ guide: FlowGuide; viewer: FlowViewer }> = ({ guide, viewer }) => {
  const at = guide.aloeAt;
  if (!guide.aloe || !at) return null;
  const drops = aloeDropsAt(at.stage);
  return (
    <section className={cn(surface.card, "space-y-3 p-4")} aria-label="All-in Aloe harvest stage" data-testid="aloe-stage">
      <div className="flex items-center gap-2">
        <h3 className="text-body font-semibold text-fg">All-in Aloe</h3>
        <InfoHint title="When to break All-in Aloe" width={340}>
          {aloeHint(guide.aloe.measured ? Math.min(...guide.aloe.chances) : null, guide.scripted)}
        </InfoHint>
        {guide.scripted && (
          <Pill tone="script" title="Its script may break some Aloe at its own stage. Check the description.">
            scripted
          </Pill>
        )}
      </div>
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <p className="text-body text-fg-body">
          Break at stage <b className="text-hero tabular-nums text-fg">{stageText(at)}</b> or higher
        </p>
        <span className="text-secondary tabular-nums text-fg-meta">
          online every {viewer.every} ({everyTime(viewer)}) · {drops.multiplier}× drops
          {drops.aloes > 0 ? ` = ${drops.aloes} Aloe${drops.fragments ? ` + ${drops.fragments} fragment${drops.fragments === 1 ? "" : "s"}` : ""}` : ""}
        </span>
      </div>
      <div className="overflow-x-auto">
        <table className="text-secondary tabular-nums" aria-label="Harvest stage by login frequency">
          <tbody>
            <tr>
              <th scope="row" className="pr-3 text-left font-normal text-fg-meta">
                Online every
              </th>
              {EVERY.map((n) => (
                <td key={n} className={cn("min-w-9 rounded-t-inner px-1.5 pt-1 text-center", n === viewer.every ? "bg-surface-hover text-select-fg" : "text-fg-meta")}>
                  {n}
                </td>
              ))}
            </tr>
            <tr>
              <th scope="row" className="pr-3 text-left font-normal text-fg-meta">
                Stage
              </th>
              {guide.aloe.stages.map((s) => (
                <td
                  key={s.every}
                  className={cn("rounded-b-inner px-1.5 pb-1 text-center font-semibold", s.every === viewer.every ? "bg-surface-hover text-select-fg" : "text-fg-body")}
                  title={`Online every ${s.every} cycle${s.every === 1 ? "" : "s"} (${everyTime(viewer, s.every)}): break at stage ${stageText(s)}+, ${aloeDropsAt(s.stage).multiplier}× drops`}
                >
                  {stageText(s)}
                </td>
              ))}
            </tr>
          </tbody>
        </table>
      </div>
    </section>
  );
};

/** The special mutations' chores, one row each. */
const RuleList: React.FC<{ guide: FlowGuide }> = ({ guide }) =>
  guide.rules.length ? (
    <ul className="divide-y divide-line" aria-label="Special mutations" data-testid="harvest-rules">
      {guide.rules.map((r) => (
        <li key={r.id} className="grid grid-cols-[1.25rem_minmax(0,1fr)] items-start gap-x-2.5 py-2">
          <CropImage cropId={r.id} cropName={nameOf(r.id)} size="custom" width={18} height={18} showFallback className="mt-px" />
          <p className="text-secondary text-fg-muted">
            <span className="font-semibold text-fg-body">{nameOf(r.id)}</span> · {r.text}
          </p>
        </li>
      ))}
    </ul>
  ) : null;

export const HarvestPanel: React.FC<{ guide: FlowGuide; viewer: FlowViewer; phone: boolean; onImport?: () => void }> = ({ guide, viewer, phone, onImport }) => {
  const own = guide.tools.own;
  return (
    <div className={cn("grid items-start gap-8", phone ? "grid-cols-1" : "grid-cols-2")} data-testid="harvest-panel">
      <section className="space-y-2" aria-label="Which tool to hold">
        <H2 small hint={own ? TOOLS_HINT_OWN : TOOLS_HINT_STANDARD} meta={own ? `from your ${viewer.stats.tools.length} imported tool${viewer.stats.tools.length === 1 ? "" : "s"}` : "standard tools"}>
          Which tool to hold
        </H2>
        <ToolList groups={guide.tools.groups} own={own ? viewer.stats.tools : null} />
        {!own && onImport && (
          <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-secondary text-fg-muted">
            Your own tools may differ.
            <KitButton size="sm" variant="ghost" onClick={onImport} aria-haspopup="dialog">
              <UserRound /> Import from Hypixel
            </KitButton>
          </p>
        )}
      </section>
      <section className="space-y-3" aria-label="When to harvest">
        <H2 small hint="What these mutations need from you at each login, and when to break them.">
          When to harvest
        </H2>
        <AloeStageCard guide={guide} viewer={viewer} />
        <RuleList guide={guide} />
        {!guide.aloe && !guide.rules.length && <p className="text-secondary text-fg-muted">Nothing special: harvest each spawn once it is fully grown.</p>}
      </section>
    </div>
  );
};

/**
 * The summary strip's harvest line: "Break All-in Aloe at stage 13+ · Hold Eclipse Hoe for All-in
 * Aloe, Euclid's Wheat Hoe for Wheat · Harvest guide". Null when there is nothing to say.
 */
export const HarvestRow: React.FC<{ guide: FlowGuide; viewer: FlowViewer; phone: boolean; onOpen: () => void }> = ({ guide, viewer, phone, onOpen }) => {
  const tools = guide.tools.groups.filter((g) => g.tool);
  const at = guide.aloeAt;
  if (!at && !tools.length) return null;
  const shown = tools.slice(0, phone ? 1 : 2);
  return (
    <div className={cn("flex min-w-0 flex-wrap items-center gap-x-4 gap-y-1.5 border-t border-line text-secondary", phone ? "px-2 pt-2.5" : "px-4 py-2")} data-testid="harvest-row">
      {at && (
        <span className="inline-flex min-w-0 items-center gap-1.5" title={`Online every ${viewer.every}: break All-in Aloe at stage ${stageText(at)} or higher (${aloeDropsAt(at.stage).multiplier}× drops)`}>
          <CropImage cropId={ALOE} cropName={nameOf(ALOE)} size="custom" width={16} height={16} showFallback />
          <span className="text-fg-muted">Break All-in Aloe at</span>
          <b className="font-semibold tabular-nums text-fg">stage {stageText(at)}+</b>
        </span>
      )}
      {shown.length > 0 && (
        <span className="min-w-0 truncate text-fg-muted" title={tools.map((g) => `${g.tool}: ${g.kinds.map(nameOf).join(", ")}`).join("\n")}>
          Hold{" "}
          {shown.map((g, i) => (
            <React.Fragment key={g.tool}>
              {i > 0 && ", "}
              <b className="font-semibold text-fg-body">{g.tool}</b> for {g.kinds.slice(0, 2).map(nameOf).join(", ")}
              {g.kinds.length > 2 ? ` +${g.kinds.length - 2}` : ""}
            </React.Fragment>
          ))}
          {tools.length > shown.length && ` +${tools.length - shown.length} more`}
        </span>
      )}
      <LinkButton onClick={onOpen} className={cn("inline-flex items-center gap-1", !phone && "ml-auto")}>
        Harvest guide <ArrowRight aria-hidden className="size-3" />
      </LinkButton>
    </div>
  );
};
