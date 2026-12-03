# Writing flows

This file is about writing a flow that works: where to start, the edit, check and run loop, how to give the result
to the player, which exit condition to use in which situation and how each one goes wrong, which policies matter and
what they cost, what a step change does to the plants, the traps of inventory exits and count exits, hybrid flows,
what the Ironman and Normal profiles change, effort, and two worked examples (a Blastberry batch harvest and a plot
that grows a flow's whole input chain). It does not list the file format, the exit conditions, the policies, the
settings or the stats: the tool prints those, always up to date. Scripts are in [scripts.md](scripts.md); the
leaderboard is in [leaderboard.md](leaderboard.md).

Contents: Reference the tool prints · Where to start · The edit, check and run loop · Handing the flow to the player ·
Choosing exit conditions · What a step change does to the plot · Inventory exits switch plots together · Count exits
that stick · Policies that matter · Hybrid flows · Profiles and stock · Effort · Worked example: a Blastberry batch
harvest · Worked example: a supply-rotation plot

## Reference the tool prints

`gh docs flows` (every field of the file, the rules for exits and step changes, an example), `gh docs exits` (every
exit condition), `gh docs policies`, `gh docs config` (advanced settings), `gh docs stats` and `gh docs effort`. Read
`docs flows` and `docs exits` once before writing a flow by hand. A **flow** is one plot's list of **steps**; each step
has a layout and a list of exits, and up to 3 plots share one inventory and one clock.

## Where to start

- **From layouts.** `gh flows make <layout> --plots 3 --out my.flows.json` writes a one-step flow on each plot. That is
  the starting point for a static design. For more steps, write the steps by hand in a JSON file (copy the shape from
  `gh docs flows`); `gh layout show <layout>` prints any layout's code and picture, and `gh layout edit` changes a
  layout and prints the new code (see [tool.md](tool.md)). Layout codes for known designs are in
  [designs.md](designs.md); new ones come from the solver ([designing.md](designing.md)).
- **From someone's file.** `gh flows show their.flows.json` describes it in words: each plot's steps, layouts and exits.
  A ranked leaderboard flow can be fetched with `gh leaderboard get <id|link> --save lb.flows.json` (the ids come from
  `gh leaderboard list`).
- **Three plots of one multi-step flow.** Write the flow for one plot, then `gh flows make one.flows.json --plots 3
  --out three.flows.json` copies it, with its script, onto plots 1 to 3. The simulation commands take the same
  option (`gh run one.flows.json --plots 3`). `--plots` is refused for a file that already has more than one plot.

## The edit, check and run loop

1. `gh flows show my.flows.json --step 1:grow` prints one step in full: picture, code, links, exits in words and as
   JSON, policies. `--layouts` adds every step's picture.
2. To edit a script, take it out, change it and put it back:
   `gh flows show my.flows.json --script 1 > plot1.js`, then
   `gh flows make my.flows.json --script 1=plot1.js --out my.flows.json` (`--controller FILE` for the controller).
3. `gh script check my.flows.json` checks every script and every `script` exit condition.
4. `gh check my.flows.json` reports errors and warnings, each step's targets and inputs, and under `placedItems`
   whether the stock covers one rebuild of every plot.
5. `gh run my.flows.json` simulates one seed. Read `money.coinsPerDay`, `uptime`, `plots[].stepTimeShare` (the share of
   time spent on each step), `plots[].stepChanges` and the `notes`. A step that takes almost all the time, or a step
   change count that looks too low, is the first sign of an exit that never fires; a step change count that looks too
   high, with the note "N X were destroyed without being harvested", is the sign of a flow that bounces (see
   "Inventory exits switch plots together").
6. `gh events my.flows.json --from 0 --to 200 --kind stepChanged` lists every step change with its cycle; it shows
   at once whether the steps follow each other as intended. Use `sweep` or `compare` before calling one version better
   than another (see [tool.md](tool.md)).

**Run long enough.** A flow that goes round its steps needs a run that holds many round trips, or the per-day figures
depend on where the run happened to stop. The default 2,000 cycles is plenty for a loop of 20 cycles and far too
short for one whose round trip takes hundreds: two thresholds of a stock-driven flow with a round trip of about 500
cycles compared as "worse by 6.8%" at 2,000 cycles and "better by 5.8%" at 10,000. `sweep` and `compare` print
`roundTrips` for such flows, and all three commands add a note below 10 round trips ("The flow went round its steps
only 2 times in 2000 cycles ... about --cycles 10000"); follow the `--cycles` they suggest before trusting a
comparison. A plot that seems to have stopped going round its steps for good gets a different note, and running
longer does not help it (see "Count exits that stick"); so does a plot that never left its first step.

**Stock for a flow that grows its own input.** `--stock plenty` hands the flow a million of every placed item,
including the one it is built to grow, which hides the whole point. Give plenty of every *other* input by name and
leave the self-grown one out: `--stock noctilume=100000,gloomgourd=100000`. The run will then report that the
self-grown item ran short; with an exit that watches that item's stock, this is the flow working as designed, and
the note says so. To set such a flow against a plot that is simply handed the input, use `compare` with
`--stock-for` ([tool.md](tool.md), "Reading a sweep and a compare").

`flows make` refuses a file with errors and lists them, so a file it writes is one the Simulator can load.

## Handing the flow to the player

The deliverable is the flows file. The player imports it on the site: **Simulator → Flows → Import flows**, then drops
the file or pastes its text. Importing replaces every plot they have.

- `gh flows make ... --out my.flows.json` writes the full form by default (version 2): it also carries the stats, the
  online schedule, the policies, the advanced settings, the seed and the starting inventory, so importing it
  reproduces the run you made. That is right when the player wants to see your numbers.
- `gh flows make my.flows.json --flows-only --out share.flows.json` writes only the plots and scripts (version 1).
  Importing it keeps the player's own stats, schedule and inventory. Use it when the player already has their settings
  in the Simulator, and always for a flow other people will use.
- The profile (Ironman or Normal) is not in the file. Tell the player which one your numbers were made under.

## Choosing exit conditions

Exits are checked every cycle, top to bottom, but a step change happens only while the player is online, after the
built-in harvest; one that comes due offline waits for the next online cycle (`gh events ... --every 4 --kind
stepChanged` shows every change landing on an online cycle). What follows is the judgement `docs exits` does not give.

- **An exit that depends on plants standing needs a policy that leaves them standing.** `fullyGrown` 16 on a grow step
  never fires with the default `spawnedHarvest: "whenFullyGrown"`, because the built-in harvest takes each one as
  soon as it is fully grown, so 16 never stand together. Give the step `"policies": {"spawnedHarvest": "never"}`
  (`gh flows make file --step-policy all:1:spawnedHarvest=never --out fixed.flows.json` writes it; `gh check` warns
  when it is missing). A safety exit does not replace it: it moves the flow on without the batch. The
  same applies to `allFullyGrown`, `highestStage…` and `lowestStage…` on harvested kinds. In the worked example
  below, without that policy the flow left the grow step only through its 60-cycle safety exit (cycles 59, 120, 181,
  ...).
- **Always add a safety exit** (`cycles` with a generous n, as a second exit) to a step whose main exit waits for
  chance, such as a count of spawns or fully grown plants. Then a seed that never reaches the count costs time instead
  of the run. `gh flows make file --safety-exit all=150 --safety-exit 1:1=30 --out safe.flows.json` adds one to every
  step (or a plot, or one step as `PLOT:STEP`; the narrower one wins), going to the following step. Size it a little
  above the step's longest normal visit, which `run` prints per step under `plots[].stepVisitCycles`.
- **Waiting for the last few targets is expensive.** Spawns come by chance per empty cell, so the last of 16 targets
  takes far longer than the first 12. In the worked example, leaving at 12 fully grown instead of 16 made 38.5% more
  coins a day (5 seeds) for 59% more effort. Compare a few thresholds with `compare` rather than picking the full count.
- **`targetsFilled` never holds on a step without targets**, and `count: 0` means every target. A harvest-only step
  with no target cells needs another kind of exit.
- **`noneFullyGrown` suits a harvest step**: the built-in harvest takes the grown plants in the same session, so the
  exit is due at once and the plot moves on at the next online cycle.
- **The stage conditions count every plant of the kind, placed ones too** (`lowestStageAtLeast` and the rest, in the
  simulator's code), while `fullyGrown`, `mutationSpawned` and `mutationHarvested` count natural spawns only. Placed
  items of the same kind on the layout keep `lowestStageAtLeast` from holding until they are at that stage too.
- **`layoutShort` reads the stock, so it is an Ironman exit.** On the Normal profile it ignores every item the Bazaar
  sells, and in practice never holds. With `checkOnEntry: true` it skips a step the stock cannot build (shown as
  `(skipped "grow": exits already met)` in `events`). Give the step it leads to a way back, or the plot can loop on
  the fallback step until the stock recovers.
- **Counters restart on every entry.** `cycles`, `mutationSpawned`, `mutationHarvested` and `plantDecayed` count from
  the latest entry, so an exit with `to` its own step re-enters it with fresh counts. Use `collectedAtLeast` or
  `stepVisits` for anything that should add up across visits.
- **`checkOnEntry`** is for a step that is sometimes not needed (enough stock already, nothing to clear). Without it the
  step is built and spends at least one online cycle before its exits are read.
- **A player following the flow by hand** in game can see stages, counts and inventory, but not `decayImminent` or a
  `script` exit. Prefer visible exits when the player will run the flow themselves.

Two step fields matter for reading results:

- **`watch: []` on a step whose targets are not meant to spawn** (a harvest step that keeps the target cells only so the
  plants are kept). Without it, uptime counts those cells as empty and short of inputs: in the worked example, removing
  it turned 100% uptime into 93.9% and `"sustainable": false` for an identical run.
- **`fullClear: true`** breaks every plant when the step starts, instead of keeping plants of the same kind on the
  same cell. Use it when a step must start fresh, for example to reset decay timers.

## What a step change does to the plot

A step change is a rebuild, and it costs every growing plant the new step has no use for. In the session where it
happens, after the built-in harvest, each plant on the plot is either kept or removed:

- **Kept:** a plant identical to what the new layout has on that cell (same kind, same cell, placed or planted the
  same way), with its timers; a spawn that the new layout uses as an input there (a hybrid flow, see "Hybrid
  flows"); and a spawn standing wholly outside the cells where the new layout puts plants. A two-step flow with the
  Gloomgourd layout on both steps changed step 40 times in 200 cycles and destroyed nothing.
- **Removed:** everything else. A plant that can be harvested is harvested (fully grown spawns and base crops, a
  spawned All-in Aloe at any stage, a Magic Jellybean from stage 12); the rest is destroyed, and `events` gives the
  cause as "destroyed by step change". A growing spawn on a cell where the new step places a plant is therefore lost.

Then, later in the same session and on every online cycle of the new step, a spawn of another kind standing on one of
its **target** cells is cleared as well: harvested if fully grown, otherwise "destroyed by blocking target". So the
spawns of the old step that survived the rebuild because they stood on the new step's target cells are lost in the
same session after all. The policy switch `clearTargetBlockers` turns it off, but then they block those targets until
they are harvested.

To see both, step through the cycle of a step change: `gh events my.flows.json --from 0 --to 200 --kind
stepChanged` gives the cycle, and `gh trace my.flows.json --cycle N --plot P` lists "Broke Soggybud at (1,0) (step
change)" before "Changed step to ..." and "Broke Soggybud at (0,3) (blocking target)" under "Session: Clear target
cells" after it. `gh events my.flows.json --from 0 --cycles 2000 --kind destroyed --item soggybud --count` totals the
whole run by cause, and `run` prints a note with that command whenever a target mutation was destroyed a tenth as often
as it was harvested or more. `gh docs events` (`destroyedCauses`) defines every cause.

What follows for writing flows: leave a step when its growing plants are worth little (just after a harvest, or when
they are fully grown and the rebuild harvests them), and do not switch back and forth faster than the targets grow.

## Inventory exits switch plots together

Up to three plots share one inventory, so an exit that reads the inventory (`inventoryAtLeast`, `inventoryBelow`,
`layoutShort`) gives the same answer on every plot that has it. Three plots running the same stock-driven loop all
leave in the same login, and with two thresholds close together the flow bounces: the stock crosses the lower one
after a few decays, every plot rebuilds, the stock is back above the upper one two cycles later, and every plot
rebuilds again, destroying its growing targets both times.

Measured on 2026-11-21 with tool version 8f761c440ce2b05b (Ironman, max stats, seed 12345, online every 2 cycles,
empty stock): three plots each looping "Grow Gloomgourds until 40 in stock" and "Soggybuds until fewer than 22", with
the catalog's Soggybud layout (which places 22 Gloomgourds). `gh run soggy.flows.json --every 2`:

- 45.0 Soggybud and 7.83M coins a day, against 62.2 Soggybud a day for the same Soggybud layout on 3 plots with
  Gloomgourds handed to it (`gh run <soggybud layout> --plots 3 --stock plenty --every 2`).
- `plots[].stepChanges` 49, 49 and 51; the note "3,364 Soggybud were destroyed without being harvested (6,571 were
  harvested)".
- `gh events soggy.flows.json --every 2 --from 0 --cycles 2000 --kind destroyed --item soggybud --count`: 2,586
  "destroyed soggybud by blocking target" and 778 "by step change".
- `gh events soggy.flows.json --every 2 --from 0 --to 160 --kind stepChanged`: all three plots change step in the
  same cycles (72, 74, 146, 148, ...).

Two fixes worked (`gh compare` of the three, `--every 2 --by made --item soggybud --cycles 8000`, 20 seeds):

| Variant | Soggybud a day | Effort per login |
|---|---|---|
| The fault: thresholds 40 / 22 on all three plots | 44.86 | 30.4 |
| One switching plot (300 / 80) and two plots that stay on Soggybuds | 60.58 ("better" by 34.6%) | 23.4 |
| Wider thresholds on all three plots (300 / 22) | 59.34 ("better" by 31.8%) | 24.3 |

Let one plot do the switching and keep the others static beside it, or set the thresholds far apart so the loop goes
round slowly. Either way, check `stepChanges` and the destroyed note, and run long enough for the round trips.

## Count exits that stick

An exit that waits for exactly as many spawns or harvests as the step has targets (`mutationSpawned` 16 on a
16-target step, `mutationHarvested` 16 to leave the step after) can stop firing for good. One target lost or
re-mutated in place leaves the count one short, and nothing makes it up. The usual trigger is **Mutation
Serendipity** (level 10 at the default maximum stats): a harvested plant sometimes re-mutates in place, so the next
visit to the grow step needs one spawn fewer and waits for one that never comes, and one plant is then fully grown at
the step change and harvested by it, which leaves the harvest step with fewer to harvest than its exit wants.

Measured on 2026-11-21 with tool version 8f761c440ce2b05b on the ranked flow "Ironman Jellybean + Shadevine"
(`gh leaderboard get vawgJaP8Dni4 --save jsv.flows.json`; step 1 leaves on "16 x magic_jellybean spawned", step 2 on
"16 x magic_jellybean harvested"), measured with `gh sweep jsv.flows.json --stock plenty --cycles 6000 --seeds 10
--every 1,6`:

| Run (10 seeds, 6,000 cycles) | Every 1 | Every 6 | `roundTrips` |
|---|---|---|---|
| As fetched | 45.39M | 23.31M | 1, `seedsStuckOnAStep` 10 |
| With `--stat mutationSerendipity=0` | 51.69M | 34.66M | 46 and 44 |
| With a `cycles` 150 exit added to every step | 48.89M | 32.16M | 39 and 36 |

How the tool reports it: `sweep` and `compare` rows carry `seedsStuckOnAStep` and a note naming the variant, plot and
step; `run` says "Plot 2 seems to have stopped going round its steps (it has been on step "Jellybean + Shadevine" for
4554 cycles, where its earlier visits lasted 120 at most)" (`gh run jsv.flows.json --stock plenty --cycles 6000
--every 6`), and `plots[].stepTimeShare` shows that step at 0.92 or more; `gh leaderboard test` puts the same finding
under `stuck` on the frequency's row. The note is printed when a visit has lasted three times longer than any earlier
visit to that step, so it is a sign to check: a step whose exit can no longer hold is stuck and a longer run does not
help, while a step that waits on a stock threshold may only be slow. The cure for a stuck count is the safety exit of
"Choosing exit conditions": a `cycles` exit beside the count, a little longer than the step's longest normal visit
(the 150 above, against visits of 120 at most).

## Policies that matter

Policies are set for all plots (`--policy KEY=VALUE`, or `settings.policies`), per plot and per step; a step's
`policies` is where a grow step gets `spawnedHarvest: "never"`. Measured on 2026-11-21 with tool version
37a87a17b1f9bb70 (max stats, Ironman, one seed, 2,000 cycles unless given):

- **`spawnedHarvest: "never"`** on grow steps that wait for a count of fully grown plants, and on steps whose spawns
  a later step uses as inputs. Without it such exits never fire (see above).
- **`spawnedHarvest: "beforeDecay"` never harvests a mutation that never decays** (Magic Jellybean, Fleshtrap,
  All-in Aloe): the plot fills with fully grown plants, nothing new spawns, and the run makes 0 coins at 100%
  uptime. `gh check` warns about it, and `run` notes "Nothing harvested Magic Jellybean ...". The catalog's Jellybean
  layout on 3 plots at every 3 made nothing with it and 14.5M a day with the default (version `9c20c3024cb7ff8b`).
- **`placedUpkeep: "replaceBeforeDecay"`** for placed inputs that rot while the player is away. Its gain depends on
  whether an input's decay timer runs out between two logins: nothing at every 1 or 2, a few percent from every 4,
  more as the gaps grow (two Chorus plots and a Duskbloom plot, 2026-11-22: 0% at every 1 and 2, +0.2% at 3, +3.3% at
  4, +10.1% at 8). It is not "always better", it is insurance for late logins; measure at the player's frequency. To
  set it on some plots only: `gh flows make <flows> --step-policy 1:1:placedUpkeep=replaceBeforeDecay`. On the Chorus
  Fruit layout online every 4 cycles it gave 13.75M a day at 98.2% uptime against 13.32M at 94.5%, for 16.7 effort per
  login against 16.3: `gh run q9QxNNQpqjE0rUlKSkwCYj09vSTHRBDUS9ZLTEwEikLEwKIgFkgwCSQLEksCiyVCgB4cJENwsh4qAAA --stock
  plenty --every 4 --policy placedUpkeep=replaceBeforeDecay` (and again without `--policy`).
- **`onlyReplaceForEmptyTargets: true`** for rings a Devourer's roots keep eating. On the Devourer layout it cut the
  inputs used per day from 29.7 Puffercloud and 31.1 Zombud to 25.1 and 22.7 and effort from 17 to 14.2, but coins a
  day fell from 27.4M to 26.6M; on Ironman the inputs cost no coins, so weigh it against their supply:
  `gh run MzTXMUypMUyr0YODpKTEJDDWS3JMdARjvaTExCQwBIpBIUQMjNAFoQrhmmEGAgA --stock plenty --policy
  onlyReplaceForEmptyTargets=true`.
- **`watering: "never"`** almost never pays: dried-out plants give nothing (see [scripts.md](scripts.md), "Quirks").

No policy harvests at a chosen stage or waters only some plants: anything finer takes a script
([scripts.md](scripts.md)).

## Hybrid flows

A hybrid flow uses what an earlier step grew as inputs of a later step: grow Magic Jellybeans, then build a layout
that places Jellybeans on the same cells. With the defaults (`spawnsFillLayoutInputs` on, `layoutInputSpawns: "keep"`)
a spawn standing where the new layout places the same kind is kept as that input instead of being broken and placed
again from stock. So the later step costs nothing for those cells, and the spawn keeps growing.

To see it: a two-step flow whose second layout places Chloronite on the 16 target cells of the first. With the defaults
`gh events hybrid.json --stock chloronite=100 --from 0 --to 40 --kind placed --item chloronite` finds no Chloronite
placed; with `--config spawnsFillLayoutInputs=false` added it finds 48 placements. The grow step needs
`spawnedHarvest: "never"`, or the spawns are harvested before the step change.

Two measured hybrid results are in [designs.md](designs.md): the Snoozling and Puffercloud hybrid, and the hybrid Aloe
flow.

## Profiles and stock

The profile changes what a flow needs more than any other setting.

- **Ironman:** the starting layouts are built free, but every later placement (a step change, a re-placement after
  decay or an explosion) takes the item from the shared inventory, and a missing item leaves its cell empty. A
  multi-step flow therefore needs stock for every rebuild: `gh check` says under `placedItems` what one full rebuild
  needs and whether the stock covers it, and `run` reports `uptime.firstShortage` and `shortOf` when it runs out. Run
  with `--stock plenty` to measure a design on its own (then `perDay.itemsUsed` is what it consumes), and with the
  player's real stock to see what they will get. On Ironman supply has to come from the player's own plots, so state
  the inputs used per day next to the coins.
- **Normal:** a placement the stock cannot cover is bought on the Bazaar, and surplus mutation items are sold. A flow
  that rebuilds often pays for it every time: `money.boughtPerDay` and `money.buildCostOnce` show it, and the buy side
  can turn a flow's sign. Live prices move, so give the date of a Normal number.

Economics in detail are in [economics.md](economics.md).

## Effort

Effort is the work the player does, and it is a cost to report next to coins: a flow that earns 10% more for twice the
effort is often not what the player wants. `run` prints `effort.perDay` (the work of every login in a day: the site's
effort number), `effort.perLogin` (the average per online cycle), `effort.peakLogin` and `effort.actionsPerLogin` by
kind; `compare` prints `effortPerDay` and `effortPerLogin` for each variant and their differences. The site labels the
work per day **Relaxed** under 100, **Light** under 200, **Moderate** under 400, **Busy** under 800 and **Intense** from
800. Per login grows when the player logs in less often while per day usually falls, so quote per day when comparing
frequencies. Step changes make peaks: a rebuild is many placements in one login (131 in
the worked example), even when the average is low. When a player asks to cut one kind of work, compare that kind in
`actionsPerLogin`, not the total.

## Worked example: a Blastberry batch harvest

A harvested Blastberry blows up its own ring of inputs, so the plain Blastberry layout re-places inputs after every
harvest. The batch flow grows all 16 with harvesting off, then switches to a layout that keeps only the 16 target
cells (the inputs are broken by the step change), harvests them together and goes back. Commands run on 2026-11-21 with
tool version 37a87a17b1f9bb70, Ironman, max stats, seed 12345, 2,000 cycles, online every cycle.

`gh layout show K9TJqCmv0YODpKTEJDDWS3JMdARjvUQYAIpBoV5SYiJQFZBAEkNWB9OLMA8A` shows the grow layout (16 targets on rows
2, 4, 6, 8 and columns 1, 3, 5, 7; 31 Chocoberry, 34 Ashwreath); `qymv0cMGHKGQSmIA` is the same 16 targets alone. This
flow is the catalog's Blastberry producer, so `gh data layouts --save blastberry=blastberry-batch.json` writes it as a
one-plot file (with step labels and both layouts as below). The file, `blastberry-batch.json`:

```json
{ "kind": "skyshards-greenhouse-flows", "version": 1,
  "plots": [ { "id": 1, "flow": { "loop": true, "steps": [
    { "id": "grow", "label": "Grow 16 Blastberries",
      "layout": { "code": "K9TJqCmv0YODpKTEJDDWS3JMdARjvUQYAIpBoV5SYiJQFZBAEkNWB9OLMA8A" },
      "policies": { "spawnedHarvest": "never" },
      "exits": [
        { "when": [ { "kind": "fullyGrown", "mutationId": "blastberry", "count": 16 } ], "to": "harvest" },
        { "when": [ { "kind": "cycles", "n": 60 } ], "to": "harvest" } ] },
    { "id": "harvest", "label": "Harvest them together",
      "layout": { "code": "qymv0cMGHKGQSmIA" }, "watch": [],
      "exits": [ { "when": [ { "kind": "noneFullyGrown" } ], "to": "grow" } ] } ] } } ] }
```

1. `gh flows show blastberry-batch.json` reads the exits back in words: "when 16 x blastberry fully grown -> step 2",
   "when 60 cycles in step -> step 2", "when nothing fully grown -> step 1".
2. `gh check blastberry-batch.json --stock 500` is `"ok": true`; one rebuild needs 34 Ashwreath and 31 Chocoberry.
3. `gh events blastberry-batch.json --stock plenty --from 0 --to 120 --kind stepChanged` shows the loop: to the harvest
   step at cycles 14, 33, 44, 60, ..., back to growing the cycle after each.
4. `gh run blastberry-batch.json --stock plenty`: 4.36M coins a day, 13.4 Blastberries a day, 100% uptime, using 25.9
   Chocoberry and 28.4 Ashwreath a day (1.9 Chocoberry per Blastberry); effort 11.4 per login, peak 131.
5. The static layout for comparison,
   `gh run K9TJqCmv0YODpKTEJDDWS3JMdARjvUQYAIpBoV5SYiJQFZBAEkNWB9OLMA8A --stock plenty`: 8.55M a day, 25.7
   Blastberries a day, using 116.1 Chocoberry and 74.7 Ashwreath (4.5 Chocoberry per Blastberry); effort 44.6.
6. With a real stock, `gh run blastberry-batch.json --stock 500` runs out of Ashwreath at cycle 248 and earns 1.24M a
   day at 14.4% uptime: on Ironman this flow needs Ashwreath and Chocoberry supply plots.
7. On Normal, `gh run blastberry-batch.json --profile normal --stock none` buys its inputs: 8.33M a day at the
   Bazaar prices of 2026-11-22 03:29 UTC, 2.80M a day of it spent on purchases, and 3.35M once to build.
8. A copy with `"count": 12` in the first exit,
   `gh compare n16=blastberry-batch.json n12=blastberry-batch-12.json --stock plenty --seeds quick`, is "better" by
   38.5% (6.13M against 4.43M median) for 6.7 more effort per login.
9. `gh flows make blastberry-batch.json --stock 500 --out blastberry-batch.flows.json` writes the importable file with
   the settings and a stock of 500 of each input.

How to read it: the batch flow uses less than half the inputs per Blastberry, but makes about half as many Blastberries
a day, so it wins only where the inputs are the bottleneck (Ironman supply). On coins alone the static layout is
better. The older measurement in [designs.md](designs.md) (+42% Blastberries per chain plot-day) was taken while blasts
still chained and does not hold in this build; its ratio of 1.9 against 4.5 Chocoberry per Blastberry still does.

## Worked example: a supply-rotation plot

On Ironman a flow that places mutation items it does not grow stops once its stock is spent, and the leaderboard lists
it apart on the from-nothing board. Three plots of the catalog's 13-spot Thunderling layout are the plain case
(`gh flows make <Thunderling layout> --plots 3 --flows-only --out thx3.flows.json`; the code is under `catalogLayout`
in `gh data show thunderling`): `gh leaderboard test thx3.flows.json --boards ironman` gives 1.43M a day from nothing
("listed apart, not ranked: it stops from nothing once its starting items run out") and 38.85M with the starting
items, also listed apart. The fix
is a **supply rotation**: plots 1 and 2 stay on Thunderlings, and plot 3 loops through one producer step for each item
of the input chain, skipping every step whose item is already stocked. The ready file is
[thunderling-self-supply.flows.json](../assets/thunderling-self-supply.flows.json) (flows only, no scripts).

**The method**, for any main layout:

1. **Find the chain.** `gh upkeep <main layout or flows> --every N` (or `gh upkeep --mutation thunderling`) lists every
   paid input under `chain`, level by level, with its producer layout, `producerMakesPerDay`, what that producer uses
   itself (`uses`) and `sharePercent` (its share of plot time). **Give every input a source, however small its
   share.** A cell that loses a placed input and finds none in stock stays empty for good, so an input that is
   needed only now and then still decides the result (see the Chorus Fruit plan at the end of this section). For
   Thunderling: Soggybud (uses Gloomgourd),
   Noctilume (uses Lonelily and Duskbloom), Lonelily, Duskbloom (uses Shadevine and Dustgrain) and Gloomgourd;
   Shadevine and Dustgrain appear under `leftOut` as under 0.1% of plot time, but Duskbloom's layout places them, so
   the rotation needs them too.
2. **Check it fits on one plot.** `onThreePlots.plotsPerItem` splits 3 plots across the chain. At every 1 it gives
   Thunderling 2.07 and the producers 0.92 together (Soggybud 0.54, Noctilume 0.16, Lonelily 0.15, Duskbloom 0.06,
   Gloomgourd 0.01): two main plots and one rotating plot fit. `mainPlotsThatCanBeDedicated` (1 here) is the safe
   figure for a real rotation; two works at every 1 because the supply is only just short (see below).
3. **Take the producer layouts** from `gh data layouts` (one line per mutation; `--save ITEM=FILE` writes one as a
   flows file) and make one step per item.
4. **Order the steps so each step's own inputs are made before it:** Gloomgourd, Shadevine and Dustgrain first, then
   Lonelily and Duskbloom, then Noctilume (it places both), then Soggybud (it places Gloomgourd).
5. **Give each step three kinds of exit,** in this order: `inventoryAtLeast` its item with `checkOnEntry: true`, so a
   stocked item is skipped without building the layout ("(skipped "shade", "dust": exits already met)" in `events`);
   `layoutShort` with `checkOnEntry: true` on a step that places inputs itself, so a step the stock cannot build is
   passed over instead of sitting half empty; and a `cycles` exit as a safety net. The Soggybud step also leaves when
   Noctilume falls below 12 (`inventoryBelow`), so a long Soggybud visit cannot starve the main plots of Noctilume.
6. **Set each threshold from what the consumers use between two visits.** Measure the consumers alone:
   `gh run <main layout> --plots 2 --stock plenty` uses 11.24 Soggybud and 2.96 Noctilume a day. In the run below the
   rotation came back to its first step every 300 cycles or so (`gh events FILE --from 0 --cycles 2000 --kind
   stepChanged --plot 3 --text '-> "gloom"'`: cycles 468, 824, 1142, 1436, 1759), which is 22 days at 1.75 hours a
   cycle. The plots use about 246 Soggybud and 65 Noctilume in that time, so the thresholds are 300 and 60, and the
   Soggybud step's safety exit is 300 cycles.
7. **Check from an empty inventory.** `gh run FILE --cycles 6000` (no `--stock`; the starting layouts are built free)
   and read `shortOf` (with `missedPerDay`), `uptime`, `plots[2].stepTimeShare` and the per-step visits. `run` notes
   that the inventory ran short of an item an exit watches; that is the rotation at work as long as `missedPerDay` is
   small. Then `gh leaderboard test FILE --boards ironman --every 1,4,8,12`.

**Measured** on 2026-11-21 with tool version 8f761c440ce2b05b (Ironman, max stats). The first version of this file,
with thresholds 150 Soggybud and 40 Noctilume and a 150-cycle Soggybud safety exit, made 29.78M a day at every 1;
raising them to 300 / 60 / 300 (the asset) was "better" by 2.1% at every 1 and 1.6% at every 4 and a tie at every 12
(`gh compare first=first.flows.json asset=thunderling-self-supply.flows.json --every 1,4,12 --seeds 5 --cycles
6000`), with missed Soggybud at every 1 down from 0.41 to 0.19 a day.

- `gh run thunderling-self-supply.flows.json --cycles 6000`: 30.49M coins a day, 18.85 Thunderlings a day, 99.1%
  uptime, effort 32 per login; `shortOf` Soggybud 0.19 and Noctilume 0.07 missed a day; plot 3's `stepTimeShare`
  Soggybud 0.555, Noctilume 0.156, Lonelily 0.172, Duskbloom 0.103, the three commons under 0.01 each.
- `gh check thunderling-self-supply.flows.json` is `"ok": true` with no warnings, and `gh leaderboard check` is
  `"ok": true`.
- `gh leaderboard test thunderling-self-supply.flows.json --boards ironman --every 1,4,8,12` (3 seeds, every seed
  succeeded):

| Every | From nothing | With the starting items (Soggybud short a day) |
|---|---|---|
| 1 | 26.20M, ranked (the builder makes 326 Soggybud, 36 Noctilume in 32 days) | 31.21M, ranked (1.58 Soggybud short) |
| 4 | 20.18M, ranked | 28.46M, ranked (6.23 Soggybud short) |
| 8 | 13.16M, ranked | 24.64M, ranked |
| 12 | 6.22M, listed apart (it stops from nothing) | 20.20M, listed apart by default |

The test's note "The flow makes Soggybud but uses more than it makes" next to a ranked number means the rotation is
slightly short; giving Soggybud more of plot 3's time is the lever. The flow gives up a Thunderling plot, so on
Normal, where inputs are bought, the plain three-plot layout earns more.

**A second ready file: Chorus Fruit.** [chorus-self-supply.flows.json](../assets/chorus-self-supply.flows.json) is
the same pattern for the catalog's Chorus Fruit design: plots 1 and 2 stay on Chorus Fruit (with `placedUpkeep:
"replaceBeforeDecay"`), and plot 3 rotates through ten steps, Ashwreath, Scourroot and Veilshroom, then Coalroot and
Thornshade, then Chloronite, then Shadevine, Dustgrain, Duskbloom and Magic Jellybean. Measured on 2026-11-21 with
tool version `9c20c3024cb7ff8b` (Ironman, max stats, empty inventory, 5 seeds, 6,000 cycles):

| Every | Chorus Fruit a day | Coins a day | Uptime | Effort per login | Leaderboard test, from nothing / with items |
|---|---|---|---|---|---|
| 1 | 37.8 | 29.35M | 97.3% | 22.7 | 31.53M / 37.20M, both ranked |
| 4 | 40.8 | 29.36M | 96.0% | 66.1 | 28.58M / 33.93M, both ranked |
| 8 | 38.6 | 26.66M | 90.4% | 102.2 | 23.45M / 29.00M, both ranked |

(`gh sweep chorus-self-supply.flows.json --every 1,4,8 --stock none --seeds 5 --cycles 6000`, once with `--by made
--item chorus_fruit`, and `gh leaderboard test chorus-self-supply.flows.json --boards ironman --every 1,4,8,12`; at
every 12 it gives 16.04M / 24.77M, still ranked.) Three plots of the same design handed their Chloronite, with the
same policy, make 69.4 a day at every 4, so growing the chain costs about 41% of the Chorus.

What this plan shows about small inputs: `gh upkeep --mutation chorus_fruit --every 4` puts Magic Jellybean at 0.21%
of plot time, and the Jellybean steps take about 2% of plot 3's time. The same plan without those four steps made
32.9 Chorus Fruit a day against 40.8, "worse" by 20%, at 86.9% uptime: Chorus overflow destroys a Magic Jellybean now
and then, and a spawner that has lost one stays dead for the rest of the run. `run` says so ("No step of the flow
grows Magic Jellybean ... so a cell that loses one stays empty for good"). The asset still has no Cindershade step and
misses about 0.02 Cindershade placements a day.

A rotation plot also pays for every visit: leaving a step breaks the inputs the next step does not keep, and they
are not returned (a plot alternating between the Noctilume and the Lonelily layout every 20 cycles used 13 Lonelily
and 9 Duskbloom a day that way). So let thresholds, not short cycle counts, end the steps, and prefer fewer, longer
visits where the stock allows.

**When a rotation is the wrong tool.** A rotation shares one plot's time, so it cannot supply a chain whose producers
need more than one plot. `upkeep`'s `onThreePlots.plotsPerItem` says so: at every 12 (`gh upkeep --mutation
thunderling --every 12`) the producers need 1.73 plots together, Noctilume alone 1.14, because its producer makes only
4.7 a day at that frequency. That is why the asset is listed apart at every 12. There, give the chain a dedicated plot
(or two) and fewer main plots, or choose a main design with a shorter chain.
