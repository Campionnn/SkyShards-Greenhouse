# Greenhouse mechanics (how the simulator models the game)

This file describes what the simulator in `greenhouse.mjs` (the engine of the Simulator on greenhouse.skyshards.com)
does each cycle: time, the order inside a cycle, spawning, requirements, effects, water, decay, harvests and drops, the
special mutations, player techniques, and the economy needed to read a result. It also lists the changes to the game
model that make older measured numbers stale. Statements are the simulator's behaviour unless marked **Game
observation**, which means something seen in the real game; where the two differ, the difference is stated. The
per-mutation numbers are not here: `gh data table` prints every mutation on one line, `gh data show <id>` one kind in
full, `gh data effects` every effect and who gives it, and `gh data list` every id. Flows and policies are in
[flows.md](flows.md), script functions in [scripts.md](scripts.md), leaderboard rules in
[leaderboard.md](leaderboard.md).

Contents: Reading the data commands · Time · Cycle order · Spawning · Requirements · Effects · Water · Decay · Harvest
and drops · Special mutations · Techs · Economy and prices · Model changes

## Reading the data commands

`gh data table` gives one line per mutation, for example
`"blastberry": "rare | needs 5 chocoberry + 3 ashwreath | 1x1 sand | stages 6 | decay 3d after helping 8 | weight 25 | gives immunity, improved_harvest_boost, xp_loss"`.
`gh data show <id>` gives the same as JSON fields (`requirements`, `size`, `ground`, `growthStages`, `spawnWeight`,
`requiresWatering`, `decay`, `givesEffects`, `lootMultiplier`, `drops`, `npcPrice`, `requiredBy`) plus the wiki's
`harvestInfo` and `growingInfo` notes where they exist. How to read them:

- **needs** (`requirements`): counts of plants in the **ring**, the 8 cells around the plant (the 12 around a 2×2, the
  16 around a 3×3). A multi-cell input counts once per ring cell it covers. Details under Requirements. "needs special:
  ..." means a rule of its own, explained under Special mutations: `requires_zero_adjacent` (Lonelily),
  `explode_turtlellini_with_blastberry` (Shellfruit), `all_positive_crop_effects` (Godseed), `grow_the_jerryseed`
  (Jerryflower).
- **size** `2x2` or `3x3`: the plant is anchored at its top-left cell, which is the cell a layout names.
- **ground**: the block every cell of the footprint must stand on for the plant to spawn.
- **stages** (`growthStages`): one stage per cycle. 0 means fully grown the moment it appears.
- **decay** "3d after helping 10": a 3-day timer, and the plant may only decay once it has helped make 10 spawns
  (its minimum mutations); until then the timer is extended 24 hours at a time. "5d" alone means no minimum: it decays
  on its timer. "never" means it never decays. Details under Decay.
- **weight** (`spawnWeight`): what the spawn roll uses. Alone on a cell the chance per cycle is weight × (1 +
  Bioanalysis) ÷ 100, so weight 25 gives 28.75% at the maximum +15%. Weight 0 never spawns by roll.
  `gh layout check` prints the real chance per target as `chancePercent`.
- **gives** (`givesEffects`): effects passed to the 4 cells that share an **edge** with the plant, not the diagonals.
  Requirements use the 8-cell ring; effects use edges only.
- **water** (`requiresWatering`): true means a spawned plant of this kind drinks while growing and can dry out. Placed
  items never drink; every planted base crop drinks.
- **loot multiplier** (`lootMultiplier`): scales the armor rare-crop chances and the Farming XP of a harvest.
- **drops**: the mutation item (1 for most kinds) plus the crop bundle before Farming Fortune and yield.

What `data show` does not explain, and this file does: Ashwreath's weight scaling with extra Nether Wart, Godseed
rolling first, Zombud shutting out other kinds, the Devourer root rules, Fleshtrap's hunger, the All-in Aloe reset
chances and stage multipliers, and how blasts treat Blastberries and Shellfruit.

## Time

- A player has 3 plots of 10×10 cells, all on one shared clock. One growth tick is a **cycle**.
  Cycle length = 14,400 s ÷ (1 + 0.0025 × crop growth + 0.001 × speed + upgrade bonus + 0.025 × unique crops).
  `gh docs stats` lists the stats and their ranges.
  - Unique crops = min(10, distinct base-crop groups planted and not dried out, on all plots, + Flora level). The two
    mushrooms count as one group, as do Sunflower and Moonflower. At Flora 10 the term is always full.
  - The upgrade bonus is 0.05 × tier for tiers 0–8 and 0.5 at tier 9.
  - At the default stats, which are the maximums, a cycle is **6,302 s (1.75 h)**, about 13.7 cycles a day; every
    `run` prints it as `hoursPerCycle`.
- **Game observation (Oct 2026):** a tick took about 6,500–6,900 s in game.
- **Online cycles.** The player is online every N cycles (`--every N`) or during set hours (`--online 7-9,18-23`).
  Harvests, watering, re-placing, step changes and gate chores happen only on online cycles; a fully grown plant waits
  in place until then. Plants grow offline: the tick runs every cycle.

## Cycle order

Each cycle runs the game tick on every plot (in plot order), then, on online cycles only, the player session on every
plot. `gh trace <layout> --cycle 12 --stops all` lists every stop of one cycle in order, with what each caused;
`gh inspect <layout> --cycle 12 --stop N` shows the plot right after stop N.

**Tick phases** (per plot):
1. **Destruction:** each existing Devourer root rolls 0.4 to spread (roots made this tick wait); each growing Chorus
   Fruit teleports.
