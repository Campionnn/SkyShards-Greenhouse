/**
 * One plot's column on the dashboard, top to bottom: the header, the changed-this-visit notice, the
 * confirm button(s) (first, so they never move when anything below opens, closes or changes), the
 * instruction (its reason in a hint), the farm picture, what to do as numbered steps (the farm's
 * chores with their own counts), the stop line, and a footer with where the plot is now.
 *
 * On farms that lose inputs the confirm button is the claim ("All 8 Dead Plant there" / "Some
 * missing"); "Some missing" counts what's gone and the page re-projects the card ("Re-place 8 Dead
 * Plant"). Mockup and decisions: docs/plans/guide-rework.md §D and its review round.
 */
import React, { useState } from "react";
import { Check, Plus, SkipForward, Undo2 } from "lucide-react";
import type { GameData } from "../../simulator/data/types";
import {
  GENERAL_TIPS,
  explain,
  farmOf,
  itemName,
  leavesDeadPlants,
  type CardTarget,
  type Catalog,
  type ConfirmExtras,
  type ItemCount,
  type PlotInput,
  type PlotOutcome,
  type ScriptKnobs,
  type StockMode,
} from "../../guide";
import { LinkButton } from "../ui/Card";
import { cn } from "../ui/cn";
import { InfoHint } from "../ui/InfoHint";
import { KitButton, Pill } from "../ui/kit";
import { surface } from "../ui/surface";
import { FarmPicture } from "./FarmPicture";
import { ItemChip } from "./primitives";
import { confirmHintText } from "./format";
import { AlsoGot, CardHeader, ChangedNotice, ChoreStep, DesignerLink, Fold, MissingPanel, Step, Stepper, StopLine } from "./cardParts";
import { alsoGotItems, badgeOf, cardHeadline, claimText, confirmText, countsText, farmChores, freeLabel, isLossy, isRepair, plotList, stopFromWaitFor, tally, totalOf, type Chore } from "./cardText";

export interface PlotCardProps {
  plotId: number;
  plot: PlotInput;
  /** Null while this plot has already been done this visit. */
  outcome: PlotOutcome | null;
  catalog: Catalog;
  data: GameData;
  knobs: ScriptKnobs;
  /** This is the next plot to do, in login order: its confirm is the page's one green button. */
  next: boolean;
  /** Earlier plots in this visit that place items, for "Counts are after Plot 1 places its items". */
  earlier: { plotId: number; spent: ItemCount[] }[];
  /** Zombuds (and Dead Plants used) per harvest when the plot keeps a Zombud farm, else 0. */
  zombudPerHarvest: number;
  /** The plot was confirmed this visit and can be undone. */
  canUndo: boolean;
  onConfirm: (extras: ConfirmExtras) => void;
  onSkip: () => void;
  onUndo: () => void;
  /** "Not what's there?" when there is no last confirmation to take back: pick the farm. */
  onPickFarm: () => void;
  /** A Devourer farm: "a Devourer was harvested here (or a plant decayed) since it was built". */
  onDevourerRefresh: (on: boolean) => void;
  onOpenInventory: () => void;
  /** Not read any more (the stop line comes from `stop`); kept so the page's call still fits. */
  inventory?: Record<string, number>;
  /** Plots in this visit (login order) and which of them are already checked, for "waiting on" lines. */
  visitPlots?: number[];
  checked?: number[];
  /** The plot was skipped this visit (not done): what it still needs, e.g. "7 Dead Plant". */
  skipped?: string;
  /** The stop line (`cardTarget`). Missing: a Keep card falls back to the script's own hold list. */
  stop?: CardTarget | null;
  /** How the player keeps the stock: an importer's Zombud counter only takes off the Dead Plants put back. */
  stockMode?: StockMode;
  /** The headline this card had earlier this visit: the card shows it, and the first press only acknowledges. */
  changedFrom?: string;
  /** Stock at the start of the previous visit, for "+N since last visit" when `stop` doesn't carry it. */
  previousStock?: Record<string, number>;
  /** "Some missing": placed inputs reported gone on the plot's farm, by item (`missingCounts`). */
  missingCounts?: Record<string, number>;
  /** Report what's gone (`reportMissing`, which re-projects the card); `{}` clears it. */
  onReportMissing?: (missing: Record<string, number>) => void;
  /** "Not what's there?" when the plot has a last confirmation the page can take back. */
  onTakeBack?: () => void;
}

