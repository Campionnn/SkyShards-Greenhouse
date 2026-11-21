/**
 * The pieces of a plot card (PlotCard.tsx): header, steps with their own counts, the "What's gone?"
 * check, the changed-this-visit notice and the stop line. Words come from cardText.ts.
 */
import React, { useState } from "react";
import { AlertTriangle, ArrowRight, Check, ChevronRight, ExternalLink, Minus, Plus } from "lucide-react";
import type { CardTarget, ItemCount, StockMode } from "../../guide";
import { LinkButton } from "../ui/Card";
import { cn } from "../ui/cn";
import { InfoHint } from "../ui/InfoHint";
import { IconButton, Pill, Switch } from "../ui/kit";
import { surface } from "../ui/surface";
import { ItemChip } from "./primitives";
import { coversText, sinceLastOf, sinceText, stayText, type Chore } from "./cardText";

const n = (v: number) => v.toLocaleString("en-US");

/** − count + in a well: the card's counts (placed, broken, harvested, missing). */
export const Stepper: React.FC<{ value: number; onChange: (v: number) => void; label: string; max?: number }> = ({ value, onChange, label, max }) => (
  <span className={cn(surface.well, "inline-flex items-center p-0.5")}>
    <IconButton size="md" onClick={() => onChange(Math.max(0, value - 1))} disabled={value <= 0} aria-label={`One fewer: ${label}`}>
      <Minus />
    </IconButton>
    <span className="w-8 text-center text-body tabular-nums text-fg" aria-live="polite">
      {value}
    </span>
    <IconButton size="md" onClick={() => onChange(max === undefined ? value + 1 : Math.min(max, value + 1))} disabled={max !== undefined && value >= max} aria-label={`One more: ${label}`}>
      <Plus />
    </IconButton>
  </span>
);

/** One numbered step on a card: a short title (its explanation in a hint) over its controls. */
export const Step: React.FC<{ n: number; title: React.ReactNode; hint?: React.ReactNode; hintTitle?: string; children?: React.ReactNode }> = ({ n: k, title, hint, hintTitle, children }) => (
  <li className="flex gap-2">
    <span aria-hidden className="mt-px grid size-5 shrink-0 place-items-center rounded-full border border-line-strong text-meta tabular-nums text-fg-body">
      {k}
    </span>
    <div className="min-w-0 flex-1 space-y-1.5">
      <p className="flex items-start gap-1 text-body text-fg">
        <span className="min-w-0">{title}</span>
        {hint && (
          <InfoHint title={hintTitle ?? "About this step"} label={`About: ${typeof title === "string" ? title : "this step"}`} width={280} className="mt-0.5">
            {hint}
          </InfoHint>
        )}
      </p>
      {children}
    </div>
  </li>
);

export const CardHeader: React.FC<{ plotId: number; next?: boolean; badge: React.ReactNode }> = ({ plotId, next, badge }) => (
  <header className="flex min-h-6 flex-wrap items-center gap-2">
    <h2 className="text-title text-fg">Plot {plotId}</h2>
    {badge}
    {next && (
      <Pill strong className="ml-auto bg-select/15 text-select-fg">
        <ArrowRight aria-hidden /> Next up
      </Pill>
    )}
  </header>
);

/** "Designer ↗": the farm's layout in the Designer, in a new tab. */
export const DesignerLink: React.FC<{ code?: string; name: string }> = ({ code, name }) =>
  code ? (
    <a
      className="hit-area focus-ring ml-auto inline-flex shrink-0 items-center gap-1 rounded-inner text-meta text-fg-meta transition-colors duration-(--duration-hover) hover:text-fg"
      href={`/designer?layout=${encodeURIComponent(code)}`}
      target="_blank"
      rel="noopener noreferrer"
      title={`Open ${name} in the Designer (new tab). It replaces the layout you have there.`}
    >
      <ExternalLink aria-hidden className="size-3" /> Designer
    </a>
  ) : null;

/** The card said something else earlier this visit: shown above the button, which then arms on the first press. */
export const ChangedNotice: React.FC<{ from: string }> = ({ from }) => (
  <p className="flex items-start gap-1.5 rounded-control border border-warn/30 bg-warn/10 px-2 py-1.5 text-secondary text-fg-body" role="status">
    <AlertTriangle aria-hidden className="mt-0.5 size-3.5 shrink-0 text-warn" />
    <span>
      <b className="font-semibold">Changed this visit.</b> It said <i>{from}</i>. Your stock or what's on the plots changed since.
    </span>
  </p>
);

/**
 * "What's gone?": per-item counts of the farm's placed inputs, all present unless the player
 * changes them (taps on 31 px cells don't scale to 36 inputs). Each change re-plans the card.
 */