2. **Effects:** held effects are recomputed (edge neighbours, then Effect Spread relays).
3. **Growth:** pick-up rights from the last session end, a Shellfruit formed since the last tick locks its effects, a
   placed Blastberry primes. Each growing plant then gains one stage unless it is dried out, has a pending water skip
   or is gated. This phase also rolls the All-in Aloe reset, wraps Glasscorn from 8 to 1 (keeping the effects it
   locked when it matured) and rolls a growing Devourer's own root. Effects lock when a plant reaches full growth.
4. **Soggybud:** Soggybud draws water from its neighbours.
5. **Water loss:** water loss, skip rolls and drying out (see Water).
6. **Spawn roll:** every empty cell makes one roll.
7. **Decay timers:** timers count down; expired plants decay or get 24 h more.

**Session phases** (per plot, online cycles only), as `trace` names them:
1. Player arrives (an event marker)
2. Water: every plant to 100, except Soggybud
3. Wake, vacuum, discharge, feed: wake Snoozling, vacuum the Cheesebite rat, discharge Thunderling, feed Fleshtrap,
   set the time for Noctilume
4. Break Devourer roots
5. Harvest spawns
6. Harvest and replant base crops (default `leaveUntilDecay`: nothing)
7. Check exits / change step
8. Harvest after the step change
9. Re-place the layout: clear Dead Plants, break or harvest spawns blocking layout cells, re-place missing layout
   plants (skipped on a step-change session and when `replaceDecayed` is off)
10. Replace placed items before they decay (`placedUpkeep`)
11. Clear target cells: break other kinds' spawns on target cells, harvesting grown ones
12. Fix target ground
13. Water what was just placed: every plant to 100 again

Held effects are recomputed after every session phase and every script hook. **Script hook order:** `onTick`, then
the controller's `onSession`; for each plot, the plot's `onSession`, the session phases, the plot's `afterSession`;
then the controller's `afterSession` (on the normal profile the surplus is sold here) and `onCycleEnd`. A phase a
script disables is skipped. Details in [scripts.md](scripts.md).

## Spawning

- **Every empty cell rolls once per tick**, not just target cells. Its candidates are every mutation whose
  requirements and ground the cell meets, plus the cell's target if it also meets them. A multi-cell candidate needs its
  whole footprint empty and on its ground. A target is only a label, so removing one doesn't stop spawns there: occupy
  the cell instead. A cell nothing was ever put on is air and spawns nothing; a cell emptied later keeps its ground.
- **Ground:** the `ground` of `data show`. The simulator sets the ground under layout plants and targets. A Chorus
  Fruit landing turns the cell to End Stone; the "Fix target ground" phase repairs target cells only while they are
  empty.
- **Chance:** each candidate's weight w is multiplied by (1 + b), b being Bioanalysis, then the cell makes one draw:
  chance = w(1 + b) ÷ max(100, Σ w(1 + b)). One draw picks at most one mutation, and the total never passes 1.
  - Alone at the maximum 15%: weight 25 gives 28.75% a cycle, weight 30 gives 34.5%, weight 20 gives 23%.
  - Candidates split the chance only when their boosted weights sum past 100, which at a 15% bonus means raw weights
    past about 87.
- **Priority rules:**
  - Godseed rolls first, alone, at w ÷ max(100, w) (5 × 1.15 = 5.75% at max); only on a miss do the others roll.
  - An eligible Zombud shuts every other kind out: that cell can only grow a Zombud (28.75% at max).
  - Ashwreath's weight depends on the Nether Wart in its ring: 15 with 2, 22.5 with 3, 30 with 4 or more. On the
    45-spot Ashwreath catalog layout `gh layout check <code> --brief` shows the three as
    `"chancePercent": [25.87, 17.25, 34.5]`.
- **On spawn:** a plant starts at stage 1. Kinds with 0 stages (the nine commons, Lonelily among them, and
  Turtlellini) appear fully grown: they lock their effects at the end of the spawn phase and can be harvested in that
  cycle's session. Shellfruit, also 0 stages, never spawns by roll; it comes only from blasts.
- **Rival:** a spawn standing on a target labelled for another mutation. "Clear target cells" breaks it, or harvests it
  if fully grown (`clearTargetBlockers`).
- **Step changes:** a spawn sitting on the next step's input cell for the same kind is kept and keeps growing
  (`spawnsFillLayoutInputs`, see `gh docs config`; policy `layoutInputSpawns: "keep"` stops it being harvested unless
  it would decay before the next session). Any other spawn that a new layout plant covers is harvested if grown and
  destroyed otherwise ("destroyed ... by step change"); spawns outside the new layout's plant cells stay. One that
  stays on a target cell of the new step labelled for another kind is then cleared in the same way at the following
  logins ("destroyed ... by blocking target"). So a flow that changes step often destroys what was still growing:
  one Soggybud flow lost 3,364 Soggybuds this way against 6,571 harvested (2026-11-21;
  `gh events <flows> --from 0 --cycles 2000 --kind destroyed --count` totals the losses by plant and cause, and
  `gh docs events` explains each cause). What to do about it is in [flows.md](flows.md).
- **Script placements:** `plot.place` plants a base crop for free (Fire too), or puts down a fully grown item paid from
  stock, and sets the cell's ground to the plant's. A mutation item broken before the next tick is returned (see
  Blastberry, Pick-up); Fermento is not. Breaking a Dead Plant always gives the Dead Plant item back.

## Requirements

- Requirements count **neighbouring plants in the ring** around the spot (around the whole footprint for 2×2 and
  3×3). A 2×2 input touching 2 ring cells counts 2. Growing plants, spawned mutations at any stage, placed items and
  Dead Plants count; dried-out plants don't. Requirements read the plot as the tick found it, so a spawn of this tick
  never counts for a neighbour.
