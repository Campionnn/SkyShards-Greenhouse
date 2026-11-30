/**
 * The layout catalog: one producer per mutation, the layout (or flow) that grows that mutation on
 * a dedicated plot. It is the "Max layout per mutation" table of the player skill's design catalog
 * (references/designs.md, 2026-10-26 designs, re-measured 2026-11-21), embedded here because the
 * bundled CLI cannot read the skill's files.
 *
 * Two mutations are grown by a flow instead of a plain layout:
 * - Blastberry: a harvested Blastberry blows up its own ring of inputs, so the plain spawner layout
 *   re-places inputs after every harvest. The producer is the two-step batch harvest of the skill's
 *   flows.md ("Worked example: a Blastberry batch harvest").
 * - Shellfruit: the three-step Shellfruit loop with its plot script (assets/shellfruit-loop.flows.json).
 * Jerryflower has none: it never spawns by an ordinary roll.
 *
 * Every entry is one plot; `upkeep` and `data layouts --save` put it on as many plots as needed.
 */
import { FLOWS_FILE_KIND } from "../components/simulator/scenarioEdit";
import { staticFlow } from "../simulator";
import { data, SITE_URL } from "./core";
import { decodeLayout } from "./layout";

/** mutation id -> the share code of its catalog layout (designs.md, "Max layout per mutation"). */
export const CATALOG_LAYOUTS: Readonly<Record<string, string>> = {
  ashwreath: "s9BJrcmoSXRMcgQiIJUIgmDkCAdAHkQQSQyHOixiMFEA",
  choconut: "M63JrHFMdAQCKJEIosEEQgxMJ0JRoiOSehiVCIdIIDERIQgA",
  dustgrain: "M6jJqnEEgkQgdEwEAkcID0YlwqSQhKGcRLgkqhawYCJcO4QGAA",
  gloomgourd: "M9YxqcmucQSCRMckIJkEoRwTwSRQEEKA6CSIEoiEoyNMTyJMayKyVBKGLAA",
  lonelily: "q8mpcaQDAAA",
  scourroot: "M9Qx0kmsya1xTHJMdIQAEJ2UCEJAGiKUBBNPhlBgyUSIeBJCOhGqCm4KFCVBJAE",
  shadevine: "M9Mxr8mrcUwCwkRHKAKyQQjCdoTxE8EQLgBWm4RFMUgIKAFBCJAIAA",
  veilshroom: "s9RJ1Emuya9xTHJ0TAQRIApMJybBuXAqCUaBaRTVqNKOCGmwYGIykAYA",
  witherbloom: "S6spqElMdIRBRxgbSEMAiE4EA4icoyOCBmOYHJIGuHkIkwE",
  chocoberry: "y9TJrims0UOApKTERDDSS3RMdEwCYiALAoBiSQgxiLrEJLC6RGQxsN4kmBhUayIA",
  cindershade: "y9ApqCmq0UtMSkoC4sREvSTHRDBM0gPyIKJAMRCEigFFgVAvESEG1pkEFksEiwFNSUyCKNSDAwA",
  coalroot: "y9DJrSmu0YODpKTEJDDWS3JMBMMkvcTERKAIkASKgSBIDMQFCyehCsIVJqKKJSUBAA",
  creambloom: "y6wpqdGDg0QY0Et0hEIqiQEA",
  duskbloom: "PYu7FYBQCEMX4rADo-RTWdjZveENFgJp7iUs1VX3eQ4oMEFjPBu26BCLzRCOJtYh3OtFCIy28hXT-srLAGYN9j8v",
  thornshade: "S9HJrymrSUxMAsNEvURHKNRLSgKLJSUhiRFWlwRXB8Z6CAAA",
  cheesebite: "S9cpqamo0QODpKQkEAaCREcgyzERBBMT9YA4KTEpCSwGgolgdSCxRLhYElwdTCwRrg5krp4eAA",
  chloronite: "K9Ypq6ms0YODpKREMEzSS3RMdEwC4kS9RBjQS4KKAWWh6lDEcKtLTNIDAA",
  do_not_eat_shroom: "PYu5DQAwCAMXitiBUew-Sh8xfDAi8BWHb68TNwxgDgmj06EtlhQcxp-DcqjOr0SdZuUS7U49",
  fleshtrap: "K9LJqTE0qNFDgMTEpEQw1kt0THIEY72kRCgEikEhQTGYXrh5AA",
  magic_jellybean: "M9MprTE0rNGDg8TEpEQw1kt0hEK9xKQkoAiQQBYjQl0SXB0Q6AEA",
  noctilume: "K9XJqTE0qkkCg8REIOGol-ioByKT9PQS9fSAJFAcKANBMNmkJIgUEIE0gvQmJqHIJkIQSBvEcAA",
  snoozling: "RYzBDYBQCEMXIk2MEzgKtFw8eVBPf3jhx2iTkgYePe2y3W47xrIO_Eoy1QO5Ad4Gax99qwyoTMjDQ-7xcZqcJqf3g6im9GTyAQ",
  soggybud: "RYtRCgAgCEMvFEHQBXaUzc-u0OGbCKaMPcfcg-PctS8ZIKwJoJgR6AnKgZc_ck_ZS0J9E7KpjpKaHg",
  chorus_fruit: "q9QxNNQpqjE0rUlKSkwCYj09vSTHRBDUS9ZLTEwEikLEwKIgFkgwCSQLEksCiyVCgB4cJENwsh4qAAA",
  plantboy_advance: "MzTWMUyqMTSr0UvU00tKStKDAEc9EAvCA7McYfJJcHmYaiR5uB6weBKCDQEA",
  puffercloud: "q9IxNK4xNK_R09NLhAC9JD09x0QQ1AMLJoEIPSihB5ZwRKhOBKlLdATrAapAqAQrcoRwE8FYDwA",
  startlevine: "K9epqDG0rNGDg6SkxCQw1ktyTHQEY72kxESgCJAAikEhfjGYZiAJNhAsCAA",
  stoplight_petal: "MzTSMTSuMUys0dNLBCMoAaUck4AYSCeBhSAkEkgES0IoqDYMNUgAAA",
  thunderling: "MzTSMTSpMUyqSYIBvSRHKNRLhEMEQMgidIAFE_WgOkB8iA7HpCRHiCaIOgA",
  turtlellini: "y9QxNKkxTK7RA4LExKTERDCZ5JjoCGQBSSA7KUkPiBMTkcUw1CXC1SU5JoHFgHRiIlgdiAQBAA",
  zombud: "RYzBDcAwCAMXilAzgkc5qDpA3hk-FCUK4Ietw18brT-zv9PAgQBDIeRK5_vQXovESnazgvA4r_FnVZeyOws",
  all_in_aloe: "MzTUMTSrMUyt0UvSS0wEIiDW03ME0o5AFpgGSYD5EAkw3xEshKlQD6ZQTw-mUE8PzAcpBwA",
  devourer: "MzTXMUypMUyr0YODpKTEJDDWS3JMdARjvaTExCQwBIpBIUQMjNAFoQrhmmEGAgA",
  glasscorn: "q9QxtKwxTK9JSkyEoMRERz0oStTTS4KgpMQksCyQdNRLQpYFkiA9IFmgNFw2Ca4XJJEEUQIA",
  godseed: "M9Ux0zHXSdRJ1kmpMcyocdTT0wNhOIBw0uCctMQ0BCcFrjQZrgFJKVw2CS6bCsQA",
  phantomleaf: "MzTVMbSoMcyqSUxMAsNEvURHKNRLSgKLJSUhiRFSl-QIxkB1IJVAoIcAAA",
  timestalk: "RYzBCcAwDAMXCgI_CvlmFEnPrJDhq5qW-nyfA7uuUXMUT-2DfyhTtAguL0XCaUFOU5PGxuzWyn73OxXyinzEDQ",
};