export const MissingPanel: React.FC<{
  id: string;
  farmName: string;
  cost: ItemCount[];
  counts: Readonly<Record<string, number>>;
  name: (id: string) => string;
  onChange: (counts: Record<string, number>) => void;
  /** The farm moved on (the stock can't replace what's gone): name the farm this is about. */
  moved: boolean;
  /** Lost inputs here rot into Dead Plants (decay), not vanish (blasts, roots): `leavesDeadPlants`. */
  rots?: boolean;
}> = ({ id, farmName, cost, counts, name, onChange, moved, rots = true }) => {
  const total = cost.reduce((s, c) => s + Math.min(c.count, counts[c.item] ?? 0), 0);
  // A gone input other than a Dead Plant rotted into a Dead Plant in its cell: confirming credits
  // those you clear (`clearedDeadPlants` in checkin.ts). Blasts and roots leave nothing.
  const rotted = rots && cost.some((c) => c.item !== "dead_plant" && (counts[c.item] ?? 0) > 0);
  const set = (item: string, v: number) => {
    const next: Record<string, number> = {};
    for (const c of cost) {
      const k = c.item === item ? v : (counts[c.item] ?? 0);
      if (k > 0) next[c.item] = Math.min(c.count, k);
    }
    onChange(next);
  };
  return (
    <section id={id} className="space-y-2 rounded-control border border-warn/30 bg-warn/10 p-2 text-secondary text-fg-body" aria-label="What's gone">
      <p className="font-semibold text-fg">{moved ? `What's gone from ${farmName}?` : "What's gone?"} (all present unless you change it)</p>
      <ul className="space-y-1">
        {cost.map((c) => (
          <li key={c.item} className="flex flex-wrap items-center gap-2">
            <ItemChip id={c.item} name={name(c.item)} tone="cost" compact />
            <span className="text-fg-muted">missing</span>
            <Stepper value={Math.min(c.count, counts[c.item] ?? 0)} onChange={(v) => set(c.item, v)} max={c.count} label={`${name(c.item)} missing`} />
            <span className="tabular-nums text-fg-muted">of {c.count}</span>
          </li>
        ))}
        <li className="flex items-center gap-2 text-fg-muted">
          <Check aria-hidden className="size-3.5 shrink-0" /> Base crops and fire: replant any that rotted (free)
        </li>
      </ul>
      <p className="text-meta text-fg-muted">
        {total > 0
          ? moved
            ? "You don't have enough to put them all back, so the plot moves on."
            : `The picture marks where they go. Re-placing them takes ${total} off your stock${rotted ? `, and the ${name("dead_plant")}s you clear go back` : ""}.`
          : "Count only what's gone. The card then shows where it goes back."}
      </p>
    </section>
  );
};

/**
 * Hand entry only: "+ anything else you harvested here?", folded behind a link. What the farm grows
 * (and Fermento), each counted from 0, added to the stock on confirm. Importers never see it.
 */
export const AlsoGot: React.FC<{
  id: string;
  plotId: number;
  items: string[];
  values: Readonly<Record<string, number>>;
  onChange: (values: Record<string, number>) => void;
  open: boolean;
  onOpen: (open: boolean) => void;
  name: (id: string) => string;
}> = ({ id, plotId, items, values, onChange, open, onOpen, name }) => {
  const total = items.reduce((s, item) => s + (values[item] ?? 0), 0);
  if (!open)
    return (
      <LinkButton className="self-start text-meta" onClick={() => onOpen(true)} aria-expanded={false} aria-controls={id} aria-label={`Plot ${plotId}: add anything else you harvested here`}>
        + anything else you harvested here?
      </LinkButton>
    );
  return (
    <section id={id} className={cn(surface.well, "space-y-1.5 p-2")} aria-label={`Plot ${plotId}: also got here`}>
      <div className="flex items-center gap-2">
        <p className="min-w-0 flex-1 text-secondary font-medium text-fg">Also got here</p>
        <LinkButton className="shrink-0 text-meta" onClick={() => onOpen(false)} aria-expanded aria-controls={id}>
          Hide
        </LinkButton>
      </div>
      <ul className="space-y-1">
        {items.map((item) => (
          <li key={item} className="flex flex-wrap items-center gap-2">
            <ItemChip id={item} name={name(item)} compact className="min-w-0 max-w-40" />
            <span className="ml-auto">
              <Stepper value={values[item] ?? 0} onChange={(v) => onChange({ ...values, [item]: v })} label={`${name(item)} also got`} />
            </span>
          </li>
        ))}
      </ul>
      <p className="text-meta text-fg-meta">{total > 0 ? `${total} added to your stock when you press the button.` : "Drops from breaking or clearing that no step above counts. Added when you press the button."}</p>
    </section>
  );
};