- **Full rings:** a 1×1 mutation whose requirements add up to 8 needs all 8 ring cells to be inputs. So it:
  - can't sit on the plot edge, where its ring has fewer than 8 cells;
  - can't touch another spot of the same kind, because no mutation requires itself;
  - can have at most 16 spots per plot (a king-move-independent set in the 8×8 interior).

  This applies to Blastberry, Chloronite, Cheesebite, Puffercloud and Zombud (Dead Plants count), among others.
  Measured maxima from the solver (2026-10-26): 16 for most 1×1 epics and rares; Thunderling 13, Puffercloud 11,
  Stoplight 4, Snoozling 4, PlantBoy 4, Noctilume 9, Glasscorn 9, Godseed 8, All-in Aloe 16.
- **Lonelily** (weight 0.6, 0.69% a cycle at max) needs zero plants in its ring, counting anything: dried-out plants,
  Dead Plants and roots too. Every cell rolls against the plot as the tick found it, so neighbouring Lonelilies can
  spawn on the same tick and an empty plot fills densely (up to 100 spots). A plant standing next to a cell stops new
  ones there.
- **Godseed** needs all 6 of its positive effects (Improved Harvest Boost, Improved Water Retain, Improved XP Boost,
  Immunity, Bonus Drops, Effect Spread) received somewhere on its empty 3×3, from givers other than Godseed. A relay
  passing on a Godseed's effects counts, but a Godseed's own effects can't make another Godseed eligible.
  **Game observation:** in game it spreads like a weed into open neighbouring space; the simulator models no spreading.
- To see why a cell can't spawn something, `gh inspect <layout> --cycle N --cell R,C` prints its Sanity Check:
  `canSpawn` with `chancePercent`, and `cannotSpawn` with a `why` such as "needs 2× Wheat (have 0)".

## Effects

- Every plant gives its effects to its 4 edge neighbours (not diagonals); a multi-cell plant gives from each of its
  cells. A plant never holds its own effects. `gh data effects` lists who gives what.
- **Effect Spread** (givers: `effect_spread` in `gh data effects`):
  - **Who relays:** a plant that *holds* Effect Spread, i.e. one edge-adjacent to a giver. It passes everything else it
    holds to its 4 neighbours, and relays chain through any number of holders in any direction. Effect Spread itself is
    not relayed, so a giver relays only if it sits next to another giver.
  - **What blocks a relay:** empty cells receive but never relay; Fire receives and relays nothing; dried-out plants
    receive but neither give nor relay. A lone Wild Rose's 4 neighbours are diagonal to each other, so they don't
    connect: a relay network needs lines of touching givers.
  - To check: a Shadevine target with Cactus and Sugar Cane beside it, a Wild Rose above it and a Potato above the Wild
    Rose holds `harvest_loss` and no Immunity (the lone Wild Rose does not relay); add a second Wild Rose beside the
    first and `gh layout check` shows `immunity` on the target and `harvest_loss` gone.
  - Only water at −100 or below makes a plant dried out, so a crop a script just placed (water 0) gives and relays at
    once.
- **Immunity** strips negative effects from the holder's own effective set, though it still relays the negatives it
  holds. An improved effect hides its base version; they don't add.
- **Locking:** effects lock when a spawned or planted plant reaches full growth. A plant harvests with its locked set,
  so a buff must be present through the tick in which it becomes fully grown. Placed items never lock (they are never
  harvested). Exceptions: All-in Aloe always uses what it holds at harvest (why the Blastberry tech works); a new
  Shellfruit locks only at its first tick; a Glasscorn **matures** the first time it reaches stage 7 and keeps that
  locked set for good, through every wrap from 8 to 1, so neighbours can no longer buff or debuff it (see Special
  mutations).
- **Yield multiplier** = 1 + Plant Yield (0.2 at max) + 0.025 × unique crops (0.25 at 10) + 0.3 Improved Harvest Boost
  (or 0.2 Harvest Boost) − 0.2 Harvest Loss. It multiplies the crop bundle together with Farming Fortune × (1 +
  Evergreen). It does not scale mutation items, Ethereal Vine or other rare drops.
- **Bonus Drops** gives one Harvest Bounty roll per harvest (see Harvest and drops).
- **Measured effect values** (share of a plain harvest, Oct–Nov 2026):
  - **Shadevine** (94.3k plain): IHB +0.117, HB +0.078, Bonus Drops +0.107, Harvest Loss −0.078. Use this split for
    commons and Soggybud.
  - **Magic Jellybean** at stage 120 (about 7.08M): IHB +0.206 (1.46M), HB +0.137, Harvest Loss −0.137, Bonus Drops ≈ 0.
    Use this split for high-value mutations.
  - **Chorus Fruit** ≈ 645,202 × c + 32,604 coins (default stats). Its Harvest Loss on neighbours makes cells next to
    Chloronite (Immunity) worth more.

## Water

- **Who drinks:** every planted base crop and every spawned mutation with `requiresWatering`. Placed mutation items
  never drink and never dry out. Soggybud draws from neighbours instead (below).
- **Loss:** a flat 20 a cycle, with no roll: × 1.3 with Water Drain, ÷ 1.5 with Water Retain or ÷ 2 with Improved
  Water Retain. A plant drinks on every tick it is not fully grown, including ticks it skips or is gated, and on the
  tick it reaches its last stage; 0-stage kinds never drink.
- **Below 0:** each drinking tick rolls `negativeWaterSkipChance` (0.5, `gh docs config`) to skip the next stage. The
  real chance is unknown, so 0.5 is a guess.
- **Dried out** at −100 or below: the plant stops growing, giving and relaying effects, counting as an input and
  counting as a unique crop, until watered. It still receives effects, decays and blocks Lonelily.
  `gh events <layout> --policy watering=never --first --kind driedOut` shows the first ones (cycle 4 for the Sugar Cane
  of the 16-spot Jellybean layout).
