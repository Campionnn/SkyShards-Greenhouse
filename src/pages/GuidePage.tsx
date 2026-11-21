/**
 * The Rose Dragon Guide (`/guide`), reworked (docs/plans/guide-rework.md; evidence in research/guide-rework/).
 *
 * 1. **Setup first.** A new player answers two steps (what you own, what's on each plot) before any
 *    card or forecast is shown, so the Guide never tells them to tear down a farm it doesn't know about.
 * 2. **A visit is a loop the page walks with you.** Start visit: harvest in the game, then Import again
 *    (importers) or type what each plot gave (hand entry). Then one card per plot, in login order
 *    against shared stock. Keep cards on farms that lose inputs make the player say whether every
 *    placed input is there; "Some missing" re-plans the card. Confirming applies only deterministic
 *    stock changes plus what the player counted on the card.
 * 3. **One set of numbers.** Cards, Progress and the forecast all come from this check-in's forecast
 *    runs (src/guide/needs.ts); a card's stop line is the same before and after Confirm.
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { ChevronDown, FlaskConical, LoaderCircle, Pencil, Play, Plus, RefreshCw, SlidersHorizontal } from "lucide-react";
import { cn } from "../components/ui/cn";
import { IconButton, KitButton, Segmented } from "../components/ui/kit";
import { LinkButton } from "../components/ui/Card";
import { surface } from "../components/ui/surface";
import { LocalStorageManager, type StoredGuideState } from "../utilities/localStorageManager";
import type { SimulatorScenarioHandoff } from "../utilities/layoutHandoff";
import {
  STORAGE_VERSION,
  allActed,
  applyImportedItems,
  buildCatalog,
  buildPlan,
  cardTarget,
  confirmPlot,
  createGuideEnv,
  decideLogin,
  explain,
  farmOf,
  finishSetup,
  goalOwned,
  goalProgress,
  guideDefaultSettings,
  hoursToCycles,
  initialState,
  itemName,
  loadShippedFlow,
  missingCounts,
  needRows,
  FLOW_VARIANTS,
  FLOW_VARIANT_ORDER,
  plotOrder,
  reportMissing,
  restoreState,
  scriptKnobs,
  scriptModel,
  setFarm,
  setItem,
  simulatorScenario,
  skipPlot,
  startNewCheckIn,
  summarise,
  takeBackLast,
  toInput,
  undoPlot,
  usualHarvest,
  usualVisitHarvest,
  validate,
  visitView,
  withSettings,
  zombudYield,
  PRECISION_SEEDS,
  type Catalog,
  type FlowsFile,
  type FlowVariant,
  type Forecast,
  type GuideState,
  type Plan,
  type PlotOutcome,
  type RunTimeline,
  type StockMode,
} from "../guide";
import { ForecastCancelled, GuidePool } from "../guide/worker/pool";
import { PlotCard } from "../components/guide/PlotCard";
import { FarmGallery } from "../components/guide/FarmGallery";
import { InventoryDialog, type InventoryMode } from "../components/guide/InventoryDialog";
import { ImportDialog } from "../components/guide/ImportDialog";
import { ForecastStrip } from "../components/guide/ForecastStrip";
import { SettingsDialog } from "../components/guide/SettingsDialog";
import { ProgressPanel } from "../components/guide/FlowNeeds";
import { Setup, type OwnAnswer } from "../components/guide/Setup";
import { StartVisit, type UsualHarvest } from "../components/guide/StartVisit";
import { scheduleText, timeAgo, type Precision } from "../components/guide/format";
import { liveSkipped, loadSkipped, saveSkipped, type SkippedPlots } from "../components/guide/skipped";
import "../components/guide/guide.css";

const guideEnv = createGuideEnv();
const data = guideEnv.engine.data;

/** Typing must not re-run the projection and a forecast on every keystroke. */
function useDebounced<T>(value: T, ms: number): T {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setSettled(value), ms);
    return () => clearTimeout(timer);
  }, [value, ms]);
  return settled;
}

