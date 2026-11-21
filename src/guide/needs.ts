/**
 * "What does the rest of the flow need of each mutation?" and "how long does this farm stay?",
 * both from the check-in's own forecast runs (the same runs as the time-to-Done strip and the plan).
 * There is no separate empty-start baseline: one set of runs, one stock, one meaning.
 *
 * Per item i, with H_i = what the player has at the start of this visit (Aloe counting fragments
 * / 9), and per run r:
 *   uses_ri  = placed_ri + lostInPlace_ri + goal_i     what leaves the stock from here to Done
 *   needs_ri = placed_ri + standIn_ri + goal_i         how many have to exist: a spawn that grows
 *                                                      on the input cell it is needed on still has
 *                                                      to grow (Fleshtrap: 2 for Zombud + 1 goal)
 *   make_ri  = max(0, uses_ri − H_i)                   what is still to make
 * Shown with the lower nearest-rank median (always a value one run produced) and the 90th
 * percentile: uses, needs, toMake = med, upTo = p90(make). Status: "enough" when upTo is 0,
 * "probably" when only the median is covered, else "make". The header is the sum of the rows.
 *
 * Cards (`cardTarget`): the farm's stop condition read from the flow's own script (its stock marks
 * `D.high` and build plan `D.plan`), against the stock after the plots before it this visit. Every
 * product still holding the farm is listed, the slowest first, with what it goes into. It reads a
 * `VisitView` that is the same before and after any plot is confirmed, so the card doesn't change
 * when the player presses the button.
 */
import { ALOE_FRAGMENT, SUPPLY_ITEMS, type Catalog, type FlowsFile } from "./flow";
import type { ItemCount, PlotId, PlotInput, PlotOutcome, RunTimeline } from "./types";

// ---------------------------------------------------------------- statistics

/** Lower nearest-rank median: sorted[⌊(n−1)/2⌋]. Always a value one run produced. */
export function lowMedian(values: number[]): number {
  if (!values.length) return 0;
  const s = [...values].sort((a, b) => a - b);
  return s[(s.length - 1) >> 1];
}

/** Nearest-rank quantile: sorted[⌈q·n⌉ − 1]. */
export function rankQuantile(values: number[], q: number): number {
  if (!values.length) return 0;
  const s = [...values].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.max(0, Math.ceil(q * s.length) - 1))];
}

/** Runs that reached Done, or every run when none did. */
const finishedOrAll = (runs: RunTimeline[]) => (runs.some((r) => r.done) ? runs.filter((r) => r.done) : runs);
const sumOf = (m: Record<string, number> | undefined) => Object.values(m ?? {}).reduce((a, b) => a + b, 0);
const round1 = (x: number) => Math.round(x * 10) / 10;

// ---------------------------------------------------------------- the flow's script model

/** The parts of the generated script's `D` and `KNOBS` the Guide reads. */
export interface ScriptModel {
  goal: Record<string, number>;
  legendaries: Record<string, number>;
  low: Record<string, number>;
  /** Stock marks: a farm keeps its plot until every product it still needs is at its mark. */
  high: Record<string, number>;
  jobs: Record<string, { family: string; produces: string[]; cost: Record<string, Record<string, number>>; focusOf?: string; members?: string[] }>;
  /** Per job family: products and inputs per visit, and a visit's length in cycles. */
  plan: Record<string, { dur: number; yield: Record<string, number>; use: Record<string, number> }>;
  /** Families, consumers first. */
  topo: string[];
  knobs: { margin: number; creditRunning: boolean; runSlack: number; runSlackOnly: string[] };
}

/** Read `const D = {...}` and `const KNOBS = {...}` from the plot script (null when the flow has no such model). */
export function scriptModel(flow: FlowsFile): ScriptModel | null {
  const source = flow.plots.find((p) => p.script?.source)?.script?.source ?? flow.script?.source ?? "";
  const d = /^const D = (\{.*\});\s*$/m.exec(source);
  if (!d) return null;
  try {
    const D = JSON.parse(d[1]) as Partial<ScriptModel>;
    const k = /^const KNOBS = (\{.*\});\s*$/m.exec(source);
    const K = (k ? JSON.parse(k[1]) : {}) as Record<string, unknown>;
    if (!D.high || !D.plan || !D.topo || !D.jobs || !D.goal) return null;
    return {
      goal: D.goal,
      legendaries: D.legendaries ?? {},
      low: D.low ?? {},
      high: D.high,
      jobs: D.jobs,
      plan: D.plan,
      topo: D.topo,
      knobs: {
        margin: typeof K.margin === "number" ? K.margin : 1,
        creditRunning: K.creditRunning !== false,
        runSlack: typeof K.runSlack === "number" ? K.runSlack : 0,
        runSlackOnly: Array.isArray(K.runSlackOnly) ? (K.runSlackOnly as string[]) : [],
      },
    };
  } catch {
    return null;
  }
}

