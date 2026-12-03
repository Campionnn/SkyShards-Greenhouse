import React from "react";
import { renderToString } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { GreenhouseDataProvider } from "../../context";
import { flow, LAYOUT_A_CODE, LAYOUT_B_CODE, scenario, step } from "../../simulator/testHelpers";
import { normalizeAdminRow } from "../../services/adminService";
import { mockAdminList, mockDetail, mockList } from "../../services/flowsMock";
import { normalizeDetail } from "../../services/flowsService";
import { AuthCallbackPage } from "../../pages/AuthCallbackPage";
import { FlowDetailView, ModerationBox } from "../../pages/FlowDetailPage";
import type { FlowDetail } from "../../leaderboard/api";
import { AdminCards, AdminTable, FlowsAdminPage } from "../../pages/FlowsAdminPage";
import { FlowsPage } from "../../pages/FlowsPage";
import { useFlowViewer } from "../../hooks/useFlowViewer";
import { COLLECTION_CROPS, DEFAULT_FILTERS, maxProfit, maxValue, rankEntries, splitRanked, type ViewSettings } from "../../leaderboard/view";
import type { Board } from "../../leaderboard/rules";
import { DEFAULT_BAZAAR_PRICING } from "../../simulator";
import { defaultGameData } from "../../simulator/data/default";
import { SubmitFlowPanel, type TestState } from "../simulator/SubmitFlowDialog";
import { SettingsPanel } from "../simulator/ScenarioPanels";
import { CommandBar } from "../simulator/page/CommandBar";
import { LeaderboardTab } from "../simulator/page/LeaderboardTab";
import { FromNothingBanner } from "../simulator/FromNothingBanner";
import { previewScenarioOf, withPreviewSeed } from "../simulator/fromNothingPreview";
import { ToastProvider } from "../ui";
import { ReportPanel } from "./FlowDetailSections";
import { FilterBar } from "./FlowFilters";
import { StatsForm } from "./FlowControls";
import { FlowRowItem, PhoneRowItem, RowPeek } from "./ranking/RankingRow";
import { CropPicker, RankByControl } from "./ranking/RankByControl";
import { facetCounts, peekLayouts } from "./ranking/rankingHelpers";
import { CantMakeSection, NoneOfSection } from "./ranking/SetApart";
import { FlowMarkdown } from "./FlowMarkdown";

// Server-render the leaderboard pages and the submit dialog body with a fake fetch, to catch
// render-time errors. SSR runs no effects, so pages show their first (loading) state.

class MemoryStorage {
  private map = new Map<string, string>();
  getItem(k: string) {
    return this.map.get(k) ?? null;
  }
  setItem(k: string, v: string) {
    this.map.set(k, String(v));
  }
  removeItem(k: string) {
    this.map.delete(k);
  }
}

const fetchMock = vi.fn(async () => new Response(JSON.stringify(await mockList("ironman", "max", 1)), { status: 200 }));
beforeAll(() => {
  vi.stubGlobal("localStorage", new MemoryStorage());
  vi.stubGlobal("fetch", fetchMock);
});
afterAll(() => vi.unstubAllGlobals());

const wrap = (node: React.ReactNode, url = "/") =>
  renderToString(
    <MemoryRouter initialEntries={[url]}>
      <ToastProvider>
        <GreenhouseDataProvider>{node}</GreenhouseDataProvider>
      </ToastProvider>
    </MemoryRouter>
  );
const text = (html: string) => html.replace(/<!-- -->/g, "").replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, "&");
const DATA = defaultGameData();

/**
 * The mock list on a board (and the starting-items switch), rendered like the page: ranked rows
 * with the page's desktop row (peek open on every row, so its facts render too) and the phone row,
 * then (from nothing) the open set-apart section. `ranked` / `blocked` are the split rows.
 */
async function renderRows(board: Board, kit = false) {
  const list = await mockList(board, "max", 1, undefined, kit);
  const s: ViewSettings = { board, kit, quotes: {}, pricing: DEFAULT_BAZAAR_PRICING, viewerStats: null, useMyStats: false, now: Date.now() };
  const { ranked, cantMake } = splitRanked(rankEntries(DATA, list.entries, s, 1));
  const like = { liked: false, busy: false };
  const top = maxProfit(ranked);
  const search = "?sort=effort&q=gl";
  const ranks = text(
    wrap(
      <ol>
        {ranked.map((r, i) => (
          <FlowRowItem key={r.entry.id} row={r} top={top} every={1} board={board} kit={kit} index={i} like={like} sort="profit" open rankingSearch={search} />
        ))}
      </ol>
    )
  );
  const phone = text(
    wrap(
      <ol>
        {ranked.map((r, i) => (
          <PhoneRowItem key={r.entry.id} row={r} top={top} every={1} board={board} kit={kit} index={i} like={like} sort="profit" />
        ))}
      </ol>
    )
  );
  const section = cantMake.length ? text(wrap(<CantMakeSection rows={cantMake} onSwitch={() => {}} defaultOpen />)) : "";
  return { html: ranks + section, ranks, phone, section, ranked, blocked: cantMake };
}

/** The shared "Your stats" form with a real viewer (the page keeps it in a closed drawer, so SSR doesn't show it). */
const StatsFormHost: React.FC = () => <StatsForm viewer={useFlowViewer()} />;