/** A collapsible extra below the steps; the confirm button is above it, so opening it never moves the button. */
export const Fold: React.FC<{ title: React.ReactNode; children: React.ReactNode }> = ({ title, children }) => (
  <details className="group">
    <summary className="focus-ring flex min-h-8 cursor-pointer list-none items-center gap-1 rounded-inner text-secondary font-medium text-fg-muted select-none transition-colors duration-(--duration-hover) hover:text-fg [&::-webkit-details-marker]:hidden">
      <ChevronRight aria-hidden className="size-3.5 transition-transform duration-(--duration-ink) group-open:rotate-90 motion-reduce:transition-none" />
      {title}
    </summary>
    <div className="pt-1.5">{children}</div>
  </details>
);

/** "Wake any sleeping Snoozling." + the rest of the tip, quieter. */
function splitTip(text: string): { title: string; rest: string } {
  const i = text.indexOf(". ");
  return i < 0 ? { title: text, rest: "" } : { title: text.slice(0, i + 1), rest: text.slice(i + 2) };
}

/** One of the farm's chores as a step, with its own count where it adds stock. */
export const ChoreStep: React.FC<{
  n: number;
  chore: Chore;
  name: (id: string) => string;
  /** The count chores' and the Zombud counter's value. */
  value: number;
  onChange: (v: number) => void;
  zombudPerHarvest: number;
  stockMode?: StockMode;
  devourerRefresh: boolean;
  onDevourerRefresh: (on: boolean) => void;
}> = ({ n: k, chore, name, value, onChange, zombudPerHarvest, stockMode, devourerRefresh, onDevourerRefresh }) => {
  switch (chore.kind) {
    case "count": {
      const extra = Math.max(0, value - chore.selfFunded);
      return (
        <Step n={k} title={chore.title} hint={chore.hint} hintTitle={chore.id === "shellfruit" ? "Popping" : "When to break"}>
          <span className="flex flex-wrap items-center gap-2 text-secondary text-fg-muted">
            {chore.label} <Stepper value={value} onChange={onChange} label={chore.label} />
          </span>
          <p className="text-meta text-fg-meta">
            {chore.selfFunded > 0
              ? `${chore.selfFunded} go straight back onto the plot. ${extra ? `The other ${extra} are added to your stock when you press the button.` : ""}`
              : `Added to your stock when you press the button${chore.item === "all_in_aloe_fragment" ? " (9 fragments make 1 All-in Aloe)" : ""}, so you don't need to import again.`}
          </p>
        </Step>
      );
    }
    case "zombud": {
      const counted = stockMode === "import";
      const dead = value * zombudPerHarvest;
      return (
        <Step
          n={k}
          title="Fill each Zombud's ring with Dead Plants, harvest it, then put the Dead Plants back"
          hintTitle="Zombuds"
          hint={`Each Dead Plant in a Zombud's ring becomes one more Zombud when you harvest it (${zombudPerHarvest} per harvest here), and the ring then needs them placed again.`}
        >
          <span className="flex flex-wrap items-center gap-2 text-secondary text-fg-muted">
            Zombuds harvested <Stepper value={value} onChange={onChange} label="Zombuds harvested" />
          </span>
          <p className="text-meta text-fg-meta">
            {dead > 0 ? (counted ? `−${dead} ${name("dead_plant")} when you press the button (the ones you put back). ` : `+${dead} ${name("zombud")} and −${dead} ${name("dead_plant")} when you press the button. `) : ""}
            {counted ? "Import again counts the Zombuds themselves, so they aren't added here." : "Count them here only: the start-of-visit list skips Zombuds."}
          </p>
        </Step>
      );
    }
    case "devourer":
      return (
        <Step n={k} title="Was the Devourer harvested, or did one of the farm's plants decay?" hintTitle="Devourer" hint="Since the farm was built. Either way it has to be rebuilt: the card then shows what to put back.">
          {/* warn, not go: the page's only green is the next plot's confirm. */}
          <Switch checked={devourerRefresh} onChange={onDevourerRefresh} label="The Devourer was harvested or a plant decayed" tone="warn">
            <span className="text-secondary">{devourerRefresh ? "Yes: rebuild it" : "No, it's as built"}</span>
          </Switch>
        </Step>
      );
    default: {
      const { title, rest } = splitTip(chore.text);
      return (
        <Step n={k} title={title}>
          {rest && <p className="text-secondary text-fg-muted">{rest}</p>}
        </Step>
      );
    }
  }
};