/** The script's stock marks (`D.high`), positive ones only. */
export function scriptMarks(flow: FlowsFile): Record<string, number> {
  const high = scriptModel(flow)?.high ?? {};
  return Object.fromEntries(Object.entries(high).filter((e): e is [string, number] => typeof e[1] === "number" && e[1] > 0));
}

/**
 * The script's build-plan walk (`computeNet` in the generated script, ported line for line): what
 * the plan still has to make of each product, given the stock and the farms the plots are on. A
 * product is "needed" while this is above 0; the script keeps a farm while a needed product is
 * below its mark.
 */
export function planNeed(model: ScriptModel, stock: Readonly<Record<string, number>>, farms: string[]): Record<string, number> {
  const inv = (k: string) => stock[k] ?? 0;
  const gross: Record<string, number> = { ...model.goal };
  const running: Record<string, number> = {};
  if (model.knobs.creditRunning)
    for (const step of farms) {
      const j = model.jobs[step];
      if (j && !j.focusOf) for (const f of j.members ?? [j.family]) running[f] = (running[f] ?? 0) + 1;
    }
  const net: Record<string, number> = {};
  for (const j of model.topo) {
    const pl = model.plan[j];
    if (!pl) continue;
    let builds = 0;
    for (const p of Object.keys(pl.yield)) {
      const n = Math.max(0, (gross[p] ?? 0) - inv(p));
      net[p] = n;
      if (n > 0) {
        const per = model.legendaries[p] !== undefined ? pl.yield[p] : pl.yield[p] / model.knobs.margin;
        const slack = (running[j] ?? 0) > 0 && (!model.knobs.runSlackOnly.length || model.knobs.runSlackOnly.includes(j)) ? model.knobs.runSlack : 0;
        builds = Math.max(builds, Math.ceil(n / Math.max(0.1, per) - slack));
      }
    }
    const paid = Math.min(builds, running[j] ?? 0);
    for (const i of Object.keys(pl.use)) gross[i] = (gross[i] ?? 0) + (builds - paid) * pl.use[i];
  }
  return net;
}

// ---------------------------------------------------------------- catalog helpers

/** Mutations the rows cover: the catalog's items without Dead Plants, Fermento and Aloe fragments. */
export function countedItems(catalog: Catalog): string[] {
  return catalog.items.filter((item) => !(SUPPLY_ITEMS as readonly string[]).includes(item) && item !== ALOE_FRAGMENT);
}

/** What the player has of an item, every 9 Aloe fragments counting as one Aloe (as the goal does). */
export function haveOf(stock: Readonly<Record<string, number>>, item: string): number {
  const own = Math.max(0, stock[item] ?? 0);
  return item === "all_in_aloe" ? own + Math.floor(Math.max(0, stock[ALOE_FRAGMENT] ?? 0) / 9) : own;
}

/** One build's cost of an item on a farm: the largest over the plots that have the farm. */
export function perBuild(catalog: Catalog, farm: string, item: string): number {
  let n = 0;
  for (const plotId of catalog.plots) n = Math.max(n, catalog.farms[plotId].find((f) => f.id === farm)?.cost.find((c) => c.item === item)?.count ?? 0);
  return n;
}

/** A farm's display name from whichever plot has it. */
export function farmName(catalog: Catalog, farm: string): string {
  for (const plotId of catalog.plots) {
    const f = catalog.farms[plotId].find((x) => x.id === farm);
    if (f) return f.name;
  }
  return farm;
}

// ---------------------------------------------------------------- this visit, the same before and after Confirm

/** The stock change confirming a plot applies, without the card's Zombud extras: selfFunded − spent. */
export function deterministicDelta(o: Pick<PlotOutcome, "spent" | "selfFunded">): Record<string, number> {
  const d: Record<string, number> = {};
  const add = (items: ItemCount[], sign: 1 | -1) => {
    for (const { item, count } of items) d[item] = (d[item] ?? 0) + sign * count;
  };
  add(o.selfFunded, 1);
  add(o.spent, -1);
  for (const k of Object.keys(d)) if (d[k] === 0) delete d[k];
  return d;
}