describe("leaderboard pages render", () => {
  it("/flows renders the toolbar, the frequency, the stats chip, sorting, filters and a loading state; the form lives in the drawer", () => {
    const html = text(wrap(<FlowsPage />));
    for (const s of ["Layout rankings", "Online every", "Max stats · set yours", "Coins/day", "Effort", "Forgiving", "More sorts", "NPC prices", "Key", "Search flows, authors, crops", "Loading the rankings...", "Submit a flow"]) {
      expect(html).toContain(s);
    }
    for (const s of ["Ironman", "Normal", "Earning", "Plots", "I have the starting items"]) expect(html).toContain(s);
    expect(html).not.toMatch(/from nothing<\/button>|with starting items<\/button>/);
    expect(html).toMatch(/role="switch" aria-checked="false"[^>]*>.{0,600}I have the starting items/s);
    // The sorts are pressed buttons in sortable column heads, not fake tabs; the frequency is a radio group.
    expect(html).toMatch(/aria-sort="descending".{0,200}aria-pressed="true"[^>]*aria-label="Sort by profit"/s);
    expect(html).not.toContain('role="tab"');
    expect(html).toMatch(/role="radiogroup" aria-label="Online every N cycles"/);
    expect(html).toMatch(/role="radio" aria-checked="true"[^>]*>1</);
    expect(html).toContain('data-testid="filter-bar"');
    expect(html).toContain('data-testid="viewer-tools"');
    expect(html).toContain('data-testid="kit-switch"');
    // Ironman (the default) has the starting-item filters.
    for (const s of ["Upkeep", "Starting items"]) expect(html).toContain(s);
    for (const s of ["Least upkeep", "Steady rate", "I own the starting items"]) expect(html).not.toContain(s);
    // The board intro is the InfoHint by the board toggle.
    expect(html).toContain('aria-label="About this board"');
    expect(html).not.toContain('data-testid="stats-drawer"');
  });

  it("the stats form (the drawer's body): tiers, frequency, yield, import", () => {
    const html = text(wrap(<StatsFormHost />));
    for (const s of ["How often you log in", "Crop Growth", "Farming Fortune", "Per-crop fortune", "Import from Hypixel", "Farming armor", "Scored at", "Bioanalysis", "Artifact · +15%", "Tier 9 · +50%", "Evergreen Chip", "Farming Wisdom"]) expect(html).toContain(s);
    expect(html).toContain('data-testid="tier-meter"');
    expect(html).toContain('data-testid="stats-panel"');
  });

  it("/flows?board=ironman&kit=1 and v2's links: the switch on, the filters kept; Normal has neither", () => {
    const html = text(wrap(<FlowsPage />, "/flows?board=ironman&kit=1&noUpkeep=1&maxStart=60"));
    for (const s of ["Upkeep", "Starting items", "≤ 60"]) expect(html).toContain(s);
    expect(html).toMatch(/Upkeep<\/span> <span class="[^"]*text-select-fg[^"]*">None/);
    expect(html).toMatch(/role="switch" aria-checked="true"/);
    // v2's links open the right view.
    expect(text(wrap(<FlowsPage />, "/flows?board=ironman_borrow"))).toMatch(/role="switch" aria-checked="true"/);
    const strict = text(wrap(<FlowsPage />, "/flows?board=ironman_strict"));
    expect(strict).toMatch(/role="switch" aria-checked="false"/);
    const normal = text(wrap(<FlowsPage />, "/flows?board=normal&kit=1"));
    expect(normal).not.toContain("I have the starting items");
    expect(normal).not.toContain("Upkeep");
    expect(normal).toContain("Bazaar prices");
    // Normal: the price editor button; Ironman (NPC prices) has none.
    expect(normal).toContain('data-testid="prices-chip"');
    expect(text(wrap(<FlowsPage />))).not.toContain('data-testid="prices-chip"');
    // A sort and the 30-day likes come from the URL.
    expect(text(wrap(<FlowsPage />, "/flows?sort=liked30d"))).toMatch(/aria-pressed="true"[^>]*aria-label="Sort by most liked"/);
  });

  it("ranking rows from nothing: the starting-items line, upkeep and Stall; flows whose starting items can't be made are set apart", async () => {
    const r = await renderRows("ironman");
    // 8 mock flows: the Godseed flow's starting items can't be made and the Devourer flow stops once its
    // starting items run out (upkeep): both set apart; the other 6 are ranked 1-6.
    expect(r.ranked.map((x) => x.rank)).toEqual([1, 2, 3, 4, 5, 6]);
    expect(r.blocked.map((x) => x.entry.id).sort()).toEqual(["mockDevr0007", "mockGods0009"]);
    expect(r.blocked.every((x) => x.rank === 0)).toBe(true);
    expect(r.ranks).not.toContain("Godseed showcase");
    // The row: the kit count and build time; the peek: the starting-items line (kit, largest first) with the whole kit in its title.
    expect(r.ranks).toMatch(/144 starting items · made in ~12 days/);
    expect(r.ranks).toContain('data-testid="starting-items"');
    expect(r.section).toMatch(/Stops once its starting items run out: it needs <span[^>]*>93 Zombud \+ 91 Puffercloud a day<\/span> it doesn't grow/);
    expect(r.ranks).toMatch(/Starting items: 141 Magic Jellybean, 2 All-in Aloe, 1 Blastberry · made in ~12 days/);
    expect(r.ranks).toMatch(/Starting items: 26 Witherbloom, 15 Chloronite, 9 Magic Jellybean · made in ~5 days/);
    expect(r.ranks).toContain('title="Starting items: 141 Magic Jellybean, 2 All-in Aloe, 1 Blastberry"');
    expect(r.ranks).toContain("No starting items");
    // Upkeep, Stall (its reason visible in the peek), and no v2 Kit chip.
    expect(r.ranks).toContain('data-testid="row-upkeep"');
    // Upkeep is in the row itself (not only the peek), in the warn colour.
    expect(r.ranks).toContain('data-testid="row-upkeep-line"');
    expect(r.ranks).toMatch(/Needs 0\.04 Cindershade[^<]*\/day/);
    expect(r.ranks).toContain("0.04 Cindershade /day");
    expect(r.ranks).toContain(">Stall<");
    expect(r.ranks).toContain("Plot 3, step-1: 5.6 Magic Jellybean cells empty on average: the stock ran out.");
    expect(r.ranks).toContain("Needs daily");
    expect(r.html).not.toMatch(/Kit \+|Kit needed|Infinity|NaN/);
    // Every row is a real link carrying the board; Open in simulator carries the board too.
    expect(r.ranks).toMatch(/href="\/flows\/mock\w+\?board=ironman"/);
    expect(r.ranks).toMatch(/href="\/simulator\?flow=mock\w+&board=ironman"/);
    // The earners are named in the row (desktop) and the phone row.
    expect(r.ranks).toContain("Magic Jellybean");
    expect(r.phone).toMatch(/data-testid="flow-row".{0,3000}Open .{1,80} in the simulator/s);
    // The set-apart section: its count, the explanation, the kit and the number with the starting items.
    expect(r.section).toContain('data-testid="cant-make-section"');
    expect(r.section).toContain("Not ranked from nothing (2)");
    expect(r.section).toContain(`aria-label="Why these aren't ranked"`);
    expect(r.section).toContain("Rank them with the starting items");
    expect(r.section).toContain("Starting items: 1 Godseed · can't be made within the run");
    expect(r.section).toContain('href="/flows/mockGods0009?board=ironman&kit=1"');
    expect(r.section).toContain("/day with the starting items");
    expect(r.section).toContain('data-testid="stops-line"');
  });

  it("ranking rows with the starting items: the same facts, the from-nothing number (profit tooltip and peek), nothing set apart; links carry kit", async () => {
    const r = await renderRows("ironman", true);
    expect(r.blocked).toHaveLength(0);
    expect(r.ranked.map((x) => x.entry.id)).toContain("mockGods0009");
    const html = r.html;
    expect(html).toMatch(/Starting items: 165 Zombud, 116 Puffercloud · made in/);
    expect(html).toContain("/day (making the starting items first)");
    expect(html).toContain("93 Zombud + 91 Puffercloud /day");
    expect(html).toContain('href="/flows/mockDevr0007?board=ironman&kit=1"');
    expect(html).toContain('href="/simulator?flow=mockDevr0007&board=ironman&kit=1"');
    expect(html).not.toContain("Can't make its starting items");
  });

  it("ranking rows on Normal: no ironman parts; links keep the board", async () => {
    const { html, phone, blocked } = await renderRows("normal");
    expect(blocked).toHaveLength(0);
    // Effort per day: the peek's line, the number under the desktop meter, the phone meter's title.
    expect(html).toMatch(/Effort<\/dt><dd[^>]*>[\d,.]+ a day · [\d,.]+ per login, [\d,.]+ at the heaviest</);
    expect(html).toMatch(/data-testid="row-effort"[\s\S]*?>[\d,.]+\/day</);
    expect(phone).toMatch(/title="Effort: [\d,.]+ a day \([\d,.]+ per login, [\d,.]+ at the heaviest login\)"/);
    expect(html).not.toContain("From nothing");
    expect(html).not.toContain('data-testid="row-upkeep"');
    expect(html).not.toContain('data-testid="starting-items"');
    expect(html).not.toMatch(/Kit |>Stall</);
    expect(html).toContain('href="/flows/mockDevr0007?board=normal"');
    expect(html).toContain('href="/simulator?flow=mockDevr0007&board=normal"');
  });

  it("the row peek and the phone row: every title-only fact visible, open in simulator labelled", async () => {
    const list = await mockList("ironman", "max", 1);
    const s: ViewSettings = { board: "ironman", quotes: {}, pricing: DEFAULT_BAZAAR_PRICING, viewerStats: null, useMyStats: false, now: Date.now() };
    const { ranked } = splitRanked(rankEntries(DATA, list.entries, s, 4));
    const row = ranked[0];
    const html = text(wrap(<RowPeek row={row} top={maxProfit(ranked)} every={4} board="ironman" kit={false} />));
    expect(html).toMatch(/Effort[\s\S]*?[\d,.]+ a day · [\d,.]+ per login, [\d,.]+ at the heaviest/);
    for (const sNeed of ['data-testid="row-peek"', "at the heaviest", "Profit by how often you log in", "Open in simulator", "Details", 'data-testid="peek-pictures"', "of the time"]) expect(html).toContain(sNeed);
    // Forgiving above 100% reads 100%+, never 107%.
    const over = text(wrap(<ol><FlowRowItem row={{ ...row, slack: 1.07 }} top={1} every={1} board="ironman" index={0} like={{ liked: false, busy: false }} sort="profit" /></ol>));
    expect(over).toContain("100%+");
    expect(over).not.toContain("107%");
  });

  it("the rank-by control: one radio track (frequency left of it), Coins by default; Collection always carries its crop (URL by/crop)", () => {
    const coins = text(wrap(<FlowsPage />));
    expect(coins).toContain('data-testid="rank-by"');
    expect(coins).toMatch(/role="radiogroup" aria-label="Rank by"/);
    for (const s of ["Coins", "Collection", "Sowdust", "Farming XP"]) expect(coins).toContain(`>${s}</button>`);
    expect(coins).toMatch(/aria-checked="true"[^>]*>Coins</);
    // The crop chip is always there (the control keeps its width), showing the default crop.
    expect(coins).toMatch(/data-testid="crop-picker".{0,800}Wheat/s);
    // The frequency sits before the rank-by control, so switching metrics never moves it.
    expect(coins.indexOf('data-testid="frequency-picker"')).toBeLessThan(coins.indexOf('data-testid="rank-by"'));
    const melon = text(wrap(<FlowsPage />, "/flows?by=collection&crop=melon"));
    expect(melon).toMatch(/aria-checked="true"[^>]*>Collection</);
    expect(melon).toMatch(/data-testid="crop-picker".{0,800}Melon/s);
    // The value column head names the unit; its sort label follows the metric.
    expect(melon).toContain('title="Melon/day"');
    expect(melon).toMatch(/aria-label="Sort by melon"/);
    // An unknown crop falls back to Wheat; crop without by=collection is ignored.
    expect(text(wrap(<FlowsPage />, "/flows?by=collection&crop=nope"))).toMatch(/data-testid="crop-picker".{0,800}Wheat/s);
    const xp = text(wrap(<FlowsPage />, "/flows?by=xp&crop=melon"));
    expect(xp).toMatch(/aria-checked="true"[^>]*>Farming XP</);
    expect(xp).toContain('title="Farming XP/day"');
    // Phones: the same control, "XP" short.
    expect(text(wrap(<RankByControl metric={{ by: "sowdust", crop: "wheat" }} onMetric={() => {}} phone />))).toMatch(/aria-checked="true"[^>]*>Sowdust<.*>XP</s);
  });

  it("the crop picker menu: the 14 base crops with images, the picked one checked", () => {
    // SSR renders no open popover: the trigger shows the picked crop with its image.
    const html = text(wrap(<CropPicker crop="cocoa_beans" onCrop={() => {}} />));
    expect(html).toContain('aria-label="Collection crop: Cocoa Beans. Change the crop"');
    expect(html).toContain("Cocoa Beans");
    expect(html).toMatch(/<img[^>]*alt="Cocoa Beans"/);
    expect(COLLECTION_CROPS).toHaveLength(14);
  });

  it("metric rows: the ranked number big in the neutral colour with its unit, coins/day under it, a neutral bar; old cells read —", async () => {
    const list = await mockList("ironman", "max", 1);
    const metric = { by: "sowdust", crop: "wheat" } as const;
    const s: ViewSettings = { board: "ironman", quotes: {}, pricing: DEFAULT_BAZAAR_PRICING, viewerStats: null, useMyStats: false, now: Date.now(), metric };
    const { ranked } = splitRanked(rankEntries(DATA, list.entries, s, 1));
    const like = { liked: false, busy: false };
    const top = maxValue(ranked);
    const valued = ranked.filter((r) => r.value !== null);
    expect(valued.length).toBeGreaterThan(0);
    // Ranked by the metric: best first, rows without gains (re-verifying) last.
    const values = ranked.map((r) => r.value);
    expect(values.slice(0, valued.length).every((v, i, a) => i === 0 || (v ?? 0) <= (a[i - 1] ?? 0))).toBe(true);
    const html = text(
      wrap(
        <ol>
          {ranked.map((r, i) => (
            <FlowRowItem key={r.entry.id} row={r} top={top} metric={metric} every={1} board="ironman" index={i} like={like} sort="profit" open />
          ))}
        </ol>,
      ),
    );
    expect(html).toContain("Sowdust/day");
    expect(html).toContain('data-testid="row-coins"');
    expect(html).toMatch(/text-coin[^"]*">[^<]+<\/span> coins\/day/);
    // The big number is neutral, not gold, and the split bar (crops / mutations / rare) isn't drawn.
    expect(html).toMatch(/data-testid="row-profit"><span class="[^"]*text-title[^"]*text-fg[^-]|data-testid="row-profit"><span class="[^"]*text-fg[^"]*text-title/);
    expect(html).toContain("Sowdust by how often you log in");
    // Coins and Farming XP per day show in the peek.
    expect(html).toMatch(/<dt[^>]*>Farming XP<\/dt>/);
    const stale = ranked.find((r) => r.entry.stale);
    if (stale) {
      expect(stale.value).toBeNull();
      const one = text(wrap(<ol><FlowRowItem row={stale} top={top} metric={metric} every={1} board="ironman" index={0} like={like} sort="profit" /></ol>));
      expect(one).toMatch(/data-testid="row-profit"><span[^>]*>—</);
    }
    // Ranked by a crop: the flows without any are unranked rows (rank "–") in a closed "Don't make" section.
    const wheat = { by: "collection", crop: "wheat" } as const;
    const split = splitRanked(rankEntries(DATA, list.entries, { ...s, metric: wheat }, 1));
    expect(split.none.length).toBeGreaterThan(0);
    expect(split.ranked.map((r) => r.rank)).toEqual(split.ranked.map((_, i) => i + 1).map((n, i, a) => (i > 0 && split.ranked[i].value === split.ranked[i - 1].value ? a[i - 1] : n)));
    const noneRows = split.none.map((r, i) => <FlowRowItem key={r.entry.id} row={r} top={maxValue(split.ranked)} metric={wheat} every={1} board="ironman" index={i} like={like} sort="profit" />);
    const closed = text(wrap(<NoneOfSection crop="wheat" count={split.none.length}>{noneRows}</NoneOfSection>));
    expect(closed).toContain(`Don't make Wheat (${split.none.length})`);
    expect(closed).toMatch(/aria-expanded="false"/);
    expect(closed).not.toContain('data-testid="flow-row"');
    const opened = text(wrap(<NoneOfSection crop="wheat" count={split.none.length} defaultOpen>{noneRows}</NoneOfSection>));
    expect(opened.match(/data-testid="flow-row"/g)).toHaveLength(split.none.length);
    expect(opened).toMatch(/title="Not ranked">–</);
    const phone = text(wrap(<ol><PhoneRowItem row={valued[0]} top={top} metric={metric} every={1} board="ironman" index={0} like={like} sort="profit" /></ol>));
    expect(phone).toContain('data-testid="row-value"');
    expect(phone).toContain("Sowdust/day");
    // A collection metric's detail link carries the crop.
    const melon = text(wrap(<ol><FlowRowItem row={valued[0]} top={top} metric={{ by: "collection", crop: "melon" }} every={1} board="ironman" index={0} like={like} sort="profit" /></ol>));
    expect(melon).toMatch(/href="\/flows\/mock\w+\?board=ironman&by=collection&crop=melon"/);
  });

  it("the peek's pictures: one per plot, its most-used layout; older APIs fall back to start layouts", async () => {
    const list = await mockList("ironman", "max", 1);
    const s: ViewSettings = { board: "ironman", quotes: {}, pricing: DEFAULT_BAZAAR_PRICING, viewerStats: null, useMyStats: false, now: Date.now() };
    const rows = splitRanked(rankEntries(DATA, list.entries, s, 1)).ranked;
    const row = rows.find((r) => r.entry.id === "mockAloe0002")!;
    // Plot 1 has two steps (the first wins the mock's even split), plot 2 one.
    expect(peekLayouts(row).map((p) => [p.plot, p.note])).toEqual([
      [1, "50% of the time"],
      [2, "100% of the time"],
    ]);
    // Three plots on the same layout: still one picture each.
    const same = { ...row.entry.thumb!, plots: [1, 2, 3].map((plot) => ({ plot, step: "a", layout: { code: LAYOUT_A_CODE }, share: 1 })) };
    expect(peekLayouts({ ...row, entry: { ...row.entry, thumb: same } }).map((p) => p.plot)).toEqual([1, 2, 3]);
    // No per-plot timing (an older API): the overall most-used layout for its plot, start layouts for the others.
    const { plots: _drop, ...old } = row.entry.thumb!;
    void _drop;
    expect(peekLayouts({ ...row, entry: { ...row.entry, thumb: old } }).map((p) => [p.plot, p.note])).toEqual([
      [1, "72% of the time"],
      [2, "start layout"],
    ]);
  });

  it("the filter bar on each board, with counts", async () => {
    const none = () => {};
    const normal = text(wrap(<FilterBar board="normal" filters={{ ...DEFAULT_FILTERS, earning: ["chorus_fruit"] }} earningOptions={["chorus_fruit"]} onChange={none} />));
    expect(normal).toContain("Chorus Fruit");
    expect(normal).toContain("top 3");
    expect(normal).toContain("Clear filters");
    expect(normal).not.toContain("Upkeep");
    const borrow = text(wrap(<FilterBar board="ironman" filters={DEFAULT_FILTERS} earningOptions={[]} plots="any" onPlots={none} onChange={none} lead={<span>LEAD</span>} />));
    for (const sNeed of ["LEAD", "Plots", "Upkeep", "Starting items", "Any"]) expect(borrow).toContain(sNeed);
    expect(borrow).not.toContain("I own the starting items");
    expect(borrow).toContain('data-testid="earning-filter"');
    // "Stockpile flows" only with the starting items; set apart by default (no "Clear filters" for it).
    expect(borrow).not.toContain("Stockpile flows");
    const withKit = text(wrap(<FilterBar board="ironman" kit filters={DEFAULT_FILTERS} earningOptions={[]} onChange={none} />));
    for (const sNeed of ["Stockpile flows", "Set apart"]) expect(withKit).toContain(sNeed);
    expect(withKit).not.toContain("Clear filters");
    expect(text(wrap(<FilterBar board="ironman" kit filters={{ ...DEFAULT_FILTERS, noStall: false }} earningOptions={[]} onChange={none} />))).toContain("Ranked");
    // Facet counts over the ranked rows.
    const list = await mockList("ironman", "max", 1);
    const s: ViewSettings = { board: "ironman", quotes: {}, pricing: DEFAULT_BAZAAR_PRICING, viewerStats: null, useMyStats: false, now: Date.now() };
    const c = facetCounts(splitRanked(rankEntries(DATA, list.entries, s, 1)).ranked);
    expect(c.caps["200"]).toBeGreaterThanOrEqual(c.caps["60"] ?? 0);
    expect(Object.values(c.top3).every((n) => n > 0)).toBe(true);
  });

  // The detail page renders one tab at a time (?tab=need|harvest|earn|freq|flow|proof); `detailAt` renders each.
  const detailAt = (detail: FlowDetail, url = "/flows/x") => text(wrap(<FlowDetailView detail={detail} onChange={() => {}} onReload={() => {}} />, url));
  const allTabs = (detail: FlowDetail, query = "") =>
    ["need", "harvest", "earn", "freq", "flow", "proof"].map((t) => detailAt(detail, `/flows/${detail.id}?${query}${query ? "&" : ""}tab=${t}`)).join("\n");

  it("/flows/:id renders the strip and every section from a full entry", async () => {
    const detail = normalizeDetail((await mockDetail("mockChloro01"))!);
    const html = detailAt(detail);
    for (const s of ["Chloronite engine with wheat filler", "Open in simulator", "Copy link", "Forgiving", "Layout rankings", "Read more"]) expect(html).toContain(s);
    // Whose stats: the default stats say so, with Set your stats and Import from Hypixel right there.
    expect(html).toContain('data-testid="stats-row"');
    expect(html).toMatch(/These numbers are for <b[^>]*>max stats<\/b>/);
    for (const s of ["Set your stats", "Import from Hypixel"]) expect(html).toContain(s);
    // The login frequency is an inline control in the strip.
    expect(html).toContain('data-testid="frequency-picker"');
    // Three numbers: from nothing, with the starting items, normal; the current (the default: from nothing) checked and large.
    expect(html).toContain('data-testid="board-numbers"');
    for (const s of ["From nothing · Ironman", "With the starting items · Ironman", "Normal · Bazaar"]) expect(html).toContain(s);
    expect(html).toMatch(/role="radio" aria-checked="true"[^>]*data-testid="board-number-ironman"/);
    expect(html).toMatch(/data-testid="board-number-ironman".{0,600}text-hero/s);
    expect(html).toContain("starting items made in 3 days");
    // The sections are tabs; each renders.
    for (const s of ["What you need", "Harvesting", "Earnings", "Login frequency", "How it works", "Effort and seeds"]) expect(html).toContain(s);
    const all = allTabs(detail);
    for (const s of [
      "Profit by online frequency",
      'role="radiogroup" aria-label="Online frequency"',
      "What you earn",
      "Where it comes from",
      "Top earners",
      "The flow",
      "Plot 1",
      "Consistency across seeds",
      "Work per day",
      " / day</span>",
      "Effort per day",
      "Description",
      "Mutations / day",
      "Seed spread",
      "secret seeds",
    ]) expect(all).toContain(s);
    // The builder line in What you need.
    expect(html).toContain('data-testid="builder-line"');
    expect(html).toMatch(/Starting items: 6 Magic Jellybean, 4 Chloronite · made in ~3 days/);
    expect(html).toContain("The site's builder makes the starting items in ~3 days, then this flow runs from exactly them. The builder's crops meanwhile count.");
    expect(html).toContain('data-testid="what-you-need"');
    expect(html).toContain("Layout complete");
    expect(all).not.toMatch(/paid back|on credit|Infinity|NaN/i);
    // Test with your stats: options and an empty state until a test runs.
    const testTab = detailAt(detail, "/flows/x?tab=test");
    for (const s of ['data-testid="stats-test"', "Test with your stats", "Not tested yet", "Run test", "Every frequency", 'data-testid="stats-test-options"']) expect(testTab).toContain(s);
    // Restricted Markdown in How it works: headings and emphasis render; links are unwrapped to text.
    const flow = detailAt(detail, "/flows/x?tab=flow");
    expect(flow).toContain("<h3>How it works</h3>");
    expect(flow).toContain("<strong>Chloronite</strong>");
    expect(flow).not.toContain('<a href="https://example.com');
    expect(flow).toContain("links are not rendered");
    // Each step's layout opens in the simulator's layout editor or in the Designer (new tab).
    expect(flow).toMatch(/href="\/simulator\?flow=mockChloro01&(amp;)?board=ironman&(amp;)?plot=\d&(amp;)?step=\d"/);
    expect(flow).toContain("Edit in simulator");
    expect(flow).toMatch(/<a [^>]*href="\/designer\?layout=[^"]+"[^>]*target="_blank"|<a [^>]*target="_blank"[^>]*href="\/designer\?layout=/);
    // The header picture is a button that opens it larger; no typed login frequency anywhere.
    expect(html).toContain('data-testid="hero-picture"');
    expect(all).not.toContain("Every N cycles (1 to 48)");
    // Logged out: no owner actions on the page (Report sits in the closed More menu and asks to log in first).
    expect(all).not.toMatch(/Delete…|Report…|Edit title and description/);
  });

  it("/flows/:id: Sowdust and Farming XP per day as compact facts; a collection link adds that crop", async () => {
    const detail = normalizeDetail((await mockDetail("mockChloro01"))!);
    const html = detailAt(detail);
    expect(html).toContain('data-testid="gains-facts"');
    expect(html).toContain("Sowdust/day");
    expect(html).toContain("Farming XP/day");
    expect(html).not.toContain("Wheat/day");
    const wheat = detailAt(detail, "/flows/x?by=collection&crop=wheat");
    expect(wheat).toMatch(/data-testid="gains-facts".{0,1200}Wheat\/day/s);
    // An unknown crop falls back to wheat, a non-collection metric adds none.
    expect(detailAt(detail, "/flows/x?by=xp&crop=melon")).not.toContain("Melon/day");
  });

  it("/flows/:id with the starting items (and v2's ?board=ironman_borrow): What you need, upkeep, used up, returned each session", async () => {
    const devourer = normalizeDetail((await mockDetail("mockDevr0007"))!);
    for (const url of ["/flows/mockDevr0007?board=ironman&kit=1", "/flows/mockDevr0007?board=ironman_borrow"]) {
      const html = detailAt(devourer, url);
      expect(html).toContain('data-testid="what-you-need"');
      for (const s of [
        "What you need",
        "Needs 165 Zombud, 116 Puffercloud to start, then 93 Zombud + 91 Puffercloud per day.",
        "To start with",
        "needs 165",
        "bring 207",
        "Used up once",
        "98</b> Zombud",
        "Then per day (upkeep)",
        "93 / day",
      ])
        expect(html).toContain(s);
      // The current number is "with the starting items"; the builder line says it ran real (upkeep).
      expect(html).toMatch(/role="radio" aria-checked="true"[^>]*data-testid="board-number-ironman_kit"/);
      expect(html).toMatch(/The site's builder makes the starting items in ~\d+ days \(\d+–\d+\), then this flow runs from exactly them/);
      // Open in simulator keeps the starting-items switch.
      expect(html).not.toContain("Profit by online frequency");
    }
    const aloe = normalizeDetail((await mockDetail("mockAloe0002"))!);
    const a = detailAt(aloe, "/flows/mockAloe0002?board=ironman&kit=1");
    expect(a).toContain("returned each session");
    expect(a).toContain("None: it gives back everything it borrows.");
  });

  it("/flows/:id from nothing: the number, the builder line, What you need and the empty cells; a kit that can't be made is said so", async () => {
    const devourer = normalizeDetail((await mockDetail("mockDevr0007"))!);
    const html = detailAt(devourer, "/flows/mockDevr0007?board=ironman_strict");
    expect(html).toMatch(/role="radio" aria-checked="true"[^>]*data-testid="board-number-ironman"/);
    expect(html).toContain('data-testid="what-you-need"');
    expect(detailAt(devourer, "/flows/mockDevr0007?board=ironman_strict&tab=earn")).toContain("Top earners");
    for (const s of ["Empty layout cells", 'data-testid="empty-cells"', "Plot 1, step 1: "]) expect(html).toContain(s);
    expect(html).toMatch(/Plot 1, step 1: <b[^>]*>30<\/b> Zombud cells empty on average/);
    expect(html).not.toMatch(/Kit needed|Kit \+|Can't start/);
    // It stops from nothing: the number and the note say why, in the game's terms.
    expect(html).toContain("stops once its starting items run out");
    expect(html).toContain('data-testid="stops-note"');
    expect(html).toMatch(/it uses 93 Zombud \+ 91 Puffercloud a day that it doesn't grow\. Leftover placed items that never helped enough mutations don't decay/);
    // A flow that stalls keeps its chip, naming the plot (the step in its title).
    const chloro = normalizeDetail((await mockDetail("mockChloro01"))!);
    const c = detailAt(chloro, "/flows/mockChloro01?board=ironman");
    expect(c).toContain(">Stall · plot 3<");
    expect(c).toContain("Plot 3, step 1: 5.6 Magic Jellybean cells empty on average");
    // The Godseed flow: the builder can't make its kit within the run.
    const gods = normalizeDetail((await mockDetail("mockGods0009"))!);
    const g = detailAt(gods, "/flows/mockGods0009?board=ironman");
    expect(g).toContain("can't make its starting items in time");
    expect(g).toContain("The site's builder couldn't make the starting items before the scored part of the run (it had 0 of 1 Godseed), so this flow has no from-nothing number.");
    // A flow with no empty cells hides the list; one with no starting items says so.
    const veil = normalizeDetail((await mockDetail("mockVeil0008"))!);
    const v = detailAt(veil);
    expect(v).not.toContain("Empty layout cells");
    expect(v).toContain("No starting items");
    expect(v).toContain("no starting items needed");
  });

  it("/flows/:id: the Normal shopping list, the layouts, the Harvesting tab (tools, the Aloe stage), step notes and the test's cycles", async () => {
    const aloe = normalizeDetail((await mockDetail("mockAloe0002"))!);
    // Normal: what to buy once and every day, then every plot's layouts.
    const need = detailAt(aloe, "/flows/mockAloe0002?board=normal");
    for (const s of ['data-testid="shopping-list"', 'data-testid="buy-once"', 'data-testid="buy-daily"', "once to build the starting layouts", "Buy once", "Buy every day", 'data-testid="layouts"', "Layouts"]) expect(need).toContain(s);
    expect(need).toMatch(/data-testid="buy-once".*Magic Jellybean/s);
    expect(need).not.toContain("Nothing to bring");
    // Ironman keeps the starting items and adds the layouts.
    const kit = detailAt(aloe, "/flows/mockAloe0002?board=ironman&kit=1");
    for (const s of ['data-testid="what-you-need"', 'data-testid="layouts"', "places", "plants"]) expect(kit).toContain(s);
    // The summary strip's harvest line: the Aloe stage at the viewer's frequency and the tools.
    expect(kit).toContain('data-testid="harvest-row"');
    expect(kit).toMatch(/Break All-in Aloe at.{0,200}stage 14\+/s);
    expect(kit).toContain("Harvest guide");
    // The Harvesting tab: standard tools per plant, the Aloe stage at every frequency, the chores.
    const harvest = detailAt(aloe, "/flows/mockAloe0002?board=ironman&kit=1&tab=harvest");
    for (const s of ['data-testid="harvest-panel"', "Which tool to hold", "standard tools", 'data-testid="tool-list"', "Eclipse Hoe", 'data-testid="aloe-stage"', "Break at stage", "Online every", "60× drops"]) expect(harvest).toContain(s);
    // Blastberry is only borrowed (a script places it): its rule still shows.
    expect(harvest).toMatch(/data-testid="harvest-rules".*Blastberry/s);
    // How it works: what each step's layout places and what to do there.
    const flow = detailAt(aloe, "/flows/mockAloe0002?board=ironman&kit=1&tab=flow");
    expect(flow).toContain('data-testid="step-notes"');
    expect(flow).toContain("Harvest spawns once fully grown.");
    // Test with your stats: the number of cycles is the user's, starting at the flow's own length.
    const test = detailAt(aloe, "/flows/mockAloe0002?board=ironman&kit=1&tab=test");
    expect(test).toMatch(/data-testid="stats-test-cycles"[^>]*value="5000"|value="5000"[^>]*data-testid="stats-test-cycles"/);
    expect(test).toContain("5,000 cycles each");
  });

  it("/flows/:id opens on a share link's frequency (?every=), ignoring values that weren't simulated", async () => {
    const detail = normalizeDetail((await mockDetail("mockChloro01"))!);
    expect(detailAt(detail, "/flows/mockChloro01?board=ironman&every=4")).toMatch(/role="radio" aria-checked="true"[^>]*data-every="4"/);
    expect(detailAt(detail, "/flows/mockChloro01?board=ironman&every=5")).toMatch(/role="radio" aria-checked="true"[^>]*data-every="1"/);
  });

  it("/flows/:id keeps the ranking's query in the back link and the starting-items switch in Open in simulator", async () => {
    const detail = normalizeDetail((await mockDetail("mockAloe0002"))!);
    const plain = detailAt(detail, "/flows/mockAloe0002?board=ironman&kit=1");
    expect(plain).toContain('href="/?board=ironman&kit=1"');
    const fromRanking = renderToString(
      <MemoryRouter initialEntries={[{ pathname: "/flows/mockAloe0002", search: "?board=ironman", state: { rankingSearch: "?sort=liked&q=aloe&plots=3" } }]}>
        <ToastProvider>
          <GreenhouseDataProvider>
            <FlowDetailView detail={detail} onChange={() => {}} onReload={() => {}} />
          </GreenhouseDataProvider>
        </ToastProvider>
      </MemoryRouter>,
    );
    expect(text(fromRanking)).toContain('href="/?sort=liked&q=aloe&plots=3"');
  });

  it("an old entry (pre-v2 'ironman' cells with payback fields) still renders", async () => {
    const d = (await mockDetail("mockGlass003"))!;
    const old = normalizeDetail({
      ...d,
      boards: ["ironman"] as unknown as typeof d.boards,
      cells: d.cells
        .filter((c) => c.cellKind === "ironman")
        .map((c) => {
          const old: Record<string, unknown> = { ...c, board: "ironman", median: { ...c.median, ramp: undefined, starved: undefined, prep: undefined, peakDebt: { glasscorn: 1 }, paybackCycle: 120, solvent: true } };
          delete old.runKind;
          delete old.cellKind;
          return old;
        }) as unknown as typeof d.cells,
      seeds: [],
    });
    const html = allTabs(old);
    expect(html).toContain("Glasscorn trio");
    expect(html).toContain("not verified yet");
    expect(html).toContain("not recorded for this entry");
    expect(html).not.toMatch(/Layout complete after|paid back|Infinity|NaN/i);
    // No seeds: the Effort and seeds tab has no empty column.
    expect(html).not.toContain("Consistency across seeds");
  });

  it("the auth callback without a fragment explains itself", () => {
    expect(text(wrap(<AuthCallbackPage />))).toContain("Nothing to do here");
  });

  it("the report dialog body", () => {
    const html = text(wrap(<ReportPanel id="x" onClose={() => {}} />));
    expect(html).toContain("Report this flow");
    expect(html).toContain("0 / 200");
  });

  it("FlowMarkdown drops images and raw HTML", () => {
    const html = renderToString(<FlowMarkdown text={"**hi** ![img](x.png) <b>raw</b> [l](https://x.y)"} />);
    expect(html).toContain("<strong>hi</strong>");
    expect(html).not.toContain("<img");
    expect(html).not.toContain("<b>");
    expect(html).not.toContain("<a ");
  });
});

describe("admin page renders", () => {
  it("locked: the admin key form", () => {
    vi.stubGlobal("sessionStorage", new MemoryStorage());
    const html = text(wrap(<FlowsAdminPage />));
    expect(html).toContain("Leaderboard moderation");
    expect(html).toContain("Admin key");
    expect(html).toContain('type="password"');
    expect(html).toContain("Unlock");
    expect(html).not.toContain("Reported");
  });

  it("unlocked: filters, refresh, lock and the loading state", () => {
    const s = new MemoryStorage();
    s.setItem("skyshards-admin-key", "k");
    vi.stubGlobal("sessionStorage", s);
    const html = text(wrap(<FlowsAdminPage />));
    for (const label of ["All", "Reported", "Hidden", "Pending", "Rejected", "Live", "Refresh", "Lock", "Loading..."]) expect(html).toContain(label);
    expect(html).not.toContain("Unlock");
  });

  it("the table and cards show every column and the actions", async () => {
    const rows = (await mockAdminList()).entries.map(normalizeAdminRow);
    const html = text(wrap(<><AdminTable rows={rows} busy={null} act={() => {}} /><AdminCards rows={rows} busy={null} act={() => {}} /></>));
    for (const s of ["Chloronite engine with wheat filler", "FREE COINS click here", "by reports", "Rejected: Best seed", "All boards", ">Ironman<", "990000000000000001", "Copied from my flow", "> Hide<", "> Unhide<", "> Delete<", "> Ban<", "> Unban<", "> Limit<"]) {
      expect(html).toContain(s);
    }
    expect(html).toContain('href="/flows/mockSpam0004"');
    expect(html).not.toContain("/ day");
    rows[0] = { ...rows[0], author_submission_limit: 50 };
    expect(text(wrap(<AdminTable rows={rows} busy={null} act={() => {}} />))).toContain("50 / day");
  });

  it("the detail page's moderation box", async () => {
    const detail = { ...(await mockDetail("mockAloe0002"))!, status: "hidden" as const, hidden: true, hiddenReason: "ban", reportCount: 2 };
    const html = text(wrap(<ModerationBox detail={detail} onReload={() => {}} />));
    for (const s of ["Moderation", "banned", "2 reports", "> Unhide<", "> Delete<"]) expect(html).toContain(s);
  });
});

describe("submit dialog renders", () => {
  const sc = scenario([LAYOUT_A_CODE, LAYOUT_B_CODE].map((code) => flow([step("a", { code }, [])])), { inventory: { chloronite: 3 } });

  it("shows login, the rules diff with Apply, the fields and the seed test button", () => {
    const html = text(wrap(<SubmitFlowPanel scenario={sc} onChange={() => {}} onClose={() => {}} />));
    expect(html).toContain("Submit to the leaderboard");
    expect(html).toContain("Log in with Discord");
    expect(html).toContain("Your 2 plots");
    expect(html).toContain("starting inventory is not empty");
    expect(html).toContain('data-testid="rules-diff"');
    expect(html).toContain("Apply the Ironman rules");
    expect(html).toContain("0 / 60");
    expect(html).toContain("0 / 2000");
    expect(html).toContain("Leave an empty line to start a new paragraph");
    expect(html).toContain("Test with 3 random seeds");
    // Every flow goes on every board: said, and the local test always runs both (no "Normal too" option).
    expect(html).toContain('data-testid="submit-boards"');
    for (const b of ["Ironman · from nothing", "Ironman · with the starting items"]) expect(html).toContain(b);
    expect(html).not.toContain("Normal too");
    expect(html).toContain("Every board, like the server");
    expect(html).toContain("The score averages a secret window just after this length.");
    expect(html).toContain("the site's builder makes your flow's starting items first");
    // One set of rules (the site's Ironman / Normal switch), no choice among engine set-ups.
    expect(html).not.toMatch(/Compare with|Strict \(no borrowing\)|builder first/);
    // No board choice and no payback text any more.
    expect(html).not.toMatch(/Boards<|Pick at least one board|paid back|PAYBACK|on credit/i);
    // Logged out: the footer's action is the Discord login, not a disabled Submit.
    expect(html).toContain("Log in to submit");
    expect(html).toContain("kept while you log in");
    expect(html).not.toMatch(/>\s*Submit<\/button>/);
  });

  it("lists checkSubmission errors", () => {
    const broken = scenario([flow([step("a", { code: LAYOUT_A_CODE }, [], { exits: [{ to: "nowhere", when: [{ kind: "cycles", n: 5 }] }] })])]);
    const html = text(wrap(<SubmitFlowPanel scenario={broken} onChange={() => {}} onClose={() => {}} />));
    expect(html).toContain('data-testid="submit-errors"');
  });

  it("refuses forceEffects with the friendly message", () => {
    const forced = { ...sc, script: { source: "function onTick() { forceEffects('wheat', ['immunity']) }" } };
    const html = text(wrap(<SubmitFlowPanel scenario={forced} onChange={() => {}} onClose={() => {}} />));
    expect(html).toContain('data-testid="submit-errors"');
    expect(html).toContain("forceEffects() is a debugging tool");
  });

  it("the local test panels: both ironman numbers per seed, the builder, spread, starting items, upkeep, used up, starved cells, seed errors", async () => {
    const cellOf = async (kit: boolean, id = "mockDevr0007") => (await mockList("ironman", "max", 1, undefined, kit)).entries.find((e) => e.id === id)!.cell!;
    const kitCell = await cellOf(true);
    const fromNothing = await cellOf(false);
    const never = await cellOf(false, "mockGods0009");
    const ok = (r: typeof kitCell, f: typeof kitCell | null) => ({ seed: 1, ok: true, error: null, result: r, fromNothing: f, wallMs: 1 });
    const initial: TestState = {
      running: false,
      every: 1,
      cycles: 2000,
      error: null,
      kinds: [
        { runKind: "ironman", progress: [1, 1, 1], outcomes: [{ ...ok(kitCell, fromNothing), stitchCheck: { stitched: 1, real: 1.2, diff: 0.2, ok: false } }, ok(kitCell, fromNothing), ok(kitCell, fromNothing)] },
        { runKind: "normal", progress: [1, 1, 0.4], outcomes: [ok(kitCell, null), { seed: 2, ok: false, error: "script error: boom at cycle 12", result: null, wallMs: 1 }, undefined] },
      ],
    };
    const html = text(wrap(<SubmitFlowPanel scenario={sc} onChange={() => {}} onClose={() => {}} onWatchFromNothing={() => {}} initialTest={initial} />));
    expect(html).toContain('data-testid="seed-test"');
    // The from-nothing card offers to watch it in the simulator (the builder, then the flow).
    expect(html).toContain("Watch it in the simulator");
    for (const k of ["ironman", "ironman_kit", "normal"]) expect(html).toContain(`data-testid="test-${k}"`);
    for (const s of [
      "From nothing",
      "With the starting items",
      "Seed 2 failed: script error: boom at cycle 12",
      "A failed seed makes the server reject the submission.",
      "2/3 seeds",
      "Sales spread (best / median seed): 1.00×",
      'data-testid="test-prep"',
      "differed from a real run by 20%",
      "Needs 165 Zombud, 116 Puffercloud to start, then 93 Zombud + 91 Puffercloud per day.",
      "To start with: <span",
      "281 items: 165 Zombud, 116 Puffercloud",
      "93 Zombud + 91 Puffercloud /day",
      "Used up once: 98 Zombud, 11 Puffercloud",
      'data-testid="test-upkeep-note"',
      "Nothing supplies these during a run, so from nothing your flow stalls once its starting items are used up.",
    ]) {
      expect(html).toContain(s);
    }
    expect(html).not.toMatch(/Infinity|NaN|Can't start/);
    // The Devourer from nothing stops once its starting items run out: said on the from-nothing card.
    expect(html).toContain('data-testid="test-stops"');
    expect(html).toContain("it uses 93 Zombud + 91 Puffercloud a day that it doesn't grow");
    // A kit the builder can't make: said on the from-nothing card.
    const cant: TestState = { ...initial, kinds: [{ runKind: "ironman", progress: [1, 1, 1], outcomes: [ok(kitCell, never), ok(kitCell, never), ok(kitCell, never)] }] };
    const c = text(wrap(<SubmitFlowPanel scenario={sc} onChange={() => {}} onClose={() => {}} initialTest={cant} />));
    expect(c).toContain('data-testid="test-cant-make"');
    expect(c).toContain("The builder can't make the starting items (1 Godseed) within the run");
  });
});

describe("the simulator's Leaderboard tab", () => {
  it("rules with Apply and Watch from nothing, test options, the submit form and its readiness", () => {
    const sc = scenario([flow([step("a", { code: LAYOUT_A_CODE }, [])])], { inventory: { chloronite: 3 } });
    const html = text(wrap(<LeaderboardTab scenario={sc} onChange={() => {}} profile="ironman" onWatchFromNothing={() => {}} />));
    for (const s of [
      'data-testid="leaderboard-tab"',
      'data-testid="leaderboard-rules"',
      'data-testid="rules-diff"',
      "starting inventory is not empty",
      "Apply Ironman rules",
      "Watch from nothing",
      "Test like the server",
      'data-testid="test-options"',
      "Seeds",
      "Stats",
      "Online every",
      "Boards",
      "Run test",
      "Submit to the leaderboard",
      "goes on every board",
      "The flow is valid",
      "Not under the Ironman rules",
      "Needs a title",
    ])
      expect(html).toContain(s);
    // Normal board: no from-nothing preview.
    const normal = text(wrap(<LeaderboardTab scenario={sc} onChange={() => {}} profile="normal" onWatchFromNothing={() => {}} />));
    expect(normal).toContain("Apply Normal rules");
    expect(normal).not.toContain("Watch from nothing");
  });
});

describe("simulator settings: the leaderboard rules", () => {
  it("the Rules chip names the board's state, and the Advanced tab holds the rule notes", () => {
    const base = scenario([flow([step("a", { code: LAYOUT_A_CODE }, [])])]);
    const ruled = { ...base, settings: { ...base.settings, config: { ...base.settings.config, freePlacedItems: ["dead_plant", "fermento"], setupFromStock: true, leaderboardRules: true } } };
    const bar = (sc: typeof base) =>
      text(
        wrap(
          <CommandBar
            scenario={sc}
            onChange={() => {}}
            view={{ status: "ready", snapshot: null, previousSummary: null, lastCycleEvents: [], log: [], progress: null, lastCall: null, error: null, issues: [], warnings: [], history: { canStepBack: false, lastAction: null }, rewound: null, quiet: false, stop: null }}
            profile="ironman"
            onProfileChange={() => {}}
            onRun={() => {}}
            onStep={() => {}}
            onStepBack={() => {}}
            onUndo={() => {}}
            onStop={() => {}}
            onReset={() => {}}
            seed={1}
            onSeedChange={() => {}}
            changedSettings={3}
            onOpenSettings={() => {}}
            problems={[]}
            shareMenu={() => null}
            stepBy={{ detail: false, filter: { kinds: [] } }}
            onStepByChange={() => {}}
            onChooseStops={() => {}}
          />
        )
      );
    // The chip shows whether the scenario matches the Ironman board's set-up; one chip, no four-way select.
    expect(bar(base)).toContain("Leaderboard rules (Ironman board)");
    expect(bar(base)).toMatch(/>off</);
    expect(bar(base)).not.toMatch(/From nothing \(builder first\)|Strict \(no borrowing\)|Import the builder/);
    expect(bar(ruled)).toContain("3 changed");
    // The notes for setupFromStock / leaderboardRules / free supplies live in the Advanced tab.
    const adv = text(wrap(<SettingsPanel bare tab="advanced" scenario={ruled} onChange={() => {}} />));
    expect(adv).toContain('data-testid="setup-from-stock-note"');
    expect(adv).toContain('data-testid="leaderboard-rules-note"');
    expect(adv).toContain("Unlimited supplies");
  });
});

describe("simulator: the from-nothing preview", () => {
  const preview = {
    kit: { zombud: 3, puffercloud: 2 },
    every: 4,
    part: "builder" as const,
    builder: scenario([flow([step("a", { code: LAYOUT_A_CODE }, [])])]),
    flow: scenario([flow([step("b", { code: LAYOUT_B_CODE }, [])])]),
  };
  it("the banner: both parts, the builder's progress on the starting items, and the way back", () => {
    const html = text(wrap(<FromNothingBanner preview={preview} inventory={{ zombud: 5, puffercloud: 1 }} onPart={() => {}} onExit={() => {}} />));
    for (const s of ["From nothing, as the Ironman board runs it", "Back to my flow", "1 · Builder makes the starting items", "2 · Your flow from exactly those", "3 / 3 Zombud", "1 / 2 Puffercloud", "online every 4 cycles", "Your flows are untouched"]) expect(html).toContain(s);
    expect(html).not.toContain("all made");
    const done = text(wrap(<FromNothingBanner preview={preview} inventory={{ zombud: 3, puffercloud: 2 }} onPart={() => {}} onExit={() => {}} />));
    expect(done).toContain("all made: run part 2");
    const flowPart = text(wrap(<FromNothingBanner preview={{ ...preview, part: "flow" }} inventory={null} onPart={() => {}} onExit={() => {}} />));
    expect(flowPart).toContain("it starts with exactly these items");
    expect(flowPart).toContain(">3 Zombud<");
    const none = text(wrap(<FromNothingBanner preview={{ ...preview, kit: {}, builder: null, part: "flow" }} inventory={null} onPart={() => {}} onExit={() => {}} />));
    expect(none).toContain("needs no starting items");
    expect(none).not.toContain("1 · Builder");
  });
  it("previewScenarioOf / withPreviewSeed change only the running part", () => {
    expect(previewScenarioOf(preview)).toBe(preview.builder);
    const seeded = withPreviewSeed(preview, 42);
    expect(seeded.builder!.settings.seed).toBe(42);
    expect(seeded.flow).toBe(preview.flow);
    expect(previewScenarioOf({ ...preview, part: "flow" })).toBe(preview.flow);
    expect(previewScenarioOf({ ...preview, builder: null })).toBe(preview.flow);
  });
});
