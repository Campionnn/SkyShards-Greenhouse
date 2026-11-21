import { readFileSync } from "node:fs";
import { renderToString } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { defaultSettings } from "../../simulator";
import {
  buildCatalog,
  buildPlan,
  cardTarget,
  createGuideEnv,
  decideLogin,
  farmOf,
  initialState,
  itemName,
  parseFlows,
  plotOrder,
  reportMissing,
  runForecast,
  scriptKnobs,
  scriptModel,
  setFarm,
  summarise,
  toInput,
  visitView,
  zombudYield,
  type FlowsFile,
  type GuideState,
} from "../../guide";
import { FarmPicture } from "./FarmPicture";
import { PlotCard } from "./PlotCard";
import { ForecastStrip } from "./ForecastStrip";
import { ImportDialog, ImportPanel } from "./ImportDialog";
import { HowTo, HowToHint } from "./HowTo";
import { formatDuration, scheduleText, timeAgo } from "./format";
import { alsoGotItems, claimText, confirmText, isLossy, stopFromWaitFor } from "./cardText";
import { AlsoGot } from "./cardParts";

// Server-render the Guide's panels against real decisions (no browser, no workers).

const guideEnv = createGuideEnv();
const data = guideEnv.engine.data;
const flow: FlowsFile = parseFlows(readFileSync("public/greenhouse/flows/rose-dragon.flows.json", "utf8"));
const catalog = buildCatalog(flow, guideEnv.env.resolveLayout);
const knobs = scriptKnobs(flow);
// Enough Choconut + Ashwreath that Plot 1 goes to the (paid) Commons farm, not the free Choconut farm.
const state = initialState(flow, defaultSettings(), { dead_plant: 250, fermento: 50, ashwreath: 60, choconut: 120 });
const outcomes = decideLogin(flow, toInput(state), guideEnv);
const noop = () => {};
/** SSR text without React's <!-- --> separators and with entities decoded. */
const text = (html: string) => html.replace(/<!-- -->/g, "").replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, "&");
/** Visible text only (tags dropped). */
const words = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
const card = (plotId: number, overrides: Partial<Parameters<typeof PlotCard>[0]> = {}) =>
  text(renderToString(
    <PlotCard
      plotId={plotId}
      plot={state.plots[plotId]}
      outcome={outcomes.find((o) => o.plotId === plotId) ?? null}
      catalog={catalog}
      data={data}
      knobs={knobs}
      next={plotId === 1}
      earlier={[]}
      zombudPerHarvest={0}
      canUndo={false}
      onConfirm={noop}
      onSkip={noop}
      onUndo={noop}
      onPickFarm={noop}
      onDevourerRefresh={noop}
      onOpenInventory={noop}
      {...overrides}
    />
  ));
/** A card for a state of the player's own (plot facts, other farms). */
const cardFor = (s: GuideState, plotId: number, overrides: Partial<Parameters<typeof PlotCard>[0]> = {}) =>
  card(plotId, { plot: s.plots[plotId], outcome: decideLogin(flow, toInput(s), guideEnv).find((o) => o.plotId === plotId) ?? null, ...overrides });

/** Whether the button whose aria-label starts with `label` is the kit's primary (go-filled) button. */
const isPrimary = (html: string, label: string) => {
  const tag = html.match(new RegExp(`<button[^>]*aria-label="${label}[^>]*>`))?.[0];
  if (!tag) throw new Error(`no button labelled ${label}`);
  return /\bbg-go\b/.test(tag);
};

