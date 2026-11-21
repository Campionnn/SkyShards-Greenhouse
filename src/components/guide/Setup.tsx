/**
 * First-visit setup (docs/plans/guide-rework.md §A, the user's "import and what I own front and
 * centre before showing anything"). Two steps, and the page shows nothing else until both are done,
 * so the Guide never tells a player to tear down a farm it doesn't know about:
 * 1. What you own: Import from Hypixel (items + stats, one lookup), Enter by hand, or I own nothing yet.
 *    The plot count (3 plots / 2 plots) sits in this step's header.
 * 2. What's on each plot: Empty farmland, or a farm from the gallery; a standing farm says whether
 *    every placed input is there. Every plot must be answered (no defaults).
 */
import React, { useState } from "react";
import { Check, ChevronRight, Download, Pencil, Search } from "lucide-react";
import type { GameData } from "../../simulator/data/types";
import { farmOf, itemName, type Catalog, type FlowVariant, type GuideState, type StockMode } from "../../guide";
import { FLOW_VARIANT_ORDER, FLOW_VARIANTS } from "../../guide";
import { InfoHint } from "../ui/InfoHint";
import { LinkButton } from "../ui/Card";
import { KitButton, KitLabel, Pill, Segmented } from "../ui/kit";
import { cn } from "../ui/cn";
import { surface } from "../ui/surface";
import { FarmPicture } from "./FarmPicture";
import { ItemChip } from "./primitives";

const STEPS = ["What you own", "What's on each plot"] as const;

/** Back-only chips: forward is the Next button, so no step can be skipped. */
const Stepper: React.FC<{ step: number; onStep: (s: number) => void }> = ({ step, onStep }) => (
  <ol className="flex flex-wrap items-center gap-1" aria-label="Setup steps">
    {STEPS.map((label, i) => {
      const n = i + 1;
      const done = n < step;
      return (
        <li key={label} className="flex items-center gap-1">
          {i > 0 && <ChevronRight aria-hidden className="size-3.5 text-fg-meta" />}
          <button
            type="button"
            disabled={!done}
            onClick={() => onStep(n)}
            aria-current={n === step ? "step" : undefined}
            className={cn(
              "focus-ring inline-flex h-7 items-center gap-1.5 rounded-control border px-2 text-secondary transition-colors duration-(--duration-hover) pointer-coarse:h-11",
              n === step ? "border-select/60 bg-select/10 text-select-fg" : done ? "cursor-pointer border-line text-fg-muted hover:text-fg" : "border-line text-fg-meta"
            )}
          >
            {done ? <Check aria-hidden className="size-3" /> : <span className="tabular-nums">{n}</span>} {label}
          </button>
        </li>
      );
    })}
  </ol>
);

export interface SetupProps {
  state: GuideState;
  catalog: Catalog;
  data: GameData;
  variant: FlowVariant;
  onVariant: (v: FlowVariant) => void;
  /** Open the import dialog (items + stats). */
  onImport: () => void;
  /** Open the inventory editor (totals). */
  onEnterByHand: () => void;
  /** Open the farm gallery for a plot. */
  onPickFarm: (plotId: number) => void;
  /** The player chose "Empty farmland" for a plot. */
  onEmpty: (plotId: number) => void;
  /** "Some missing" on a standing farm: the card asks which, on the first visit. */
  onSomeMissing: (plotId: number, some: boolean) => void;
  onDone: (mode: StockMode) => void;
}

/** Which way the player answered step 1 (kept in the page until setup ends). */
export type OwnAnswer = "import" | "hand" | "nothing";

