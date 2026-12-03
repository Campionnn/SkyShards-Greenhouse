import React from "react";
import { Pencil } from "lucide-react";
import type { FlowDetail } from "../../../leaderboard/api";
import { effortPerDay, loginsPerDay } from "../../../leaderboard/effort";
import type { RunResult } from "../../../leaderboard/result";
import type { FlowViewer } from "../../../hooks/useFlowViewer";
import { percent, ratioText, TIER_LABEL } from "../../../leaderboard/view";
import { cycleHours } from "../../../leaderboard/tiers";
import { EFFORT_WEIGHTS } from "../../../simulator";
import type { EffortKind } from "../../../simulator/sim/state";
import { formatCoins, formatRate, nameOf } from "../../simulator/format";
import { Fact } from "../../ui/Card";
import { cn } from "../../ui/cn";
import { Bone, KitButton, Pill, TabPanel, Tabs } from "../../ui/kit";
import { FlowWalkthrough, ItemBreakdown, SeedTable, SourceBreakdown } from "../FlowDetailSections";
import { FlowMarkdown } from "../FlowMarkdown";
import { MutationChip, SplitBar, SplitLegend } from "../FlowVisuals";
import { EFFORT_LABEL, effortNumber, effortRows } from "../flowsDisplay";
import { FrequencyChart } from "../FrequencyChart";
import { simHref } from "../ranking/rankingHelpers";
import { useMedia } from "../ranking/useMedia";
import { stageText } from "../../../leaderboard/flowGuide";
import { HarvestPanel } from "./HarvestPanel";
import { NeedPanel } from "./NeedPanel";
import { H2 } from "./SectionTitle";
import { StatsTestPanel } from "./StatsTestPanel";
import { useCellSeeds } from "./useCellSeeds";
import type { DetailModel } from "./detailModel";
import { DETAIL_TABS, forgivingText, SEEDS_MAX_TIER, SEEDS_OTHER_TIERS, TABS_NARROW_QUERY, type DetailTab } from "./detailText";
import type { FlowGuide } from "./guideModel";

/** The detail page's sections as sticky tabs (direction A); the tab is in the URL (`?tab=`). */

const FORGIVING_HINT =
  "How much of your profit you keep when you come back later than planned. It compares the points in the shaded Forgiving range (your frequency up to twice it) with yours, counting the slightly-late ones the most. 100% means being late costs nothing; a low % means the flow falls apart if you miss a login. n/a at 12 cycles (nothing slower was simulated) or with no profit.";

/** Work per day by action (F83), weighted by the engine's effort weights. */
const EffortList: React.FC<{ m: DetailModel }> = ({ m }) => {
  const effort = m.shown?.result.effort;
  const perDay = m.shown && effort ? loginsPerDay(m.shown.result) : null;
  const rows = effort && perDay !== null ? effortRows(effort, perDay).map((r) => ({ ...r, weight: EFFORT_WEIGHTS[r.k as EffortKind] ?? 1 })) : [];
  if (!rows.length) return <p className="text-secondary text-fg-meta">{effort ? "No actions recorded." : "Not verified at this frequency yet."}</p>;
  const total = rows.reduce((s, r) => s + r.w, 0);
  return (
    <ul className="space-y-1.5" aria-label="Effort by action">
      {rows.map((r) => (
        <li
          key={r.k}
          className="grid grid-cols-[minmax(0,8rem)_1fr_auto] items-center gap-3 text-secondary"
          title={`${EFFORT_LABEL[r.k] ?? r.k}: ${r.weight} effort each, ${Math.round((r.w / total) * 100)}% of the work`}
        >
          <span className="truncate text-fg-body">{EFFORT_LABEL[r.k] ?? r.k}</span>
          <span className="h-1.5 overflow-hidden rounded-full bg-surface-hover">
            <span className="block h-full origin-left rounded-full bg-fg-meta/60" style={{ transform: `scaleX(${total > 0 ? r.w / total : 0})` }} />
          </span>
          <span className="w-24 whitespace-nowrap text-right tabular-nums text-fg-muted">{formatRate(r.n)} / day</span>
        </li>
      ))}
    </ul>
  );
};

/** "356 a day · 26 per login · heaviest login 290" (the per-login parts once there was a login). */
const effortMeta = (r: RunResult): string => {
  const day = effortPerDay(r);
  if (day === null) return "no logins";
  return `${effortNumber(day)} a day · ${effortNumber(r.effort.avg)} per login · heaviest login ${effortNumber(r.effort.peak)}`;
};

