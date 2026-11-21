/**
 * Progress (docs/plans/guide-rework.md §E; replaces "Whole flow" and "Every item"). One model
 * (src/guide/needs.ts `needRows`): everything from this check-in's own forecast runs and the stock
 * now. Per item: have · what has to exist from here · still to make (up to), which farms use it in
 * builds, and the plant that usually grows on its spot (Fleshtrap: needs 3, 1 grows on its spot,
 * make 2). The header is the sum of the rows, so it always adds up.
 */
import React, { useMemo, useState } from "react";
import { Check, ChevronRight, LoaderCircle } from "lucide-react";
import type { GameData } from "../../simulator/data/types";
import { GROUP_LABELS, groupedItems, itemName, type Catalog, type NeedRow, type NeedRows } from "../../guide";
import { CropImage } from "../shared/CropImage";
import { cn } from "../ui/cn";
import { InfoHint } from "../ui/InfoHint";
import { KitLabel, Switch } from "../ui/kit";

const n = (v: number) => v.toLocaleString("en-US");
const span = (r: [number, number]) => (r[0] === r[1] ? n(r[0]) : `${n(r[0])}–${n(r[1])}`);

/** "make 30", "make 3–70" (a whole-build range), "probably enough", "✓ enough". */
const Status: React.FC<{ r: NeedRow }> = ({ r }) => {
  if (r.status === "enough")
    return (
      <span className="inline-flex items-center gap-0.5 text-fg-muted">
        <Check aria-hidden className="size-3" /> enough
      </span>
    );
  if (r.status === "probably")
    return (
      <span className="text-fg-muted" title={`Enough in most runs; up to ${r.upTo} more if harvests run short`}>
        probably enough
      </span>
    );
  // Farms are built whole, so the need can jump by a build: then "make" is a range too.
  const lo = Math.max(0, r.usesRange[0] - r.have);
  const hi = Math.max(0, r.usesRange[1] - r.have);
  const text = r.usesRange[0] !== r.usesRange[1] && hi > lo ? `${n(lo)}–${n(hi)}` : n(r.toMake);
  return (
    <span className="text-fg-body">
      make <b className="font-semibold tabular-nums text-fg">{text}</b>
    </span>
  );
};

const Row: React.FC<{ r: NeedRow; data: GameData; open: boolean; onToggle: () => void }> = ({ r, data, open, onToggle }) => {
  const name = itemName(data, r.item);
  return (
    <li className="border-b border-line last:border-b-0">
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={open}
        className="focus-ring-inset flex w-full cursor-pointer items-center gap-2 py-1.5 text-left text-secondary transition-colors duration-(--duration-hover) hover:bg-surface-hover pointer-coarse:min-h-11"
      >
        <ChevronRight aria-hidden className={cn("size-3.5 shrink-0 text-fg-meta transition-transform duration-(--duration-ink)", open && "rotate-90")} />
        <CropImage cropId={r.item} cropName={name} width={18} height={18} showFallback={false} />
        <span className="flex min-w-0 flex-1 flex-col">
          <span className={cn("truncate", r.status === "enough" ? "text-fg-muted" : "text-fg-body")}>{name}</span>
          <span className="truncate text-meta tabular-nums text-fg-meta">
            have {n(r.have)} · needs {span(r.needsRange[0] === r.needsRange[1] ? [r.needs, r.needs] : r.needsRange)}
            {r.grows ? ` · ${r.grows.count} grows on its spot` : ""}
          </span>
        </span>
        <span className="shrink-0 text-right">
          <Status r={r} />
        </span>
      </button>
      {open && (
        <div className="space-y-0.5 pb-2 pl-12 text-meta text-fg-muted">
          {r.consumers.map((c) => (
            <p key={c.farm}>
              {c.name}: {n(c.placed)} placed
              {c.perBuild ? (Number.isInteger(c.builds) && c.builds > 0 ? ` (${c.builds === 1 ? "1 build" : `${c.builds} builds`} × ${c.perBuild})` : ` (${c.perBuild} a build)`) : ""}
              {c.share < 0.9 ? ` · in ${Math.round(c.share * 100)}% of runs` : ""}
            </p>
          ))}
          {r.grows && (
            <p>
              +{r.grows.count} usually grows on its spot on the {r.grows.name} farm: it has to exist, but you don't place it.
            </p>
          )}
          {r.goal > 0 && <p>Kept for the Rose Dragon: {r.goal}</p>}
          {r.usesRange[0] !== r.usesRange[1] && (
            <p>
              Farms are built whole: {n(r.usesRange[0])} if the next builds are enough, up to {n(r.usesRange[1])} if they're built again.
            </p>
          )}
        </div>
      )}
    </li>
  );
};

export const ProgressPanel: React.FC<{ needs: NeedRows; catalog: Catalog; data: GameData }> = ({ needs, catalog, data }) => {
  const [open, setOpen] = useState<string | null>(null);
  const [hideDone, setHideDone] = useState(false);
  const groups = useMemo(() => groupedItems(data, catalog), [data, catalog]);
  if (!needs.ready)
    return (
      <p className="flex items-center gap-2 text-secondary text-fg-muted" role="status">
        <LoaderCircle aria-hidden className="size-3.5 animate-spin motion-reduce:animate-none" /> Counting what the plan still uses from where you are…
      </p>
    );
  const h = needs.header;
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="min-w-0 flex-1 text-secondary text-fg-muted">
          <b className="font-semibold tabular-nums text-fg">Still to make ~{n(h.toMake)}</b> · {n(h.inStock)} of the {n(h.uses)} the plan uses from here are in your stock{" "}
          <InfoHint title="Where these come from" width={340}>
            From the same simulated runs as the time estimate ({needs.runs} runs), starting from your stock and plots now. "Needs" is how many have to exist until the Rose Dragon,
            including the ones the goal keeps; "make" is what you still have to grow. Tap a row for the farms that use it.
          </InfoHint>
        </p>
        <Switch checked={hideDone} onChange={setHideDone} label="Hide enough" showLabel />
      </div>
      {groups
        .filter((g) => g.group !== "supplies")
        .map(({ group, items }) => {
          const rows = items.map((id) => needs.rows[id]).filter((r): r is NeedRow => !!r && !(hideDone && r.status === "enough"));
          if (!rows.length) return null;
          return (
            <section key={group}>
              <KitLabel>{GROUP_LABELS[group]}</KitLabel>
              <ul className="mt-1 grid gap-x-6 @min-[52rem]:grid-cols-2">
                {rows.map((r) => (
                  <Row key={r.item} r={r} data={data} open={open === r.item} onToggle={() => setOpen(open === r.item ? null : r.item)} />
                ))}
              </ul>
            </section>
          );
        })}
    </div>
  );
};
