import React, { useState } from "react";
import { Pencil } from "lucide-react";
import { sortedCounts, type BuyLine, type StepMaterials } from "../../../leaderboard/flowGuide";
import { builderText, prepText } from "../../../leaderboard/view";
import { CropImage } from "../../shared";
import { formatCoins, formatRate, formatUnitPrice, nameOf } from "../../simulator/format";
import { LinkButton } from "../../ui/Card";
import { cn } from "../../ui/cn";
import { InfoHint } from "../../ui/InfoHint";
import { KitButton, KitLabel, Pill } from "../../ui/kit";
import { EmptyCells, WhatYouNeed } from "../FlowDetailSections";
import type { DetailModel } from "./detailModel";
import { LIST_ROWS } from "./detailText";
import type { FlowGuide } from "./guideModel";
import { H2 } from "./SectionTitle";

/**
 * The "What you need" tab: on Normal the shopping list (what to buy once to build the layouts,
 * and every day), on Ironman the starting items and upkeep; on both, what each step's layout
 * places and plants, plot by plot.
 */

/** The builder line (F59): how the starting items are made from nothing, and why it stops. */
const BuilderLine: React.FC<{ m: DetailModel }> = ({ m }) =>
  m.prep ? (
    <div className="space-y-1" data-testid="builder-line">
      <p className={cn("text-secondary", Object.keys(m.prep.kit).length === 0 ? "text-fg-body" : m.prep.done ? "text-fg-body" : "text-warn")} data-testid="starting-items">
        {prepText(m.prep)}
      </p>
      <p className={cn("text-secondary", m.prep.done ? "text-fg-muted" : "text-warn")}>{builderText(m.prep)}</p>
      {m.stopsNote && (
        <p className="text-secondary text-warn" data-testid="stops-note">
          {m.stopsNote}
        </p>
      )}
    </div>
  ) : null;

/** An item with a count: its picture, the number, its name. */
export const ItemCount: React.FC<{ id: string; n: number; className?: string }> = ({ id, n, className }) => (
  <span className={cn("inline-flex min-w-0 items-center gap-1 rounded-inner border border-line bg-surface-well px-1.5 py-0.5 text-secondary", className)} title={`${n.toLocaleString("en-US")} ${nameOf(id)}`}>
    <CropImage cropId={id} cropName={nameOf(id)} size="custom" width={16} height={16} showFallback />
    <b className="font-semibold tabular-nums text-fg">{n.toLocaleString("en-US")}</b>
    <span className="truncate whitespace-nowrap text-fg-body">{nameOf(id)}</span>
  </span>
);

/** One shopping-list line: picture, name, count × price, cost (price clickable to edit). */
const BuyRow: React.FC<{ line: BuyLine; daily?: boolean; onEditPrice?: (item: string) => void; overridden?: boolean }> = ({ line, daily, onEditPrice, overridden }) => (
  <li className="grid grid-cols-[1.5rem_minmax(0,1fr)_auto] items-center gap-x-2.5 py-1.5">
    <CropImage cropId={line.item} cropName={nameOf(line.item)} size="custom" width={20} height={20} showFallback />
    <span className="flex min-w-0 items-baseline justify-between gap-2">
      <span className="flex min-w-0 items-center gap-1.5">
        <span className="truncate text-body text-fg-body">{nameOf(line.item)}</span>
        {line.held && <Pill title="Not in any layout: the flow's script puts it down and picks it back up, so you need it at hand but don't use it up">at hand</Pill>}
      </span>
      <span className="whitespace-nowrap text-meta tabular-nums text-fg-meta">
        <b className="font-semibold text-fg-body">{daily ? formatRate(line.count) : line.count.toLocaleString("en-US")}</b>
        {daily ? " / day" : ""} ×{" "}
        {onEditPrice ? (
          <button
            type="button"
            onClick={() => onEditPrice(line.item)}
            aria-haspopup="dialog"
            aria-label={`${nameOf(line.item)}: ${line.unitPrice === null ? "no price" : formatUnitPrice(line.unitPrice)}. Set your own price`}
            title={overridden ? "Your own price (click to change)" : "Click to set your own price"}
            className={cn(
              "focus-ring hit-area cursor-pointer rounded-inner underline decoration-dotted underline-offset-[3px] transition-colors duration-(--duration-hover) hover:text-fg-body",
              overridden && "text-select-fg hover:text-select-fg",
            )}
          >
            {line.unitPrice === null ? "no price" : formatUnitPrice(line.unitPrice)}
          </button>
        ) : line.unitPrice === null ? (
          "no price"
        ) : (
          formatUnitPrice(line.unitPrice)
        )}
      </span>
    </span>
    <span className={cn("w-16 text-right text-body font-semibold tabular-nums", line.cost === null ? "text-fg-meta" : "text-fg")}>{line.cost === null ? "—" : formatCoins(line.cost)}</span>
  </li>
);