const EarnPanel: React.FC<{ m: DetailModel; viewer: FlowViewer; phone: boolean; onEditPrice?: (item: string | null) => void }> = ({ m, viewer, phone, onEditPrice }) => (
  <div className="space-y-5">
    <div className="flex flex-wrap items-baseline gap-x-5 gap-y-1">
      <Fact label="Revenue / day" value={m.value ? formatCoins(m.value.revenuePerDay) : "—"} />
      {m.board === "normal" ? (
        <Fact label="Supplies / day" value={m.value ? formatCoins(m.value.boughtPerDay) : "—"} suffix={m.value && m.value.buildCost > 0 ? `· ${formatCoins(m.value.buildCost)} to build once` : undefined} />
      ) : (
        <Fact label="Supplies to farm" value={m.supplies === "none" ? "None" : m.supplies} />
      )}
      <Fact label="Mutations / day" value={formatRate(m.mutationsPerDay)} />
    </div>
    {m.split && (
      <div className="max-w-lg">
        <SplitBar split={m.split} fraction={1} className="h-2" />
        <SplitLegend split={m.split} className="mt-1.5" />
      </div>
    )}
    {m.earning.length > 0 && (
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="text-secondary text-fg-meta">Top earners</span>
        {m.earning.slice(0, 3).map((t) => (
          <MutationChip key={t.id} id={t.id} size="md" earning={t.coinsPerDay} />
        ))}
        {m.earning.length > 3 && <Pill>+{m.earning.length - 3} · {m.earning.slice(3).map((t) => nameOf(t.id)).join(", ")}</Pill>}
      </div>
    )}
    <div className={cn("grid items-start gap-8", phone ? "grid-cols-1" : "grid-cols-2")}>
      <section className="space-y-1" aria-label="What you earn">
        <div className="flex items-center justify-between gap-2">
          <H2 small hint={m.board === "normal" ? "Each item the flow produces, per day, at your prices. Click a price to set your own." : "Each item the flow produces, per day, at NPC prices."}>
            What you earn
          </H2>
          {m.board === "normal" && onEditPrice && (
            <KitButton size="sm" variant="ghost" onClick={() => onEditPrice(null)} aria-haspopup="dialog">
              <Pencil /> Edit prices
            </KitButton>
          )}
        </div>
        <ItemBreakdown lines={m.items} onEditPrice={m.board === "normal" ? onEditPrice : undefined} overridden={viewer.bazaar.overrides} />
        {m.value && m.value.unpriced.length > 0 && (
          <p className="text-meta text-warn">No price for some items; they count as 0.{m.board === "normal" && onEditPrice ? " Set one with Edit prices." : ""}</p>
        )}
      </section>
      <section className="space-y-1" aria-label="Where it comes from">
        <H2 small hint="Which plants' harvests the money comes from, with what each drops.">
          Where it comes from
        </H2>
        <SourceBreakdown lines={m.sources} />
      </section>
    </div>
  </div>
);

const ProofPanel: React.FC<{ detail: FlowDetail; m: DetailModel; viewer: FlowViewer; phone: boolean }> = ({ detail, m, viewer, phone }) => {
  const r = m.shown?.result;
  const loaded = useCellSeeds(detail, m.cell ? { cellKind: m.kind, tier: m.tierShown, every: viewer.every } : null);
  const loading = loaded === null;
  const seeds = loaded ?? [];
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-baseline gap-x-5 gap-y-1">
        <Fact label="Target uptime" value={r ? percent(r.uptime) : "—"} suffix={r ? (r.sustainable ? "· sustainable" : "· has downtime") : undefined} />
        <Fact label="Seed spread" value={ratioText(m.spread)} suffix={`· ${m.seedCount || (m.tierShown === "max" ? SEEDS_MAX_TIER : SEEDS_OTHER_TIERS)} secret seeds`} title="Best seed / median seed. Lower is more consistent." />
      </div>
      <div className={cn("grid items-start gap-8", !phone && (seeds.length || loading) ? "grid-cols-2" : "grid-cols-1")}>
        <section className="space-y-2" aria-label="Work per day">
          <H2 small hint="Each action a day, weighted by how much work it is. The heaviest login is the most work done in one login." meta={r ? effortMeta(r) : null}>
            Work per day
          </H2>
          <EffortList m={m} />
        </section>
        {loading ? (
          <section className="space-y-2" aria-label="Consistency across seeds" aria-busy>
            <H2 small>Consistency across seeds</H2>
            <SeedTableSkeleton rows={m.seedCount || (m.tierShown === "max" ? SEEDS_MAX_TIER : SEEDS_OTHER_TIERS)} />
          </section>
        ) : (
          seeds.length > 0 && (
            <section className="space-y-2" aria-label="Consistency across seeds">
              <H2 small>Consistency across seeds</H2>
              <SeedTable seeds={seeds} board={viewer.board} quotes={viewer.quotes} pricing={viewer.bazaar.pricing} />
            </section>
          )
        )}
      </div>
    </div>
  );
};