const TipList: React.FC<{ tips: readonly string[] }> = ({ tips }) => (
  <ul className="list-disc space-y-1 pl-4 text-secondary text-fg-body">
    {tips.map((t) => (
      <li key={t}>{t}</li>
    ))}
  </ul>
);

const Footer: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <div className="flex min-w-0 items-center gap-2 border-t border-line pt-2 text-meta text-fg-meta">{children}</div>
);

/** A plot already done (or skipped) this visit: what stands there, the stop line, Undo in the footer. */
const DoneCard: React.FC<PlotCardProps> = ({ plotId, plot, catalog, data, canUndo, onUndo, onTakeBack, visitPlots = [], checked = [], skipped, stop, previousStock }) => {
  const name = (id: string) => itemName(data, id);
  const current = farmOf(catalog, plotId, plot.farm);
  const isSkipped = skipped !== undefined;
  const othersLeft = visitPlots.filter((id) => id !== plotId && !checked.includes(id));
  // Once every plot is through, the page says what to do next: the cards don't repeat it.
  const waitingLine = othersLeft.length ? `Waiting on ${plotList(othersLeft)}: do ${othersLeft.length === 1 ? "it" : "them"} and press ${othersLeft.length === 1 ? "its" : "their"} button too.` : null;
  return (
    <article className={cn(surface.card, "flex min-w-0 flex-col gap-3 p-3")} aria-label={`Plot ${plotId}`}>
      <CardHeader
        plotId={plotId}
        badge={
          isSkipped ? (
            <Pill>
              <SkipForward aria-hidden /> Skipped
            </Pill>
          ) : (
            <Pill>
              <Check aria-hidden /> Done this visit
            </Pill>
          )
        }
      />
      <div className="space-y-0.5">
        <p className="text-title text-fg">{isSkipped ? (skipped ? `Skipped this visit · still needs ${skipped}` : "Skipped this visit") : `Plot ${plotId} is on ${current.name}`}</p>
        {waitingLine && <p className="text-secondary text-fg-muted">{waitingLine}</p>}
      </div>
      <FarmPicture layout={current.layout} nameOf={name} data={data} maxCell={30} facts={plot.facts} />
      {stop && <StopLine target={stop} name={name} moving={false} plotId={plotId} previousStock={previousStock} />}
      {(canUndo || onTakeBack) && (
        <Footer>
          {canUndo ? (
            <KitButton size="md" onClick={onUndo}>
              <Undo2 /> {isSkipped ? "Undo skip" : "Undo, I didn't do this"}
            </KitButton>
          ) : (
            <span className="min-w-0 truncate">
              On <span className="text-fg-body">{current.name}</span>
            </span>
          )}
          {!canUndo && onTakeBack && (
            <LinkButton className="ml-auto shrink-0 text-meta" onClick={onTakeBack} aria-label={`Not what's there? Plot ${plotId} isn't on ${current.name}`}>
              Not what's there?
            </LinkButton>
          )}
        </Footer>
      )}
    </article>
  );
};

const REPAIR_WHY = "Some of this farm's inputs are gone, and you have enough to put them back. Until you do, the targets around those cells can't spawn.";