describe("FarmPicture", () => {
  it("draws the real crops, ground and target cells of a layout", () => {
    const html = renderToString(<FarmPicture layout={farmOf(catalog, 1, "glasscorn").layout} nameOf={(id) => id} cellSize={20} />);
    expect(html).toContain("/greenhouse/crops/startlevine.png");
    expect(html).toContain("/greenhouse/crops/glasscorn.png");
    expect(html).toContain("data:image/png;base64"); // inlined ground texture
    expect(html).toContain("border-dashed");
  });

  it("names every crop and target cell for screen readers and hover cards", () => {
    const html = renderToString(<FarmPicture layout={farmOf(catalog, 1, "glasscorn").layout} nameOf={(id) => id} cellSize={20} />);
    expect(html).toContain('aria-label="Target: glasscorn"');
    expect(html).toContain('aria-label="startlevine"');
    expect(html).toContain("cursor-help");
    // Thumbnails have no hover cards.
    expect(renderToString(<FarmPicture layout={farmOf(catalog, 1, "glasscorn").layout} nameOf={(id) => id} cellSize={13} tooltips={false} />)).not.toContain("cursor-help");
  });
});

describe("PlotCard", () => {
  it("a switch card: the destination, what to place with a count, and Built it first", () => {
    const html = card(1);
    expect(html).toContain("Plot 1");
    expect(html).toContain("Next up");
    expect(html).toContain("Switch to Commons farm");
    expect(html).toContain("Place from your stock (gold cells)");
    expect(html).toContain("Dead Plant");
    // The placed count, defaulting to what the card asks for.
    expect(html).toContain('aria-label="One more: Dead Plant placed"');
    expect(words(html)).toContain("of 8");
    // A short label; the accessible name still says which plot and farm.
    expect(html).toMatch(/aria-label="Built it: Plot 1 is on Commons farm"[^>]*>.{0,400}Built it<\/button>/s);
    expect(words(html)).toContain("Now on Empty farmland");
    expect(html).toContain("Not what's there?");
    expect(html).not.toContain("Wrong farm?");
    expect(html).not.toContain("Did it");
    // The confirm button comes before the instruction, the picture and the steps, so it never moves.
    expect(html.indexOf("Built it: Plot 1")).toBeLessThan(html.indexOf("Switch to Commons farm"));
    expect(html.indexOf("Built it: Plot 1")).toBeLessThan(html.indexOf("Place from your stock"));
    expect(html.indexOf("Built it: Plot 1")).toBeLessThan(html.indexOf("data:image/png;base64"));
    // Dead Plants and Fermento are farmed, never bought.
    expect(words(html)).not.toMatch(/\b(buy|bought|bazaar|shopping)\b/i);
    expect(words(html)).not.toMatch(/\bripe\b/i);
  });

  it("a Keep card on a farm that loses inputs: the button is the claim, with Some missing beside it", () => {
    const onCommons = setFarm(state, 1, "commons");
    const html = cardFor(onCommons, 1);
    expect(html).toContain("Keep Commons farm");
    expect(html).toMatch(/aria-label="Checked Plot 1: all 8 Dead Plant there on Commons farm"[^>]*>.{0,400}All 8 Dead Plant there<\/button>/s);
    expect(html).toContain('aria-label="Plot 1: some are missing"');
    expect(html).toContain("Some missing");
    expect(isPrimary(html, "Checked Plot 1")).toBe(true);
    expect(isPrimary(html, "Plot 1: some are missing")).toBe(false);
    // Not pre-answered: nothing is open until the player says so.
    expect(html).not.toContain("What's gone?");
    // Without the page's cardTarget, the stop line reads the script's own hold list.
    expect(words(html)).toContain("Stays until all 6 reach their marks");
    expect(words(html)).toMatch(/Slowest: Scourroot 0 \/36/);
    expect(html).toContain("The other 5");
  });

  it("every Keep card with placed inputs makes the claim on its button (replay: most decays hit 'safe' farms), plus the farm's chore", () => {
    const jelly = setFarm(state, 2, "jelly");
    const html = cardFor(jelly, 2);
    expect(html).toContain("Keep Magic Jellybean");
    expect(words(html)).toContain("All 7 Duskbloom there");
    expect(html).toContain('aria-label="Plot 2: some are missing"');
    expect(html).not.toContain("Done with Plot");
    // Not one of the farms that lose inputs most often: the quieter line.
    expect(words(html)).toContain("Placed inputs can decay while you're away");
    expect(words(html)).not.toContain("often decay");
    // The chore is a step with a count (Jellybeans broken are added on confirm), above the stop line.
    expect(html).toContain("Break Magic Jellybeans at stage 12 or higher");
    expect(html).toContain('aria-label="One more: Broken this visit"');
    expect(html.indexOf("stage 12 or higher")).toBeLessThan(html.indexOf("Stays until"));
  });

  it("some missing: the card re-places them, with Re-placed them and Back", () => {
    const reported = reportMissing(setFarm(state, 1, "commons"), catalog, 1, { dead_plant: 8 });
    const html = cardFor(reported, 1, { missingCounts: { dead_plant: 8 } });
    expect(html).toContain("Repair");
    expect(html).toContain("Re-place 8 Dead Plant");
    expect(html).toMatch(/aria-label="Re-placed them: Plot 1, 8 Dead Plant back on Commons farm"[^>]*>.{0,400}Re-placed them<\/button>/s);
    expect(html).toContain('aria-label="Back: nothing is missing on Plot 1"');
    expect(html).toContain("What's gone?");
    expect(html).toContain('aria-label="One fewer: Dead Plant missing"');
    expect(words(html)).toContain("Re-placing them takes 8 off your stock");
    expect(html).toContain("replant any that rotted (free)");
    // The stop line is still there, the same as on the Keep card.
    expect(words(html)).toContain("Stays until all 6 reach their marks");
  });

  it("a card that changed this visit says so above the button, and the first press only acknowledges", () => {
    const html = card(1, { changedFrom: "Keep Commons farm" });
    expect(html).toContain("Changed this visit.");
    expect(html).toContain("Keep Commons farm");
    expect(html).toContain("New instruction: read it, then press again");
    expect(html.indexOf("Changed this visit.")).toBeLessThan(html.indexOf("New instruction"));
    // Not green until the player has read it.
    expect(isPrimary(html, "This card changed")).toBe(false);
    expect(card(1)).not.toContain("Changed this visit");
  });

  it("the stop line: one condition, what it covers, and progress since the last visit", () => {
    const model = scriptModel(flow)!;
    const view = visitView(state, outcomes, plotOrder(flow, toInput(state)));
    const stop = cardTarget({ plotId: 1, farm: "commons", catalog, model, view, previous: {} });
    const html = card(1, { stop });
    expect(words(html)).toContain("Stays until all 6 reach their marks");
    expect(words(html)).toMatch(/Slowest: Scourroot 0 \/36/);
    expect(words(html)).toContain("+0 since last visit");
    expect(words(html)).toContain("36 Scourroot covers the next");
    expect(html).toContain('role="meter"');
    // Lonelily field on Plot 2: one product, "Stays until 22 Lonelily".
    const plot2 = cardTarget({ plotId: 2, farm: "lonelily", catalog, model, view });
    const lonely = card(2, { stop: plot2 });
    expect(words(lonely)).toMatch(/Stays until 22 Lonelily/);
    expect(words(lonely)).not.toContain("since last visit");
    // The fallback leads with the item furthest from its mark.
    const fb = stopFromWaitFor(1, "commons", [
      { item: "a", have: 90, target: 100 },
      { item: "b", have: 1, target: 10 },
    ]);
    expect(fb.binding?.item).toBe("b");
    expect(fb.held.map((h) => h.item)).toEqual(["b", "a"]);
  });

  it("a Zombud farm counts harvests once: importers only take off the Dead Plants put back", () => {
    const z = setFarm(initialState(flow, defaultSettings(), { dead_plant: 250, cindershade: 10, fleshtrap: 4 }), 2, "zombud");
    const per = zombudYield(catalog, 2, "zombud");
    const imported = cardFor(z, 2, { zombudPerHarvest: per, stockMode: "import" });
    expect(imported).toContain('aria-label="One more: Zombuds harvested"');
    expect(imported).toContain("Import again counts the Zombuds themselves");
    expect(cardFor(z, 2, { zombudPerHarvest: per, stockMode: "hand" })).toContain("Count them here only");
  });

  it("hand entry: an 'Also got here' fold for harvests no other field asks about; importers never see it", () => {
    const jelly = setFarm(state, 2, "jelly");
    const hand = cardFor(jelly, 2, { stockMode: "hand" });
    expect(hand).toContain("+ anything else you harvested here?");
    // Folded, below the button, so it never moves the button.
    expect(hand.indexOf("+ anything else you harvested here?")).toBeGreaterThan(hand.indexOf("Checked Plot 2: it stays"));
    expect(cardFor(jelly, 2, { stockMode: "import" })).not.toContain("anything else you harvested");
    expect(cardFor(jelly, 2)).not.toContain("anything else you harvested");
    // A switch tearing the Jelly farm down: its Jellybeans (and Fermento) can be counted here.
    expect(alsoGotItems(["magic_jellybean"], [])).toEqual(["magic_jellybean", "fermento"]);
    // What a chore or the Zombud counter already counts isn't asked twice.
    expect(alsoGotItems(["magic_jellybean"], ["magic_jellybean"])).toEqual(["fermento"]);
    const open = text(renderToString(<AlsoGot id="x" plotId={2} items={["magic_jellybean", "fermento"]} values={{ fermento: 2 }} onChange={noop} open onOpen={noop} name={(id) => itemName(data, id)} />));
    expect(open).toContain("Also got here");
    expect(open).toContain('aria-label="One more: Fermento also got"');
    expect(open).toContain("2 added to your stock when you press the button.");
  });

  it("a repair of inputs that rotted says the Dead Plants cleared go back", () => {
    const jelly = reportMissing(setFarm(initialState(flow, defaultSettings(), { ...state.inventory, duskbloom: 30 }), 2, "jelly"), catalog, 2, { duskbloom: 7 });
    const html = cardFor(jelly, 2, { missingCounts: { duskbloom: 7 } });
    expect(html).toContain("Re-place 7 Duskbloom");
    expect(words(html)).toContain("Re-placing them takes 7 off your stock, and the Dead Plants you clear go back");
  });

  it("a Devourer farm asks whether it was harvested, as a step", () => {
    const d = setFarm(initialState(flow, defaultSettings(), { dead_plant: 250, puffercloud: 4, zombud: 4 }), 2, "devourer");
    const html = cardFor(d, 2);
    expect(html).toContain("Was the Devourer harvested, or did one of the farm's plants decay?");
    expect(html).toContain('role="switch"');
  });

  it("a done plot: what stands there, the stop line, Undo in the footer", () => {
    const html = card(1, { outcome: null, plot: { farm: "commons", acted: true }, canUndo: true, visitPlots: [1, 2, 3], checked: [1] });
    expect(html).toContain("Done this visit");
    // No ✓ in the title (ux-review P2).
    expect(html).toMatch(/<p class="text-title text-fg">Plot 1 is on Commons farm<\/p>/);
    expect(html).toContain("Waiting on Plots 2 and 3");
    expect(html).toContain("Undo, I didn't do this");
    // Undo sits in the footer, below the picture, away from where the confirm button was.
    expect(html.indexOf("Undo, I didn't do this")).toBeGreaterThan(html.indexOf("data:image/png;base64"));
    // With every plot through, the page's banner says what to do next: the cards don't repeat it.
    const last = card(3, { outcome: null, plot: { farm: "commons", acted: true }, visitPlots: [1, 2, 3], checked: [1, 2, 3] });
    expect(last).toContain("Plot 3 is on Commons farm");
    expect(last).not.toContain("Waiting on");
    expect(last).not.toContain("I'm back");
  });

  it("a done plot with a last confirmation from an earlier visit offers Not what's there?", () => {
    const html = card(1, { outcome: null, plot: { farm: "commons" }, onTakeBack: noop });
    expect(html).toContain("Not what's there?");
    expect(card(1, { outcome: null, plot: { farm: "commons" } })).not.toContain("Not what's there?");
  });

  it("shows a skipped plot as skipped, with what it still needs, never as done", () => {
    const html = card(3, { outcome: null, plot: { farm: "hub", acted: true }, canUndo: true, skipped: "7 Dead Plant", visitPlots: [1, 2, 3], checked: [3] });
    expect(html).toContain("Skipped this visit · still needs 7 Dead Plant");
    expect(html).not.toContain("Done this visit");
    expect(html).not.toContain("is on");
    expect(html).toContain("Undo skip");
    expect(html).toContain("Waiting on Plots 1 and 2");
  });

  it("makes only the next plot's confirm the primary (go) button", () => {
    expect(isPrimary(card(1, { next: true }), "Built it: Plot 1")).toBe(true);
    expect(isPrimary(card(1, { next: false }), "Built it: Plot 1")).toBe(false);
    // The next plot is marked by a Next up pill and the select ring.
    expect(card(1, { next: true })).toContain("ring-select");
    expect(card(1, { next: false })).not.toContain("Next up");
  });

  it("tells you to press every plot's button", () => {
    const html = card(1, { visitPlots: [1, 2, 3] });
    expect(html).toContain("press all 3 to finish this visit");
    expect(html).toContain("Pressing takes the 8 Dead Plant off");
    // The hint is beside the button (an InfoHint) and describes it for screen readers.
    expect(html).toContain('aria-describedby="plot-1-confirm-hint"');
    expect(html).toContain("About Plot 1's button");
  });

  it("a plot short of supplies offers Add supplies and Skip for now, named per plot", () => {
    const o1 = outcomes.find((o) => o.plotId === 1)!;
    const html = card(1, { outcome: { ...o1, to: "supplies" } });
    expect(html).toContain("Add supplies");
    expect(html).toContain('aria-label="Add supplies for Plot 1"');
    expect(html).toContain('aria-label="Skip Plot 1 for now"');
    expect(html).toContain("Skip for now");
    expect(html).not.toContain("I have more now");
    expect(html.indexOf("Add supplies")).toBeLessThan(html.indexOf("data:image/png;base64"));
    // Secondary: only a confirm is ever the page's primary button.
    expect(isPrimary(html, "Add supplies for Plot 1")).toBe(false);
  });
});