/** What `visitView` reads from the page's state (structurally a `GuideState`). */
export interface VisitState {
  inventory: Record<string, number>;
  plots: Record<PlotId, PlotInput>;
  confirmations: Record<PlotId, { before: PlotInput; delta: Record<string, number> }>;
}

/**
 * The visit as one fixed picture, the same before and after any plot is confirmed: the stock before
 * any plot was done this visit, and per plot the farm before and after and its stock change (the
 * confirmed delta, or the projected one while unconfirmed).
 */
export interface VisitView {
  order: PlotId[];
  /** Stock before any plot was confirmed this visit. */
  visitStart: Record<string, number>;
  before: Record<PlotId, string>;
  after: Record<PlotId, string>;
  /** Stock change per plot: confirmed (exact, Zombud extras included) or projected. */
  delta: Record<PlotId, Record<string, number>>;
  /** Items placed this visit per plot: the outcome's `spent` while unconfirmed, the delta's losses once confirmed. */
  spent: Record<PlotId, Record<string, number>>;
  confirmed: PlotId[];
}

/** `outcomes` are this login's decisions for the plots not confirmed yet; `order` the login order. */
export function visitView(state: VisitState, outcomes: PlotOutcome[], order: PlotId[]): VisitView {
  const visitStart: Record<string, number> = { ...state.inventory };
  const view: VisitView = { order, visitStart, before: {}, after: {}, delta: {}, spent: {}, confirmed: [] };
  for (const id of order) {
    const conf = state.confirmations[id];
    const outcome = outcomes.find((o) => o.plotId === id);
    if (conf) {
      view.confirmed.push(id);
      view.before[id] = conf.before.farm;
      view.after[id] = state.plots[id]?.farm ?? conf.before.farm;
      view.delta[id] = { ...conf.delta };
      view.spent[id] = Object.fromEntries(Object.entries(conf.delta).filter(([, n]) => n < 0).map(([k, n]) => [k, -n]));
      for (const [item, n] of Object.entries(conf.delta)) visitStart[item] = (visitStart[item] ?? 0) - n;
    } else if (outcome) {
      view.before[id] = outcome.from;
      view.after[id] = outcome.to;
      view.delta[id] = deterministicDelta(outcome);
      view.spent[id] = Object.fromEntries(outcome.spent.map((s) => [s.item, s.count]));
    } else {
      view.before[id] = view.after[id] = state.plots[id]?.farm ?? "hub";
      view.delta[id] = {};
      view.spent[id] = {};
    }
  }
  for (const k of Object.keys(visitStart)) if (!(visitStart[k] > 0)) delete visitStart[k];
  return view;
}

/** Stock once this plot and every plot before it are done this visit (the counts a card shows). */
export function cardStock(view: VisitView, plotId: PlotId): Record<string, number> {
  const s: Record<string, number> = { ...view.visitStart };
  for (const id of view.order) {
    for (const [item, n] of Object.entries(view.delta[id] ?? {})) s[item] = Math.max(0, (s[item] ?? 0) + n);
    if (id === plotId) break;
  }
  return s;
}

/** The farms the script sees at this plot's turn: plots up to this one on their new farm, later ones on their old one. */
export function cardFarms(view: VisitView, plotId: PlotId): string[] {
  const i = view.order.indexOf(plotId);
  return view.order.map((id, k) => (k <= i ? view.after[id] : view.before[id]));
}

// ---------------------------------------------------------------- rows

export type NeedStatus = "enough" | "probably" | "make";

export interface Consumer {
  farm: string;
  name: string;
  /** The farm's cost of this item per build. */
  perBuild: number;
  /** Median placed per run (runs that never build it count as 0). */
  placed: number;
  /** placed / perBuild, one decimal. */
  builds: number;
  /** Share of runs that place it on this farm at all. */
  share: number;
  /** Median placed over the runs that do place it here ("sometimes: 1 build of 11"). */
  whenUsed: number;
}