const ActiveCard: React.FC<PlotCardProps & { outcome: PlotOutcome }> = ({
  plotId,
  plot,
  outcome,
  catalog,
  data,
  knobs,
  next,
  earlier,
  zombudPerHarvest,
  onConfirm,
  onSkip,
  onPickFarm,
  onDevourerRefresh,
  onOpenInventory,
  visitPlots = [],
  stop,
  stockMode,
  changedFrom,
  previousStock,
  missingCounts: missing = {},
  onReportMissing,
  onTakeBack,
}) => {
  const name = (id: string) => itemName(data, id);
  const current = farmOf(catalog, plotId, plot.farm);
  const target = farmOf(catalog, plotId, outcome.to);
  const ex = explain(outcome, catalog, data);
  const verb = ex.verb;
  const moving = outcome.from !== outcome.to && verb !== "supplies";
  const missingTotal = totalOf(missing);
  const repair = isRepair(verb, outcome, missingTotal);
  const headline = cardHeadline(ex, outcome, repair, name);
  const badge = badgeOf(verb, repair);
  const keep = verb === "stay";
  // The plot keeps its farm (as it is, or rebuilt): the farm's own chores apply.
  const standing = !moving && (keep || verb === "rebuild");
  // Every Keep card with paid inputs states the claim on its button (replay P1-2: most decays hit the
  // farms the old "lossy" list called safe). `often` only adds the line about frequent losses.
  const lossy = keep && !repair && target.cost.length > 0;
  const often = lossy && isLossy(target.id);
  // "What's gone?" counts the inputs of the farm the plot is on; it stays open after the card moves on.
  // A Rebuild (the Devourer after a harvest or a lost ring input) asks too: roots eat ring cells, and
  // without a count the card lists nothing to put back (autoplay2 P1).
  const canCheck = current.kind === "farm" && current.cost.length > 0 && (keep || verb === "rebuild" || missingTotal > 0);
  const paid = outcome.spent;
  const placeStep = paid.length > 0 && !repair && verb !== "supplies";
  const spentKey = paid.map((s) => `${s.item}:${s.count}`).join(",");
  const chores: Chore[] =
    target.kind === "farm"
      ? farmChores({
          products: target.products.map((p) => p.item),
          cost: target.cost.map((c) => c.item),
          knobs,
          keep: standing,
          outcome,
          zombudPerHarvest: standing ? zombudPerHarvest : 0,
          devourer: standing && target.products.some((p) => p.item === "devourer"),
        })
      : [];

  const [checking, setChecking] = useState(missingTotal > 0);
  // Edits are kept only while the card asks for the same thing (a re-projection resets them).
  const [placedEdit, setPlacedEdit] = useState<{ key: string; values: Record<string, number> } | null>(null);
  const [choreEdits, setChoreEdits] = useState<Record<string, number>>({});
  const [zombuds, setZombuds] = useState(() => (plot.facts?.standing ?? []).filter((s) => s.kind === "zombud" && s.fullyGrown).length);
  // A card that changed this visit arms on the first press (ux-review P0-3).
  const [seenFor, setSeenFor] = useState<string | null>(null);
  // Hand entry: anything else harvested while doing this card (an import counts these instead).
  const [alsoOpen, setAlsoOpen] = useState(false);
  const [alsoGot, setAlsoGot] = useState<Record<string, number>>({});

  // A change the player made here ("Some missing") is not news: no notice, no arming.
  const changed = missingTotal > 0 ? undefined : changedFrom;
  const armed = !!changed && seenFor !== headline;
  const showPanel = canCheck && (checking || missingTotal > 0);
  const placed = placedEdit?.key === spentKey ? placedEdit.values : Object.fromEntries(paid.map((p) => [p.item, p.count]));
  const choreKey = (c: Extract<Chore, { kind: "count" }>) => `${c.id}:${c.initial}`;
  const choreValue = (c: Extract<Chore, { kind: "count" }>) => choreEdits[choreKey(c)] ?? c.initial;
  const free = tally(outcome.placedCells.filter((c) => !c.paid).map((c) => c.kind));
  const claim = lossy ? claimText(target.cost, name) : undefined;
  const label = confirmText(verb, plotId, target.name, { repair, claim, spent: repair ? countsText(paid, name) : undefined });
  const spentTotal = paid.reduce((s, x) => s + x.count, 0);
  const spentWord = spentTotal > 0 ? (paid.length === 1 ? `the ${spentTotal} ${name(paid[0].item)}` : `the ${spentTotal} items it places`) : "";
  const hint = confirmHintText(visitPlots.length, spentWord);
  const hintId = `plot-${plotId}-confirm-hint`;
  const panelId = `plot-${plotId}-missing`;
  const why = repair ? REPAIR_WHY : ex.reason;
  const growing = (plot.facts?.standing ?? []).some((s) => !s.fullyGrown);
  // Counted elsewhere on the card: a chore's own count, the Zombud counter.
  const countedHere = chores.flatMap((c) => (c.kind === "count" ? [c.item, c.item === "all_in_aloe_fragment" ? "all_in_aloe" : c.item] : c.kind === "zombud" ? ["zombud"] : []));
  const grownHere = [...current.products.map((p) => p.item), ...outcome.harvested.map((h) => h.item), ...outcome.harvestReady.map((h) => h.item)];
  const alsoItems = alsoGotItems(grownHere, countedHere);
  const showAlso = stockMode === "hand" && verb !== "supplies" && verb !== "done" && alsoItems.length > 0;
  const alsoId = `plot-${plotId}-also`;

  const confirm = () => {
    if (armed) {
      setSeenFor(headline);
      return;
    }
    const extras: ConfirmExtras = {};
    if (chores.some((c) => c.kind === "zombud")) {
      extras.zombudHarvests = zombuds;
      extras.zombudPerHarvest = zombudPerHarvest;
      extras.zombudsCounted = stockMode === "import";
    }
    if (placeStep) extras.placed = placed;
    const harvested: Record<string, number> = {};
    for (const c of chores) {
      if (c.kind !== "count") continue;
      // What was placed straight back is credited by the confirm itself; only the rest is added.
      const extra = choreValue(c) - c.selfFunded;
      if (extra > 0) harvested[c.item] = (harvested[c.item] ?? 0) + extra;
    }
    if (showAlso) for (const [item, v] of Object.entries(alsoGot)) if (v > 0 && alsoItems.includes(item)) harvested[item] = (harvested[item] ?? 0) + v;
    if (Object.keys(harvested).length) extras.harvested = harvested;
    onConfirm(extras);
  };
  const back = () => {
    setChecking(false);
    if (missingTotal > 0) onReportMissing?.({});
  };

  // ---- what to do, as numbered steps
  const steps: React.ReactNode[] = [];
  const choreStep = (c: Chore, i: number) => (
    <ChoreStep
      key={`chore-${i}`}
      n={steps.length + 1}
      chore={c}
      name={name}
      value={c.kind === "count" ? choreValue(c) : zombuds}
      onChange={(v) => (c.kind === "count" ? setChoreEdits({ ...choreEdits, [choreKey(c)]: v }) : setZombuds(v))}
      zombudPerHarvest={zombudPerHarvest}
      stockMode={stockMode}
      devourerRefresh={!!plot.facts?.devourerRefresh}
      onDevourerRefresh={onDevourerRefresh}
    />
  );
  // Popping the Shellfruit comes first: it happens on the old farm, before anything is cleared or placed.
  const popFirst = (c: Chore) => c.kind === "count" && c.id === "shellfruit";
  chores.forEach((c, i) => {
    if (popFirst(c)) steps.push(choreStep(c, i));
  });
  if (moving && current.kind === "farm" && verb !== "done") {
    steps.push(
      <Step
        key="clear"
        n={steps.length + 1}
        title={`Clear ${current.name}`}
        hintTitle="What's lost"
        hint="Harvest anything fully grown first. Placed inputs you break are gone for good; plants already in the right cell for the new farm can stay."
      >
        <p className="text-secondary text-fg-muted">Harvest what's fully grown, then break the rest.{growing ? " Half-grown targets on it are lost." : ""}</p>
      </Step>,
    );
  }
  const counted = new Set(chores.flatMap((c) => (c.kind === "count" ? [c.item, c.item === "all_in_aloe_fragment" ? "all_in_aloe" : c.item] : [])));
  const harvestNow = [...outcome.harvested, ...outcome.harvestReady.filter((h) => !outcome.harvested.some((x) => x.item === h.item))].filter((h) => !counted.has(h.item));
  if (harvestNow.length) {
    steps.push(
      <Step
        key="harvest"
        n={steps.length + 1}
        title="Harvest the fully grown targets"
        hintTitle="Harvest"
        hint={
          outcome.selfFunded.length
            ? "Some of this goes straight back onto the plot. When you add your harvest, count only what's left after placing."
            : "The counts are plants, not drops. Drops are random: Import again, or add what you got to your stock."
        }
      >
        <div className="flex flex-wrap gap-1">
          {harvestNow.map((h) => (
            <ItemChip key={h.item} id={h.item} name={name(h.item)} count={h.count} tone="gain" compact />
          ))}
        </div>
      </Step>,
    );
  }
  if (placeStep) {
    steps.push(
      <Step key="place" n={steps.length + 1} title={moving ? "Place from your stock (gold cells)" : "Re-place from your stock (gold cells)"}>
        <ul className="space-y-1">
          {paid.map((p) => (
            <li key={p.item} className="flex flex-wrap items-center gap-2 text-secondary text-fg-body">
              <ItemChip id={p.item} name={name(p.item)} tone="cost" compact />
              <span className="text-fg-muted">placed</span>
              <Stepper value={placed[p.item] ?? p.count} onChange={(v) => setPlacedEdit({ key: spentKey, values: { ...placed, [p.item]: v } })} max={p.count} label={`${name(p.item)} placed`} />
              <span className="tabular-nums text-fg-muted">of {p.count}</span>
            </li>
          ))}
        </ul>
        <p className="text-meta text-fg-meta">
          Fewer if some already stand in their cells. Pressing {label.text} takes what you placed off your stock.
          {free.length ? ` Plus ${freeLabel(free)} for free, shown on the picture.` : ""}
        </p>
      </Step>,
    );
  } else if (verb === "switch" || (verb === "rebuild" && free.length > 0)) {
    steps.push(
      <Step key="place" n={steps.length + 1} title={free.length ? `Plant the free crops shown (${freeLabel(free)})` : "Nothing to place"}>
        {target.id === "lonelily" && (
          <p className="text-secondary text-fg-muted">
            {outcome.from === "hub" ? "Your plot is already empty farmland: plant" : "Plant"} the crops shown and leave the rest empty. Lonelilies spawn where nothing stands around a cell.
          </p>
        )}
      </Step>,
    );
  }
  if (outcome.short.length) {
    steps.push(
      <Step key="short" n={steps.length + 1} title="Can't place yet" hintTitle="Can't place yet" hint="Leave those cells empty for now. They stay marked missing, so the Guide asks again next visit.">
        <div className="flex flex-wrap gap-1">
          {outcome.short.map((s) => (
            <ItemChip key={s.item} id={s.item} name={name(s.item)} count={s.count} tone="warn" compact />
          ))}
        </div>
      </Step>,
    );
  }
  chores.forEach((c, i) => {
    if (!popFirst(c)) steps.push(choreStep(c, i));
  });

  // The stop line: the page's cardTarget; without one, a Keep card reads the script's own hold list.
  const stopTarget = stop ?? (keep ? stopFromWaitFor(plotId, target.id, outcome.waitFor) : null);
  const before = earlier.filter((e) => e.spent.length > 0);
  const note = before.length ? `Counts are after ${before.map((e) => `Plot ${e.plotId}`).join(" and ")} ${before.length === 1 ? "places its" : "place their"} items this visit.` : undefined;

  return (
    <article
      className={cn(surface.card, "flex min-w-0 flex-col gap-3 p-3", next && "border-select/70 ring-1 ring-select/40")}
      aria-label={`Plot ${plotId}`}
      aria-current={next ? "step" : undefined}
    >
      <CardHeader plotId={plotId} next={next} badge={<Pill tone={badge.warn ? "warn" : "neutral"}>{badge.label}</Pill>} />

      {changed && <ChangedNotice from={changed} />}

      {/* The action, first: the same place on every card, whatever opens, closes or changes below. */}
      {verb === "supplies" ? (
        <div className="flex flex-wrap gap-2">
          <KitButton size="md" className="min-w-32 flex-1" onClick={onOpenInventory} aria-label={`Add supplies for Plot ${plotId}`}>
            <Plus /> Add supplies
          </KitButton>
          <KitButton size="md" className="min-w-32 flex-1" onClick={onSkip} aria-label={`Skip Plot ${plotId} for now`}>
            <SkipForward /> Skip for now
          </KitButton>
        </div>
      ) : verb === "done" ? null : (
        <div className="flex items-center gap-2" data-testid="plot-confirm">
          <div className="flex min-w-0 flex-1 flex-wrap gap-2" role={lossy ? "group" : undefined} aria-label={lossy ? `Plot ${plotId}: is the farm complete?` : undefined}>
            <KitButton
              // One primary on the page: the next plot's confirm. Later plots can still be confirmed.
              variant={next && !armed ? "primary" : "neutral"}
              size="md"
              className="min-w-40 flex-1"
              aria-label={armed ? `This card changed. Press again to confirm: ${label.aria}` : label.aria}
              aria-describedby={hintId}
              onClick={confirm}
            >
              {armed ? (
                "New instruction: read it, then press again"
              ) : (
                <>
                  <Check /> {label.text}
                </>
              )}
            </KitButton>
            {!armed &&
              (showPanel ? (
                <KitButton size="md" className="flex-none" onClick={back} aria-label={missingTotal > 0 ? `Back: nothing is missing on Plot ${plotId}` : `Back: close what's gone on Plot ${plotId}`}>
                  Back
                </KitButton>
              ) : lossy ? (
                <KitButton size="md" className="flex-none" onClick={() => setChecking(true)} aria-controls={panelId} aria-label={`Plot ${plotId}: some are missing`}>
                  Some missing
                </KitButton>
              ) : null)}
          </div>
          <span id={hintId} className="sr-only">
            {hint}
          </span>
          <InfoHint title="Do it in the game first" label={`About Plot ${plotId}'s button`} width={280} className="shrink-0">
            <p>{hint}</p>
          </InfoHint>
        </div>
      )}

      {/* Below the button, so opening it never moves the button. */}
      {showAlso && <AlsoGot id={alsoId} plotId={plotId} items={alsoItems} values={alsoGot} onChange={setAlsoGot} open={alsoOpen} onOpen={setAlsoOpen} name={name} />}

      <div className="flex min-w-0 items-start gap-1.5">
        <h3 className="min-w-0 text-title text-fg">{headline}</h3>
        {why && (
          <InfoHint title="Why" label={`Why: ${headline}`} width={300} className="mt-0.5">
            <p>{why}</p>
          </InfoHint>
        )}
        <DesignerLink code={target.kind === "farm" ? target.code : undefined} name={target.name} />
      </div>

      <FarmPicture layout={target.layout} nameOf={name} data={data} maxCell={30} highlight={outcome.placedCells.filter((c) => c.paid)} facts={moving ? undefined : plot.facts} />

      {showPanel ? (
        <MissingPanel id={panelId} farmName={current.name} cost={current.cost} counts={missing} name={name} onChange={(m) => onReportMissing?.(m)} moved={moving} rots={leavesDeadPlants(current.id)} />
      ) : lossy ? (
        <p className="flex items-start gap-1 text-meta text-fg-meta">
          <span className="min-w-0">
            {often ? "Placed inputs on this farm often decay or get destroyed while you're away." : "Placed inputs can decay while you're away."} The button above tells the Guide they're all there.
          </span>
          <InfoHint title="Why ask" label="Why the button asks" width={280}>
            The Guide can't see your plot. A farm with gaps makes less, and without this the card would keep saying Keep while the farm stalls.
          </InfoHint>
        </p>
      ) : (
        (keep || verb === "rebuild") &&
        !repair &&
        canCheck && (
          <p className="flex flex-wrap items-baseline gap-x-1.5 text-meta text-fg-meta">
            <span className="min-w-0">{verb === "rebuild" ? "Roots or a harvest took some of the ring? " : ""}Placed: {countsText(current.cost, name)}</span>
            <LinkButton className="text-meta" onClick={() => setChecking(true)} aria-controls={panelId} aria-label={`Plot ${plotId}: some are missing`}>
              Some missing?
            </LinkButton>
          </p>
        )
      )}

      {steps.length > 0 && (
        <ol className="space-y-3" aria-label={`Plot ${plotId}: this visit`}>
          {steps}
        </ol>
      )}

      {stopTarget && <StopLine target={stopTarget} name={name} moving={moving} plotId={plotId} previousStock={previousStock} note={note} />}

      {target.kind === "farm" && (
        <Fold title="Every visit">
          <TipList tips={GENERAL_TIPS} />
        </Fold>
      )}

      <Footer>
        <span className="min-w-0 truncate">
          {moving ? "Now on " : "On "}
          <span className="text-fg-body">{current.name}</span>
        </span>
        <LinkButton
          className="ml-auto shrink-0 text-meta"
          onClick={onTakeBack ?? onPickFarm}
          aria-label={onTakeBack ? `Not what's there? Take back Plot ${plotId}'s last confirmation and pick its farm (now ${current.name})` : `Not what's there? Pick the farm Plot ${plotId} is on (now ${current.name})`}
        >
          Not what's there?
        </LinkButton>
      </Footer>
    </article>
  );
};

export const PlotCard: React.FC<PlotCardProps> = (props) => (props.outcome ? <ActiveCard {...props} outcome={props.outcome} /> : <DoneCard {...props} />);