type Open = { kind: "inventory"; mode: InventoryMode } | { kind: "import" } | { kind: "settings" } | { kind: "farm"; plotId: number; takeBack?: boolean } | null;

interface Loaded {
  flow: FlowsFile;
  catalog: Catalog;
}

function load(flow: FlowsFile, catalog: Catalog, variant: FlowVariant): { state: GuideState; precision: Precision } {
  const saved = LocalStorageManager.loadGuideState(variant);
  const restored = restoreState(saved, flow, catalog, guideDefaultSettings());
  return { state: restored ?? initialState(flow, guideDefaultSettings()), precision: saved?.precision ?? "quick" };
}

const toStored = (state: GuideState, precision: Precision): StoredGuideState => ({ ...state, version: STORAGE_VERSION, precision });

/** Which flow the Guide follows: every plot unlocked, or only Plots 1 and 2. Each keeps its own saved progress. */
const VariantSwitch: React.FC<{ value: FlowVariant; onChange: (variant: FlowVariant) => void }> = ({ value, onChange }) => (
  <Segmented<FlowVariant>
    label="Flow version"
    value={value}
    onChange={onChange}
    options={FLOW_VARIANT_ORDER.map((v) => ({
      value: v,
      label: FLOW_VARIANTS[v].label,
      title: v === "two" ? "Only Plots 1 and 2 unlocked. Your progress here is saved separately." : "All three plots unlocked. Your progress here is saved separately.",
    }))}
  />
);

/** The Guide: the chosen flow version's dashboard, remounted from scratch when the version changes. */
export const GuidePage: React.FC = () => {
  const [variant, setVariant] = useState<FlowVariant>(() => LocalStorageManager.loadGuideVariant());
  const choose = useCallback((next: FlowVariant) => {
    LocalStorageManager.saveGuideVariant(next);
    setVariant(next);
  }, []);
  return <GuideBoard key={variant} variant={variant} onVariant={choose} />;
};