export interface NeedRow {
  item: string;
  have: number;
  /** How many have to exist from here to Done: placed + grown on their own input cell + goal. The headline number. */
  needs: number;
  needsRange: [number, number];
  /** What leaves the stock from here to Done: placed + grown in place and lost there + goal. */
  uses: number;
  /** p10 / p90 of uses: a wide range means whole builds flip ("123–178: 2 or 3 builds"). */
  usesRange: [number, number];
  /** Still to make: median of max(0, uses − have), and its 90th percentile ("up to"). */
  toMake: number;
  upTo: number;
  status: NeedStatus;
  /** Kept at the end (the goal's count). */
  goal: number;
  /** Farms that place it, most first (farms in at least a quarter of the runs). */
  consumers: Consumer[];
  /** Spawns that grow on the input cell they are needed on ("1 usually grows on its spot"), when it is common. */
  grows: { count: number; farm: string; name: string; share: number } | null;
}

export interface NeedsHeader {
  /** Σ toMake: "Still to make ~N mutations". */
  toMake: number;
  /** Σ uses. */
  uses: number;
  /** Σ min(have, uses): "K of the ~uses are in stock". */
  inStock: number;
  items: number;
  enough: number;
  probably: number;
}

export interface NeedRows {
  /** False until a forecast is in. */
  ready: boolean;
  runs: number;
  rows: Record<string, NeedRow>;
  header: NeedsHeader;
}

/**
 * Plots confirmed this visit: what they took from the stock (`used`) and gave to it (`gained`,
 * e.g. counted Zombud harvests). The runs after a confirmation start from the lower stock and no
 * longer contain those placements, so the rows put them back (have = visit start + gained, uses +=
 * used). "To make" is the same either way; with this, have and uses stay put across Confirm too.
 * (A self-funded placement, such as popped Shellfruit placed straight again, nets to 0 in the delta
 * and leaves `uses` once confirmed: the harvest paid for it.)
 */
export function confirmedThisVisit(view: VisitView): { used: Record<string, number>; gained: Record<string, number> } {
  const used: Record<string, number> = {};
  const gained: Record<string, number> = {};
  for (const id of view.confirmed)
    for (const [item, n] of Object.entries(view.delta[id] ?? {})) {
      if (n < 0) used[item] = (used[item] ?? 0) - n;
      else if (n > 0) gained[item] = (gained[item] ?? 0) + n;
    }
  return { used, gained };
}

/**
 * The rows. `stock` is what the runs started from (the state's inventory). Pass the visit's `view`
 * to keep the numbers fixed across this visit's confirmations (the rows then read the visit-start
 * stock).
 */
export function needRows(runs: RunTimeline[] | null, catalog: Catalog, stock: Readonly<Record<string, number>>, view?: VisitView): NeedRows {
  if (!runs?.length) return { ready: false, runs: 0, rows: {}, header: needsHeader({}) };
  const pool = finishedOrAll(runs);
  const goal = new Map(catalog.goal.map((g) => [g.item, g.count]));
  const visit = view ? confirmedThisVisit(view) : { used: {} as Record<string, number>, gained: {} as Record<string, number> };
  const base: Record<string, number> = view ? { ...view.visitStart } : { ...stock };
  for (const [item, n] of Object.entries(visit.gained)) base[item] = (base[item] ?? 0) + n;
  const rows: Record<string, NeedRow> = {};
  for (const item of countedItems(catalog)) {
    const g = goal.get(item) ?? 0;
    const have = haveOf(base, item);
    const extra = visit.used[item] ?? 0;
    const placed = pool.map((r) => (r.placed?.[item] ?? 0) + extra);
    const stood = pool.map((r) => sumOf(r.standIn?.[item]));
    const U = pool.map((r, i) => placed[i] + (r.lostInPlace?.[item] ?? 0) + g);
    const N = pool.map((_, i) => placed[i] + stood[i] + g);
    const M = U.map((u) => Math.max(0, u - have));
    const toMake = lowMedian(M);
    const upTo = rankQuantile(M, 0.9);
    rows[item] = {
      item,
      have,
      needs: lowMedian(N),
      needsRange: [rankQuantile(N, 0.1), rankQuantile(N, 0.9)],
      uses: lowMedian(U),
      usesRange: [rankQuantile(U, 0.1), rankQuantile(U, 0.9)],
      toMake,
      upTo,
      status: upTo === 0 ? "enough" : toMake === 0 ? "probably" : "make",
      goal: g,
      consumers: consumersOf(pool, catalog, item),
      grows: growsOf(pool, catalog, item, stood),
    };
  }
  return { ready: true, runs: pool.length, rows, header: needsHeader(rows) };
}