- **Starting water:** every new plant starts at 0. Starting layouts are watered at set-up, and with `watering: toMax`
  the session waters every plant to 100 twice ("Water", then "Water what was just placed"). So only plants a script
  places after the session (`afterSession`, `onCycleEnd`), or a run with watering off, start the next tick unwatered.
  From 0 such a crop dries out after 5 drinking ticks; call `p.waterIt()` or `plot.water()` to prevent it.
  `gh inspect <layout> --cycle 1 --stop 4 --cell R,C` shows a watered crop at `"water": "80 of 100"` right after the
  first water-loss phase.
- **Soggybud** can't be watered. Each tick it takes up to `soggybudWaterPerNeighbour` (1.4, the default and the
  leaderboard value) from each distinct ring neighbour that holds water above 0 (planted crops and mutations that
  require watering; not Soggybud, Dead Plants or roots). Its stage = floor(water ÷ 10) (`soggybudWaterPerStage`), with
  water capped at 100.
- **Game observations (Oct 2026)** where the game differs from the simulator:
  - Cactus, Cocoa Beans, Nether Wart and both mushrooms need no water in game (their water stays at 100); the
    simulator waters every planted base crop.
  - Loss looked like a flat 20 a stage (10 with Improved Water Retain), which the simulator now uses.
  - A skipped stage used no water in game; the simulator drains on skipped ticks too.
  - A stage that would reach −100 halted the crop instead, so a crop at 0 grew 4 more stages unwatered; in the
    simulator it grows at most 5 (fewer after skips).

## Decay

- **Timer:** a plant's decay timer starts at placement or spawn, growth time included, and counts down in seconds, so
  its length in cycles depends on the cycle length. A Glasscorn wrap doesn't reset it. A timer expiring on a harvest
  cycle is lost before the session, because decay runs in the tick.
- **Minimum mutations:** at expiry a plant decays only if its minimum is used up; otherwise it gets another 24 h,
  repeatedly. Each spawn credits the inputs in its ring that it needed (which ones, when more stand there, follows
  `mutationCreditOrder` in `gh docs config`).
  - The count is a **pool per plot and kind**, made of that kind's plants that have helped at least one spawn and are
    fully grown (placed items count as grown). So inputs feeding busy spawners decay on their timer.
  - A plant with a numeric minimum that has never helped keeps its own full count, so it is extended 24 h for ever.
    This covers idle inputs, spawned mutations left standing, and Dead Plants left by decay.
  - No minimum ("5d" alone in `data table`, `"minimumMutationsFirst": null` in `data show`) means the plant decays on
    its timer alone.
  - `gh inspect <layout> --cycle N --cell R,C` shows a plant's `decay` with `cyclesLeft`, `whenTimerRunsOut`,
    `mutationsStillToHelp` and its `pool`.
- **What a decayed plant becomes:** a Dead Plant in place, with a fresh 3-day timer and minimum 10. It blocks spawns
  and counts as a `dead_plant` input (for Witherbloom and Zombud). "Re-place the layout" clears it at the next session
  when `replaceDecayed` is on (the default) and the layout doesn't put a Dead Plant there; clearing gives one Dead
  Plant item. A Dead Plant that itself decays leaves an empty cell, which happens only if it has helped Witherbloom or
  Zombud spawns.
- A decaying primed Blastberry explodes. A decaying spawned Zombud turns its ring's Dead Plants into Zombud items.
- **Never decays** ("never"): Magic Jellybean, Fleshtrap, All-in Aloe, Fire and Fermento, placed or spawned. They cost
  only their first placement, unless something destroys them.
- **Policies:** `placedUpkeep: replaceBeforeDecay` replaces placed items before they would decay (it skips primed
  Blastberries and never borrows); `replaceDecayed` re-places missing layout plants at each session. `gh docs
  policies` lists them; see [flows.md](flows.md).
- **Example:** Chloronite (3-day timer, minimum 8) rots once its pool is used. In the Chorus layout each spawn uses 5
  Chloronite, so it dies at about cycle 42 and spawning stops. That is why a week offline earns the same as about 4
  days (measured). `gh events <chorus layout> --first --kind decayed --item chloronite` shows 23 Chloronite decaying
  at cycle 41 (2026-11-21, tool 37a87a17b1f9bb70, empty stock so nothing is re-placed).

## Harvest and drops

- Harvest policies: `spawnedHarvest` is `whenFullyGrown` (default), `beforeDecay` or `never`; base crops use
  `baseCropUpkeep`: `leaveUntilDecay` (default), `harvestWhenGrown` or `harvestBeforeDecay`. See `gh docs policies`.
- **A harvest gives** (the `harvested` event lists it, for example
  "Harvested Chorus Fruit at (1,3): 76,958 Potato, 89,784 Carrot, 102,610 Sugar Cane, 1 Chorus Fruit, 1 Ethereal Vine"):
  - the mutation item(s) (spawned mutations only), not scaled by yield;
  - the crop bundle × Farming Fortune × (1 + Evergreen) × yield multiplier;
  - **Ethereal Vine** on every spawned-mutation harvest, by rarity (common 0.15, uncommon 0.2, rare 0.25, epic 0.3,
    legendary 0.4) × (1 + Overbloom/100), separate from Bonus Drops;
  - **armor rare crops** on every harvest, base crops included: Cropie 0.2, Squash 0.12, Fermento 0.028, Helianthus
    0.016 for the worn set, × the harvested kind's loot multiplier × (1 + Overbloom/100) (2.86 at 186), at most 1 item
    per roll (`capRareCrops`). With `armorRareCropBug` (default on) Fermento and Helianthus armour roll only Fermento
    and Helianthus, not Cropie and Squash. Measured: Helianthus armour adds about 32.6k a harvest.
  - one **Harvest Bounty** roll if the plant holds Bonus Drops (`harvestBountyDrops` in `gh data effects`: Burrowing
    Spores 0.002, Ethereal Vine 0.05, Evergreen chip 0.03, Iridium 0.002, Overclocker 3000 0.0005, Overgrown Grass
    0.001, Synthesis chip 0.03). Not boosted by Overbloom. About 10k a roll at NPC prices; about 26k at Nov 18 2026
    Bazaar prices (half of it Burrowing Spores).
