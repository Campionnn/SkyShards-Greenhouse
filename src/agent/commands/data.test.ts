// Tests for the layout catalog (catalog.ts) and the data commands that print it (commands/data.ts).
import { describe, expect, it } from "vitest";
import { CATALOG_FLOWS, CATALOG_IDS, CATALOG_LAYOUTS, catalogProducer, producerFlowsFile } from "../catalog";
import { data } from "../core";
import { decodeLayout, layoutIssues } from "../layout";
import { scenarioFromArgs } from "../scenario";
import { cli, testCtx } from "../testCtx";

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- test reads of printed JSON
type J = any;
const json = (r: { json: unknown }) => r.json as Record<string, J>;

describe("catalog", () => {
  it("every layout decodes, is valid, and targets only the mutation it is listed under", () => {
    for (const [id, code] of Object.entries(CATALOG_LAYOUTS)) {
      expect(data.mutations[id], id).toBeTruthy();
      const l = decodeLayout(code);
      expect(layoutIssues(l), id).toEqual([]);
      expect(Object.keys(l.targets), id).toEqual([id]);
      const p = catalogProducer(id);
      expect(p?.kind === "layout" && p.spots, id).toBe(l.targets[id].length);
    }
  });

  it("both flows pass the checks a flows file gets, and target their mutation", () => {
    for (const id of Object.keys(CATALOG_FLOWS)) {
      const p = catalogProducer(id)!;
      const ctx = testCtx({ files: { "p.flows.json": JSON.stringify(producerFlowsFile(p)) } });
      const setup = scenarioFromArgs(ctx, { _: ["p.flows.json"], flags: { plots: "3", stock: ["plenty"] } }, "p.flows.json");
      expect(setup.issues.filter((i) => i.level === "error"), id).toEqual([]);
      expect(setup.scenario.plots).toHaveLength(3);
      const codes = setup.scenario.plots[0].flow.steps.map((s) => (s.layout as { code: string }).code);
      expect(codes.some((c) => Object.keys(decodeLayout(c).targets).includes("blastberry")), id).toBe(true);
    }
    expect(catalogProducer("shellfruit")!.kind).toBe("flow");
  });

  it("has a producer for every mutation but Jerryflower", () => {
    expect(data.mutationIds.filter((id) => !CATALOG_IDS.includes(id))).toEqual(["jerryflower"]);
    expect(catalogProducer("jerryflower")).toBeNull();
  });
});

describe("data show and data layouts", () => {
  it("data show gives the catalog layout, or the flow sentence", async () => {
    const out = json(await cli(["data", "show", "snoozling", "blastberry", "jerryflower", "wheat"]));
    expect(out[0].catalogLayout).toEqual({ code: CATALOG_LAYOUTS.snoozling, targets: 4, designer: `https://greenhouse.skyshards.com/designer?layout=${CATALOG_LAYOUTS.snoozling}` });
    expect(out[1].catalogLayout.flow).toBe(true);
    expect(out[1].catalogLayout.getIt).toMatch(/data layouts --save blastberry=FILE/);
    expect(out[2].catalogLayout).toMatch(/never spawns/);
    expect(out[3].catalogLayout).toBeUndefined();
  });

  it("data layouts lists one line per producer", async () => {
    const out = json(await cli(["data", "layouts"]));
    expect(out.count).toBe(CATALOG_IDS.length);
    expect(out.producers.all_in_aloe).toBe(`15 spots | 53 magic_jellybean, 5 plantboy_advance | ${CATALOG_LAYOUTS.all_in_aloe}`);
    expect(out.producers.choconut).toMatch(/base crops only/);
    expect(out.producers.shellfruit).toMatch(/^flow/);
  });

  it("--save writes a flows file the tool can run", async () => {
    const ctx = testCtx();
    const r = await cli(["data", "layouts", "--save", "shellfruit=s.json", "--save", "lonelily=l.json"], ctx);
    expect(r.code).toBe(0);
    const s = JSON.parse(ctx.files.get("/work/s.json") as string);
    expect(s.plots).toHaveLength(1);
    expect(s.plots[0].script.source).toMatch(/onSession/);
    const l = JSON.parse(ctx.files.get("/work/l.json") as string);
    expect(l.plots[0].flow.steps[0].layout.code).toBe(CATALOG_LAYOUTS.lonelily);
    const check = await cli(["check", "s.json", "--plots", "3"], ctx);
    expect(json(check).ok).toBe(true);
    const bad = await cli(["data", "layouts", "--save", "jerryflower=j.json"]);
    expect(bad.code).toBe(2);
  });
});
