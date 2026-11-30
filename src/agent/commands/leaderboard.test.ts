// Tests for the leaderboard commands (leaderboard.ts): check, test, list and get. Network answers
// are real API responses trimmed to a few entries (fixtures/), and every number is pinned to the
// leaderboard's own helpers (rankEntries, localKindSummary over runOnce / runIronman, boardNumbers).
import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import type { FlowDetail } from "../../leaderboard/api";
import { DEFAULT_CYCLES, parseSubmission, submissionFile, type Submission } from "../../leaderboard/rules";
import { runIronman, runOnce, WALL_MS_BACKSTOP } from "../../leaderboard/verify";
import { boardNumbers, localKindSummary, profitByEvery, rankEntries, splitRanked, type ViewSettings } from "../../leaderboard/view";
import { normalizeDetail, normalizeListEntries } from "../../services/flowsService";
import { createEngine, DEFAULT_BAZAAR_PRICING, parseBazaar, staticFlow } from "../../simulator";
import { readViewerStats, yieldOf } from "../../hooks/useFlowViewer";
import { encodeDesign } from "../../utilities/designEncoding";
import { data, sig } from "../core";
import { cli, testCtx } from "../testCtx";
import { flowIdOf, viewerStatsFrom, yieldStatsOf } from "./leaderboard";

// These tests run real simulations: a few hundred milliseconds each alone, more on a busy machine.
vi.setConfig({ testTimeout: 30_000 });

const fixture = (name: string): unknown => JSON.parse(readFileSync(new URL(`./fixtures/${name}`, import.meta.url), "utf8"));
const LIST_IM = fixture("flows-list-ironman.json") as { engineVersion: string; entries: unknown[] };
const LIST_NORMAL = fixture("flows-list-normal.json") as { engineVersion: string; entries: unknown[] };
const DETAIL = fixture("flow-detail.json") as FlowDetail;
const BAZAAR = fixture("bazaar.json");
const API = "https://api.skyshards.com";
const BAZAAR_URL = "https://api.hypixel.net/v2/skyblock/bazaar";

// A tiny one-plot flow without placed items: no starting items, so no builder (fast).
const GLOOM = encodeDesign(
  [
    { cropId: "pumpkin", position: [1, 1] },
    { cropId: "melon", position: [0, 1] },
    { cropId: "melon", position: [2, 1] },
  ],
  [
    { cropId: "gloomgourd", position: [0, 0] },
    { cropId: "gloomgourd", position: [0, 2] },
    { cropId: "gloomgourd", position: [1, 0] },
    { cropId: "gloomgourd", position: [1, 2] },
  ]
);
const tinyFile = (script?: string) => JSON.stringify({ kind: "skyshards-greenhouse-flows", version: 2, plots: [{ id: 1, flow: staticFlow(GLOOM), ...(script ? { script: { source: script } } : {}) }], startingInventory: { wheat: 5 }, settings: { seed: 7, activity: { kind: "everyN", n: 3, offset: 0 } } });

describe("leaderboard check", () => {
  it("accepts a clean flow and says what the server ignores", async () => {
    const res = await cli("leaderboard check f.json", testCtx({ files: { "f.json": tinyFile() } }));
    const out = res.json as { ok: boolean; ignoredFromThisFile: string[]; summary: { targets: string[] }; size: { kilobytes: number } };
    expect(res.code).toBe(0);
    expect(out.ok).toBe(true);
    expect(out.summary.targets).toEqual(["gloomgourd"]);
    expect(out.ignoredFromThisFile.join(" ")).toMatch(/starting inventory/);
    expect(out.ignoredFromThisFile.join(" ")).toMatch(/seed/);
    const { submission } = parseSubmission(JSON.parse(tinyFile()));
    expect(out.size.kilobytes).toBeCloseTo(JSON.stringify(submissionFile(submission!)).length / 1024, 1);
  });

  it("refuses the debug tools, and test refuses the file before simulating", async () => {
    const files = { "f.json": tinyFile('function onTick() { if (false) forceEffects("gloomgourd", ["harvest_boost"]) }') };
    const out = (await cli("leaderboard check f.json", testCtx({ files }))).json as { ok: boolean; errors: string[] };
    expect(out.ok).toBe(false);
    expect(out.errors[0]).toMatch(/forceEffects\(\) is a debugging tool/);
    const t = await cli("leaderboard test f.json --boards ironman", testCtx({ files }));
    expect(t.code).toBe(1);
    expect((t.json as { error: string }).error).toMatch(/reject/);
  });

  it("names a file that is not a submission", async () => {
    const out = (await cli("leaderboard check f.json", testCtx({ files: { "f.json": JSON.stringify({ plots: [] }) } }))).json as { ok: boolean; errors: string[] };
    expect(out.ok).toBe(false);
    expect(out.errors[0]).toMatch(/No plots/);
  });
});