- **Game observation (Oct 2026):** 115 common harvests in game gave 2 Fermento and 0 Helianthus where the simulator
  expects about 9 and 5, so commons drop armor rare crops far less in game, though not never.
- **Mutation items are not scaled by yield**, matching a game patch that fixed "Plant Yield bonuses incorrectly applying
  to mutation items and Ethereal Vine drops" (confirmed in game 2026-11-18: a Shellfruit always drops 1). Config
  `legacyMutationYield: true` restores the old rule (about 1.45 items a harvest, 1.75 with IHB). Rankings elsewhere that
  show huge Shellfruit profits (+189M/day seen 2026-11-18) still use the old rule: they value 1.75 Shellfruit a harvest.
- **Item counts per harvest:**
  - Chloronite: by Mining Fortune. 4 at 2,000 or more, 3 at 1,000, 2 at 500, 1 at 100, rising evenly between those
    points, and Mining Fortune ÷ 100 below 100 (a chance of one), so **none at 0**. Measured on the catalog layout
    (17.5 harvests a day): 70.1 Chloronite a day at 2,000, 52.6 at 1,000, 35.0 at 500, 17.5 at 100, 8.8 at 50, 0 at 0.
    Chorus Fruit, Glasscorn and Startlevine are all built on Chloronite, so a player without Mining Fortune cannot
    feed them; ask for it. A run that grows Chloronite below 2,000 says what a harvest gives.
  - Magic Jellybean: × (1 + floor((stage − 12) ÷ 12)) from stage 12, max 10, and its crop bundle is × the same
    multiplier. So the items and crops of a harvest at stage 12 are a tenth of those at 120, stages 13–23 give no more
    than 12, and the per-harvest extras (rare crops, Ethereal Vine) are the same at any stage. The built-in harvest
    waits for 120 ("10 Magic Jellybean" in the event); a script can harvest from stage 12 (`p.harvestable` is true from
    then). Waiting is not better by default: measured 2026-11-20 at online every 4 cycles, picking at the first login
    from stage 12 made 15.8M coins a day against 14.3M for waiting until 120 (Ironman, default stats, 3 plots of the
    16-spot layout).
  - All-in Aloe: fragments × the stage multiplier (60 at stage 14), 9 fragments = 1 Aloe, so 6 Aloe and 6 fragments at
    stage 14. Its crop bundle is × the same multiplier.
  - Zombud: 1 per Dead Plant in its ring ("4 Zombud" in a typical harvest). Timestalk: exactly 1. Most others: 1.
- **Mutation Serendipity** (level 10 at the default stats, 0.1% a level): every harvested spawned mutation has a 1%
  chance to re-mutate in place as a fresh spawn of the same kind at stage 1 (fully grown at once for 0-stage kinds),
  with a new decay timer and water 0. It ignores requirements and credits no inputs. The event reads "Shadevine
  re-mutated (Mutation Serendipity) at (5,1)"; `gh events <layout> --first --text re-mutated` finds the first.
  A re-mutated plant upsets an exit that counts spawns or harvests, because the next round then has one target fewer
  to fill: a flow whose exits count exactly as many as the step has targets can stick on a step for good at level
  10 and run normally at level 0 (measured on a ranked flow, 2026-11-21: 23.3M coins a day at online every 6 with
  level 10 and 34.7M with `--stat mutationSerendipity=0`; see "Choosing exit conditions" in [flows.md](flows.md)).
- **Sowdust and Farming XP** are counted per harvest (no rolls), as `perDay.sowdust` and `perDay.farmingXp` in `run`.
  - Sowdust = 5 × round(base ÷ (5 × crop multiplier)) × (1 + Farming Fortune/100) per crop item of the unscaled
    bundle. Only fortune scales it: not yield, Evergreen or the Jellybean/Aloe stage multiplier.
  - Farming XP = 1600 × the kind's loot multiplier × XP effects (Improved XP Boost +30% or XP Boost +20%, XP Loss
    −20%) × (1 + Farming Wisdom/100), the same at any Aloe or Jellybean stage.
- **Ironman/NPC values:** mutation items count 0, so profit is crop drops only.
- **Example harvest values (NPC, Oct–Nov 2026):** All-in Aloe about 7.7M; Magic Jellybean at 120 about 7.08M;
  Shadevine about 94k; Shellfruit about 150k; Snoozling drops about 5.6M; Stoplight Petal (with drops) about 5.4M.

## Special mutations

- **All-in Aloe** (27 stages, never decays): harvestable at any stage but drops nothing below 4. Each time it grows
  out of stage 4 or higher it rolls a reset to stage 1: 3% leaving stage 4, rising 3% a stage (33% leaving 14).
  Stage multipliers: 1, 2, 3, 4, 6, 9, 13, 20, 28, 41, 60 for stages 4 to 14, then 86, 125, 182, ... up to 7,462 at 27.
  - **Best harvest stage:** 14 when checking every cycle. `aloeAutoHarvest` (default on, `gh docs config`) picks it
    from the time to the next session: about 14, 13, 11 or 8 for gaps of 1, 3, 6 or 12 cycles, and a run's notes say
    which ("All-in Aloe is harvested at about stage 11 here"). It is the best of the fixed stages too: at every 6,
    stage 12 made 1.3 to 1.8% less, 10 made 2.6% less and the wiki's 14 made 12.6% less (2026-11-22), so leave it on
    unless a comparison says otherwise (`--config aloeAutoHarvest=false --config aloeHarvestStage=N`). On the 15-spot
    catalog layout
    `gh events <aloe layout> --stock plenty --first --kind harvested` shows the first harvest at cycle 14 with "6 All-in
    Aloe, 6 All-in Aloe Fragment"; with `--every 4` it is at cycle 12 with "3 All-in Aloe, 1 All-in Aloe Fragment"
    (stage 12, multiplier 28). `--kind reset` shows the resets ("reset from stage 5 to stage 1").
  - It always harvests with the effects it holds at that moment, never locked ones.
  - **Upkeep:** a 16-spawner Aloe plot uses about 0.62 PlantBoy a day (measured). Its Jellybeans never decay.
