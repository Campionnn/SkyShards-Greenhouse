// Tests for the network commands (network.ts): prices and stats import. The answers are real
// responses trimmed down (fixtures/; the player's name, uuid and profile ids replaced by fake ones).
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { DEFAULT_BAZAAR_PRICING, DEFAULT_PLAYER_STATS, parseBazaar, unitPrices } from "../../simulator";
import { normalizeResponse, statsPatchFromImport, type GreenhouseStatsResponse } from "../../services/playerImport";
import { data, parseArgs, sig } from "../core";
import { COMMANDS } from ".";
import { COMMON_OPTIONS } from "../main";
import { snapshotFromFile } from "../prices";
import { scenarioFromArgs } from "../scenario";
import { cli, testCtx } from "../testCtx";

const fixture = (name: string): unknown => JSON.parse(readFileSync(new URL(`./fixtures/${name}`, import.meta.url), "utf8"));
const BAZAAR = fixture("bazaar.json");
const STATS = fixture("greenhouse-stats.json") as GreenhouseStatsResponse;
const BAZAAR_URL = "https://api.hypixel.net/v2/skyblock/bazaar";
const STATS_URL = "https://api.skyshards.com/skyshards/greenhouse-stats/ExamplePlayer";

describe("prices", () => {
  it("prints unitPrices for each item and saves a snapshot that --prices reads back", async () => {
    const ctx = testCtx({ fetch: { [BAZAAR_URL]: BAZAAR } });
    const res = await cli("prices --items chorus_fruit,wheat,dead_plant --sell instant --save p.json", ctx);
    expect(res.code).toBe(0);
    const out = res.json as { items: Record<string, { sell: number; sellFrom: string; buy?: number; from?: string }>; snapshotTime: string };
    const snap = parseBazaar(BAZAAR);
    const pricing = { ...DEFAULT_BAZAAR_PRICING, sell: "instant" as const };
    for (const id of ["chorus_fruit", "wheat", "dead_plant"]) {
      const u = unitPrices(data, id, snap.quotes, pricing);
      expect(out.items[id].sell).toBe(sig(u.sell, 4));
      expect(out.items[id].sellFrom).toBe(u.sellFrom);
    }
    expect(out.items.wheat.from).toMatch(/Enchanted Hay Bale/);
    expect(out.snapshotTime).toBe(new Date(snap.lastUpdated).toISOString());
    // Round trip: the saved file is the same snapshot.
    expect(snapshotFromFile(ctx, "p.json")).toEqual(snap);
    expect(ctx.fetched).toEqual([BAZAAR_URL]);
  });

  it("refuses items the Bazaar does not sell, and says when it is down", async () => {
    expect((await cli("prices --items fire", testCtx())).code).toBe(2);
    expect((await cli("prices --items chorus_friut", testCtx())).code).toBe(2);
    const down = await cli("prices", testCtx());
    expect(down.code).toBe(1);
    expect((down.json as { error: string }).error).toMatch(/Bazaar/);
  });
});