describe("leaderboard test", () => {
  const engine = createEngine();
  const submission = (): Submission => parseSubmission(JSON.parse(tinyFile())).submission!;

  it("builds each number the way the server builds a cell (localKindSummary over runIronman / runOnce)", async () => {
    const res = await cli("leaderboard test f.json --seeds 1 --seed 4 --prices p.json", testCtx({ files: { "f.json": tinyFile(), "p.json": JSON.stringify(BAZAAR) } }));
    expect(res.code).toBe(0);
    const out = res.json as { results: { every: number; fromNothing: { perDay: number; wouldPass: boolean }; withStartingItems: { perDay: number }; normal: { perDay: number } }[]; setup: { simulatedCyclesPerRun: number } };
    const s = submission();
    const im = runIronman(engine, s, "max", 1, 4, DEFAULT_CYCLES, { wallMs: WALL_MS_BACKSTOP, check: true });
    const nm = runOnce(engine, s, "normal", "max", 1, 4, DEFAULT_CYCLES, { wallMs: WALL_MS_BACKSTOP });
    const quotes = parseBazaar(BAZAAR).quotes;
    const fromNothing = localKindSummary(data, [im], "ironman", quotes, DEFAULT_BAZAAR_PRICING);
    const kit = localKindSummary(data, [im], "ironman_kit", quotes, DEFAULT_BAZAAR_PRICING);
    const normal = localKindSummary(data, [nm], "normal", quotes, DEFAULT_BAZAAR_PRICING);
    const row = out.results[0];
    expect(row.every).toBe(1);
    expect(row.fromNothing.perDay).toBe(sig(fromNothing.value!, 4));
    expect(row.withStartingItems.perDay).toBe(sig(kit.value!, 4));
    expect(row.normal.perDay).toBe(sig(normal.value!, 4));
    expect(row.fromNothing.wouldPass).toBe(true);
    expect(out.setup.simulatedCyclesPerRun).toBe(2500);
  });

  it("checks its options", async () => {
    const ctx = () => testCtx({ files: { "f.json": tinyFile() } });
    expect((await cli("leaderboard test f.json --every 5", ctx())).code).toBe(2);
    expect((await cli("leaderboard test f.json --cycles 100", ctx())).code).toBe(2);
    expect((await cli("leaderboard test f.json --boards ironman --tax 2", ctx())).code).toBe(2);
    expect((await cli("leaderboard test f.json --stat cropGrowth=5", ctx())).code).toBe(2);
    expect((await cli("leaderboard test missing.json", ctx())).code).toBe(1);
  });
});

describe("leaderboard test: listing and --rank", () => {
  it("says how each number is listed, and --rank counts the live flows above it as rankEntries ranks them", async () => {
    const url = `${API}/flows?board=ironman&tier=max&every=1`;
    const kitUrl = `${url}&kit=1`;
    const ctx = testCtx({ files: { "f.json": tinyFile() }, fetch: { [url]: LIST_IM, [kitUrl]: LIST_IM } });
    const res = await cli("leaderboard test f.json --seeds 1 --boards ironman --rank", ctx);
    expect(res.code, res.stdout).toBe(0);
    const row = (res.json as { results: Record<string, { perDay: number; listing: string; rankNow: { wouldBe: string } }>[] }).results[0];
    // A plain gloomgourd plot needs no starting items: ranked on both ironman views.
    expect(row.fromNothing.listing).toBe("ranked");
    expect(row.withStartingItems.listing).toBe("ranked");
    expect(ctx.fetched.sort()).toEqual([url, kitUrl].sort());
    for (const [key, kit] of [["fromNothing", false], ["withStartingItems", true]] as const) {
      const settings: ViewSettings = { board: "ironman", kit, hideStalling: true, quotes: {}, pricing: DEFAULT_BAZAAR_PRICING, viewerStats: null, useMyStats: false, now: 0, metric: { by: "coins", crop: "wheat" } };
      const ranked = splitRanked(rankEntries(data, normalizeListEntries(LIST_IM.entries), settings, 1)).ranked;
      const above = ranked.filter((r) => r.value !== null && r.value > row[key].perDay).length;
      expect(row[key].rankNow.wouldBe, key).toBe(`${above + 1} of ${ranked.length + 1}`);
    }
    // Without --rank the test stays offline.
    const offline = testCtx({ files: { "f.json": tinyFile() } });
    const plain = (await cli("leaderboard test f.json --seeds 1 --boards ironman", offline)).json as { results: Record<string, { rankNow?: unknown }>[] };
    expect(offline.fetched).toEqual([]);
    expect(plain.results[0].fromNothing.rankNow).toBeUndefined();
  });
});
const listCtx = (body: unknown, url: string, extra: Record<string, unknown> = {}) => testCtx({ fetch: { [url]: body, ...extra } });