- **Blastberry:**
  - **Priming:** a fully grown spawned one is primed. A placed one primes in the next tick's growth phase.
  - **Explosions:** any removal of a primed one explodes it: harvest (its drops are kept), a player break, decay, a
    Chorus teleport or overflow, a Devourer root. The blast hits the 8 surrounding cells: Blastberries are skipped, so
    blasts never chain; Turtlellinis count a hit; everything else is destroyed, Shellfruit, Dead Plants, roots and
    inputs included. Immunity doesn't help, so givers must stand outside every blast, or be placed after it.
  - **Pick-up:** a paid mutation item placed this session (layout, upkeep or `plot.place`) and broken before the next
    tick is returned to stock (`p.canPickUp` is true; the event reads "Removed Blastberry"). That is the legal way to
    use a Blastberry as a buff.
  - **Cost:** harvesting grown ones one at a time blows up their own spawner ring, about 4.5 Chocoberry per Blastberry.
    Batch-harvest all 16 after removing the spawners instead: about 1.9 (measured).
  - **Pair designs:** a figure of 106 Shellfruit a stage was measured when blasts still chained, before the no-chain
    rule (2026-11-20); without chains those designs make about half (53). The no-chain maximum is 171 Shellfruit a
    stage on 10×10 (342 touching pairs, 1 hit each; broken cells hold temporary Turtlellinis); see
    [designs.md](designs.md).
- **Turtlellini and Shellfruit:** each blast hit increments a Turtlellini's counter, and hits persist between rounds
  (`p.exploded` in scripts). On the 2nd hit it becomes a Shellfruit (0 stages, about 150k NPC a harvest), shown as
  "Turtlellini destroyed at (1,2) by blastberry (became shellfruit)" followed by "Shellfruit spawned at (1,2)". A
  Shellfruit is not a Turtlellini, so any later blast destroys it: harvest each one as it forms. It credits no inputs.
  - **Effects of a new Shellfruit:** until a tick passes it already has Harvest Boost, Improved Harvest Boost, Harvest
    Loss and Immunity, read live from its current neighbours (relayed ones too). Bonus Drops, XP and water effects
    start only after its first tick, when the growth phase locks everything it holds. So the +30% counts even if it is
    harvested the session it forms, but Bonus Drops need a buff standing through that tick. `gh inspect <flows> --cycle
    N --stop K --cell R,C` on a fresh one shows `"special": { "justAppeared": "until the next tick only harvest
    boost/loss and immunity work" }`.
  - **Zombud relay:** a placed Zombud (Bonus Drops and Effect Spread) on an emptied Blastberry cell gives the 4-hit
    middle cells of a 4×4 Blastberry grid Bonus Drops through their edge neighbours; the Bonus Drops count only after
    the Shellfruit's first tick. `p.effects` reads current held effects, even on locked plants.
  - **Drops per Shellfruit** (max stats, measured): 1 Shellfruit, about 34k Cocoa (35.4k with IHB), 0.87 Ethereal Vine,
    0.040 Fermento, 0.023 Helianthus. The current engine shows 29,317 Cocoa Beans for a Shellfruit harvested in the
    session it forms without a yield buff (`trace` below).
  - The shipped flow [shellfruit-loop.flows.json](../assets/shellfruit-loop.flows.json) shows the whole loop:
    `gh trace shellfruit-loop.flows.json --stock plenty --cycle 13 --plot 1 --skip-idle` lists each Blastberry harvest,
    its "Blastberry exploded", the Turtlellinis becoming Shellfruit and the script harvesting them.
- **Chorus Fruit** (spawns only on End Stone; fully grown 11 cycles after spawning):
  - **Teleporting:** on every tick it is still growing (not its spawn tick, but including the tick it becomes fully
    grown) it teleports to an empty cell, air included, and that cell's ground becomes End Stone; its old cell is free
    to spawn again. It never teleports into an occupied cell while empty cells remain.
    `gh events <chorus layout> --first --kind teleported` shows
    "Chorus Fruit teleported (1,1) -> (3,1), End Stone left behind" at cycle 1.
  - **Overflow** (`chorusOverflow`, default on): all growing Chorus jump at once, each to a different cell that was
    empty at the start of the tick. When there aren't enough, each extra one lands on a random occupied cell and
    destroys it, inputs included (a primed Blastberry destroyed this way explodes). In a Chorus collision the higher
    stage wins. So filling the free cells of a Chorus plot doesn't stop teleports; it takes away their targets and
    causes overflow. `gh events <chorus layout> --cycles 2000 --from 0 --kind destroyed --text overflow` finds
    "Chloronite destroyed at (3,4) by chorus teleport (overflow)" (cycle 38, empty stock).
  - **Blocking:** grown Chorus park on empty spawn cells and block them until harvested. More spawners or Cindershade
    buffs help; a Blastberry buff loses at 7+ spawners because overflow explodes it (measured).