describe("stats import", () => {
  const withItems = { ...STATS, items: { godseed: 6, dead_plant: 210, shellfruit: 12 }, itemSources: { godseed: { sacks: 6 } } };

  it("gives the site's defaults with statsPatchFromImport on top, as the page sets them", async () => {
    const ctx = testCtx({ fetch: { [STATS_URL]: STATS } });
    const res = await cli("stats import ExamplePlayer", ctx);
    expect(res.code).toBe(0);
    const out = res.json as { playerStats: Record<string, unknown>; profile: { name: string }; otherProfiles: string[]; manualSources: { id: string; current: unknown }[]; items: unknown; notImported: string };
    expect(out.playerStats).toEqual({ ...DEFAULT_PLAYER_STATS, ...statsPatchFromImport(normalizeResponse(STATS)) });
    expect(out.profile.name).toBe("Watermelon");
    expect(out.otherProfiles).toHaveLength(2);
    expect(out.manualSources.find((s) => s.id === "gardenFortuneUpgrade")?.current).toBe(10);
    expect(out.items).toBeNull();
    expect(out.notImported).toMatch(/maximum/);
  });

  it("--manual changes the stats like the page's manual sources", async () => {
    const ctx = testCtx({ fetch: { [STATS_URL]: STATS } });
    const out = (await cli(["stats", "import", "ExamplePlayer", "--manual", "gardenFortuneUpgrade=0", "--manual", "harvestHarbinger=off"], ctx)).json as { playerStats: { farmingFortune: number } };
    expect(out.playerStats.farmingFortune).toBe(statsPatchFromImport(normalizeResponse(STATS), undefined, { gardenFortuneUpgrade: 0, harvestHarbinger: "off" }).farmingFortune);
    expect(out.playerStats.farmingFortune).toBe((STATS.stats.farmingFortune as number) - 40 - 50);
    expect((await cli(["stats", "import", "ExamplePlayer", "--manual", "gardenFortuneUpgrade=11"], testCtx({ fetch: { [STATS_URL]: STATS } }))).code).toBe(2);
    expect((await cli(["stats", "import", "ExamplePlayer", "--manual", "nope=1"], testCtx({ fetch: { [STATS_URL]: STATS } }))).code).toBe(2);
  });

  it("picks a profile by name, and lists them when the name does not match", async () => {
    const other = STATS.profiles[1];
    const ctx = testCtx({ fetch: { [STATS_URL]: STATS, [`${STATS_URL}?profile=${other.profileId}`]: { ...STATS, profileId: other.profileId } } });
    const out = (await cli(["stats", "import", "ExamplePlayer", "--profile", other.cuteName.toLowerCase()], ctx)).json as { profile: { id: string } };
    expect(out.profile.id).toBe(other.profileId);
    const bad = await cli(["stats", "import", "ExamplePlayer", "--profile", "Kiwi"], testCtx({ fetch: { [STATS_URL]: STATS } }));
    expect(bad.code).toBe(1);
    expect((bad.json as { hint: string }).hint).toContain("Watermelon");
  });

  it("the saved file works as --stats and --stock owned", async () => {
    const ctx = testCtx({ fetch: { [STATS_URL]: withItems } });
    await cli("stats import ExamplePlayer --save me.json", ctx);
    const args = parseArgs(["--stats", "me.json", "--stock", "owned"], [...COMMANDS.groups.scenario, ...COMMON_OPTIONS]);
    const layout = JSON.stringify({ kind: "skyshards-greenhouse-flows", version: 1, plots: [{ id: 1, flow: { steps: [{ id: "a", layout: { code: "PYw7CsAwDEMvpMVDP2t8E9lxOgQ6dM7hW0wxDy0PSbJBTgghHTsOPEsm7mX8CTZPqO7OD_fBZgkvYzpaLxfV09qO-tMIHZp5AQ" }, exits: [] }], loop: false, startIndex: 0 } }] });
    ctx.files.set("/work/l.json", layout);
    const sc = scenarioFromArgs(ctx, args, "l.json").scenario;
    expect(sc.settings.playerStats).toEqual({ ...DEFAULT_PLAYER_STATS, ...statsPatchFromImport(normalizeResponse(withItems)) });
    expect(sc.startingInventory).toEqual(withItems.items);
  });

  it("errors: a bad name, an unknown player, the API down", async () => {
    expect((await cli("stats import bad-name!", testCtx())).code).toBe(2);
    const notFound = new Response(JSON.stringify({ detail: "Player 'Nobody' not found" }), { status: 404 });
    const res = await cli("stats import Nobody", testCtx({ fetch: { "https://api.skyshards.com/skyshards/greenhouse-stats/Nobody": notFound } }));
    expect(res.code).toBe(1);
    expect((res.json as { error: string }).error).toBe('Player "Nobody" not found.');
    const down = await cli("stats import ExamplePlayer", testCtx());
    expect(down.code).toBe(1);
    expect((down.json as { error: string }).error).toMatch(/Could not reach/);
  });
});