const GuideBoard: React.FC<{ variant: FlowVariant; onVariant: (variant: FlowVariant) => void }> = ({ variant, onVariant }) => {
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [state, setState] = useState<GuideState | null>(null);
  const [precision, setPrecision] = useState<Precision>("quick");
  const [open, setOpen] = useState<Open>(null);
  const navigate = useNavigate();
  const [skippedStore, setSkippedStore] = useState<SkippedPlots>(() => loadSkipped(variant));
  const setSkipped = useCallback(
    (fn: (s: SkippedPlots) => SkippedPlots) =>
      setSkippedStore((s) => {
        const next = fn(s);
        saveSkipped(variant, next);
        return next;
      }),
    [variant]
  );
  // Setup answers that live only until setup ends (the state holds the rest).
  const [own, setOwn] = useState<OwnAnswer | null>(null);
  const [answered, setAnswered] = useState<Record<number, boolean>>({});
  const [someMissing, setSomeMissing] = useState<Record<number, boolean>>({});
  // The start-of-visit panel shows until the player continues to the plots.
  const [visitStarted, setVisitStarted] = useState(false);
  // What each card said when the visit's plots were first shown, to mark a card that changed since.
  const firstHeadlines = useRef<Record<number, string>>({});
  const [progressOpen, setProgressOpen] = useState(false);

  useEffect(() => {
    let cancelled = false;
    loadShippedFlow(variant)
      .then((flow) => {
        if (cancelled) return;
        const catalog = buildCatalog(flow, guideEnv.env.resolveLayout);
        const restored = load(flow, catalog, variant);
        setLoaded({ flow, catalog });
        setState(restored.state);
        setPrecision(restored.precision);
        // A returning player mid-visit (some plot already confirmed) goes straight to the cards.
        setVisitStarted(Object.values(restored.state.plots).some((p) => p.acted));
      })
      .catch((error: unknown) => !cancelled && setLoadError(error instanceof Error ? error.message : String(error)));
    return () => {
      cancelled = true;
    };
  }, [variant]);

  // Persist: debounced while typing, flushed when the page is hidden, closed or switched to the other flow.
  const latest = useRef<{ state: GuideState; precision: Precision } | null>(null);
  useEffect(() => {
    if (!state) return;
    latest.current = { state, precision };
    const timer = setTimeout(() => LocalStorageManager.saveGuideState(toStored(state, precision), variant), 300);
    return () => clearTimeout(timer);
  }, [state, precision, variant]);
  useEffect(() => {
    const flush = () => latest.current && LocalStorageManager.saveGuideState(toStored(latest.current.state, latest.current.precision), variant);
    window.addEventListener("pagehide", flush);
    return () => {
      window.removeEventListener("pagehide", flush);
      flush();
    };
  }, [variant]);

  const settled = useDebounced(state, 250);
  const flow = loaded?.flow;
  const catalog = loaded?.catalog;
  const model = useMemo(() => (flow ? scriptModel(flow) : null), [flow]);
  const setupDone = !!state?.setupDone;

  const problems = useMemo(() => (settled && catalog ? validate(settled, catalog, data) : []), [settled, catalog]);
  const { outcomes, decideError } = useMemo(() => {
    if (!flow || !settled || !settled.setupDone || problems.length) return { outcomes: [] as PlotOutcome[], decideError: null as string | null };
    try {
      return { outcomes: decideLogin(flow, toInput(settled), guideEnv), decideError: null };
    } catch (error) {
      return { outcomes: [] as PlotOutcome[], decideError: error instanceof Error ? error.message : String(error) };
    }
  }, [flow, settled, problems.length]);

  const done = !!catalog && !!state && goalOwned(catalog, state.inventory) === catalog.goal.length;

  // Forecast: from the start of this login (plots already done this visit stay done).
  const [forecast, setForecast] = useState<Forecast | null>(null);
  const [plan, setPlan] = useState<Plan | null>(null);
  const [runs, setRuns] = useState<RunTimeline[] | null>(null);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [forecastError, setForecastError] = useState<string | null>(null);
  const poolRef = useRef<GuidePool | null>(null);
  useEffect(() => {
    const pool = new GuidePool();
    poolRef.current = pool;
    return () => pool.dispose();
  }, []);
  const forecastInput = useMemo(() => (settled?.setupDone ? toInput(settled) : null), [settled]);
  useEffect(() => {
    const pool = poolRef.current;
    if (!flow || !forecastInput || !pool || problems.length || decideError || done) return;
    const seeds = PRECISION_SEEDS[precision];
    let live = true;
    setForecastError(null);
    setProgress({ done: 0, total: seeds.length });
    pool
      .forecast({
        flow,
        input: forecastInput,
        seeds,
        onProgress: ({ done: n, total, timelines }) => {
          if (!live) return;
          setProgress({ done: n, total });
          if (n >= Math.min(3, total)) {
            setForecast(summarise(timelines, forecastInput.inventory));
            setPlan(buildPlan(timelines));
            setRuns(timelines);
          }
        },
      })
      .then((all) => {
        if (!live) return;
        setForecast(summarise(all, forecastInput.inventory));
        setPlan(buildPlan(all));
        setRuns(all);
        setProgress(null);
      })
      .catch((error: unknown) => {
        if (!live || error instanceof ForecastCancelled) return;
        setForecastError(error instanceof Error ? error.message : String(error));
        setProgress(null);
      });
    return () => {
      live = false;
    };
  }, [flow, forecastInput, precision, problems.length, decideError, done]);

  // One visit view for the numbers: they stay put across this visit's confirmations.
  const view = useMemo(() => (state && flow && catalog ? visitView(state, outcomes, plotOrder(flow, toInput(state))) : null), [state, flow, catalog, outcomes]);
  const needs = useMemo(() => (catalog && state && view ? needRows(runs, catalog, state.inventory, view) : null), [runs, catalog, state, view]);

  /** Apply a change and save at once (confirmations must survive a reload right after). */
  const commit = useCallback(
    (fn: (s: GuideState) => GuideState) =>
      setState((s) => {
        if (!s) return s;
        const next = fn(s);
        LocalStorageManager.saveGuideState(toStored(next, precision), variant);
        return next;
      }),
    [precision, variant]
  );
  const update = useCallback((fn: (s: GuideState) => GuideState) => setState((s) => (s ? fn(s) : s)), []);

  if (loadError) {
    return (
      <div className="mx-auto max-w-3xl space-y-3 py-10">
        <p className="rounded-container border border-problem/30 bg-problem/10 p-4 text-body text-problem" role="alert">
          {loadError}
        </p>
        <div className="flex justify-center">
          <VariantSwitch value={variant} onChange={onVariant} />
        </div>
      </div>
    );
  }
  if (!flow || !catalog || !state || !view) {
    return (
      <div className="flex items-center justify-center py-12" role="status" aria-label="Loading">
        <LoaderCircle className="size-6 animate-spin text-fg-meta motion-reduce:animate-none" aria-hidden />
      </div>
    );
  }

  const plotCount = catalog.plots.length;
  const knobs = scriptKnobs(flow);
  const outcomeFor = (plotId: number) => (state.plots[plotId]?.acted ? null : (outcomes.find((o) => o.plotId === plotId && o.from === state.plots[plotId]?.farm) ?? null));
  const nextPlot = catalog.plots.find((id) => !state.plots[id]?.acted);
  const stale = settled !== state;
  const goalState = goalProgress(catalog, state.inventory);
  const checked = catalog.plots.filter((id) => state.plots[id]?.acted);
  const skipped = liveSkipped(skippedStore, (id) => !!state.plots[id]?.acted && !!state.confirmations[id]);
  const needText = (outcome: PlotOutcome | null) => (outcome?.supplyBlock?.need ?? []).map((b) => `${b.count} ${itemName(data, b.item)}`).join(" and ");
  const simulatorHandoff = () =>
    navigate("/simulator", {
      state: { incomingScenario: { scenario: simulatorScenario(flow, toInput(state)), name: plotCount === 2 ? "the two-plot Rose Dragon flow" : "the Rose Dragon flow" } } satisfies SimulatorScenarioHandoff,
    });
  const stockMode: StockMode = state.stockMode ?? "hand";
  const visitCycles = state.checkEvery !== null ? hoursToCycles(state.checkEvery, state.settings.playerStats) : 3;

  // What each plot usually gives per visit: measured in this check-in's forecast runs (the farm's
  // arrival harvest at the player's interval); before they're in, the script's plan as a rough guess.
  // (The plan alone said ~90 for Commons; players got 30-40: replay P1.)
  const usual: UsualHarvest = {};
  for (const id of catalog.plots) {
    const farm = farmOf(catalog, id, state.plots[id].farm);
    const byItem: Record<string, number> = {};
    const measured = runs?.length ? usualVisitHarvest(runs, farm.id) : null;
    if (measured) {
      for (const [item, v] of Object.entries(measured)) if (farm.products.some((x) => x.item === item) && v >= 0.5) byItem[item] = Math.round(v);
    } else {
      const job = model?.jobs[farm.id];
      const p = job ? model?.plan[job.family] : undefined;
      if (p && p.dur > 0)
        for (const [item, y] of Object.entries(p.yield)) {
          const v = usualHarvest(y, p.dur, visitCycles);
          if (v !== null && farm.products.some((x) => x.item === item)) byItem[item] = v;
        }
    }
    const total = Object.values(byItem).reduce((a, b) => a + b, 0) || null;
    usual[id] = { total, byItem };
  }

  // The plots the player grows things on (for Add harvest's "your plots grow these").
  const harvestable = catalog.plots.flatMap((id) => {
    const before = state.confirmations[id]?.before.farm;
    const farms = before && before !== state.plots[id].farm ? [before, state.plots[id].farm] : [state.plots[id].farm];
    return farms.flatMap((farm) => {
      try {
        return farmOf(catalog, id, farm).products.map((p) => p.item);
      } catch {
        return [];
      }
    });
  });
  const schedule = scheduleText(state.checkEvery, state.settings.activity);

  const dialogs = (
    <>
      <InventoryDialog
        open={open?.kind === "inventory"}
        mode={open?.kind === "inventory" ? open.mode : undefined}
        inventory={state.inventory}
        catalog={catalog}
        data={data}
        harvestable={harvestable}
        onChange={(item, amount) => update((s) => setItem(s, item, amount))}
        onClose={() => {
          commit((s) => s);
          if (!setupDone) setOwn("hand");
          setOpen(null);
        }}
      />
      <ImportDialog
        open={open?.kind === "import"}
        inventory={state.inventory}
        catalog={catalog}
        data={data}
        lastImport={state.lastImport}
        onApply={(changes, record) => {
          commit((s) => ({ ...applyImportedItems(s, changes), lastImport: record, stockCheckedAt: Date.now(), stockMode: "import" }));
          if (!setupDone) setOwn("import");
        }}
        onLookup={(record) => {
          commit((s) => ({ ...s, lastImport: record, stockCheckedAt: Date.now(), stockMode: "import" }));
          if (!setupDone) setOwn("import");
        }}
        onStats={(patch) => commit((s) => withSettings(s, { ...s.settings, playerStats: { ...s.settings.playerStats, ...patch } }, s.checkEvery))}
        onClose={() => setOpen(null)}
      />
      <SettingsDialog
        open={open?.kind === "settings"}
        settings={state.settings}
        checkEvery={state.checkEvery}
        precision={precision}
        onChange={(settings, checkEvery) => commit((s) => withSettings(s, settings, checkEvery))}
        onPrecision={setPrecision}
        onReset={() => {
          LocalStorageManager.clearGuideState(variant);
          setSkipped(() => ({}));
          latest.current = null;
          setOwn(null);
          setAnswered({});
          setSomeMissing({});
          setVisitStarted(false);
          setState(initialState(flow, guideDefaultSettings()));
          setOpen(null);
        }}
        onClose={() => setOpen(null)}
      />
      {open?.kind === "farm" && (
        <FarmGallery
          open
          plotId={open.plotId}
          current={state.plots[open.plotId].farm}
          catalog={catalog}
          data={data}
          onPick={(farm) => {
            const id = open.plotId;
            // On a later visit, "Not what's there?" also gives back what the plot's last confirmation took.
            commit((s) => (open.takeBack ? takeBackLast(s, id, farm) : setFarm(s, id, farm)));
            setSkipped((s) => {
              const next = { ...s };
              delete next[id];
              return next;
            });
            setAnswered((a) => ({ ...a, [id]: true }));
            setOpen(null);
          }}
          onClose={() => setOpen(null)}
        />
      )}
    </>
  );

  const header = (
    <header className="flex flex-wrap items-center gap-x-3 gap-y-2">
      <h1 className="text-hero text-fg">Rose Dragon Guide</h1>
      {setupDone ? <VariantSwitch value={variant} onChange={onVariant} /> : <span className="text-secondary text-fg-muted">Set up · once, about a minute</span>}
      {setupDone && (
        <span className="min-w-0 text-secondary text-fg-muted">
          {done ? "Done" : allActed(state) ? `Visit ${state.visit ?? 1} done` : visitStarted ? `Visit ${state.visit ?? 1} · Plot ${nextPlot} next` : `Visit ${state.visit ?? 1}`}
        </span>
      )}
      <span className="ml-auto flex flex-wrap items-center gap-1.5">
        {setupDone && (
          <>
            <KitButton variant="ghost" size="md" className="max-sm:hidden" onClick={simulatorHandoff} title={`Load all ${plotCount} plots' flows and scripts into the Simulator, from your farms and stock now`}>
              <FlaskConical /> Simulator
            </KitButton>
            <IconButton variant="ghost" size="md" className="sm:hidden" onClick={simulatorHandoff} aria-label="Open in the Simulator">
              <FlaskConical />
            </IconButton>
          </>
        )}
        <KitButton size="md" onClick={() => setOpen({ kind: "settings" })} aria-label={`How you play: online ${schedule}, your stats, set up again`} title="When you're online, your stats and armour, set up again">
          <SlidersHorizontal /> How you play
        </KitButton>
      </span>
    </header>
  );

  // ---- Setup: nothing else on the page until both steps are answered. ----
  if (!setupDone) {
    return (
      <div className="guide-root @container w-full space-y-3 overflow-x-clip py-3 sm:py-4">
        {header}
        <Setup
          state={state}
          catalog={catalog}
          data={data}
          variant={variant}
          onVariant={onVariant}
          own={own}
          onOwn={(a) => setOwn(a)}
          answered={answered}
          someMissing={someMissing}
          onImport={() => setOpen({ kind: "import" })}
          onEnterByHand={() => setOpen({ kind: "inventory", mode: "set" })}
          onPickFarm={(plotId) => setOpen({ kind: "farm", plotId })}
          onEmpty={(plotId) => {
            commit((s) => setFarm(s, plotId, "hub"));
            setAnswered((a) => ({ ...a, [plotId]: true }));
            setSomeMissing((m) => ({ ...m, [plotId]: false }));
          }}
          onSomeMissing={(plotId, some) => setSomeMissing((m) => ({ ...m, [plotId]: some }))}
          onDone={(mode) => {
            commit((s) => finishSetup(s, mode));
            setVisitStarted(true);
            firstHeadlines.current = {};
          }}
        />
        {dialogs}
      </div>
    );
  }

  const lastImport = state.lastImport?.appliedAt !== undefined ? state.lastImport : undefined;
  const handStale = stockMode === "hand" && (state.visit ?? 1) > 1;

  return (
    <div className="guide-root @container w-full space-y-3 overflow-x-clip py-3 sm:py-4">
      {header}

      {(problems.length > 0 || decideError) && (
        <div className="rounded-container border border-problem/30 bg-problem/10 p-3 text-body text-problem" role="alert">
          {problems.map((p) => (
            <p key={p}>{p}</p>
          ))}
          {decideError && <p>{decideError}</p>}
        </div>
      )}

      {/* The status panel: the forecast (or Done), then the goal and the stock with its actions. */}
      <section className={cn(surface.card, "space-y-2 px-4 py-3")} aria-label="Status">
        {done ? (
          <div aria-label="Done" className="space-y-1">
            <h2 className="text-hero text-fg">You have everything for the Rose Dragon.</h2>
            <p className="text-body text-fg-body">
              Every legendary ingredient is in your inventory ({goalState.legendaries.items.map((g) => `${g.count}× ${itemName(data, g.item)}`).join(", ")})
              {goalState.others.total > 0 ? ", plus one of every other mutation" : ""}. Your plots are free for whatever comes next.
            </p>
          </div>
        ) : (
          <ForecastStrip
            forecast={forecast}
            plan={plan}
            progress={progress}
            error={forecastError}
            catalog={catalog}
            data={data}
            outcomes={outcomes}
            onOpenSettings={() => setOpen({ kind: "settings" })}
            assumptions={{ everyHours: state.checkEvery, armor: state.settings.playerStats.armorSet ?? "none" }}
          />
        )}
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-t border-line pt-2">
          <span
            className="min-w-0 flex-1 basis-64 text-secondary tabular-nums text-fg-muted"
            title={goalState.others.missing.length ? `Still missing one of: ${goalState.others.missing.map((g) => itemName(data, g.item)).join(", ")}` : undefined}
          >
            <b className="font-semibold text-fg">
              {goalState.legendaries.owned}/{goalState.legendaries.total}
            </b>{" "}
            legendaries
            {goalState.others.total > 0 && (
              <>
                {" · "}
                <b className="font-semibold text-fg">
                  {goalState.others.owned}/{goalState.others.total}
                </b>{" "}
                one of each
              </>
            )}
            {" · "}
            {stockMode === "import" && lastImport ? (
              <span title={new Date(lastImport.appliedAt ?? lastImport.fetchedAt).toLocaleString()}>
                stock from Hypixel ({lastImport.username}), {timeAgo(lastImport.appliedAt ?? lastImport.fetchedAt)}
              </span>
            ) : (
              <span className={handStale ? "text-warn" : undefined}>stock is the Guide's own count{handStale ? ": check it against your sacks now and then" : ""}</span>
            )}
          </span>
          <span className="flex shrink-0 flex-wrap items-center gap-1.5">
            <KitButton size="md" onClick={() => setOpen({ kind: "import" })} title="Set your totals from your sacks, ender chest and backpacks">
              <RefreshCw /> {lastImport ? "Import again" : "Import"}
            </KitButton>
            <KitButton variant="ghost" size="md" onClick={() => setOpen({ kind: "inventory", mode: "set" })} title="Correct the totals in your inventory">
              <Pencil /> Edit
            </KitButton>
            {stockMode === "hand" && !done && (
              <KitButton variant="ghost" size="md" onClick={() => setOpen({ kind: "inventory", mode: "add" })} title="Type a harvest you made during the visit">
                <Plus /> Add harvest
              </KitButton>
            )}
          </span>
        </div>
      </section>

      {!done && allActed(state) && (
        <section className={cn(surface.card, "flex flex-wrap items-center justify-between gap-3 px-4 py-3")} aria-label="This visit">
          <p className="text-body text-fg-body">
            <b className="font-semibold text-fg">Visit {state.visit ?? 1} done.</b> Next time you're online, press Start visit: harvest, update your stock, then the plots.
          </p>
          <KitButton
            variant="primary"
            size="md"
            onClick={() => {
              commit(startNewCheckIn);
              setSkipped(() => ({}));
              setVisitStarted(false);
              firstHeadlines.current = {};
            }}
          >
            <Play /> Start visit {(state.visit ?? 1) + 1}
          </KitButton>
        </section>
      )}

      {!done && !allActed(state) && !visitStarted && (
        <StartVisit
          state={state}
          catalog={catalog}
          data={data}
          usual={usual}
          onImport={() => setOpen({ kind: "import" })}
          onAdd={(items) => {
            commit((s) => Object.entries(items).reduce((acc, [item, n]) => setItem(acc, item, (acc.inventory[item] ?? 0) + n), s));
            setVisitStarted(true);
          }}
          onSkip={() => setVisitStarted(true)}
          onSwitchMode={() => commit((s) => ({ ...s, stockMode: stockMode === "import" ? "hand" : "import" }))}
        />
      )}

      {!done && visitStarted && !allActed(state) && checked.length > 0 && (
        // A visit left unfinished (replay P1: the counter fell behind with no message). Starting the next
        // visit leaves the remaining plots as they are; their cards come back next time.
        <p className="flex flex-wrap items-center gap-x-2 text-meta text-fg-meta">
          <span>Left a plot for later?</span>
          <LinkButton
            className="text-meta"
            onClick={() => {
              commit(startNewCheckIn);
              setSkipped(() => ({}));
              setVisitStarted(false);
              firstHeadlines.current = {};
            }}
          >
            Start visit {(state.visit ?? 1) + 1} anyway
          </LinkButton>
        </p>
      )}

      {!done && (visitStarted || allActed(state)) && (
        <div className={cn("grid min-w-0 grid-cols-1 gap-3", plotCount === 2 ? "@min-[52rem]:grid-cols-2" : "@min-[52rem]:grid-cols-3", stale && "opacity-80 transition-opacity motion-reduce:transition-none")}>
          {catalog.plots.map((plotId) => {
            const plot = state.plots[plotId];
            const outcome = outcomeFor(plotId);
            if (!plot.acted && !outcome) {
              return (
                <div key={plotId} className={cn(surface.card, "flex min-h-48 items-center justify-center text-secondary text-fg-meta")}>
                  Working out Plot {plotId}…
                </div>
              );
            }
            const earlier = outcomes.filter((o) => o.plotId < plotId).map((o) => ({ plotId: o.plotId, spent: o.spent }));
            const perHarvest = outcome && outcome.from === outcome.to ? zombudYield(catalog, plotId, outcome.to) : 0;
            const farmShown = outcome ? outcome.to : plot.farm;
            const stop = model ? cardTarget({ plotId, farm: farmShown, catalog, model, view, runs, rows: needs?.rows, previous: state.previousVisitStock ?? null }) : null;
            const headline = outcome ? explain(outcome, catalog, data).headline : "";
            if (outcome && firstHeadlines.current[plotId] === undefined) firstHeadlines.current[plotId] = headline;
            const changedFrom = outcome && firstHeadlines.current[plotId] !== undefined && firstHeadlines.current[plotId] !== headline ? firstHeadlines.current[plotId] : undefined;
            return (
              <PlotCard
                key={`${plotId}:${plot.farm}:${plot.acted ? 1 : 0}`}
                plotId={plotId}
                plot={plot}
                outcome={outcome}
                catalog={catalog}
                data={data}
                knobs={knobs}
                next={plotId === nextPlot && !!outcome}
                earlier={earlier}
                zombudPerHarvest={perHarvest}
                canUndo={!!state.confirmations[plotId]}
                stop={stop}
                stockMode={stockMode}
                changedFrom={changedFrom}
                previousStock={state.previousVisitStock}
                missingCounts={missingCounts(catalog, plotId, plot)}
                onReportMissing={(missing) => commit((s) => reportMissing(s, catalog, plotId, missing))}
                onConfirm={(extras) => {
                  if (!outcome) return;
                  commit((s) => confirmPlot(s, outcome, extras));
                  firstHeadlines.current[plotId] = headline;
                  setSkipped((s) => {
                    const next = { ...s };
                    delete next[plotId];
                    return next;
                  });
                }}
                onSkip={() => {
                  const need = needText(outcome);
                  commit((s) => skipPlot(s, plotId));
                  setSkipped((s) => ({ ...s, [plotId]: need }));
                }}
                onUndo={() => {
                  commit((s) => undoPlot(s, plotId));
                  setSkipped((s) => {
                    const next = { ...s };
                    delete next[plotId];
                    return next;
                  });
                }}
                onPickFarm={() => setOpen({ kind: "farm", plotId, takeBack: !state.confirmations[plotId] && !!state.lastConfirmations?.[plotId] })}
                onTakeBack={state.lastConfirmations?.[plotId] && !state.confirmations[plotId] ? () => setOpen({ kind: "farm", plotId, takeBack: true }) : undefined}
                onDevourerRefresh={(on) =>
                  commit((s) => ({ ...s, plots: { ...s.plots, [plotId]: { ...s.plots[plotId], facts: { missing: s.plots[plotId].facts?.missing ?? [], standing: s.plots[plotId].facts?.standing ?? [], devourerRefresh: on } } } }))
                }
                onOpenInventory={() => setOpen({ kind: "inventory", mode: "add" })}
                inventory={state.inventory}
                visitPlots={catalog.plots}
                checked={checked}
                skipped={plot.acted ? skipped[plotId] : undefined}
              />
            );
          })}
        </div>
      )}

      {!done && (
        <section className={cn(surface.card, "px-4 py-3")} aria-label="Progress">
          <button type="button" onClick={() => setProgressOpen(!progressOpen)} aria-expanded={progressOpen} className="focus-ring flex w-full cursor-pointer items-center gap-2 rounded-inner text-left">
            <span className="text-body font-medium text-fg">Progress</span>
            <span className="min-w-0 truncate text-secondary text-fg-muted">{needs?.ready ? `still to make ~${needs.header.toMake.toLocaleString("en-US")}` : "calculating…"}</span>
            <ChevronDown aria-hidden className={cn("ml-auto size-4 shrink-0 text-fg-muted transition-transform duration-(--duration-ink)", progressOpen && "rotate-180")} />
          </button>
          {progressOpen && needs && (
            <div className="mt-3 border-t border-line pt-3">
              <ProgressPanel needs={needs} catalog={catalog} data={data} />
            </div>
          )}
        </section>
      )}

      {!done && visitStarted && state.stockMode === "hand" && (
        <p className="text-meta text-fg-meta">
          Harvested something during the visit (Jellybeans, Aloe)? Count it on the plot's card, or <LinkButton className="text-meta" onClick={() => setOpen({ kind: "inventory", mode: "add" })}>add a harvest</LinkButton>.
        </p>
      )}

      {dialogs}
    </div>
  );
};