describe("leaderboard list", () => {
  const settings = (over: Partial<ViewSettings> = {}): ViewSettings => ({ board: "ironman", kit: false, hideStalling: true, quotes: {}, pricing: DEFAULT_BAZAAR_PRICING, viewerStats: null, useMyStats: true, now: Date.UTC(2026, 10, 21, 12, 0, 0), ...over });

  it("ranks and prices exactly as rankEntries does on the same entries", async () => {
    const ctx = listCtx(LIST_IM, `${API}/flows?board=ironman&tier=max&every=1`);
    const res = await cli("leaderboard list --top 100", ctx);
    expect(res.code).toBe(0);
    expect(ctx.fetched).toEqual([`${API}/flows?board=ironman&tier=max&every=1`]);
    const out = res.json as { rows: { rank: number; id: string; perDay: number; link?: string }[]; setApart?: { id: string }[]; liveFlows: number; engineVersion: string };
    const want = splitRanked(rankEntries(data, normalizeListEntries(LIST_IM.entries), settings(), 1));
    expect(out.rows.map((r) => [r.rank, r.id, r.perDay])).toEqual(want.ranked.map((r) => [r.rank, r.entry.id, sig(r.value!, 4)]));
    expect((out.setApart ?? []).map((r) => r.id)).toEqual([...want.cantMake, ...want.none].map((r) => r.entry.id));
    expect(out.liveFlows).toBe(LIST_IM.entries.length);
    expect(out.engineVersion).toBe(LIST_IM.engineVersion);
    expect(out.rows[0].link).toBe(`https://greenhouse.skyshards.com/flows/${out.rows[0].id}`);
    // Every row has its link: a row without one read as a different kind of row.
    expect(out.rows.every((r) => r.link === `https://greenhouse.skyshards.com/flows/${r.id}`)).toBe(true);
  });

  it("prices the normal board at the given Bazaar prices", async () => {
    const ctx2 = testCtx({ fetch: { [`${API}/flows?board=normal&tier=max&every=1`]: LIST_NORMAL }, files: { "p.json": JSON.stringify(BAZAAR) } });
    const res = (await cli("leaderboard list --board normal --prices p.json --top 100", ctx2)).json as { rows: { id: string; perDay: number }[] };
    const want = splitRanked(rankEntries(data, normalizeListEntries(LIST_NORMAL.entries), settings({ board: "normal", quotes: parseBazaar(BAZAAR).quotes }), 1)).ranked;
    expect(res.rows.map((r) => [r.id, r.perDay])).toEqual(want.map((r) => [r.entry.id, sig(r.value!, 4)]));
  });

  it("scales to a player's stats like the page's Your stats (and snaps to the nearest tier)", async () => {
    const stats = { playerStats: { farmingFortune: 1200, overbloom: 40, cropGrowth: 100, growthUpgradeTier: 5, floraShard: 3, speedAttribute: 0 } };
    const ctx = testCtx({ fetch: { [`${API}/flows?board=ironman&tier=mid&every=1`]: LIST_IM }, files: { "me.json": JSON.stringify(stats) } });
    const res = (await cli("leaderboard list --stats me.json --top 100", ctx)).json as { tier: string; rows: { id: string; perDay: number }[]; yourStats: { note: string } };
    expect(res.tier).toBe("mid");
    expect(res.yourStats.note).toMatch(/estimate/);
    const want = splitRanked(rankEntries(data, normalizeListEntries(LIST_IM.entries), settings({ viewerStats: yieldOf(readViewerStats(stats.playerStats)) }), 1)).ranked;
    expect(res.rows.map((r) => [r.id, r.perDay])).toEqual(want.map((r) => [r.entry.id, sig(r.value!, 4)]));
  });

  it("the viewer stats helpers equal the page's hook", () => {
    for (const raw of [{}, { farmingFortune: 900, armorSet: "fermento", cropFortune: { wheat: 30, nope: 4 }, tools: [{ name: " Hoe ", fortune: { wheat: 50 }, farmingFortune: 20 }], farmingWisdom: 30 }, { armorSet: "bogus", overbloom: "x" }]) {
      expect(yieldStatsOf(viewerStatsFrom(raw))).toEqual(yieldOf(readViewerStats(raw)));
    }
  });

  it("filters by target and search, and fails cleanly when the API is down", async () => {
    const ctx = listCtx(LIST_IM, `${API}/flows?board=ironman&tier=max&every=1`);
    const target = (await cli("leaderboard list --target timestalk", ctx)).json as { rows: { id: string }[]; matching: number };
    const entries = normalizeListEntries(LIST_IM.entries).filter((e) => e.summary?.targets.includes("timestalk"));
    expect(target.matching).toBe(entries.length);
    const down = await cli("leaderboard list", testCtx());
    expect(down.code).toBe(1);
    expect((down.json as { error: string }).error).toMatch(/Could not reach/);
    expect((await cli("leaderboard list --board normal --kit", testCtx())).code).toBe(2);
  });
});