/** The Blastberry grow layout (16 spawners, 31 Chocoberry, 34 Ashwreath) and the same 16 targets alone. */
const BLASTBERRY_GROW = "K9TJqCmv0YODpKTEJDDWS3JMdARjvUQYAIpBoV5SYiJQFZBAEkNWB9OLMA8A";
const BLASTBERRY_TARGETS_ONLY = "qymv0cMGHKGQSmIA";

const BLASTBERRY_BATCH = {
  kind: FLOWS_FILE_KIND,
  version: 1,
  plots: [
    {
      id: 1,
      flow: {
        loop: true,
        startIndex: 0,
        steps: [
          {
            id: "grow",
            label: "Grow 16 Blastberries",
            layout: { code: BLASTBERRY_GROW },
            policies: { spawnedHarvest: "never" },
            exits: [
              { when: [{ kind: "fullyGrown", mutationId: "blastberry", count: 16 }], to: "harvest" },
              { when: [{ kind: "cycles", n: 60 }], to: "harvest" },
            ],
          },
          { id: "harvest", label: "Harvest them together", layout: { code: BLASTBERRY_TARGETS_ONLY }, watch: [], exits: [{ when: [{ kind: "noneFullyGrown" }], to: "grow" }] },
        ],
      },
    },
  ],
};