const BuyList: React.FC<{
  label: string;
  hint: React.ReactNode;
  lines: readonly BuyLine[];
  total: number;
  daily?: boolean;
  empty: string;
  onEditPrice?: (item: string) => void;
  overrides?: Readonly<Record<string, unknown>>;
  testId: string;
}> = ({ label, hint, lines, total, daily, empty, onEditPrice, overrides, testId }) => {
  const [all, setAll] = useState(false);
  const shown = all ? lines : lines.slice(0, LIST_ROWS);
  return (
    <section className="min-w-0" aria-label={label} data-testid={testId}>
      <KitLabel
        actions={
          <span className="flex items-center gap-1.5">
            {lines.length > 0 && (
              <span className="text-secondary font-semibold tabular-nums text-coin">
                {formatCoins(total)}
                {daily ? " / day" : ""}
              </span>
            )}
            <InfoHint title={label}>{hint}</InfoHint>
          </span>
        }
      >
        {label}
      </KitLabel>
      {lines.length === 0 ? (
        <p className="mt-1 text-body text-fg-body">{empty}</p>
      ) : (
        <>
          <ul className="mt-1 divide-y divide-line">
            {shown.map((l) => (
              <BuyRow key={l.item} line={l} daily={daily} onEditPrice={onEditPrice} overridden={!!overrides && l.item in overrides} />
            ))}
          </ul>
          {lines.length > LIST_ROWS && (
            <LinkButton className="mt-1" onClick={() => setAll((x) => !x)}>
              {all ? "Show fewer" : `Show all ${lines.length} items`}
            </LinkButton>
          )}
        </>
      )}
    </section>
  );
};

/** "about 9 hours" / "about 3 days": how long the profit takes to earn the build cost back. */
function paybackText(days: number): string {
  if (days < 1) {
    const h = Math.max(1, Math.round(days * 24));
    return `about ${h} hour${h === 1 ? "" : "s"}`;
  }
  const d = Math.round(days);
  return `about ${d} day${d === 1 ? "" : "s"}`;
}