- **Devourer:** a Devourer rolls 0.4 to put out a root only on a tick it grows a stage (not when dried out, skipping,
  gated or fully grown); this roll happens in the growth phase. Each existing root rolls 0.4 every tick in the
  destruction phase. A root goes into a random ring cell that has ground (not air, not a root or a Devourer) and
  destroys whatever stands there; every ring cell of a Devourer is a required input. "Break Devourer roots"
  (`gate.clearRoots`) breaks roots only on online cycles. On the 16-spot catalog layout `gh trace <devourer layout>
  --cycle 1 --stops tickPhase,sessionPhase --skip-idle` shows "Zombud destroyed at (6,3) by devourer root" in the
  growth phase and "Broke a Devourer root at (6,3)" in the session.
  - **Cost:** about 6 Puffercloud/Zombud inputs per Devourer at interval 1, more at longer intervals. Measured before
    the 2026-11-20 change that limited a Devourer's own root rolls to growth ticks. Re-measured 2026-11-21 with tool
    37a87a17b1f9bb70: `gh run <devourer layout> --stock plenty` used 31.06 Zombud and 29.7 Puffercloud a day for 10.19
    Devourers harvested, about 6 inputs per Devourer.
  - **Fix:** no layout prevents it. Don't re-place ring inputs while it grows (policy `onlyReplaceForEmptyTargets`).
- **Glasscorn:** fully grown at stage 7; harvest at 7 or 8. If it grows past 8 it wraps to 1 (its decay timer is not
  reset), and it drinks again after the wrap.
  - **Maturity:** reaching stage 7 the first time matures it: the effects it holds then are locked for good. A wrap
    keeps them, and from then on its neighbours can neither buff nor debuff it: every later harvest (back at 7 or 8)
    and its water loss on later laps (Water Retain / Water Drain) use the set it matured with. So buffs must stand
    through the tick it first reaches 7; adding or moving buff crops after that does nothing for that Glasscorn, and
    removing them costs nothing. In scripts `p.activeEffects`, `p.hasEffect` and `plot.effectsAt` give a matured
    Glasscorn's locked set, `p.lockedEffects` the same, while `p.effects` still shows what its neighbours give now.
    `gh inspect` shows the status "Matured - growing back to stage 7 with its locked effects" and a `matured` line.
  - **Output by login rhythm:** its output does not fall steadily as logins get rarer: it depends on
    whether visits keep landing on stage 7 or 8. Coins a day for 3 stocked plots of the catalog layout at maximum
    stats (Ironman, 5 seeds, 2026-11-22), by login every N cycles:

    | N | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 | 11 | 12 |
    |---|---|---|---|---|---|---|---|---|---|---|---|---|
    | M a day | 70.1 | 65.9 | 59.3 | 4.8 | 43.4 | 41.3 | 22.6 | 0.4 | 11.3 | 24.6 | 18.5 | 9.7 |

    So 1 to 3 is the safe range, 4 and 8 are dead, and 5 and 6 are a second good band that only holds on a precise
    rhythm: a login one cycle early lands on 4. For a player who says "about 8 hours" (between 4 and 5 cycles) that is
    the whole answer. With other growth stats the cycle is a different length, so measure at theirs. `gh events
    <glasscorn layout> --stock plenty --policy spawnedHarvest=never --first --text "reached stage 1" --kind advanced`
    shows the first wraps at cycle 8.
