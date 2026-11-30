# Designing layouts with the local solver

This file covers how to get good plot layouts with `gh solve`, the SkyShards solver running on the player's computer:
what the solver optimises and what it ignores, how to turn the player's situation into `solve` options (targets,
unlocked cells, priorities, effect weights, buff crops, locks, unique crops), the design loop of solve, check,
simulate and adjust with real numbers, how to design and score what the solver cannot, the lessons from earlier design
work, and what the solver sends to the public cache. Known finished designs are in [designs.md](designs.md); what a
layout's inputs cost is worked out in [economics.md](economics.md).

Contents: What the solver optimises · Solve options · The design loop · Designs the solver can't score · Lessons ·
Contributing to the public cache

Run `gh help solve` for every option and the output keys, and `gh data show <mutation>` or `gh data table` for a
mutation's requirements, size, ground and spawn weight. This file does not repeat them.

## What the solver optimises

`gh solve` builds a request from its options, runs the local solver (installed by `gh solver install`, never the
site's server) and prints the result. Its objective has three tiers, each considered only when the one before is
tied:

1. **Score**, which it maximises. The score is the expected number of spawns per cycle summed over the spots of the
   targets set to `=max`, plus the effect value. The rate of one spot is the target's spawn weight divided by 100, at
   most 1 (Duskbloom, weight 25, scores 0.25 a spot; 16 spots score 4). The solver searches with that plain rate and no
   competition between mutations that could spawn on the same cell; the score it prints afterwards is recomputed with
   competition, weight ÷ max(100, sum of the weights of everything that can spawn there). The **effect value** is,
   for each effect weight, the weight times the spawn rate of each target spot holding that effect, so a weight of 0.2
   makes a spot holding the effect worth 1.2 plain spots.
   (Duskbloom with 4 Improved Harvest Boost, 12 Harvest Boost and 16 Bonus Drops spots at weights 0.12, 0.08 and
   0.11 printed `scoreFromEffects` 0.8, which is 3.2 weighted spots times the 0.25 spawn rate.)
2. **Priority points**, which it minimises: the sum of the priorities of every crop it places (locked plants are not
   counted). With only `=COUNT` targets and no effect weights the score is 0 and constant, so this tier decides the
   layout; that is how to get cheaper inputs. The exception is Ashwreath, where extra Nether Wart past its requirement
   still raises the score.
3. **Cells**, which it minimises.

**What it does not model.** It knows the requirements, sizes, ground and effects of the data, and nothing that happens
over time: decay and upkeep, water, harvest timing, the player's login frequency, the simulator's Godseed and Zombud
spawn priority, the mutation chance bonus, ground, Chorus teleporting, explosions, Devourer roots. A solver layout can
therefore do better or worse in the simulator than its score suggests; the simulator decides. Shellfruit and
Jerryflower are refused outright ("spawns under a special condition the solver doesn't model, so it can't be solved
for"), because neither spawns by an ordinary roll.

**Reading the result.** `score` is the objective's first tier; `scoreFromEffects` (shown only with weights) is its
effect part; `expectedSpawnsPerCycle` counts every target spot, `=COUNT` ones included; `mutations` and `cropsPlaced`
count the layout; `effectsOnTargets.<mutation>.spotsWith` says how many target spots hold each effect once spawned;
`layout` has the picture, `code` and Designer link; `request` is the exact request as one line of JSON.

**Status.**
- `OPTIMAL`: proven best for these settings, tie-breaks included. A plain `=max` proves in seconds for many
  mutations (measured 2026-11-21: Creambloom 0.06 s, Puffercloud 11 spots 2.3 s, Thunderling 13 spots 4.5 s, Stoplight
  Petal 4 spots 0.2 s; Duskbloom on a 7 × 7 grid 0.4 s).
- `FEASIBLE`: the best layout found in the time limit. When `meaning` says "The score is proven best (it reached its
  upper bound); only the tie-breaks after it ... were not proven", the count and effects are final and only cheaper or
  smaller layouts might exist (a plain full-plot Duskbloom reached this in 3.6 s of 20). Otherwise the score itself may
  still improve; the progress lines on stderr show `best score` against `bound`.
- `CANCELLED`: stopped early; the best layout found until then.

**When a longer `--time-limit` pays.** Only while the score is still below its bound, which in practice means solves
with effect weights. Measured 2026-11-21 (tool 37a87a17b1f9bb70, solver 2026.11.19.1, 8 threads): a Duskbloom solve
with the Shadevine split scored 4.82 (bound 4.91) at `--time-limit 20` and 4.80 at `--time-limit 60`, and the two
layouts tied in `compare` (26.09M against 26.07M coins a day, 3 plots, every 2). The search is not repeatable from one
run to the next, so a longer limit can even end lower. Use 20 to 60 seconds, and when two solves differ, let `compare`
choose. To repeat a solve with a longer limit, save the `request` string to a file and run
`gh solve --request req.json --time-limit 30`.

## Solve options

Ask the player before solving: which mutations, how many plots and which cells are unlocked, which inputs they can
supply cheaply, and how often they log in (see `../SKILL.md`).

**Targets.** `--target duskbloom` (or `=max`) places as many as fit; `--target creambloom=12` exactly 12. Count
targets add nothing to the score, so a Count-only solve minimises priority points: measured 2026-11-21, Creambloom
`=max` placed 16 with 65 Choconut and Creambloom `=12` placed 12 with 51. Several targets can be combined
(`--target chorus_fruit=4 --target gloomgourd`).

**Unlocked cells.** The default is the full 10 × 10 plot. A player whose greenhouse is only partly unlocked must be
asked for their cells, and the solve made on exactly those cells, rather than cutting down a full-plot design from
[designs.md](designs.md). Give them as `--rect 0,0:6,6` (rectangles, corners included, repeatable) or
`--cells cells.txt` with 10 lines of 10 characters, `#` unlocked and `.` locked. The solve prints the cells back as a
picture on stderr; show it to the player to confirm. Rows and columns are those of the site's Designer: row 0 is the
top row of the plot as the Designer draws it and column 0 its left column, so "the bottom-left 6 × 6" is `--rect
4,0:9,5`. A player describing their plot from inside the game may be looking at it from another side; when the shape
is not symmetric, show them the picture (or the Designer link) and ask them to confirm it matches.

**Which mutation on a small grid.** `gh rank` orders the catalog's full-plot layouts, which do not fit a partly
unlocked plot, so use it to choose candidates only (`gh rank --every N --stock none` for an Ironman player with
nothing saved, so that layouts needing inputs fall away). Then solve the top three or four on the player's cells and
`gh compare` the solved layouts with `--plots 3`. Measured 2026-11-22 on a 6 × 6 corner with an empty Ironman
inventory: Scourroot (26 spots) made 12.3M a day on 3 plots at every 2, Dustgrain tied with it and Gloomgourd was 2%
lower; all three commons, because nothing else can be grown from nothing on 36 cells.

On a small grid the effects matter more than on a full plot, so
for anything harvested mostly for its crop drops solve twice, plain and with the Shadevine split, and compare (see
"The design loop").

- Measured 2026-11-20 (website, 3 plots, Ironman, default stats, inputs stocked): on 46 cells, a Duskbloom Max solve
  with the Shadevine split made 9.9M coins a day against 8.7M plain (online every 2, 2,000 cycles, one seed); on 58
  cells, a Creambloom solve with the split made 11.1M against 10.6M (online every 3, 20 seeds × 2,000 cycles) and led
  at every frequency.
- Measured 2026-11-21 with the tool (37a87a17b1f9bb70): on 49 cells (`--rect 0,0:6,6`), Duskbloom plain and
  Shadevine-split solves both placed 9 and proved `OPTIMAL`; the split made 14.46M against 13.04M (+11%,
  "better") with `gh compare plain=<A> split=<B> --plots 3 --stock plenty --every 2`.

**Priorities.** `--priority KIND=N` (0 to 100, higher means use less of it; repeatable or comma-separated,
`--priority choconut=5,potato=3`) replaces that crop's default only; every crop not named keeps its default. So when
steering a layout toward cheap inputs, set every input the layout could use, not only the one to avoid. The defaults
are the site's: Stoplight Petal and the legendaries (All-in Aloe, Devourer, Glasscorn, Godseed, Jerryflower,
Phantomleaf, Timestalk) 100, Startlevine 90, PlantBoy Advance and Snoozling 80, Blastberry 75, Puffercloud 70,
Lonelily and Fleshtrap 60, Noctilume 50, Thunderling, Shellfruit, Cheesebite, Chloronite, Soggybud, Coalroot,
Cindershade and Fermento 30, Duskbloom and Turtlellini 15, Chorus Fruit, Zombud, Magic Jellybean, Do-not-eat-shroom,
Thornshade, Creambloom and Chocoberry 10, Ashwreath and Witherbloom 2, the other commons 1, base crops 0 (checked
2026-11-21). `gh data priorities` prints the current list.

