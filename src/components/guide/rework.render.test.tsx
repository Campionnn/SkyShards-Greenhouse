// Server-rendered checks for the reworked Guide panels (docs/plans/guide-rework.md): setup, the start
// of a visit, Progress (one set of numbers; Fleshtrap needs 3 with 1 growing on its spot) and the
// forecast strip's stated assumptions. Real flow, real decisions, real forecast runs.
import { readFileSync } from "node:fs";
import { renderToString } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { defaultSettings } from "../../simulator";
import {
  buildCatalog,
  buildPlan,
  createGuideEnv,
  decideLogin,
  finishSetup,
  initialState,
  needRows,
  parseFlows,
  plotOrder,
  runForecast,
  setFarm,
  summarise,
  toInput,
  visitView,
  type FlowsFile,
} from "../../guide";
import { Setup } from "./Setup";
import { StartVisit } from "./StartVisit";
import { ProgressPanel } from "./FlowNeeds";
import { ForecastStrip } from "./ForecastStrip";

const guideEnv = createGuideEnv();
const data = guideEnv.engine.data;
const flow: FlowsFile = parseFlows(readFileSync("public/greenhouse/flows/rose-dragon-2plots.flows.json", "utf8"));
const catalog = buildCatalog(flow, guideEnv.env.resolveLayout);
const noop = () => {};
const text = (html: string) => html.replace(/<!-- -->/g, "").replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, "&");
/** The user's own case (research/guide-rework/playtest/players/ColdReader), Plot 1 on Commons. */
const COLD_READER = {
  choconut: 65, ashwreath: 41, scourroot: 30, veilshroom: 24, witherbloom: 19, dustgrain: 17, gloomgourd: 14, shadevine: 9,
  creambloom: 6, chocoberry: 4, duskbloom: 12, thornshade: 5, lonelily: 8, dead_plant: 120, fermento: 18, all_in_aloe_fragment: 3,
};
const state = finishSetup(setFarm(initialState(flow, defaultSettings(), COLD_READER), 1, "commons"), "import");
const outcomes = decideLogin(flow, toInput(state), guideEnv);
const NO_SHOPPING = /\b(buy|bought|bazaar|shopping)\b/i;

describe("Setup", () => {
  const setup = (props: Partial<Parameters<typeof Setup>[0]> = {}) =>
    text(
      renderToString(
        <Setup
          state={initialState(flow, defaultSettings())}
          catalog={catalog}
          data={data}
          variant="two"
          onVariant={noop}
          own={null}
          onOwn={noop}
          answered={{}}
          someMissing={{}}
          onImport={noop}
          onEnterByHand={noop}
          onPickFarm={noop}
          onEmpty={noop}
          onSomeMissing={noop}
          onDone={noop}
          {...props}
        />
      )
    );

  it("asks what you own first, with Import from Hypixel as the main way, and can't be skipped", () => {
    const html = setup();
    expect(html).toContain("What do you own?");
    expect(html).toContain("Import from Hypixel");
    expect(html).toContain("Enter by hand");
    expect(html).toContain("I own nothing yet");
    expect(html).toContain("Nothing is planned until you finish");
    // Next is disabled until the player answers.
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>Next/);
    // No cards, no forecast on the setup page.
    expect(html).not.toMatch(/to the Rose Dragon|Plot 1 is on|Built it/);
    expect(html).not.toMatch(NO_SHOPPING);
  });

  it("lets the player go on once they've answered", () => {
    expect(setup({ own: "nothing" })).not.toMatch(/<button[^>]*disabled=""[^>]*>Next/);
  });
});

describe("StartVisit", () => {
  it("importers get Import again and no harvest list", () => {
    const html = text(renderToString(<StartVisit state={state} catalog={catalog} data={data} usual={{}} onImport={noop} onAdd={noop} onSkip={noop} onSwitchMode={noop} />));
    expect(html).toContain("Import again");
    expect(html).not.toContain("What did each plot give you?");
  });

  it("hand entry asks per plot, with what the farm usually gives, and never lists Zombuds (counted on their card)", () => {
    const hand = { ...state, stockMode: "hand" as const };
    const html = text(renderToString(<StartVisit state={hand} catalog={catalog} data={data} usual={{ 1: { total: 45, byItem: { choconut: 7 } } }} onImport={noop} onAdd={noop} onSkip={noop} onSwitchMode={noop} />));
    expect(html).toContain("What did each plot give you?");
    expect(html).toContain("Plot 1 · Commons farm");
    expect(html).toContain("usually ~45 a visit");
    expect(html).toContain("Dead Plants cleared");
    expect(html).not.toMatch(/Zombud/);
    expect(html).not.toMatch(NO_SHOPPING);
  });
});

describe("Progress and the forecast strip (one set of runs)", () => {
  const runs = runForecast(flow, toInput(state), guideEnv, [1, 2, 3, 4]);
  const view = visitView(state, outcomes, plotOrder(flow, toInput(state)));
  const needs = needRows(runs, catalog, state.inventory, view);

  it("never counts an item as covered when you own none of it, and the header adds up", () => {
    for (const r of Object.values(needs.rows)) expect(r.have).toBe(Math.max(0, state.inventory[r.item] ?? 0) + (r.item === "all_in_aloe" ? Math.floor(3 / 9) : 0));
    expect(needs.header.toMake).toBe(Object.values(needs.rows).reduce((s, r) => s + r.toMake, 0));
    const html = text(renderToString(<ProgressPanel needs={needs} catalog={catalog} data={data} />));
    expect(html).toContain(`Still to make ~${needs.header.toMake.toLocaleString("en-US")}`);
    expect(html).not.toContain("covered");
  }, 120_000);

  it("Fleshtrap: what has to exist includes the one the goal keeps", () => {
    const flesh = needs.rows.fleshtrap;
    expect(flesh.needs).toBeGreaterThanOrEqual(3);
    const html = text(renderToString(<ProgressPanel needs={needs} catalog={catalog} data={data} />));
    expect(html).toMatch(/Fleshtrap/);
    expect(html).toMatch(/have 0 · needs [3-9]/);
  });

  it("says it's still counting before any run is in", () => {
    const html = text(renderToString(<ProgressPanel needs={needRows(null, catalog, state.inventory)} catalog={catalog} data={data} />));
    expect(html).toContain("Counting what the plan still uses");
  });

  it("the strip says what it assumes (armour and visit interval) and counts farm changes, not just visits", () => {
    const forecast = summarise(runs, state.inventory);
    const html = text(
      renderToString(
        <ForecastStrip
          forecast={forecast}
          plan={buildPlan(runs)}
          progress={null}
          error={null}
          catalog={catalog}
          data={data}
          outcomes={outcomes}
          onOpenSettings={noop}
          assumptions={{ everyHours: 8, armor: "helianthus" }}
        />
      )
    );
    expect(html).toContain("to the Rose Dragon");
    expect(html).toMatch(/farm changes/);
    expect(html).toContain("assumes Helianthus armour, a visit every 8 h");
    expect(html).not.toMatch(NO_SHOPPING);
  });
});