/**
 * The stop line: one condition, the same on every card state. Every product holds the farm until its
 * mark, so it names them all and leads with the slowest; "+7 since last visit" shows the farm is
 * doing its job (a "+0" stands out).
 */
export const StopLine: React.FC<{
  target: CardTarget;
  name: (id: string) => string;
  /** The card moves the plot to this farm (the "enough" line then says it keeps the plot busy). */
  moving: boolean;
  plotId: number;
  previousStock?: Readonly<Record<string, number>>;
  /** "Counts are after Plot 1 places its items this visit." */
  note?: string;
}> = ({ target, name, moving, plotId, previousStock, note }) => {
  const [open, setOpen] = useState(false);
  if (target.kind === "none") return null;
  const b = target.binding;
  if (target.kind === "enough" || !b) {
    return (
      <section className="space-y-1 border-t border-line pt-2.5" aria-label="How long this farm stays">
        <p className="text-body text-fg">{moving ? "Nothing it grows is needed yet" : "Has made enough of everything it grows"}</p>
        <p className="text-secondary text-fg-muted">{moving ? `It keeps Plot ${plotId} busy until something more useful can start.` : "The next check-in can move this plot on."}</p>
        {note && <p className="text-meta text-fg-meta">{note}</p>}
      </section>
    );
  }
  const others = target.held.slice(1);
  const since = sinceLastOf(b, previousStock);
  const covers = coversText(b, name);
  return (
    <section className="space-y-1.5 border-t border-line pt-2.5" aria-label="How long this farm stays">
      <div className="flex items-baseline justify-between gap-2">
        <p className="min-w-0 text-body text-fg">
          {others.length ? (
            `Stays until all ${target.held.length} reach their marks`
          ) : (
            <>
              Stays until <b className="font-semibold tabular-nums">{n(b.mark)}</b> {name(b.item)}
            </>
          )}
        </p>
        {target.stay && (
          <span className="shrink-0 text-secondary tabular-nums text-fg-muted" title={`Usually ${target.stay.p10}–${target.stay.p90} days in ${target.stay.runs} simulated runs`}>
            {stayText(target.stay.days)}
          </span>
        )}
      </div>
      <div className="flex items-baseline justify-between gap-2 text-secondary">
        <span className="min-w-0 truncate text-fg-body">
          {others.length ? "Slowest: " : ""}
          {name(b.item)} <b className="font-semibold tabular-nums text-fg">{n(b.have)}</b>
          <span className="tabular-nums text-fg-muted">/{n(b.mark)}</span>
        </span>
        {since !== null && <span className="shrink-0 tabular-nums text-fg-meta">{sinceText(since)}</span>}
      </div>
      <div className="h-1.5 overflow-hidden rounded-full bg-line" role="meter" aria-valuemin={0} aria-valuenow={b.have} aria-valuemax={b.mark} aria-label={`${name(b.item)} towards ${b.mark}`}>
        <div className="h-full rounded-full bg-fg-meta" style={{ width: `${Math.min(100, (100 * b.have) / Math.max(1, b.mark))}%` }} />
      </div>
      {covers && (
        <p className="flex items-start gap-1 text-secondary text-fg-muted">
          <span className="min-w-0">{covers}</span>
          <InfoHint title={`Why ${n(b.mark)}`} label={`Why ${n(b.mark)} ${name(b.item)}`} width={280} className="mt-0.5">
            The farm keeps going until it has enough {name(b.item)} for the next build of each farm that uses it, with some to spare. Stopping earlier means coming back to this farm sooner.
          </InfoHint>
        </p>
      )}
      {others.length > 0 && (
        <>
          <button
            type="button"
            onClick={() => setOpen(!open)}
            aria-expanded={open}
            className="focus-ring inline-flex cursor-pointer items-center gap-1 rounded-inner text-secondary text-fg-muted transition-colors duration-(--duration-hover) hover:text-fg"
          >
            <ChevronRight aria-hidden className={cn("size-3.5 transition-transform duration-(--duration-ink) motion-reduce:transition-none", open && "rotate-90")} />
            The other {others.length}
          </button>
          {open && (
            <div className="flex flex-wrap gap-1">
              {others.map((h) => (
                <span key={h.item} className="inline-flex items-center gap-1 rounded-inner border border-line px-1.5 py-0.5 text-meta tabular-nums text-fg-body" title={`${name(h.item)}: ${h.have} of ${h.mark}`}>
                  {name(h.item)} {n(h.have)}/{n(h.mark)}
                </span>
              ))}
            </div>
          )}
        </>
      )}
      {note && <p className="text-meta text-fg-meta">{note}</p>}
    </section>
  );
};