**Effect weights.** `--weight EFFECT=N` (−100 to 100; ids as in `gh data effects`: `improved_harvest_boost`,
`harvest_boost`, `bonus_drops`, `harvest_loss`, ...). Leave them off for a plain maximize, or use measured values.
Guessed weights such as Harvest Boost 0.2, Improved Harvest Boost 0.3 and Harvest Loss −0.2 overvalue yield, because
yield effects scale only the crop-bundle drops, which are a fraction of a harvest's value (the mutation item is not
scaled).

Measured splits (website, 2026-10; the value of the effect as a share of a plain harvest of that plant):

| Split | Use for | Improved Harvest Boost | Harvest Boost | Bonus Drops | Harvest Loss |
|---|---|---|---|---|---|
| Shadevine | commons, uncommons, Soggybud | +0.117 | +0.078 | +0.107 | −0.078 |
| Jellybean | rare and above | +0.206 | +0.137 | ≈0 | −0.137 |

As options:
`--weight improved_harvest_boost=0.12 --weight harvest_boost=0.08 --weight bonus_drops=0.11 --weight harvest_loss=-0.08`
(Shadevine) and
`--weight improved_harvest_boost=0.21 --weight harvest_boost=0.14 --weight harvest_loss=-0.14` (Jellybean). Weights
are kept to two decimals, as on the site; a longer value is rounded and the solve says so. **On a full plot of a
common the split does not add buff crops**: the requirement crops already fill the plot (72 Gloomgourd spots and 28
Pumpkin and Melon), and the gain comes from where those crops sit. The catalog's layouts for the commons were
solved this way, so compare your solve with the catalog's row as well: for Gloomgourd the catalog layout beat a
plain maximize by 2.3% and a fresh 60-second split solve only tied it (Normal, every 2, 50 seeds, 2026-11-22), and
giving up spots for buff crops was 8% worse. The Shadevine split was measured on a common and suits uncommons too,
whose value is also mostly crop drops. Checked 2026-11-21: on a full Duskbloom plot (uncommon) the Shadevine split
beat the
Jellybean split by 0.7% ("worse" for Jellybean), and on Magic Jellybean (rare) the Jellybean split beat a plain
maximize by 11.6%.