function consumersOf(pool: RunTimeline[], catalog: Catalog, item: string): Consumer[] {
  const farms = new Set(pool.flatMap((r) => Object.keys(r.placedByFarm?.[item] ?? {})));
  return [...farms]
    .map((farm) => {
      const xs = pool.map((r) => r.placedByFarm?.[item]?.[farm] ?? 0);
      const per = perBuild(catalog, farm, item);
      const placed = lowMedian(xs);
      const used = xs.filter((x) => x > 0);
      return { farm, name: farmName(catalog, farm), perBuild: per, placed, builds: per ? round1(placed / per) : 0, share: used.length / pool.length, whenUsed: lowMedian(used) };
    })
    .filter((c) => c.share >= 0.25)
    .sort((a, b) => b.placed - a.placed || b.share - a.share || a.farm.localeCompare(b.farm));
}

function growsOf(pool: RunTimeline[], catalog: Catalog, item: string, stood: number[]): NeedRow["grows"] {
  const share = stood.filter((s) => s > 0).length / pool.length;
  if (share < 0.25) return null;
  const byFarm: Record<string, number> = {};
  for (const r of pool) for (const [farm, n] of Object.entries(r.standIn?.[item] ?? {})) byFarm[farm] = (byFarm[farm] ?? 0) + n;
  const farm = Object.entries(byFarm).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0][0];
  return { count: Math.max(1, lowMedian(stood)), farm, name: farmName(catalog, farm), share };
}

export function needsHeader(rows: Record<string, NeedRow>): NeedsHeader {
  const all = Object.values(rows);
  return {
    toMake: all.reduce((s, r) => s + r.toMake, 0),
    uses: all.reduce((s, r) => s + r.uses, 0),
    inStock: all.reduce((s, r) => s + Math.min(r.have, r.uses), 0),
    items: all.length,
    enough: all.filter((r) => r.status === "enough").length,
    probably: all.filter((r) => r.status === "probably").length,
  };
}

/**
 * Inputs already standing on the farms the player reported (the catalog cost minus cells reported
 * missing). Deterministic, and never added to `have`: they are placed and can't be used again.
 * For a note such as "55 already in your Creambloom farm on Plot 1".
 */
export function onPlots(catalog: Catalog, plots: Record<PlotId, PlotInput>): Record<string, { plotId: PlotId; farm: string; count: number }[]> {
  const out: Record<string, { plotId: PlotId; farm: string; count: number }[]> = {};
  for (const plotId of catalog.plots) {
    const p = plots[plotId];
    const f = p && catalog.farms[plotId].find((x) => x.id === p.farm);
    if (!f || f.kind !== "farm") continue;
    const missing = new Map<string, number>();
    for (const c of p.facts?.missing ?? []) {
      const at = f.layout.plants.find((q) => q.row === c.row && q.col === c.col && q.origin === "placed");
      if (at) missing.set(at.kindId, (missing.get(at.kindId) ?? 0) + 1);
    }
    for (const c of f.cost) {
      const count = c.count - (missing.get(c.item) ?? 0);
      if (count > 0) (out[c.item] ??= []).push({ plotId, farm: f.id, count });
    }
  }
  return out;
}

// ---------------------------------------------------------------- cards

export interface MarkConsumer {
  /** Job family (focus variants folded in). */
  family: string;
  name: string;
  /** The family's largest one-build cost of the product. */
  perBuild: number;
  /** Median builds per run from here (null without runs). */
  builds: number | null;
}

export interface HeldProduct {
  item: string;
  /** Stock after the plots before this one this visit (and this one's own change). */
  have: number;
  /** The script's stock mark (`D.high`). */
  mark: number;
  toGo: number;
  /** Cycles to the mark at the farm's planned rate (`plan.yield / plan.dur`): the largest is the slowest. */
  cyclesToGo: number;
  /** The product's change since the end of the previous visit (null when not known). */
  sinceLast: number | null;
  /** What it is for: the farms that place it, one build each. Σ perBuild + spare = mark. */
  consumers: MarkConsumer[];
  spare: number;
  /** What the plan still uses up from here, after this visit's placements up to this plot (null without runs). */
  usesAfter: number | null;
}