/** Loading rows shaped like SeedTable's (#n · bar · coins · uptime). */
const SeedTableSkeleton: React.FC<{ rows: number }> = ({ rows }) => (
  <div className="animate-pulse space-y-2 motion-reduce:animate-none">
    <ul className="space-y-1.5">
      {Array.from({ length: rows }, (_, i) => (
        <li key={i} className="grid grid-cols-[2rem_1fr_auto_auto] items-center gap-3">
          <Bone className="h-3 w-5" />
          <Bone className="h-1.5" />
          <Bone className="h-3.5 w-14" />
          <Bone className="h-3.5 w-16" />
        </li>
      ))}
    </ul>
    <Bone className="h-3.5 w-40" />
    <span className="sr-only">Loading the seeds…</span>
  </div>
);

export const DetailTabs: React.FC<{
  detail: FlowDetail;
  viewer: FlowViewer;
  m: DetailModel;
  guide: FlowGuide;
  tab: DetailTab;
  onTab: (t: DetailTab) => void;
  phone: boolean;
  /** Normal board: open the price editor (on one item, or the list for null). */
  onEditPrice?: (item: string | null) => void;
  /** Open the stats drawer (the Test tab's "Edit stats"). */
  onEditStats?: () => void;
  /** Open the Hypixel import (the Harvesting tab's tools). */
  onImport?: () => void;
}> = ({ detail, viewer, m, guide, tab, onTab, phone, onEditPrice, onEditStats, onImport }) => {
  // The seven full labels need about 780px: narrower windows get the short ones, and the row scrolls if even they don't fit.
  const narrow = useMedia(TABS_NARROW_QUERY);
  return (
    <div>
      <div className={cn("sticky top-0 z-(--z-sticky) bg-surface-page", phone && "-mx-1 px-1")}>
        <Tabs value={tab} onChange={onTab} items={DETAIL_TABS.map((t) => ({ value: t.value, label: phone || narrow ? t.short : t.label }))} idPrefix="flow-detail" label="Sections" scroll={phone || narrow} />
      </div>
      <TabPanel idPrefix="flow-detail" value={tab} className="kit-fade-in pt-4" key={tab}>
        {tab === "need" && <NeedPanel m={m} guide={guide} phone={phone} onEditPrice={m.board === "normal" ? onEditPrice : undefined} overrides={viewer.bazaar.overrides} />}
        {tab === "harvest" && <HarvestPanel guide={guide} viewer={viewer} phone={phone} onImport={onImport} />}
        {tab === "earn" && <EarnPanel m={m} viewer={viewer} phone={phone} onEditPrice={onEditPrice} />}
        {tab === "freq" && (
          <section className="space-y-2" aria-label="Profit by online frequency">
            <H2 hint={FORGIVING_HINT} meta={`${forgivingText(m.forgiving)} forgiving · ${TIER_LABEL[m.tierShown]} tier`}>
              Profit by online frequency
            </H2>
            <FrequencyChart points={m.points} selected={viewer.every} hoursPerCycle={cycleHours(viewer.stats)} onSelect={viewer.setEvery} height={phone ? 150 : 200} />
          </section>
        )}
        {tab === "flow" && (
          <div className="space-y-6">
            {detail.description?.trim() ? (
              <section className="space-y-1.5" aria-label="Description">
                <H2 small>Description</H2>
                <FlowMarkdown text={detail.description} />
              </section>
            ) : null}
            <section className="space-y-2" aria-label="The flow">
              <H2 small hint="Every plot, step by step, as the real layouts. Hover a cell to see what it is. Edit in simulator loads the flow and opens the chosen step's layout.">
                The flow
              </H2>
              <FlowWalkthrough
                detail={detail}
                stacked={phone}
                simAt={(plot, step) => simHref(detail.id, viewer.board, viewer.kit, { plot, step })}
                submission={guide.submission}
                aloeStage={guide.aloeAt ? stageText(guide.aloeAt) : null}
              />
            </section>
          </div>
        )}
        {tab === "proof" && <ProofPanel detail={detail} m={m} viewer={viewer} phone={phone} />}
        {tab === "test" && <StatsTestPanel detail={detail} viewer={viewer} m={m} phone={phone} onEditStats={onEditStats} />}
      </TabPanel>
    </div>
  );
};
