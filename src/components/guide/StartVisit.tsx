/**
 * The start of a visit (docs/plans/guide-rework.md §C; replaces "Next check-in" → Add harvest).
 * - Importers: harvest in the game, then Import again. No harvest dialog.
 * - Hand entry: per plot, what each plot gave, with what that farm usually gives on a visit, and a
 *   nudge when nothing was entered for a plot that usually gives something (Cal's forgotten harvests).
 *   Zombuds are not listed: they're counted on the Zombud card, once.
 */
import React, { useMemo, useState } from "react";
import { AlertTriangle, Play, RefreshCw } from "lucide-react";
import type { GameData } from "../../simulator/data/types";
import { farmOf, itemName, type Catalog, type GuideState } from "../../guide";
import { CropImage } from "../shared/CropImage";
import { InfoHint } from "../ui/InfoHint";
import { LinkButton } from "../ui/Card";
import { KitButton, KitLabel } from "../ui/kit";
import { cn } from "../ui/cn";
import { surface } from "../ui/surface";
import { NumberField } from "./primitives";
import { timeAgo } from "./format";

/** What one plot usually gives per visit, by item (null: unknown, shown without a number). */
export type UsualHarvest = Record<number, { total: number | null; byItem: Record<string, number> }>;

export interface StartVisitProps {
  state: GuideState;
  catalog: Catalog;
  data: GameData;
  usual: UsualHarvest;
  onImport: () => void;
  /** Add the typed harvest (item → count) to the stock and show the plots. */
  onAdd: (items: Record<string, number>) => void;
  /** Show the plots without adding anything. */
  onSkip: () => void;
  onSwitchMode: () => void;
}