const SHELLFRUIT_SCRIPT = `// Shellfruit loop. Step 1 grows 16 Blastberries and is left by its own exit.
// Steps 2 and 3 are left by this script, once the primed Blastberries have gone off.
let picked = 0;

function onSession() {
  const step = plot.step.id;
  if (step !== "explode" && step !== "replant") return;
  const primed = plot.all("blastberry").filter((p) => p.primed);
  if (!primed.length) return;                 // placed this session: they prime on the next tick
  for (const b of primed) {
    if (step === "explode") b.harvest();      // a grown one: harvesting it sets it off and keeps its drops
    else b.break();                           // a replanted one: breaking it sets it off
    // Pick up each Shellfruit before the next blast, which would destroy it.
    for (const s of plot.all("shellfruit")) if (s.harvest()) picked++;
  }
  metric("shellfruit picked", picked);
  plot.next();
}
`;

const SHELLFRUIT_LOOP = {
  kind: FLOWS_FILE_KIND,
  version: 1,
  plots: [
    {
      id: 1,
      flow: {
        loop: true,
        startIndex: 0,
        steps: [
          {
            id: "grow",
            label: "Grow 16 Blastberries",
            layout: { code: BLASTBERRY_GROW },
            policies: { spawnedHarvest: "never" },
            exits: [{ when: [{ kind: "fullyGrown", mutationId: "blastberry", count: 16 }], to: "explode" }],
          },
          { id: "explode", label: "Turtlellinis around, set off the grown ones", layout: { code: "M0yuKa_Rg4NEGNBLdIRCKokBAA" }, policies: { spawnedHarvest: "never" }, exits: [{ when: [{ kind: "cycles", n: 40 }], to: "grow" }] },
          { id: "replant", label: "Replant the 16, set them off", layout: { code: "K9cxTK6p0YODJBjQS0qEQiqJAQA" }, policies: { spawnedHarvest: "never" }, exits: [{ when: [{ kind: "cycles", n: 40 }], to: "grow" }] },
        ],
      },
      script: { source: SHELLFRUIT_SCRIPT, enabled: true },
    },
  ],
};

/** mutation id -> a one-plot flows file that grows it, with a sentence on what it does. */
export const CATALOG_FLOWS: Readonly<Record<string, { file: unknown; note: string }>> = {
  blastberry: {
    file: BLASTBERRY_BATCH,
    note: "A two-step batch-harvest flow: grow 16 Blastberries with harvesting off, then switch to a layout that keeps only the 16 grown ones and harvest them together, and go back. It uses under half the Chocoberry and Ashwreath per Blastberry of the plain spawner layout, whose every harvest blows up its own inputs.",
  },
  shellfruit: {
    file: SHELLFRUIT_LOOP,
    note: "A three-step loop with a plot script: grow 16 Blastberries, put Turtlellinis on the 65 cells around them and set the grown ones off, then replant the 16 harvested Blastberries and set them off again; the script picks up each Shellfruit before the next blast. It grows its own Blastberries.",
  },
};

/** The mutations with no catalog producer, and why. */
export const NO_PRODUCER: Readonly<Record<string, string>> = {
  jerryflower: "Jerryflower never spawns by an ordinary roll, so no layout grows it.",
};

export type CatalogProducer =
  | { kind: "layout"; mutation: string; code: string; spots: number; designer: string }
  | { kind: "flow"; mutation: string; file: unknown; note: string };

/** Every mutation with a catalog producer, in the game data's order. */
export const CATALOG_IDS: readonly string[] = data.mutationIds.filter((id) => id in CATALOG_LAYOUTS || id in CATALOG_FLOWS);

const spotsCache = new Map<string, number>();

/** The catalog producer of a mutation, or null when it has none. */
export function catalogProducer(id: string): CatalogProducer | null {
  const flow = CATALOG_FLOWS[id];
  if (flow) return { kind: "flow", mutation: id, file: structuredClone(flow.file), note: flow.note };
  const code = CATALOG_LAYOUTS[id];
  if (!code) return null;
  let spots = spotsCache.get(id);
  if (spots === undefined) {
    spots = decodeLayout(code).targets[id]?.length ?? 0;
    spotsCache.set(id, spots);
  }
  return { kind: "layout", mutation: id, code, spots, designer: `${SITE_URL}/designer?layout=${code}` };
}

/** A one-plot flows file of a catalog producer (a layout producer becomes a one-step flow). */
export function producerFlowsFile(p: CatalogProducer): Record<string, unknown> {
  if (p.kind === "flow") return structuredClone(p.file) as Record<string, unknown>;
  return { kind: FLOWS_FILE_KIND, version: 1, plots: [{ id: 1, flow: staticFlow(p.code, `${data.mutations[p.mutation]?.name ?? p.mutation} layout`) }] };
}