export interface CardTarget {
  plotId: PlotId;
  farm: string;
  /**
   * until: the farm stays until every `held` product reaches its mark (slowest first);
   * enough: nothing it grows is still needed below its mark (the next check-in moves it on, or it is
   * kept standing); none: not a farm (empty farmland, supplies, Done).
   */
  kind: "until" | "enough" | "none";
  /** The slowest held product. */
  binding: HeldProduct | null;
  /** Every product still holding the farm, slowest first. */
  held: HeldProduct[];
  /** Products it grows that reached their mark or that the plan no longer needs. */
  done: { item: string; have: number; mark: number | null }[];
  /** How long the runs kept this plot on this farm from now (days). */
  stay: { days: number; p10: number; p90: number; runs: number } | null;
}

/** Families that place an item, with their largest per-build cost (the generator's `familyCosts`; combined farms left out). */
export function markConsumers(model: ScriptModel, catalog: Catalog, item: string): { family: string; name: string; perBuild: number }[] {
  const fam = new Map<string, number>();
  for (const [id, job] of Object.entries(model.jobs)) {
    if (job.members) continue;
    let n = 0;
    for (const c of Object.values(job.cost)) n = Math.max(n, c[item] ?? 0);
    const key = job.focusOf ?? id;
    if (n > 0) fam.set(key, Math.max(fam.get(key) ?? 0, n));
  }
  return [...fam].map(([family, perBuild]) => ({ family, name: farmName(catalog, family), perBuild })).sort((a, b) => b.perBuild - a.perBuild || a.family.localeCompare(b.family));
}

/** The family a placement on this farm counts for (a combined farm's placement counts for the member that uses the item). */
function familyOf(model: ScriptModel, farm: string, item: string): string {
  const job = model.jobs[farm];
  if (!job) return farm;
  if (job.members) return job.members.find((m) => Object.values(model.jobs[m]?.cost ?? {}).some((c) => (c[item] ?? 0) > 0)) ?? farm;
  return job.focusOf ?? job.family;
}

/** The plan entry that makes this product on this farm (a combined farm's member, a focus variant's family). */
function planFor(model: ScriptModel, farm: string, item: string): { dur: number; yield: Record<string, number> } | undefined {
  const job = model.jobs[farm];
  if (!job) return undefined;
  for (const fam of job.members ?? [job.focusOf ?? job.family]) if (model.plan[fam]?.yield[item]) return model.plan[fam];
  return undefined;
}

export interface CardTargetArgs {
  plotId: PlotId;
  /** The farm the card shows: where the plot goes this visit or stays (a done card: the farm it is on). */
  farm: string;
  catalog: Catalog;
  model: ScriptModel;
  view: VisitView;
  /** The check-in's forecast runs (null while calculating: no stay length, builds or usesAfter). */
  runs?: RunTimeline[] | null;
  /** `needRows(...).rows` for the same runs, for usesAfter. */
  rows?: Record<string, NeedRow>;
  /** The stock when the previous visit ended, for "+7 since last visit" (null: first visit). */
  previous?: Readonly<Record<string, number>> | null;
}