- **Gates** (the plant stops growing until the chore is done; the "Wake, vacuum, discharge, feed" phase does them each
  session, switched by `gateInteractions` in `gh docs policies`). A gated plant shows a `growthBlocked` event such as
  "Snoozling not growing: asleep"; `gh events <layout> --kind growthBlocked --first` finds the first. With a chore
  switched off (`gate.dischargeThunderling: false` and the like) and no script doing it, the plant stops for good:
  the catalog Thunderling layout made 0 coins a day at 100% uptime that way, against 37.4M. `gh check` warns.
  - **Snoozling:** falls asleep on reaching stages 5, 10 and 15; it is woken.
  - **Thunderling:** gains 2,000 charge a stage and stops at 16,000 (8 stages) ("not growing: overcharged"); it is
    discharged each session. While stopped it still counts for requirements and gives effects. About 28k charge per
    grown plant (measured).
  - **Cheesebite:** a rat appears on reaching stages 4 and 7 ("not growing: rat"); it is vacuumed.
  - **Fleshtrap:** starts at hunger 0 and can't grow until fed; uses 1 a stage (`fleshtrapHungerPerStage`); each
    session's feeding adds 6 (`fleshtrapFeedHunger`). Its feeding bonus drops are not modelled. **Game observation:**
    fed with Enchanted Raw Meat to 100%, then plain meat.
  - **Noctilume:** grows only on online cycles, when the player sets the time of day, never offline ("not growing:
    waiting for the player to set the time").
  - **Jerryflower:** never spawns (weight 0) and has no gate in the simulator. **Game observation:** it stops at stage 5
    until fed 10 Move Jerry.
- **Zombud:** at harvest the player fills its empty ring cells with Dead Plants from stock (without going into debt),
  then every Dead Plant in the ring becomes another Zombud item and is used up. Its Fleshtrap inputs never decay.
  So a run shows about four Zombud items per harvest ("34.7 plants harvested a day gave 141 items a day"), and
  Zombud items made are close to Dead Plants used: Dead Plants are the real limit ([tool.md](tool.md), "Reading
  upkeep").
- **Soggybud:** grows by water drawn from neighbours, not by cycles (see Water).
- **Startlevine:** its placed Blastberry inputs explode when they decay, destroying Cheesebites and growing
  Startlevines; other Blastberries are spared. About 25% of spawns lost, measured before the no-chain rule (2026-11-20).
- **Magic Jellybean:** 120 stages, never decays; see Harvest and drops for its item count.
- **Game observations, not modelled:** Puffercloud does area damage while growing; Timestalk spawns a clone (the
  simulator gives exactly 1 Timestalk); PlantBoy, Stoplight and Phantomleaf have harvest minigames (the simulator
  assumes a perfect player).

## Techs

Player tricks, modelled as players describe them.

- **Blastberry tech on All-in Aloe:** in the same online session, just before harvesting an Aloe, place a Blastberry
  next to it, harvest the Aloe, then pick the Blastberry back up. The Blastberry gives Improved Harvest Boost and
  Immunity, and the Aloe reads its effects at harvest. The yield multiplier goes to ×1.75. What it replaces depends on
  the layout: an Aloe holding only the Jellybeans' Harvest Loss is at ×1.25, but in the usual layouts a PlantBoy also
  gives it Harvest Boost, so it is at ×1.45 and the buff is worth about +21%. It works only within one session,
  because a Blastberry left across a tick is primed and breaking it then explodes its neighbours (the Aloe and its
  spawners). One version breaks an adjacent placed Magic Jellybean for room and so costs 1 Jellybean per Aloe. Under
  leaderboard rules `forcedEffects` is banned, so place the real Blastberry and pick it up.
  - Confirmed 2026-11-21 (tool 37a87a17b1f9bb70) on the 15-spot catalog Aloe layout with a 20-line `onSession` script
    that destroys a Jellybean beside each Aloe due for harvest, places a Blastberry there, harvests the Aloe and breaks
    the Blastberry: the Aloe harvested with `improved_xp_boost+improved_harvest_boost+immunity`, the stage-14 harvest
    rose from 615,664 to 743,043 of each crop, the Blastberry came back (`canPickUp` true), and
    `gh compare <aloe layout> aloe-tech.flows.json --stock plenty --stock blastberry=1000` gave +18.5% coins a day
    ("better", 20 seeds). With no Blastberry in stock the placement fails ("Short of Blastberry") and nothing changes.
- **Jellybean buffs:** before a Jellybean reaches full growth, swap adjacent cells to Cocoa Beans (Immunity) and Nether
  Wart (Improved Harvest Boost) so those effects lock at 120, then put the normal crops back. Worth +23% Jellybean
  coins on an older build (October 2026) and +39% at online every 2 on the catalog layout today (2026-11-21); the
  script and its measurement are under "Patterns that worked" in [scripts.md](scripts.md).
- **Regrow Aloe spawners:** re-place the PlantBoy/Jellybean scaffold around a harvested Aloe spot. Delaying the regrow
  never helped (measured).
- **Hybrids:**
  - A Snoozling spawner plus Puffercloud spawners on the same plot, rebuilding the Snoozling spawner only when no
    Puffercloud is growing. Best stop stage for new Pufferclouds: 9–14.
  - Jellybean and Shadevine on one plot.
- **Shellfruit 3-step loop:** grow 16 Blastberries (a 4×4 grid), place Turtlellinis all around (65 cells) and harvest
  the grown Blastberries, then replant the 16 in the same spots and break them when primed. Measured at 110 Shellfruit
  per loop for 110 Turtlellinis before the no-chain rule (2026-11-20). Re-measured 2026-11-21 (tool 37a87a17b1f9bb70)
  with [shellfruit-loop.flows.json](../assets/shellfruit-loop.flows.json): still 110 Shellfruit in the first loop on
  plot 1 (45 when the grown ones go off at cycle 13, 65 when the replanted ones go off at cycle 14), and about 253
  Shellfruit a day on 3 plots at every 1 (`gh run shellfruit-loop.flows.json --stock plenty`). Edge Turtlellinis keep
  their single hit into round 2.
- **Replanted Blastberry yield:** 4 Shellfruit when surrounded by 8 Turtlellinis that each touch at most 2
  Blastberries. The diagonal pattern (row + 2 × col) mod 5 = 0 gives every other interior cell exactly 2 Blastberry
  neighbours.

## Economy and prices

- **Ironman (default profile):** no Bazaar. Placements come from the player's own harvests, and a missing item leaves
  its cell empty. Profit is the NPC value of crop drops. Only base crops and Fire are always free; Dead Plants and
  Fermento come from stock, except under the leaderboard's ironman rules. See [economics.md](economics.md).
- **Normal profile** (`--profile normal`): the simulator buys shortfalls at instant-buy and sells surplus mutation items
  after each session at live Bazaar prices. `gh prices` prints the current prices and can save them to a file for
  repeatable runs (`--prices FILE`).
- Evergreen and Synthesis chips are valued at 150k NPC.
- **Bazaar examples (Oct 2026, stale; use `gh prices`):** PlantBoy about 976k, Snoozling about 3.25M, Noctilume about
  711k, Blastberry about 564k, Chloronite 204k (instant-buy), Magic Jellybean about 50k (sell offer).

## Model changes

Simulation numbers belong to the build they were measured on. These changes to the game model moved numbers; a figure
in this skill dated before one of them may no longer hold, and an undated figure should be treated as older than all
of them. `gh --version` prints the tool's `version` and its `leaderboardEngine` version; numbers measured with the tool
in this skill give the tool version they were taken with.

| On the site by | Change |
|---|---|
| 2026-10-13 | Effect Spread relays through any number of plants that hold it |
| 2026-10-28 | The leaderboard's "from nothing" number: the site's builder makes the starting items first |
| 2026-10-29, 2026-11-03 | Base-crop NPC prices cut (most by a third to a half); Lonelily spawn weight 6 → 0.6 |
| 2026-11-13 | Armor rare-crop chances scale with each kind's loot multiplier |
| 2026-11-18 | Mutation Serendipity (1% re-mutation per harvest at the default stats); a new Shellfruit gets Bonus Drops only after its first tick |
| 2026-11-20 | A Blastberry blast no longer chains into other Blastberries; water loss is a fixed 20 per cycle; a Devourer rolls for a root only when it grows a stage; Sowdust and Farming XP are tracked (the same at any Jellybean or Aloe stage) |