describe("cardText", () => {
  const name = (id: string) => id;
  it("the lossy farms put the claim on the button; renamed labels name the plot", () => {
    expect(["commons", "devourer", "blast-cheese", "blast-cheese-cheese", "chorus", "soggybud"].every(isLossy)).toBe(true);
    expect(isLossy("jelly")).toBe(false);
    expect(claimText([{ item: "dead_plant", count: 8 }], name)).toBe("All 8 dead_plant there");
    expect(claimText([{ item: "a", count: 14 }, { item: "b", count: 7 }], name)).toBe("All 21 inputs there");
    expect(confirmText("stay", 2, "Jelly").text).toBe("Checked Plot 2");
    expect(confirmText("switch", 2, "Jelly").text).toBe("Built it");
    expect(confirmText("stay", 1, "Commons", { repair: true }).text).toBe("Re-placed them");
  });
});

describe("HowTo", () => {
  it("explains the three steps near the top, including pressing every plot's button", () => {
    const html = text(renderToString(<HowTo plotCount={3} loginOrder="Plot 1, then 2, then 3" />));
    expect(html).toContain("How to use this guide");
    expect(html).toContain("Press the button on all 3 cards");
    expect(html).toContain("Plot 1, then 2, then 3");
    expect(html).toContain("Got it");
    expect(html).not.toMatch(/\b(buy|bought|bazaar|shopping)\b/i);
    // The title's "?" carries the same steps (InfoHints render their content when opened).
    expect(text(renderToString(<HowToHint plotCount={2} loginOrder="Plot 1, then 2" />))).toContain('aria-label="How to use this guide"');
  });
});