export function cardTarget({ plotId, farm, catalog, model, view, runs = null, rows, previous = null }: CardTargetArgs): CardTarget {
  const f = catalog.farms[plotId]?.find((x) => x.id === farm);
  const stock = cardStock(view, plotId);
  // Empty farmland, the supplies notice and Done are not farms the script keeps: the card says why
  // the plot waits (explain.ts), not "stays until". Their Lonelilies only matter for the harvest list.
  if (!f || f.kind !== "farm") {
    return { plotId, farm, kind: "none", binding: null, held: [], done: (f?.products ?? []).map((p) => ({ item: p.item, have: haveOf(stock, p.item), mark: model.high[p.item] ?? null })), stay: null };
  }
  const net = planNeed(model, stock, cardFarms(view, plotId));
  const pool = runs?.length ? finishedOrAll(runs) : null;
  // Placed this visit by plots up to this one: those are already inside the rows' "uses".
  const spentHere = (item: string) => {
    let n = 0;
    for (const id of view.order) {
      n += view.spent[id]?.[item] ?? 0;
      if (id === plotId) break;
    }
    return n;
  };
  const held: HeldProduct[] = [];
  const done: CardTarget["done"] = [];
  for (const item of [...new Set(f.products.map((p) => p.item))]) {
    const mark = model.high[item];
    const have = haveOf(stock, item);
    if (mark === undefined || !(net[item] > 0) || have >= mark) {
      done.push({ item, have, mark: mark ?? null });
      continue;
    }
    const consumers: MarkConsumer[] = markConsumers(model, catalog, item).map((c) => {
      if (!pool) return { ...c, builds: null };
      const xs = pool.map((r) => Object.entries(r.placedByFarm?.[item] ?? {}).reduce((s, [fm, n]) => s + (familyOf(model, fm, item) === c.family ? n : 0), 0));
      return { ...c, builds: round1(lowMedian(xs) / c.perBuild) };
    });
    const plan = planFor(model, farm, item);
    const rate = plan ? plan.yield[item] / Math.max(1, plan.dur) : (f.products.find((p) => p.item === item)?.count ?? 1);
    const row = rows?.[item];
    held.push({
      item,
      have,
      mark,
      toGo: mark - have,
      cyclesToGo: Math.round((mark - have) / Math.max(0.01, rate)),
      sinceLast: previous ? haveOf(view.visitStart, item) - haveOf(previous, item) : null,
      consumers,
      spare: mark - consumers.reduce((s, c) => s + c.perBuild, 0),
      usesAfter: row ? Math.max(0, row.uses - spentHere(item)) : null,
    });
  }
  held.sort((a, b) => b.cyclesToGo - a.cyclesToGo || b.toGo - a.toGo || a.item.localeCompare(b.item));
  let stay: CardTarget["stay"] = null;
  if (pool) {
    const xs = pool.filter((r) => r.current?.[plotId]?.farm === farm).map((r) => r.current![plotId].seconds / 86400);
    if (xs.length) stay = { days: round1(lowMedian(xs)), p10: round1(rankQuantile(xs, 0.1)), p90: round1(rankQuantile(xs, 0.9)), runs: xs.length };
  }
  return { plotId, farm, kind: held.length ? "until" : "enough", binding: held[0] ?? null, held, done, stay };
}

/** "about 2 days", "about a day", "about 14 hours". */
export function aboutTime(days: number): string {
  if (days >= 1.5) return `about ${Math.round(days)} days`;
  if (days >= 0.9) return "about a day";
  const h = Math.max(1, Math.round(days * 24));
  return `about ${h} hour${h === 1 ? "" : "s"}`;
}

/** The card's stop line in words (mockups, tests and a fallback for the UI). `name` gives an item's display name. */
export function describeCardTarget(t: CardTarget, name: (id: string) => string): { headline: string; lines: string[] } {
  if (t.kind === "none") return { headline: "", lines: [] };
  if (t.kind === "enough" || !t.binding) return { headline: "Has made enough of everything it grows", lines: ["Nothing it grows is needed below its mark right now."] };
  const b = t.binding;
  const since = (h: HeldProduct) => (h.sinceLast !== null && h.sinceLast !== 0 ? `, ${h.sinceLast > 0 ? "+" : ""}${h.sinceLast} since last visit` : "");
  const headline =
    t.held.length === 1
      ? `Stays until ${b.mark} ${name(b.item)} (you have ${b.have}${since(b)})`
      : `Stays until all ${t.held.length} reach their marks · slowest ${name(b.item)} ${b.have}/${b.mark}${since(b)}`;
  const lines: string[] = [];
  if (t.stay) lines.push(`Usually ${aboutTime(t.stay.days)} more.`);
  if (b.consumers.length) {
    const list = b.consumers.map((c) => `${c.name} (${c.perBuild} a build)`).join(" and ");
    lines.push(`${name(b.item)} goes into ${list}. ${b.mark} covers the next build${b.consumers.length > 1 ? " of each" : ""}${b.spare > 0 ? ` plus ${b.spare} spare` : ""}.`);
  }
  if (b.usesAfter !== null && b.usesAfter > b.mark - b.spare) lines.push(`Most runs build again: the plan uses about ${b.usesAfter} ${name(b.item)} from here.`);
  if (t.held.length > 1) lines.push(`Also: ${t.held.slice(1).map((h) => `${name(h.item)} ${h.have}/${h.mark}`).join(", ")}.`);
  return { headline, lines };
}

// ---------------------------------------------------------------- misc

/** A short stable fingerprint of a flows file (for caches keyed by the flow). */
export function flowFingerprint(flow: FlowsFile): string {
  const text = JSON.stringify(flow.plots);
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return `${h.toString(16)}:${text.length}`;
}