/** Normal: what to buy, once and every day, at the viewer's Bazaar prices. */
const ShoppingSection: React.FC<{ guide: FlowGuide; m: DetailModel; phone: boolean; onEditPrice?: (item: string | null) => void; overrides?: Readonly<Record<string, unknown>> }> = ({
  guide,
  m,
  phone,
  onEditPrice,
  overrides,
}) => {
  const list = guide.shopping;
  if (!list) return null;
  const edit = onEditPrice ? (item: string) => onEditPrice(item) : undefined;
  const profit = guide.dailyKnown ? (m.value?.profitPerDay ?? null) : null;
  const payback = profit !== null && profit > 0 && list.onceTotal > 0 ? list.onceTotal / profit : null;
  // Later steps that place more of an item at once than the start layouts (over all plots).
  const more = sortedCounts(Object.fromEntries(Object.entries(guide.totals.peak).map(([k, n]) => [k, n - (guide.totals.start[k] ?? 0)])));
  return (
    <div className="space-y-4" data-testid="shopping-list">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <p className="min-w-0 text-body text-fg-body">
          Buy <b className="font-semibold tabular-nums text-coin">{formatCoins(list.onceTotal)}</b> once to build the starting layouts
          {!guide.dailyKnown ? (
            "."
          ) : list.daily.length ? (
            <>
              , then about <b className="font-semibold tabular-nums text-coin">{formatCoins(list.dailyTotal)}</b> every day.
            </>
          ) : (
            ", and nothing after that."
          )}
          {payback !== null && (
            <span className="text-fg-muted" data-testid="payback">
              {" "}
              Its profit earns the build back in {paybackText(payback)}.
            </span>
          )}
        </p>
        {onEditPrice && (
          <KitButton size="sm" variant="ghost" className="ml-auto" onClick={() => onEditPrice(null)} aria-haspopup="dialog">
            <Pencil /> Edit prices
          </KitButton>
        )}
      </div>
      <div className={cn("grid items-start gap-8", phone ? "grid-cols-1" : "grid-cols-2")}>
        <div className="min-w-0 space-y-1.5">
          <BuyList
            label="Buy once"
            testId="buy-once"
            hint={
              <>
                {guide.builtFromLayouts
                  ? "Every item the plots' start layouts place, at your Bazaar buy price."
                  : "Every item placed to build the plots' start layouts, at your Bazaar buy price."}{" "}
                Base crops are free to plant.
                {list.once.some((l) => l.held) ? " Items marked at hand aren't in any layout: the flow's script puts them down and picks them back up, so you need them but don't use them up." : ""}
              </>
            }
            lines={list.once}
            total={list.onceTotal}
            empty="Nothing: the start layouts place no items."
            onEditPrice={edit}
            overrides={overrides}
          />
          {more.length > 0 && (
            <p className="text-meta text-fg-meta" data-testid="later-steps">
              Later steps place more at once: {more.map(([id, n]) => `+${n.toLocaleString("en-US")} ${nameOf(id)}`).join(", ")} (bought as they run short).
            </p>
          )}
        </div>
        {guide.dailyKnown ? (
          <BuyList
            label="Buy every day"
            testId="buy-daily"
            hint="What the flow places but doesn't grow back fast enough: bought on the Bazaar as placements run short, per day on average. Its profit already takes this off."
            lines={list.daily}
            total={list.dailyTotal}
            daily
            empty="Nothing: it grows back everything it places."
            onEditPrice={edit}
            overrides={overrides}
          />
        ) : (
          <section className="min-w-0" aria-label="Buy every day">
            <KitLabel>Buy every day</KitLabel>
            <p className="mt-1 text-secondary text-fg-meta">Not verified at this frequency yet.</p>
          </section>
        )}
      </div>
      {list.unpriced.length > 0 && <p className="text-meta text-warn">No Bazaar price for {list.unpriced.map(nameOf).join(", ")}; counted as 0.</p>}
    </div>
  );
};

/** "Plot 1" / "Plots 1–3" / "Plots 1 and 3". */
const plotsText = (ids: readonly number[]) => (ids.length === 1 ? `Plot ${ids[0]}` : ids.every((id, i) => i === 0 || id === ids[i - 1] + 1) ? `Plots ${ids[0]}–${ids[ids.length - 1]}` : `Plots ${ids.slice(0, -1).join(", ")} and ${ids[ids.length - 1]}`);

const Counts: React.FC<{ label: string; rec: Readonly<Record<string, number>> }> = ({ label, rec }) => {
  const rows = sortedCounts(rec);
  if (!rows.length) return null;
  return (
    <span className="flex min-w-0 flex-wrap items-center gap-1">
      <span className="text-meta text-fg-meta">{label}</span>
      {rows.map(([id, n]) => (
        <ItemCount key={id} id={id} n={n} />
      ))}
    </span>
  );
};

/** One step's row: its number and name, then what it places, plants and grows. */
const StepRow: React.FC<{ s: StepMaterials; total: number }> = ({ s, total }) => (
  <li className="grid grid-cols-[1.25rem_minmax(0,1fr)] gap-x-2 py-2">
    <span className="pt-px text-secondary font-semibold tabular-nums text-fg-meta">{s.index + 1}</span>
    <div className="min-w-0 space-y-1.5">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <span className="text-body text-fg-body">{s.label ?? `Step ${s.index + 1}`}</span>
        {s.start && total > 1 && <Pill>start</Pill>}
      </div>
      <div className="flex flex-col gap-1.5">
        <Counts label="places" rec={s.placed} />
        <Counts label="plants" rec={s.crops} />
        <Counts label="grows" rec={s.targets} />
        {s.fire > 0 && <span className="text-meta text-fg-meta">{s.fire} fire cell{s.fire === 1 ? "" : "s"}</span>}
      </div>
    </div>
  </li>
);