export const StartVisit: React.FC<StartVisitProps> = ({ state, catalog, data, usual, onImport, onAdd, onSkip, onSwitchMode }) => {
  const name = (id: string) => itemName(data, id);
  const mode = state.stockMode ?? "hand";
  const [counts, setCounts] = useState<Record<string, number>>({});
  const [nudged, setNudged] = useState(false);
  // Each plot's products (empty farmland: Lonelily). Zombuds are counted on the card.
  const rows = useMemo(
    () =>
      catalog.plots.map((id) => {
        const farm = farmOf(catalog, id, state.plots[id].farm);
        const items = farm.products.map((p) => p.item).filter((item, i, all) => item !== "zombud" && all.indexOf(item) === i);
        return { id, farm, items };
      }),
    [catalog, state.plots]
  );
  const total = Object.values(counts).reduce((a, b) => a + b, 0);
  // A plot that usually gives something got nothing typed (replay visit 20: Soggybud gives ~3, and the old ≥5 threshold never asked).
  const emptyPlots = rows.filter((r) => r.items.length && (usual[r.id]?.total ?? 0) >= 1 && r.items.every((item) => !(counts[item] > 0)));
  const imported = state.lastImport;

  return (
    <section className={cn(surface.card, "space-y-3 p-4")} aria-label="Start of this visit">
      <div className="flex flex-wrap items-baseline gap-2">
        <h2 className="text-title text-fg">Visit {state.visit ?? 1}</h2>
        <span className="text-secondary text-fg-muted">harvest and update your stock, then the plots</span>
      </div>
      <ol className="space-y-3">
        <li className="flex gap-2">
          <span className="grid size-5 shrink-0 place-items-center rounded-full border border-line-strong text-meta text-fg-body">1</span>
          <p className="flex items-start gap-1 text-body text-fg">
            In the game: harvest everything fully grown on your plots and water them.
            <InfoHint title="Farm chores">Jellybeans, Aloe, Zombuds and Shellfruit have their own steps on their plot's card.</InfoHint>
          </p>
        </li>
        <li className="flex gap-2">
          <span className="grid size-5 shrink-0 place-items-center rounded-full border border-line-strong text-meta text-fg-body">2</span>
          <div className="min-w-0 flex-1 space-y-2">
            {mode === "import" ? (
              <>
                <p className="flex items-start gap-1 text-body text-fg">
                  Update your stock from Hypixel
                  <InfoHint title="Make Hypixel save">Hypixel saves your items a minute or two after you change worlds. Do /hub and back, then import.</InfoHint>
                </p>
                <div className="flex flex-wrap items-center gap-2">
                  <KitButton variant="primary" size="md" onClick={onImport}>
                    <RefreshCw /> Import again{imported ? ` (${imported.username})` : ""}
                  </KitButton>
                  {imported && <span className="text-secondary text-fg-muted">Last import {timeAgo(imported.appliedAt ?? imported.fetchedAt)}</span>}
                </div>
              </>
            ) : (
              <>
                <p className="text-body text-fg">What did each plot give you?</p>
                <div className={cn("grid gap-4", rows.length > 1 && "@min-[44rem]:grid-cols-2", rows.length > 2 && "@min-[66rem]:grid-cols-3")}>
                  {rows
                    .filter((r) => r.items.length)
                    .map((r) => (
                      <div key={r.id} className="min-w-0 space-y-1.5">
                        <KitLabel actions={usual[r.id]?.total ? <span className="text-meta normal-case text-fg-meta">usually ~{usual[r.id].total} a visit</span> : undefined}>
                          Plot {r.id} · {r.farm.name}
                        </KitLabel>
                        <ul className="space-y-1">
                          {r.items.map((item) => (
                            <li key={item} className="flex items-center gap-2 text-secondary">
                              <CropImage cropId={item} cropName={name(item)} width={18} height={18} showFallback={false} />
                              <span className="min-w-0 flex-1 truncate text-fg-body">{name(item)}</span>
                              {usual[r.id]?.byItem[item] !== undefined && <span className="text-meta tabular-nums text-fg-meta">~{usual[r.id].byItem[item]}</span>}
                              <NumberField label={`${name(item)} from Plot ${r.id}`} value={counts[item] ?? 0} integer live onChange={(v) => setCounts({ ...counts, [item]: v })} className="w-16" />
                            </li>
                          ))}
                        </ul>
                      </div>
                    ))}
                  <div className="min-w-0 space-y-1.5">
                    <KitLabel>Also</KitLabel>
                    <ul className="space-y-1">
                      {["fermento", "dead_plant"].map((item) => (
                        <li key={item} className="flex items-center gap-2 text-secondary">
                          <CropImage cropId={item} cropName={name(item)} width={18} height={18} showFallback={false} />
                          <span className="min-w-0 flex-1 truncate text-fg-body">{item === "dead_plant" ? "Dead Plants cleared" : "Fermento dropped"}</span>
                          <NumberField label={item === "dead_plant" ? "Dead Plants cleared" : "Fermento dropped"} value={counts[item] ?? 0} integer live onChange={(v) => setCounts({ ...counts, [item]: v })} className="w-16" />
                        </li>
                      ))}
                    </ul>
                  </div>
                </div>
                {nudged && emptyPlots.length > 0 && (
                  <p className="flex items-start gap-1.5 rounded-control border border-warn/30 bg-warn/10 px-2 py-1.5 text-secondary text-fg-body" role="alert">
                    <AlertTriangle aria-hidden className="mt-0.5 size-3.5 shrink-0 text-warn" />
                    <span>
                      Nothing entered for {emptyPlots.map((r) => `Plot ${r.id} (usually ~${usual[r.id].total})`).join(" and ")}. <b className="font-semibold">Did you harvest?</b> If you
                      continue, the Guide's count falls behind your sacks.
                    </span>
                  </p>
                )}
              </>
            )}
          </div>
        </li>
      </ol>
      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line pt-3">
        <LinkButton className="text-secondary" onClick={onSwitchMode}>
          {mode === "import" ? "I type my harvests instead" : "Import from Hypixel instead"}
        </LinkButton>
        {mode === "import" ? (
          <KitButton size="md" onClick={onSkip}>
            <Play /> Show the plots
          </KitButton>
        ) : (
          <KitButton
            variant="primary"
            size="md"
            onClick={() => {
              if (emptyPlots.length && !nudged) return setNudged(true);
              if (total > 0) onAdd(Object.fromEntries(Object.entries(counts).filter(([, n]) => n > 0)));
              else onSkip();
            }}
          >
            <Play /> {total > 0 ? `Add ${total} and show the plots` : nudged && emptyPlots.length ? "Continue without a harvest" : "Show the plots"}
          </KitButton>
        )}
      </div>
    </section>
  );
};
