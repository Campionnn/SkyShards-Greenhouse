import { useMemo } from "react";
import type { FlowDetail } from "../../../leaderboard/api";
import {
  ALOE,
  aloeRespawnChances,
  cropCoins,
  aloeStages,
  defaultAloeRespawn,
  harvestRules,
  layoutTotals,
  samePlotGroups,
  shoppingList,
  stepMaterials,
  toolGroups,
  toolPicks,
  type AloeStage,
  type ShoppingList,
} from "../../../leaderboard/flowGuide";
import { sellPrice } from "../../../leaderboard/pricing";
import { findCell } from "../../../leaderboard/view";
import { parseSubmission, type Submission } from "../../../leaderboard/rules";
import type { FlowViewer } from "../../../hooks/useFlowViewer";
import { createEngine, defaultGameData } from "../../../simulator";
import type { DetailModel } from "./detailModel";

const DATA = defaultGameData();
let engine: ReturnType<typeof createEngine> | null = null;
const engineOnce = () => (engine ??= createEngine(DATA));

/** The flow's static guide: its submission, layouts and what it grows (depends on the payload only). */
function staticGuide(detail: Pick<FlowDetail, "payload" | "summary">) {
  const submission: Submission | null = parseSubmission(detail.payload).submission;
  const plots = submission?.plots ?? [];
  const materials = stepMaterials(plots, DATA);
  const grownStatic = new Map<string, number>();
  for (const steps of materials) for (const s of steps) for (const [k, n] of Object.entries(s.targets)) grownStatic.set(k, (grownStatic.get(k) ?? 0) + n);
  const targets = [...new Set([...[...grownStatic.entries()].sort((a, b) => b[1] - a[1]).map(([k]) => k), ...(detail.summary?.targets ?? [])])];
  const placed = [...new Set(materials.flatMap((steps) => steps.flatMap((s) => Object.keys(s.placed))))];
  const scripted = !!submission && (!!submission.script?.source.trim() || plots.some((p) => !!p.script?.source.trim()));
  return { submission, plots, materials, groups: samePlotGroups(plots), totals: layoutTotals(materials), targets, placed, scripted };
}

/**
 * The detail page's "how to run it" model for the viewer: the static guide (layouts, what it
 * grows), the Normal shopping list, the tool for each harvest (the viewer's imported tools, else
 * the standard ones) and All-in Aloe's harvest stage at each login frequency.
 */
export function useFlowGuide(detail: FlowDetail, viewer: FlowViewer, m: DetailModel) {
  const { payload, summary } = detail;
  const base = useMemo(() => staticGuide({ payload, summary }), [payload, summary]);
  const bonus = viewer.stats.mutationChanceBonus;
  const growsAloe = base.targets.includes(ALOE) || !!m.shown?.result.bySource?.[ALOE];
  const aloe = useMemo(() => {
    if (!growsAloe) return null;
    const measured = base.submission ? aloeRespawnChances(engineOnce(), DATA, base.submission, bonus) : [];
    const chances = measured.length ? measured : [defaultAloeRespawn(DATA, bonus)];
    return { chances, measured: measured.length > 0, stages: aloeStages(chances) };
  }, [growsAloe, base.submission, bonus]);
  const aloeAt: AloeStage | null = aloe?.stages.find((s) => s.every === viewer.every) ?? null;

  const board = m.board;
  const quotes = viewer.quotes;
  const pricing = viewer.bazaar.pricing;
  const ownTools = viewer.stats.tools;
  const sources = m.sources;
  const tools = useMemo(() => {
    const price = (item: string) => sellPrice(DATA, item, board, board === "normal" ? quotes : {}, pricing) ?? 0;
    // What is harvested: the shown cell's sources (weighed by their crop drops' coins, what a tool
    // multiplies), else the targets and start crops.
    const kinds = sources.length
      ? sources.map((l) => ({ kind: l.kind, coinsPerDay: cropCoins(l.items, price) as number | null }))
      : [...base.targets, ...Object.keys(base.totals.crops)].map((kind) => ({ kind, coinsPerDay: null as number | null }));
    const picks = toolPicks(DATA, kinds, ownTools, price);
    return { picks, groups: toolGroups(picks), own: ownTools.length > 0 };
  }, [sources, base.targets, base.totals.crops, board, quotes, pricing, ownTools]);

  const cell = m.board === "normal" ? (m.cell?.median ?? null) : null;
  // Items the "with the starting items" run had to hold that no layout places (a script's tools).
  const kitStart = (findCell(detail.cells, "ironman_kit", viewer.tier, viewer.every) ?? findCell(detail.cells, "ironman_kit", "max", viewer.every))?.median.startItems;
  const shopping: ShoppingList | null = useMemo(() => {
    if (board !== "normal") return null;
    // An entry verified before `built` was stored: what the start layouts place stands in.
    const built = cell && Object.keys(cell.built ?? {}).length ? cell.built : base.totals.start;
    const held = Object.fromEntries(Object.entries(kitStart ?? {}).filter(([item]) => !base.placed.includes(item)));
    return shoppingList({ built, bought: cell?.bought ?? {} }, quotes, pricing, held);
  }, [board, cell, base.totals.start, base.placed, kitStart, quotes, pricing]);

  const grown = useMemo(() => {
    const harvested = sources.filter((l) => l.isMutation).map((l) => l.kind);
    return [...new Set([...harvested, ...base.targets])];
  }, [sources, base.targets]);
  // What it places: the layouts' items, plus anything its scripts place (spent, bought or borrowed in the shown cell).
  const shownResult = m.shown?.result;
  const rules = useMemo(() => {
    const scriptPlaced = shownResult ? [shownResult.consumed, shownResult.bought, shownResult.startItems].flatMap((r) => Object.keys(r ?? {})) : [];
    return harvestRules(grown, [...base.placed, ...scriptPlaced]);
  }, [grown, base.placed, shownResult]);

  return {
    ...base,
    aloe,
    aloeAt,
    tools,
    shopping,
    /** The buy-once list comes from the layouts (no stored `built`). */
    builtFromLayouts: board === "normal" && !(cell && Object.keys(cell.built ?? {}).length),
    /** The daily purchases are known (a Normal cell at this frequency). */
    dailyKnown: !!cell,
    grown,
    rules,
  };
}

export type FlowGuide = ReturnType<typeof useFlowGuide>;