/** Each plot's steps with what their layouts place, plant and grow (identical plots once). */
export const LayoutsSection: React.FC<{ guide: FlowGuide }> = ({ guide }) => {
  const [all, setAll] = useState(false);
  if (!guide.materials.length) return null;
  const byPlot = new Map(guide.materials.map((steps) => [steps[0]?.plot, steps]));
  const rows = guide.groups.reduce((n, g) => n + (byPlot.get(g[0])?.length ?? 0), 0);
  let budget = all ? Infinity : LIST_ROWS;
  return (
    <section className="space-y-2" aria-label="Layouts" data-testid="layouts">
      <H2
        small
        hint="What each step's layout puts down. Placed items come from your inventory (the starting items, or bought on Normal); base crops are free to plant. Grows = the target cells the layout is built for."
        meta={
          guide.groups.length === 1 && guide.plots.length > 1
            ? `${guide.plots.length} plots, the same flow · ${rows} step${rows === 1 ? "" : "s"} each`
            : `${guide.plots.length} plot${guide.plots.length === 1 ? "" : "s"} · ${rows} step${rows === 1 ? "" : "s"}${guide.groups.length < guide.plots.length ? " · plots that run the same flow shown once" : ""}`
        }
      >
        Layouts
      </H2>
      <div className="space-y-3">
        {guide.groups.map((ids) => {
          const steps = byPlot.get(ids[0]) ?? [];
          if (budget <= 0) return null;
          const shown = steps.slice(0, budget);
          budget -= shown.length;
          return (
            <div key={ids.join(",")} className="min-w-0">
              <KitLabel actions={ids.length > 1 ? <span className="text-meta text-fg-meta">counts per plot</span> : null}>{plotsText(ids)}</KitLabel>
              <ol className="mt-0.5 divide-y divide-line" aria-label={`${plotsText(ids)} steps`}>
                {shown.map((s) => (
                  <StepRow key={s.stepId} s={s} total={steps.length} />
                ))}
              </ol>
            </div>
          );
        })}
      </div>
      {rows > LIST_ROWS && (
        <LinkButton onClick={() => setAll((x) => !x)}>{all ? "Show fewer" : `Show all ${rows} steps`}</LinkButton>
      )}
    </section>
  );
};

export const NeedPanel: React.FC<{ m: DetailModel; guide: FlowGuide; phone: boolean; onEditPrice?: (item: string | null) => void; overrides?: Readonly<Record<string, unknown>> }> = ({
  m,
  guide,
  phone,
  onEditPrice,
  overrides,
}) => {
  const layouts = <LayoutsSection guide={guide} />;
  if (m.board === "normal")
    return (
      <div className="space-y-8">
        {m.cell || guide.shopping?.once.length ? (
          <ShoppingSection guide={guide} m={m} phone={phone} onEditPrice={onEditPrice} overrides={overrides} />
        ) : (
          <p className="text-secondary text-fg-meta">Not verified at this frequency yet.</p>
        )}
        {layouts}
      </div>
    );
  if (!m.cell)
    return (
      <div className="space-y-8">
        <p className="text-secondary text-fg-meta">Not verified at this frequency yet.</p>
        {layouts}
      </div>
    );
  // Dead Plants and Fermento it spends beyond what it gets back (cleared Dead Plants come back as produced).
  const median = m.cell.median;
  const net = (id: string) => Math.max(0, (median.consumed?.[id] ?? 0) - (median.produced?.[id] ?? 0));
  const supplies = (["dead_plant", "fermento"] as const).map((id) => [id, net(id)] as const).filter(([, n]) => n > 0);
  const empty = m.starved.length > 0 && (
    <section className="space-y-1" aria-label="Empty layout cells">
      <KitLabel
        actions={
          <InfoHint title="Empty layout cells">Cells the layouts couldn't fill for lack of stock, on average over the run. 5 or more (the highlighted counts) hold a plot back.</InfoHint>
        }
      >
        Empty layout cells
      </KitLabel>
      <EmptyCells starved={m.cell.median.starved} stepName={m.stepName} limit={phone ? 4 : 6} />
    </section>
  );
  return (
    <div className="space-y-8">
      <div className={cn("grid items-start gap-8", !phone && empty ? "grid-cols-2" : "grid-cols-1")}>
        <WhatYouNeed result={m.cell.median}>
          {supplies.length > 0 && (
            <p className="text-secondary text-fg-muted" data-testid="supplies-line">
              Dead Plants and Fermento you farm yourself:{" "}
              {supplies.map(([id, n], i) => (
                <span key={id}>
                  {i > 0 ? ", " : ""}
                  <b className="font-semibold tabular-nums text-fg-body">{formatRate(n)}</b> {nameOf(id)} a day
                </span>
              ))}
            </p>
          )}
          <BuilderLine m={m} />
        </WhatYouNeed>
        {empty}
      </div>
      {layouts}
    </div>
  );
};