describe("ForecastStrip", () => {
  const runs = runForecast(flow, toInput(state), guideEnv, [1]);
  const forecast = summarise(runs, state.inventory);
  const plan = buildPlan(runs);
  const strip = (props: Partial<Parameters<typeof ForecastStrip>[0]>) =>
    text(renderToString(<ForecastStrip forecast={forecast} plan={plan} progress={null} error={null} catalog={catalog} data={data} outcomes={outcomes} onOpenSettings={noop} {...props} />));

  it("summarises time to the Rose Dragon and supplies on one line", () => {
    const html = strip({});
    expect(html).toContain("to the Rose Dragon");
    expect(html).toContain("Plan");
    // Dead Plants and Fermento are farmed, never bought.
    expect(html).not.toMatch(/bazaar|\bbuy\b|bought/i);
  }, 60_000);

  it("shows clearly that the forecast is still calculating", () => {
    const starting = strip({ forecast: null, plan: null, progress: { done: 0, total: 12 } });
    expect(starting).toContain("Calculating the forecast");
    expect(starting).toContain("Starting the simulations");
    expect(starting).toContain('role="progressbar"');
    const partial = strip({ progress: { done: 3, total: 12 } });
    expect(partial).toContain("Simulated 3 of 12 runs");
    expect(partial).toContain("Still calculating");
    expect(strip({})).not.toContain("Still calculating");
  });

  it("streams, fails and stalls honestly", () => {
    expect(strip({ error: "boom" })).toContain("Forecast failed: boom");
    expect(strip({ forecast: { ...forecast, seconds: null, logins: null, completed: 0 } })).toContain("reached the Rose Dragon");
  });
});