describe("leaderboard get", () => {
  const id = DETAIL.id;
  const url = `${API}/flows/${id}?seeds=0`;

  it("prints the three numbers and the curve from boardNumbers / profitByEvery, and saves the flows file", async () => {
    const ctx = testCtx({ fetch: { [url]: DETAIL, [BAZAAR_URL]: BAZAAR } });
    const res = await cli(["leaderboard", "get", `https://greenhouse.skyshards.com/flows/${id}`, "--save", "flow.json"], ctx);
    expect(res.code).toBe(0);
    expect(ctx.fetched).toEqual([url, BAZAAR_URL]);
    const out = res.json as { numbers: Record<string, { perDay: number }>; byEvery: { perDayAtEvery: Record<string, number | null> } };
    const d = normalizeDetail(DETAIL);
    const s = { quotes: parseBazaar(BAZAAR).quotes, pricing: DEFAULT_BAZAAR_PRICING, viewerStats: null, useMyStats: false };
    const nums = boardNumbers(data, d.cells, "max", 1, s);
    expect(out.numbers.fromNothing.perDay).toBe(sig(nums[0].value!, 4));
    expect(out.numbers.withStartingItems.perDay).toBe(sig(nums[1].value!, 4));
    expect(out.numbers.normal.perDay).toBe(sig(nums[2].value!, 4));
    const curve = profitByEvery(data, d.cells, "ironman", "max", s);
    expect(out.byEvery.perDayAtEvery["4"]).toBe(curve[3].profitPerDay === null ? null : sig(curve[3].profitPerDay, 4));
    // The saved file goes through the other commands.
    const saved = ctx.files.get("/work/flow.json") as string;
    expect(parseSubmission(JSON.parse(saved)).errors).toEqual([]);
    const checked = (await cli("leaderboard check flow.json", ctx)).json as { ok: boolean };
    expect(checked.ok).toBe(true);
  });

  it("reads ids from links, and reports an unknown id", async () => {
    expect(flowIdOf("https://api.skyshards.com/share/flow/ukKizN144aAG?board=normal")).toBe("ukKizN144aAG");
    expect(flowIdOf("https://greenhouse.skyshards.com/simulator?flow=ukKizN144aAG")).toBe("ukKizN144aAG");
    expect(flowIdOf(" ukKizN144aAG ")).toBe("ukKizN144aAG");
    expect((await cli("leaderboard get not/a/flow!", testCtx())).code).toBe(2);
    const missing = new Response(JSON.stringify({ detail: "Flow not found" }), { status: 404 });
    const res = await cli("leaderboard get zzzzzzzzzzzz", testCtx({ fetch: { [`${API}/flows/zzzzzzzzzzzz?seeds=0`]: missing } }));
    expect(res.code).toBe(1);
    expect((res.json as { error: string }).error).toMatch(/No flow with id zzzzzzzzzzzz/);
  });

  it("leaves the normal number out when the Bazaar can't be reached", async () => {
    const out = (await cli(["leaderboard", "get", id], testCtx({ fetch: { [url]: DETAIL } }))).json as { numbers: Record<string, unknown>; priceNote: string };
    expect(out.numbers.normal).toBeUndefined();
    expect(out.priceNote).toMatch(/Bazaar/);
  });
});