export const Setup: React.FC<SetupProps & { own: OwnAnswer | null; onOwn: (a: OwnAnswer) => void; answered: Record<number, boolean>; someMissing: Record<number, boolean> }> = ({
  state,
  catalog,
  data,
  variant,
  onVariant,
  onImport,
  onEnterByHand,
  onPickFarm,
  onEmpty,
  onSomeMissing,
  onDone,
  own,
  onOwn,
  answered,
  someMissing,
}) => {
  const [step, setStep] = useState(1);
  const name = (id: string) => itemName(data, id);
  const owned = Object.entries(state.inventory).filter(([, n]) => n > 0);
  const unanswered = catalog.plots.filter((id) => !answered[id]);
  const canNext = step === 1 ? own !== null : unanswered.length === 0;

  return (
    <section className={cn(surface.card, "space-y-4 p-4")} aria-label="Set up the Guide">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Stepper step={step} onStep={setStep} />
        <span className="text-meta text-fg-meta">Nothing is planned until you finish</span>
      </div>

      {step === 1 ? (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="flex items-center gap-1.5 text-title text-fg">
              What do you own?
              <InfoHint title="Why first">Every instruction is worked out from your stock and what stands on your plots. Most players already have mutations from earlier play.</InfoHint>
            </h2>
            <Segmented<FlowVariant>
              label="Plots unlocked"
              value={variant}
              onChange={onVariant}
              options={FLOW_VARIANT_ORDER.map((v) => ({ value: v, label: FLOW_VARIANTS[v].label }))}
            />
          </div>
          <div className="space-y-2">
            <KitLabel actions={<Pill tone="neutral">Recommended</Pill>}>Import from Hypixel</KitLabel>
            <div className="flex flex-wrap items-center gap-2">
              <KitButton size="md" variant={own === "import" ? "neutral" : "primary"} onClick={onImport}>
                <Download /> {own === "import" ? "Import again" : "Import from Hypixel"}
              </KitButton>
              <span className="flex items-center gap-1 text-meta text-fg-meta">
                Sacks, ender chest, backpacks and inventory, plus your farming stats.
                <InfoHint title="Inventory API">Needs the Inventory API on (SkyBlock Settings → API Settings). Hypixel saves a minute or two after you change worlds.</InfoHint>
              </span>
            </div>
            {own && owned.length > 0 && (
              <div className={cn(surface.well, "space-y-2 p-2")}>
                <p className="text-secondary text-fg-body">
                  <b className="font-semibold text-fg">{owned.length} kinds</b> {own === "import" ? `from ${state.lastImport?.username ?? "Hypixel"}${state.lastImport?.profileName ? ` (${state.lastImport.profileName})` : ""}` : "entered"}
                </p>
                <div className="flex flex-wrap gap-1">
                  {owned
                    .sort((a, b) => b[1] - a[1])
                    .map(([id, count]) => (
                      <ItemChip key={id} id={id} name={name(id)} count={count} compact />
                    ))}
                </div>
              </div>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-2 border-t border-line pt-3 text-secondary text-fg-muted">
            No import?
            <KitButton size="md" variant={own === "hand" ? "primary" : "neutral"} onClick={onEnterByHand}>
              <Pencil /> Enter by hand
            </KitButton>
            <LinkButton onClick={() => onOwn("nothing")}>I own nothing yet</LinkButton>
            {own === "nothing" && <span className="text-meta text-fg-meta">Fine: the first farms cost nothing.</span>}
          </div>
        </div>
      ) : (
        <div className="space-y-3">
          <h2 className="flex items-center gap-1.5 text-title text-fg">
            What's on each plot right now?
            <InfoHint title="Why ask">So the Guide never tells you to tear down a farm it doesn't know about. Pick the closest farm; small differences are fine.</InfoHint>
          </h2>
          <div className={cn("grid gap-4", catalog.plots.length === 2 ? "@min-[52rem]:grid-cols-2" : "@min-[52rem]:grid-cols-3")}>
            {catalog.plots.map((id) => {
              const isAnswered = !!answered[id];
              const farm = isAnswered ? farmOf(catalog, id, state.plots[id].farm) : null;
              const standing = farm?.kind === "farm";
              return (
                <section key={id} className="flex min-w-0 flex-col gap-2" aria-label={`Plot ${id}`}>
                  <div className="flex items-center gap-2">
                    <h3 className="text-body font-semibold text-fg">Plot {id}</h3>
                    {!isAnswered && <Pill tone="warn">Not answered</Pill>}
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    <KitButton size="md" variant={isAnswered && !standing ? "primary" : "neutral"} onClick={() => onEmpty(id)}>
                      Empty farmland
                    </KitButton>
                    <KitButton size="md" variant={standing ? "primary" : "neutral"} onClick={() => onPickFarm(id)} className="min-w-0">
                      <Search /> <span className="truncate">{standing && farm ? farm.name : "A farm…"}</span>
                    </KitButton>
                  </div>
                  {farm ? (
                    <>
                      <FarmPicture layout={farm.layout} nameOf={name} data={data} maxCell={24} />
                      {standing && farm.cost.length > 0 && (
                        <Segmented<"all" | "some">
                          className="self-start"
                          label={`Plot ${id}: placed inputs`}
                          value={someMissing[id] ? "some" : "all"}
                          onChange={(v) => onSomeMissing(id, v === "some")}
                          options={[
                            { value: "all", label: `All ${farm.cost.map((c) => `${c.count} ${name(c.item)}`).join(", ")} there` },
                            { value: "some", label: "Some missing" },
                          ]}
                        />
                      )}
                      {someMissing[id] && <p className="text-meta text-fg-meta">You'll say which on the plot's card.</p>}
                    </>
                  ) : (
                    <p className="text-secondary text-fg-meta">Pick one. "A farm…" opens every farm this plot can have.</p>
                  )}
                </section>
              );
            })}
          </div>
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line pt-3">
        {step > 1 ? (
          <KitButton size="md" variant="ghost" onClick={() => setStep(1)}>
            Back
          </KitButton>
        ) : (
          <span className="text-meta text-fg-meta">{own ? "" : "Import, enter by hand, or pick “I own nothing yet”."}</span>
        )}
        <KitButton
          size="md"
          variant="primary"
          disabled={!canNext}
          onClick={() => (step === 1 ? setStep(2) : onDone(own === "import" ? "import" : "hand"))}
        >
          {step === 2 ? (unanswered.length ? `Answer Plot ${unanswered.join(" and ")}` : "Show my plan") : "Next"} <ChevronRight />
        </KitButton>
      </div>
    </section>
  );
};