describe("ImportDialog", () => {
  it("asks for a username and names where it looks, never shopping words", () => {
    // ModalDialog portals into <body> (nothing on the server), so the panel inside it is rendered directly.
    const html = text(renderToString(<ImportPanel open inventory={state.inventory} catalog={catalog} data={data} onApply={noop} onClose={noop} />));
    expect(html).toContain("Import from Hypixel");
    expect(html).toContain("Minecraft username");
    expect(html).toMatch(/sacks, ender chest, backpacks/);
    expect(html).toContain("sets them as your totals");
    expect(html).not.toMatch(/\b(buy|bought|bazaar|shopping)\b/i);
    expect(renderToString(<ImportDialog open={false} inventory={state.inventory} catalog={catalog} data={data} onApply={noop} onClose={noop} />)).toBe("");
  });

  it("opens as Import again for the same player after a first import", () => {
    const lastImport = { username: "Ke5o", profileId: "p1", profileName: "Apple", fetchedAt: Date.now() - 600_000, appliedAt: Date.now() - 600_000, items: {} };
    const html = text(renderToString(<ImportPanel open inventory={state.inventory} catalog={catalog} data={data} lastImport={lastImport} onApply={noop} onClose={noop} />));
    expect(html).toContain("Import again from Hypixel");
    expect(html).toContain('value="Ke5o"');
  });
});

describe("format", () => {
  it("formats durations and schedules", () => {
    expect(formatDuration(1392735)).toBe("16d 2h");
    expect(formatDuration(5400)).toBe("1h 30m");
    expect(formatDuration(0)).toBe("0m");
    expect(scheduleText(12, { kind: "everyN", n: 3, offset: 0 })).toBe("every 12 hours");
    expect(scheduleText(null, { kind: "windows", windows: [{ from: 18, to: 23 }] })).toBe("1 daily window");
    expect(timeAgo(1_000, 20_000)).toBe("just now");
    expect(timeAgo(0, 4 * 60_000)).toBe("4 min ago");
    expect(timeAgo(0, 3 * 3_600_000)).toBe("3 h ago");
    expect(timeAgo(0, 2 * 86_400_000)).toBe("2 days ago");
  });
});