- **Immunity** needs no weight of its own in most designs; it works by cancelling the three negative effects (Harvest
  Loss, XP Loss, Water Drain). `--weight immunity=0.1` is accepted if a design should value it directly.
- **No coin value:** Water Retain and the XP effects. The XP effects change Farming XP, a leaderboard metric, so weight
  them only when the player ranks or plays for Farming XP (and measure with `--by xp`).
- **Measuring your own:** run a plot with the effect forced on (a script calling `forceEffects`, fine for measuring
  but banned under leaderboard rules) and without it, with `gh compare`; the coin difference per harvest divided by
  the plain harvest value is the weight.
- Weights make solves slower and usually end `FEASIBLE`; see the time-limit advice above.

**Buff crops.** With weights on, the solver may place effect sources anywhere, not only where requirements need them.
`--buff-crops` sets which: by default every base crop that gives an effect plus every mutation whose priority is 0;
`--buff-crops none` allows none (the effect value then comes only from requirement crops). To let it use a mutation
the player has plenty of as a buff source, give it `--priority KIND=0` or list it in `--buff-crops`.

**Locks.** `--lock 0,0=wild_rose` (top-left cell for larger kinds, repeatable) fixes a plant; the solver works around
it, counts it toward requirements, and does not count its priority. Use it to keep a plant the player will not move,
or to build a design around a special plant. A locked solve is not offered to the public cache.

**Unique crops.** `--unique N` (0 to 10) asks for at least N of the 12 crop groups on the grid; the result's
`uniqueCrops` says which were achieved (Creambloom `--unique 6`: 6 achieved, score still 4). It is for players whose
goal counts unique crops; it is not offered to the public cache.

## The design loop

The loop: solve, check, simulate, adjust, and keep a change only when `compare` says "better". The example below was
run end to end on 2026-11-21 (tool 37a87a17b1f9bb70, solver 2026.11.19.1) for a Duskbloom player with a full plot on
3 plots, online every 2 cycles, Ironman (the solves were run with `--no-contribute` added, as tests).

1. **Solve, plain and weighted.** `gh solve --target duskbloom --time-limit 20 --out dusk-plain.json` gave 16 spots,
   score 4, `FEASIBLE` with the score proven, using 23 Sunflower, 19 Moonflower, 13 Shadevine and 10 Dustgrain.
   `gh solve --target duskbloom --weight improved_harvest_boost=0.12 --weight harvest_boost=0.08 --weight
   bonus_drops=0.11 --weight harvest_loss=-0.08 --time-limit 60 --out dusk-weighted.json` gave 16 spots, score 4.80,
   with every spot holding Bonus Drops, 12 Harvest Boost and 4 Immunity plus Improved Harvest Boost
   (`effectsOnTargets`), using Wild Rose, Brown Mushroom and Cocoa Beans as buff crops.
2. **Check.** `gh layout check <code> --brief` read `"targetsThatCanSpawn": "16 of 16"`, `chancePercent` 28.75,
   `"spawnsOutsideTargets": "none"`. Every target must spawn and no rival should appear; `problemTargets` and `why`
   say what is missing where one cannot.
3. **Simulate.** `gh run <code> --plots 3 --stock plenty --every 2` made 25.7M coins a day at 99.4% uptime and
   `perDay.itemsUsed` of 10.1 Dustgrain and 9.4 Shadevine (the decaying inputs it must be resupplied with; with
   `--stock plenty` nothing runs short, so `itemsUsed` is the design's real upkeep). Read `uptime.firstFailure` when
   uptime is low. The upkeep depends on the re-placement policy: with `--policy placedUpkeep=replaceBeforeDecay` a
   12-spot Duskbloom layout used 1.89 Shadevine a day against 2.58 under the default. Quote `itemsUsed` under the
   policy you compare with, and name it. A solve's `--out` file can be passed wherever a layout is expected, in
   place of its code.
4. **Compare at the player's frequency.**
   `gh compare plain=<plain code> weighted=<weighted code> --plots 3 --stock plenty --every 2` gave 22.76M against
   26.07M median, +14.7%, verdict "better". Keep the weighted layout.
5. **Adjust and re-compare.** `gh layout edit <code> --swap brown_mushroom=nether_wart` printed a new code; `compare`
   against the weighted layout gave identical numbers, verdict "tie", so the edit was not kept. A Jellybean-split solve
   (`--weight improved_harvest_boost=0.21 --weight harvest_boost=0.14 --weight harvest_loss=-0.14 --time-limit 20`)
   came out 0.7% "worse"; also not kept.
6. **Sweep the keeper with the upkeep policy the player will use.**
   `gh sweep <code> --plots 3 --stock plenty --every 1,2,4,12 --policy placedUpkeep=replaceBeforeDecay` gave 28.8M,
   26.2M, 22.5M and 12.3M a day at every 1, 2, 4 and 12, uptime 100%, 99.8%, 98.9% and 82.3%.

Treat a "tie" as no difference and a gain under about 0.3% as not worth a change the player has to make. Give the
player the Designer link from `layout.links.designer` to look at the layout, and say what it costs per day in inputs.

## Designs the solver can't score

Some objectives are outside the solver: Chorus Fruit teleporting and overflow, Blastberry explosions and Shellfruit
hits, input upkeep and input ratios, long absences, buff placement around a special plant, ground swaps, and the
mutations it refuses (Shellfruit, Jerryflower). For these:

1. **Make candidates by hand.** Start from a solver layout or a design in [designs.md](designs.md) and change it with
   `gh layout edit` (`--set`, `--clear`, `--target`, `--swap`, `--rotate`, `--mirror`, `--nudge`), or write a
   picture-form layout JSON when many cells change. `gh layout show <code> --cells` prints the cell-list form to start
   from. The picture form is 10 strings of 10 characters with a legend, lower case for plants, upper case for targets,
   `.` for nothing:

   ```json
   {
     "rows": ["bbabbbawww", "bAaAaAawcw", "aaababawww", "bAbAaAawww", "baaabbawcw",
              "bAbAbAawww", "aaaaaaawww", "wwwwwwwcww", "wcwwcwwwww", "wwwwwwwwww"],
     "inputs": { "a": "chloronite", "b": "magic_jellybean", "c": "cindershade", "w": "nether_wart" },
     "targets": { "A": "chorus_fruit" }
   }
   ```

   This one is the catalog's main Chorus Fruit design with every free cell filled with Nether Wart. `gh layout check`
   passed it (9 of 9), and `gh compare main=<code> filled=chorus-filled.json --plots 3 --stock plenty --every 1` gave
   1.70M against 44.45M a day (−96%, 2026-11-21): grown Chorus Fruit had nowhere empty to teleport to and destroyed
   inputs and each other (`gh events chorus-filled.json --stock plenty --cycles 300 --kind destroyed,teleported`).
   Check passes say nothing about such losses; only the simulation shows them.
2. **Useful structures.**
   - Full-ring 1 × 1 mutations (requirements summing to 8) cannot touch each other or the edge; the maximum is usually
     a 4 × 4 lattice of 16 spots.
   - In a lattice, most of the cost difference comes from which input kinds sit in the cells shared by 4 spots.
   - Diagonal patterns such as (row + 2·col) mod 5 give every interior non-spot cell exactly two spot neighbours,
     useful for Blastberry and Turtlellini designs.
3. **Score by simulation.** `gh compare` the candidates with identical settings at the player's frequencies; for
   designs whose point is a long absence, use that frequency (`--every 96` is about a week at maximum stats; check
   `hoursBetweenLogins`). For flows (several steps, scripts), write a flows file ([flows.md](flows.md)) and compare
   files.
4. **Keep the best and say what it costs** next to the simplest design. A 1% gain that adds daily chores may not be
   worth it to a player.

## Lessons

- **Mechanics, not layouts.** Some costs come from game mechanics that no layout fixes: Devourer roots, Blastberry
  self-explosion (unless harvested in a batch), Startlevine's decaying Blastberries, Glasscorn's harvest window and
  Chorus overflow. Say so rather than search for hours.
- **The solver's Chorus layout is not the best Chorus layout.** Measured 2026-11-21: the solver's 16-spot Chorus
  maximize made 21.4M a day against 44.4M for the 9-spot hand design (3 plots, every 1, `--stock plenty`), because
  grown Chorus park on empty spawn cells. Never fill free cells on a Chorus plot (see above).
- **Effects matter more than the old advice said.** The earlier rule "on a full plot, for most non-common mutations a
  plain maximize is nearly as good" did not hold on 2026-11-21: the Shadevine split gained 14.7% on a full Duskbloom
  plot and the Jellybean split 11.6% on a full Magic Jellybean plot (both `compare` "better", 3 plots, every 2). Solve
  with the matching split as well as plain, and compare.
- **Cheaper inputs.** A layout's real cost is the inputs it uses up (`perDay.itemsUsed` with `--stock plenty`).
  Price each input ([economics.md](economics.md)), turn the costs into priorities (100 for the most expensive, at
  least 1, set for every input the layout could use), solve with Count = max, max−1, max−2 and max−4, and compare the
  candidates at the player's frequencies by output per supply plot-day. Earlier results (website, 2026-10): most max
  layouts were already efficient (gains under 1%); the wins were PlantBoy +9% (3 Snoozlings instead of 5 in the shared
  cells), Noctilume +2% (more Lonelily), Aloe +1% (15 spots, one fewer PlantBoy) and Zombud +1% (more never-decaying
  Fleshtrap). Dropping spots almost never paid.
- **Hybrids.** Hybrid flows often beat dedicated layouts. The Snoozling + Puffercloud hybrid made 31.5M a day against
  24.1M for 11 Pufferclouds (Normal, website, 2026-10-19), because it also harvests the Snoozling inputs. Some players
  don't want hybrids; ask, and say what skipping them costs.
- **Proven maxima per plot:** Thunderling 13, Puffercloud 11, Stoplight Petal 4 (re-proven `OPTIMAL` 2026-11-21); 16
  for most full-ring 1 × 1 mutations.

## Contributing to the public cache

After each solve, the solver offers the finished layout to the public SkyShards cache of solved layouts
(`api.skyshards.com`), so other players get better answers from the site; the cache stores it only when it beats the
stored layout for the same problem. This is the site owner's default. What is sent: the problem (unlocked cells,
targets, priorities, effect weights, buff crops) and the resulting layout (placements and mutations), with the
solver's version; no player name or account. Only solves of the whole 100-cell plot (or a Gloomgourd-only Max solve)
without locks or unique crops are offered. The result's `contribution` says what happened (offered, accepted, not
stored, or off).

Tell the player once, the first time you solve for them. To turn it off for one solve pass `--no-contribute`; to turn
it off for good, set `"contribute": false` in the solver's `config.json` (in the solver folder `gh doctor` prints).
