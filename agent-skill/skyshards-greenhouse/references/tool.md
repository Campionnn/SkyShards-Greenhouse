# Using the greenhouse tool

This file is for the times the main file is not enough. It covers how the tool behaves, how to give it a layout or a
flows file, the scenario options and what each one does to a number, how to read `run`, `sweep` and `compare`, how to
find out why a run went wrong, how to read `rank`, `plan` and `upkeep`, the solver and network commands, and the
errors a reader will meet. Every command prints its own options with `gh help <command>`, and reference tables with
`gh docs <topic>` (`gh docs --find WORD` searches them all; `gh docs measures` says how each `--by` measure is
counted). This file does not repeat that material. It covers what those pages do not say: which option to use, what an
output means for the player, and what goes wrong. Measured numbers below were taken on 2026-11-21 with tool version
`736b73d5c1135deb`, on a computer with 8 logical cores, unless they name version `8f761c440ce2b05b` or
`9c20c3024cb7ff8b` (2026-11-21 and 2026-11-22, the same engine). They belong to that build.

Contents: How the tool behaves · Giving the tool a layout or a flows file · Scenario options and what they do to a
number · Reading a run · Reading a sweep and a compare · Reading rank · Reading plan · Reading away · Reading upkeep
· Finding out why · The solver commands · The network commands · When something fails

## How the tool behaves

- **Output.** Every command prints one JSON document on stdout. Progress lines (`sweep: 140 runs in 6.5 s`, the
  solver's search) and the line `Wrote <file>` go to stderr. Redirecting stdout therefore gives clean JSON. A failure
  prints `{ "error": ..., "hint": ... }` on stdout. The exit code is 1 for a failure and 2 for a mistake in the command
  line, such as an unknown option, a misspelled id or a value out of range. A mistake in the command line usually
  comes with a "Did you mean ...?" hint. `gh help output` says the same in four lines.
- **`--out FILE`** writes the same JSON to a file as well as printing it. **`--compact`** prints it on one line.
  Outputs can be long: `events` and `trace` can print hundreds of lines, and the scenario's `setup` block is repeated
  at the end of most outputs. Use `--out file` and read only the part you need. In PowerShell,
  `(Get-Content f.json -Raw | ConvertFrom-Json).uptime` reads one section. Do not dump a whole sweep into the
  conversation.
- **Deterministic.** The same input, options and seed give the same numbers on every run and every computer. Sweeps
  use the seeds `--seed` (default 12345), `--seed`+1, and so on, so they repeat exactly too. `--jobs` changes the speed
  of a sweep, not its result. Live Bazaar prices are the one thing that changes between runs; see the network
  commands below.
- **Where it keeps things.** The tool's data folder is `~/.skyshards-greenhouse` (on Windows,
  `C:\Users\<name>\.skyshards-greenhouse`). `gh doctor` shows it as `tool.dataFolder`. The folder holds the local
  solver (`skyshards-solver`), and a newer `greenhouse.mjs` when `gh update` is run from a copy outside a skill (run
  from this skill, `update` replaces the skill folder itself). Simulation commands write nothing there. Three
  environment variables change these places:

  | Variable | Effect |
  |---|---|
  | `SKYSHARDS_HOME` | Moves the whole data folder |
  | `SKYSHARDS_SOLVER_DIR` | Moves only the solver's folder |
  | `SKYSHARDS_SOLVER_ZIP` | A solver release zip on disk for `solver install` to use instead of downloading it (the same as `--zip`) |

- **How long things take** (measured with the commands in this file):

  | Job | Time |
  |---|---|
  | `run`, 2,000 cycles, one static layout | 0.3–0.5 s |
  | `run`, 2,000 cycles, three plots with scripts | 1.5–3.3 s |
  | `sweep` with the defaults (7 frequencies × 20 seeds = 140 runs of 2,000 cycles) | 6.5 s for one static plot, 15 s for the three-plot scripted Shellfruit loop |
  | `compare` of two variants, 20 seeds | about 7 s |
  | `events --count` over 2,000 cycles, three plots (version `8f761c440ce2b05b`) | 1 s |
  | `upkeep` with its defaults (3 seeds), version `8f761c440ce2b05b` | 4 s for Blastberry (two levels), 20 s for All-in Aloe (16 scenarios, four levels deep) |
  | `rank`, the whole catalog (39 layouts, 5 seeds), version `9c20c3024cb7ff8b` | 21 s at one frequency on ironman, 39 s at two on normal |
  | `plan` for a flow with ten starting items (3 seeds) | 1.5 s |
  | `data layouts` | under 0.2 s |
  | `leaderboard test` with its defaults (3 seeds, every 1) | 6.5–8 s |
  | `solve` | its time limit (`--time-limit 20` took 21.6 s, although the best score was found at 2.6 s) |
  | `solver install`, first time | about 45 s on a fast connection (pip downloads about 100 MB) |
  | `leaderboard list`, `leaderboard get`, `prices`, `stats import`, `doctor` | under 2 s each |

  Since simulations are cheap, check a claim with a run before you tell it to the player.
- **Shell pitfalls.** Typed straight after `node`, arguments such as `--stat cropGrowth=120`, `--every 1,4`,
  `--nudge=-1,0` and `--stock=plenty` reach the tool unchanged in PowerShell 7 and Windows PowerShell 5.1. These are
  the mistakes that do happen:
  - **Commas through a PowerShell function or variable.** If you define `function gh { node "<path>" @args }`,
    PowerShell splits every unquoted value at its commas before the tool sees it, and an array variable (`$e = 1,4`)
    is split the same way. The tool puts values made of numbers back together (`--every 1,4,12`, `--rect 0,0:4,4`,
    `--set 4,5=wheat`, `--online 7-9,18-23`), but it cannot mend a list of words: `--stock a=1,b=2` or
    `--kind destroyed,decayed` arrive as extra arguments and the error says `takes one flows file` with a hint about
    quoting. Put quotes around any value that contains a comma (`--stock 'a=1,b=2'`), or repeat the option.
  - A space instead of `=` gives the same kind of error: `--stat cropGrowth 120`. Write the `key=value` pair.
  - Windows PowerShell 5.1 writes UTF-16 with `>` and `Out-File`. The tool reads UTF-8 (with or without a BOM) and
    UTF-16 files alike, so its own input is safe either way. A file meant for the player to import on the site should
    still be UTF-8: write it with `--out`, which always is.
  - A value with spaces needs quotes, as in `--search "chorus fruit"`. A layout code never needs quotes.

## Giving the tool a layout or a flows file

Every simulation command takes one flows file or one layout as its argument. A layout can be given as a share code,
a Designer or share link, a JSON file in one of two forms, or `-` for stdin. `gh help layout` lists the forms with
examples. Which form to use:

- **The player gave a code or link.** Pass it as it is: `gh layout show <link>` prints the picture, the counts and the
  three links, and `catalog` when it is one of the catalog's layouts (also turned or mirrored). Use `gh layout check
  <code>` to see whether every target can spawn before you simulate.
- **Writing a layout by hand:** use form 2, the picture form (`"rows"`: 10 strings of 10 characters, with a letter
  legend). It is the easiest form to get right and to read back. `gh layout show file.json` turns it into a code.
  `gh layout show <code> --cells` prints the cell-list form under `layout`, which is a good starting point for changes
  made by a program.
- **Small changes to an existing layout:** use `gh layout edit <code> --set 0,0=wheat --clear 1,3`, which prints the
  new code. It also does `--target`, `--swap`, `--rotate`, `--mirror` and `--nudge`. `--swap` refuses to swap kinds of
  different sizes: `plantboy_advance is 2 x 2 and magic_jellybean is 1 x 1`. For many changes, edit a JSON file
  instead.
- **A known design to start from:** a mutation id in place of a layout is the catalog's layout of it
  (`gh run chorus_fruit --plots 3`, `--layout glasscorn`, or `catalog:chorus_fruit` to be explicit). `gh data layouts`
  prints the catalog's producer for every mutation on one line
  (target spots, what it places besides base crops, its code), and `gh data show <mutation>` ends with the same design
  under `catalogLayout`, with its Designer link. `gh data layouts --save blastberry=bb.flows.json` writes one as a
  one-plot flows file. Blastberry's entry is the two-step batch-harvest flow and Shellfruit's the three-step loop with
  its script, so this is the way to get those two as files.
- **Several plots:** `--plots 3` puts one layout on three plots. Give `--layout A --layout B --layout C` for
  different layouts, one per plot. `--plots 3` also copies a flows file that has one plot onto three; a file with
  more plots runs as it is.
- **Flows (steps, exits, scripts):** a flows file. Write it as described in [flows.md](flows.md), or build one with
  `gh flows make`. `gh flows show file` describes it in words, and `gh check file` says whether it is ready to run.
  A file that `gh leaderboard get <id> --save` wrote, or that the player exported from the site, works the same way.
  Every step needs an `exits` list: a step that never leaves, such as the only step of a static plot in a file with
  other plots, needs `"exits": []`, or every command refuses the file.
- **Different layouts on different plots:** `gh flows make --layout <A> --layout <A> --layout <B> --out
  mixed.flows.json` (one `--layout` per plot, in plot order). A `--layout` may also be one plot of a flows file,
  `ranked.flows.json:2` (or a one-plot file): that plot comes over whole, with its steps, exits, policies and script.
  This is how plots from different flows go into one file, for a player who wants a different goal on each plot.
  A plot brings its file's default actions with it as its own policies, so it behaves as it did there; stats,
  schedule and stock are not carried. `gh flows diff <source> <new>` confirms the plots match.
- **Figures for one plot:** a run's `plots[]` has each plot's NPC coins, spawns, harvests and uptime. Farming XP,
  items made and items used are for the whole greenhouse; for one plot's share, run that plot alone
  (`gh flows make file --keep-plots 2 --out p2.flows.json`). Plots share one inventory, so a plot that lives on
  another's output needs its stock given.
- **Without its scripts:** `gh flows make file --script all=none --out noscript.flows.json`, the first step when a
  script is suspected.
- **Fewer plots:** `gh flows make file --keep-plots 1,2 --out two.flows.json` keeps those plots and renumbers them.
  Ranked flows are written for three plots; which one to drop is worth a `compare`, and a controller script or an
  exit that names a dropped plot is not rewritten, so `gh check` the result.
- **What differs between two files:** `gh flows diff mine.flows.json ranked.flows.json`. Plots are matched by number
  and steps by position; a layout is the same when its code is; exits are compared in the words `flows show` prints;
  policies are compared as they take effect, wherever they are written. For a ranked flow, save it first with
  `gh leaderboard get <id> --save ranked.flows.json`.
- **Change an exit:** `gh flows make file --drop-exit 3:dusk:1 --add-exit "3:dusk=inventoryBelow,shadevine,15,to=shade"
  --out fixed.flows.json` removes exit 1 of that step and adds a new one. A condition is its kind and its values in
  the order `gh docs exits` lists them (`cycles,150`, `fullyGrown,blastberry,16`, `layoutShort`); join conditions
  that must all hold with `+`, add `,to=STEP` for where it goes and `,onEntry` to check it on arrival. `--drop-exit
  3:dusk:all` clears a step's exits. The receipt repeats each new exit in words.
- **A policy on one step:** `gh flows make file --step-policy 1:grow:spawnedHarvest=never --out fixed.flows.json`
  (`all:1:...` for step 1 of every plot). A grow step that waits for a count of fully grown plants needs it.
- **A safety exit on a step:** `gh flows make file --safety-exit all=150 --safety-exit 1:1=30 --out safe.flows.json`
  adds a "leave after N cycles" exit after each named step's own exits, to the following step (`all`, a plot, or
  `PLOT:STEP`; a narrower one wins). It is the cure for a step whose count can no longer be reached ("Reading a run").
- **One step's layout:** `gh flows show file --step 1:2` (plot 1, step 2; a step id or label works too) prints that
  step's picture, its code and its Designer link under `layout.links.designer`, and its exits. Use it to give the
  player a link to one step of a flow.
- **Handing a file to the player:** `gh flows make ... --out my.flows.json`. By default the file carries every
  setting and the starting inventory, so importing it on the site (Simulator → Flows → Import flows) reproduces the
  run and replaces the player's own settings. `--flows-only` writes only the plots and scripts; default actions that
  differ from the site's (a `--policy`, or the input file's own) are kept as each plot's policies, so the flow still
  behaves the same after the import. With `--out` the
  command prints a short receipt: `wrote`, `plots` (steps and whether each plot loops), `carries` (what importing it
  changes) and `next`. Add `--print` to print the whole file as well; without `--out` the file itself is the output.

## Scenario options and what they do to a number

A figure is only as good as its scenario. Every result has a `setup` block. Quote the parts of it that matter with the
number, for example "ironman, online every cycle, maximum stats, unlimited stock, seed 12345". `gh help scenario`
lists the options in full; the same options give the same scenario in every command. The table below shows
pairs of runs that differ in one option only. All of them run the 15-Aloe layout from [designs.md](designs.md) on one
plot for 2,000 cycles (`gh run <aloe-code> --stock plenty`, plus the option shown).

| Option | Coins/day | Uptime | Note |
|---|---|---|---|
| none (ironman, every 1, max stats, seed 12345) | 14,175,223 | 100% | the baseline |
| `--seed 1` | 12,730,116 | 100% | one seed is one sample: about 10% apart |
| `--every 4` | 12,123,543 | 99.9%, not sustainable | |
| `--every 12` | 10,112,727 | 99.8% | |
| `--online 18-23` | 11,477,039 | 99.6% | online 18:00–23:00 only |
| `--tier mid` | 8,315,593 | 100% | 2.54 h per cycle instead of 1.751 |
| `--stat cropGrowth=0` | 10,924,163 | 100% | 2.273 h per cycle |
| `--stats me.json` (one real player) | 6,046,731 | 100% | 1.975 h per cycle, lower fortune |
| no `--stock` (empty) | 828,896 | 6.5% | ran out of PlantBoy Advance at cycle 82 |
| `--stock 20` | 4,269,650 | 32.3% | short from cycle 606 |
| `--stock 200` or `--stock plantboy_advance=100` | 14,175,223 | 100% | enough for 2,000 cycles |
| `--profile normal --prices p.json`, no stock | 14,289,961 | 100% | bought 0.55 PlantBoy a day; build cost 3,984,220 once |

What each option does:

- **Profile** (`--profile ironman`, the default, or `normal`). Ironman values crops at NPC prices and mutation items
  at 0, and it never buys: a re-placement the inventory cannot cover leaves the cell empty. Normal buys whatever a
  placement is short of and sells surplus mutation items. Everything is valued at Bazaar prices, and purchases are
  subtracted. On normal the stock barely matters. The profile is the player's game mode, so ask which one they play.
  It is not stored in a flows file.
- **Online schedule.** Four ways to say when the player logs in; give one:
  - `--every N`: one login every N cycles.
  - `--every-hours H`: "about every H hours". The tool turns it into whole cycles using the scenario's cycle length.
    Use it whenever the player speaks in hours, because a cycle's length depends on their growth stats (1.75 hours
    at the maximum) and on how many base-crop kinds the layouts plant, so the same hours are a different number of
    cycles for different players and even for different flows. **Hours rarely fall on a whole number of cycles, and
    one cycle more or less can change everything.** `sweep`, `compare` and `rank` therefore run both neighbours when
    the hours are not close to one of them, and say so in the first note: "--every-hours 8 falls between two whole
    numbers of cycles (a cycle is 1.75 h), so both were run: every 4 (7 h) and every 5 (8.8 h)". For Glasscorn those
    two rows read 4.8M and 43.4M. Quote both. A single `run` takes the nearer one and names the other under
    `setup.everyHours`.
  - `--online-at 7,18,23`: the player looks in at those times of day (18.5 is 18:30). Each visit is one login, the
    last cycle that ended before it. Use it for "I check at 7am, 6pm and 11pm".
  - `--online 7-9,18-23`: the player is on through those hours, and acts at every cycle that ends inside a range. A
    range shorter than a cycle misses some days: `--online 7-8,18-19,23-24` gave 1.7 logins a day, not 3, and 13.3M
    against 18.4M for `--online-at 7,18,23` on the same layout. `setup.onlineNote` says so when it happens.
    (`--start-hour` is the hour of day at cycle 0.)

  Without any of them the file's schedule is used, or every cycle if the file has none. Harvests, watering, re-placing
  and step changes happen only on online cycles. `sweep` and `compare` read `--every` as the list of frequencies to
  test; given one of the other three they run that schedule in every run. The login count of a run is
  `effort.logins`. At long gaps a slightly lower uptime is expected. What matters is whether the plots recover at
  each visit. For a player whose gaps vary, `--every-hours 5 --give-or-take 1` runs every whole number of cycles
  from 4 to 6 hours as a steady habit each; the player gets a mix of those rows, so judge by the worst. `rank` then
  adds `worstPerDay` and orders by it: at 5 hours give or take 1.5, Chorus Fruit led with 40.1M at its worst,
  All-in Aloe had 35.9M, and Glasscorn was last with 4.8M although it tops the list at exactly 5 hours (59.3M).
- **Stats.** The defaults are the maximum of every stat, so **a result without the player's stats is an upper
  bound**. Say so when you quote it. In order of preference:
  - `--stats me.json` from `gh stats import <name> --save me.json` (see the network commands);
  - `--stat key=value` for single values (`gh docs stats` lists the keys and ranges);
  - `--tier max|high|mid|low` for the leaderboard's stat tiers.

  Growth stats change the cycle length (`hoursPerCycle`), so a "per day" figure moves for two reasons at once.
  Unlike the site, the tool does not keep a player's stats between commands, so pass them on every command.
- **Stock** (the starting inventory). On ironman the starting layouts are built for free, and every later
  re-placement (after decay, destruction or a step change) comes out of the inventory. Base crops and Fire are always
  free. **With the default empty stock, an ironman run goes short as soon as the first placed item decays**, and the
  result says nothing about the design. `gh check <flows|layout>` lists under `placedItems.needed` what one full
  rebuild needs, and says whether the stock covers it. Choose the stock for the question:
  - `--stock plenty` (a million of every placed item, and of every item a script names) measures the design on its
    own. `perDay.itemsUsed` then says what it really consumes. Use this for "how good is this layout". An item a
    script places and picks up again in the same login (the Blastberry of the Aloe flows) is not used up, so it
    does not appear in `itemsUsed`: the player needs one or two in hand, not a daily supply.
  - `--start-from-stock` makes the run pay for the starting layouts out of the stock; a cell whose item is missing
    starts empty. With `--stock owned` or a numbered stock this is what the player can really start today.
  - `--stock N`, or `--stock item=N` (repeatable), gives a stock the player could really have.
  - `--stock owned --stats me.json` uses what the imported player owns (needs the player's Inventory API on).
  - The player's stock lasts (items held ÷ `itemsUsed` per day) days. When that is short, say so and offer the
    choices: a step or plot that grows the input, a smaller layout, or the normal profile.
- **Policies** (`--policy key=value`) change the player's default actions; `gh docs policies` lists them. The effect
  is usually small. For example, `--policy placedUpkeep=replaceBeforeDecay` took the Aloe plot from 14,175,223 to
  14,190,359 and cut PlantBoy use from 0.548 to 0.500 a day. Run `compare` before calling a policy better.
- **Seed** (`--seed N`). One seed is one sample, and two seeds of the same set-up differed by 10% above. Quote a
  `sweep` median rather than a single run. Use a single seed to reproduce something and to look inside it.
- **Length** (`--cycles`, default 2,000, about 146 days at the maximum stats). Use the default for a number you quote,
  because decay, upkeep and slow starts show only over a long run. The tool notes a run that is too short.
- **`--rules ironman|ironman-kit|normal`** applies the leaderboard's rules: tier stats, an empty inventory, and its
  credit rules. Under `--rules ironman` even the starting layout comes out of the empty inventory, so the Aloe plot
  made 560,842 coins a day at 0% uptime. `ironman-kit` acts as if the player owned every placed item. For the
  leaderboard's own numbers, use `gh leaderboard test` ([leaderboard.md](leaderboard.md)).

## Reading a run

`gh run <flows|layout> [options]` simulates one seed. Read its sections in this order:

1. **`setup`** confirms the scenario. **`notes`** (at the end, when present) says in words what is wrong: a low
   uptime, an item that ran out, a run too short.
2. **`uptime`**: check it before you believe the coins. `percent` is the share of target-cell cycles in which a
   target held its mutation or could spawn one. `sustainable: false` means that some target, at some point, lacked
   the neighbours it needs. With uptime at 99% or more that is a brief gap (an input that decayed between two logins
   and was re-placed at the next one), it shows on almost every run of a design with decaying inputs, and it is not
   an alarm: `--every 4` gave 99.9% and `false`. The alarms are a low or falling percentage and `shortOf` (a
   placement found the inventory empty). `firstFailure` names the first target cell and cycle, and `firstShortage`
   the first item that ran out. `downtimeCellCycles` splits the downtime into `blocked`, `missingRequirements` and
   `driedOut`.
3. **`money.coinsPerDay`** answers "how much does it make": profit per simulated day (24 hours of greenhouse time),
   the number the Simulator page shows for the same run. `revenuePerDay` splits it into crops, rare crops and rare
   drops (and mutation items on normal). On normal there are also `boughtPerDay` (coins spent on inputs),
`placedFromOwnStockPerDay` (the value, at sell price, of inputs the run placed from what it made itself instead of
selling them; both are already taken off `coinsPerDay`), `cash` (`neededToStart`: the deepest the player's balance
falls below where it started, counting the first layouts and every purchase until sales catch up, which is the money
they must have; `lowestOnDay`; `backAboveZeroOnDay`, the payback time. Measured on the prices of 2026-11-22 at every
3: the ranked "Chorus + Jellybean" costs 7.2M to build and needs 13.0M, back on day 1.6; "Aloe + Jellybean" costs
8.0M to build and needs 41.3M, back on day 2.5; a plain Stoplight Petal layout needs exactly its 36.8M build),
   `buildCostOnce` (what building the layouts once costs) and `prices` (where the prices came from). A stocked plot
   of a good design makes millions a day at the maximum stats: the 15-Aloe plot above makes 14.2M on ironman. A
   figure far below a million for such a design is a broken set-up, not a finding.
4. **`shortOf`**: per item, `missedPerDay` (the placements it could not make) and `firstShortAtCycle`. If this
   section is present, the coins are about stock, not about the design.
5. **`perDay`**: `spawned` and `harvested` per mutation. `itemsMade` is everything that entered the inventory.
   `itemsUsed` is what placements consumed, and it is the upkeep to tell the player. Normal adds `bought` and `sold`.
   It also gives `sowdust` and `farmingXp`. The item tables list the 12 largest rows and every mutation item, and
   say under `"(not shown)"` how many smaller rows were cut (`--top N` lists more).
6. **`lossesInTotal`**: counts over the whole run, not per day, of `destroyed`, `decayed`, `driedOut` and
   `decayTimerExtended`. A plant is destroyed by a step change, by being cleared off a target cell, by an explosion,
   a script and a few other causes; `events --count` (under "Finding out why") says which. `driedOut` points to
   watering.
7. **`effort`**: the player's work. `perLogin` is a weighted count of actions per login (`gh docs effort` gives the
   weights), and `peakLogin` is the busiest login. `actionsPerLogin` splits it by kind. Use it for "how much work is
   this". A change that earns more can cost much more work.
8. **`plots`**: one row per plot, with `npcRevenuePerDay`, spawns, harvests, `uptimePercent` and losses, and for a
   flow `stepTimeShare` (the share of time in each step), `currentStep`, `stepChanges` and `stepVisitCycles` (per
   step: how many finished visits, their median and longest length in cycles). Use it to find which plot or step is
   weak, and to size a safety exit a little above a step's longest normal visit. A flow stuck at `stepTimeShare`
   0.999 in its first step never got going.
9. **`inventoryNow`** is the inventory at the end. `gh run <layout> --until chloronite=300` ends the run when the
   inventory first holds that many and adds `reached` (cycle, day, logins): three plots of the catalog Chloronite
   layout at every 2 reach 300 on day 2 (cycle 27, 14 logins). It is one seed; try two or three. **`scripts`** has the
   scripts' `metrics` and interpreter steps.

`--detail` adds `targetCells`, one row per target cell with its `uptimePercent`, its downtime by cause and
`firstAtCycle`. Use it when uptime is low and you need to know whether one corner or every cell is affected. `--top N`
lengthens the item tables.

Seven notes call for action before any number is quoted:

- **"3,364 Soggybud were destroyed without being harvested (6,571 were harvested)."** It appears when a target
  mutation is destroyed a tenth as often as it is harvested, or more, and it names the `events ... --count` command
  that splits the losses by cause. Run that command. "step change" means the flow leaves a step while the plants are
  still growing; "blocking target" means spawns left over from the step before are cleared off the new step's target
  cells. Many losses usually mean steps that change too often, often because several plots switch on the same
  inventory exit in the same login (the inventory is shared; [flows.md](flows.md)), and the fix is in the exits, not
  the layouts. The note above came from three plots that all switch at 40 / 22 Gloomgourd, at every 2 (version
  `8f761c440ce2b05b`). Some loss at a step change can be the design's own cost: the ranked "Ironman Jellybean +
  Shadevine" flow loses 798 Duskbloom to step changes against 3,310 harvested. Measure a change of exits with
  `compare` before calling the losses a fault.
- **"Nothing harvested Magic Jellybean (48 spawned, 48 standing fully grown) in 2000 cycles ..."** A target mutation
  spawned and was never harvested, so it earns nothing and its cells stay full. Uptime still reads 100%, because a
  target cell holding its mutation counts as up: read `perDay.harvested`, not only uptime. The note names the cause
  when it is the harvest policy `beforeDecay` on a kind that never decays (Magic Jellybean, Fleshtrap, All-in Aloe),
  and `gh check` warns about that before any run; otherwise look at the policies `gh flows show` prints and at a
  script that turns the harvest off.
- **"The starting layouts hold 32 Duskbloom, 24 Coalroot, ... that the starting stock does not cover."** On Ironman
  the simulator builds the starting layouts for free, so an empty-stock run of a flow that places mutation items is
  the result for a player who already has them in the ground. It is not what a player who owns nothing gets: for
  them, `gh plan <flows>` says how to make the items and how long it takes ([leaderboard.md](leaderboard.md), "From
  nothing to a ranked flow"). The note is not printed when the stock covers the layouts.
- **"The inventory ran out of ..."** names up to three items a placement did not find. It then says which of them an
  exit of the flow watches ("so running that low may be what it is built to do": a stock-driven flow) and which
  nothing in the flow grows and no exit watches ("a cell that loses one stays empty for good"). The second kind is a
  hole in the plan: add a step that grows the item, or stock it.
- **"Plot 2 seems to have stopped going round its steps (it has been on step "Jellybean + Shadevine" for 4554 cycles,
  where its earlier visits lasted 120 at most)".** The plot has sat on one step at least three times longer than on
  any earlier visit; when several plots have, the note names them all. It is a sign to check, not proof: either an
  exit that used to fire no longer can, and then the
  figures are those of a flow stuck on one step and a longer run does not help; or the step is only waiting longer
  than before for a stock threshold, and then it is not stuck. (The "went round its steps only N times" note is left
  out beside it.) Read the step's exits with `gh flows show file --step 2:2` and the plot with
  `gh inspect file --cycle N --plot 2`, and ask whether the exit can still hold. The usual cause of a stuck step is
  an exit that counts exactly as many spawns or harvests as the step has targets: one plant lost, or one re-mutated
  in place by Mutation Serendipity, leaves the count one short for good. Add a cycles exit beside it as a safety net
  (`gh flows make file --safety-exit ...`, sized from `stepVisitCycles`), and tell the player that the flow as written
  stalls. Measured on the ranked flow "Ironman Jellybean + Shadevine"
  (`gh run jbs.flows.json --stock plenty --every 6 --cycles 6000`, version `8f761c440ce2b05b`): 25,954,934 coins a
  day with the default stats and the note above (`stepChanges` 27 / 19 / 92 for plots 1 to 3); 34,633,717 with
  `--stat mutationSerendipity=0`, where no plot stuck (89 to 91 step changes each).
- **"Plot 1 never left its first step ("Grow") in 2000 cycles, so the later steps never ran."** A plot with several
  steps is still on the one it started on after 500 cycles or more: its exit never held. The common case is an exit
  waiting for a number of fully grown spawns while the default harvest policy picks each one as it finishes growing;
  the note then says so and gives the fix (`--step-policy ...:spawnedHarvest=never`), and `gh check` warns about it
  before any run. A cycles exit alone is not the fix there: it moves the flow on without the batch. Otherwise read
  the exit with `gh flows show file --step 1:1` and compare it with what the plot holds
  (`gh inspect file --cycle 2000 --plot 1`). In `sweep` and `compare` the row carries `seedsNeverLeftFirstStep`.
- **"The layouts plant Wheat, and base crops are left standing by default ..."** appears with `--by collection` when
  the measured crop is one the layouts plant: the planted crop is not harvested under the default policy, so the
  figure counts only what mutations drop. A plot of plain Wheat reads 0 a day that way and 3.07M with
  `--policy baseCropUpkeep=harvestWhenGrown`; the catalog's Dustgrain layout on 3 plots at every 2 reads 7.09M and
  7.92M (effort 169 per login). Ask the player whether they harvest their base crops, and say which you measured.

## Reading a sweep and a compare

**`gh sweep`** answers "how much at each login frequency". It reruns the scenario at every N in `--every`
(default 1,2,3,4,6,8,12) for `--seeds` seeds each (default 20, as the site's Standard).

- For each frequency it gives `median` (quote this one), `mean`, and `range90` (90% of seeds fall inside it; it
  shows how much luck matters), `hoursBetweenLogins`, the median `uptimePercent`, `effortPerDay` and `effortPerLogin`,
  `seedsShortOfStock` (seeds where a placement found the inventory empty: the one to worry about on ironman) and
  `seedsWithRequirementGaps` (seeds with a brief gap as described under `sustainable` above: not an alarm by itself).
- **`missedPerDay`** sits next to `seedsShortOfStock`: the placements a day, per item, that found no stock (median
  over seeds). It tells a small gap from a collapse. A self-supplying three-plot Blastberry flow started from an
  empty inventory (every 3, 5 seeds, version `8f761c440ce2b05b`) had `seedsShortOfStock` 5 of 5 with `missedPerDay`
  `{ "chocoberry": 0.295, "ashwreath": 0.233 }` at 99.3% uptime: nearly self-sufficient, not broken.
- **`seedsStuckOnAStep`** counts the seeds in which a plot seems to have stopped going round its steps, and a note
  names the plot and the step (and in `compare` the variant). Treat it as the run note of the same name above: check
  whether the step's exit can still hold, and if it cannot, the figure is that of a stalled flow.
- **`roundTrips`** appears for a flow that goes round its steps: how many times it completed the loop in the run.
  With fewer than 10 the rate depends on where the run happened to stop, and `compare` can then rank two variants
  the wrong way round with a confident-looking margin: one flow whose loop takes about 500 cycles came out 6.8%
  worse than another at the default 2,000 cycles and 5.8% better at 10,000. The notes warn when this happens, name
  the variant (`Variant "fixed": The flow went round its steps only 6 times in 2000 cycles ...`) and suggest a
  `--cycles` value (the most `sweep` and `compare` take is 20,000). When that variant is also short of stock, the note
  says instead that it may be stalled waiting for an item: then more cycles will not help, so give it the stock or
  report it as a flow that stalls from this inventory. A low `roundTrips` beside `seedsStuckOnAStep` is the stall too.
- `summary.bestEvery` and `bestMedian` give the best frequency. `summary.lossVsEvery1Percent` is how much lower each
  frequency is than every 1. A negative value means that frequency did *better* than every 1.
- `--by xp|sowdust|collection --crop wheat` measures another quantity. The best frequency can change with it: on the
  Aloe plot, Farming XP was higher at every 12 than at every 1.
- Measured: `gh sweep <aloe-code> --stock plenty` gave a median of 12,977,133 at every 1, range90 11,903,885 to
  13,622,435, and losses of 2.3% at every 2, 4.7% at every 4 and 20.8% at every 12.

**`gh compare A B`** answers "is change X worth it". Every variant runs on the same seeds and frequencies under the
same options. Name the variants with `name=path` so the output is readable. When two variants must not share a stock
(a flow that grows its own input against a plot that is handed that input), give the difference with
`--stock-for NAME=STOCK`, for example `gh compare static=<layout> flow=my.flows.json --stock noctilume=100000
--stock-for static=soggybud=100000`; the output notes that the stocks differ.

- **`--every-hours H`** puts every variant on one whole number of cycles, worked out from their average cycle length,
  so the same login habit is compared. When the variants' own cycle lengths would have given different numbers, a
  note says so ("came out as different whole numbers of cycles for the variants (7 and 6) ... every variant runs at
  every 7 cycles (12.9 h on average)"), and each variant's `hoursBetweenLogins` shows what that is in hours for it.
- The per-frequency rows are under `frequencies[].variants[]`, with the same keys as a sweep's rows.
- `frequencies[].differences` (beside `variants`, one list per frequency) compares each variant with the first:
  `meanDiff`, `meanDiffPercent`, `margin95` and `verdict`.
- With `--by` anything but coins, every row also has `coinsPerDay`. A flow can top a count and lose money.
- `--plots 3` copies a single layout or a one-plot file onto three plots and runs a file that already has three
  plots as it is, so a layout and a 3-plot flows file compare in one command.
- `firstShortOf` (item, cycle, day) says when the stock first ran out, and a note reads it for you: a numbered stock
  that lasted a while ("had what it needed until about cycle 446"), a stock that never covered the flow ("short ...
  almost from the start": the player cannot start this with what they own, so do not quote the figure), or an item
  `--stock plenty` does not cover because a script places it or the flow is meant to grow it. `missedPerDay` is
  always printed with `seedsShortOfStock`.
- A difference within a third of the margin carries `borderline`: report its size, not the word.
- `setup.statsNotInTheFile` lists the stats a hand-written `--stats` file left at the maximum.
- `warnings` carries what `gh check` would say about each file (a harvest that never comes, an exit that waits for
  plants its own step harvests, a growth chore switched off), with the variant's name in front. A comparison of a
  file with such a fault measures the fault, so read them first.
- On Normal, rows carry `cashNeededToStart` and `backAboveZeroOnDay` (medians over the seeds), and
  `coinsPerDayIfInstantSell` where selling at the buy-order price would earn at least 15% less.
- A note says when the variants do not run under the same stats, policies or settings, which happens when one is a
  flows file saved with its settings and another is not. The verdict then mixes design and settings: pass the
  setting for every variant, or strip the files with `gh flows make FILE --flows-only`.
  `better` or `worse` means the difference is larger than the noise between seeds, at about 95% confidence.
  `effortPerDayDiff` (and `effortPerLoginDiff`) give the change in work. `variants[].setupDiffersFromFirst` lists what differs, such as
  scripts.
- Measured: the three-plot Aloe flow with and without a broken Blastberry script, `--profile normal`, 500 cycles:
  `worse`, -31%, margin 1,170,655, with effort per login +18.
- **A tie** means the difference is within what different seeds give by chance. Adding one Wheat on an unused cell of
  the Aloe layout gave `tie` with a `meanDiff` of 0. Before calling a tie "no difference", rerun with
  `--seeds thorough` (50) or `deep` (100), or with a longer `--cycles`, and at the player's own frequency. If it is
  still a tie, tell the player the change makes no measurable difference, and choose by effort or cost.

## Reading rank

**`gh rank`** answers "which mutation should I grow": it runs the catalog's layout of every mutation (`gh data
layouts`) on 3 plots under one scenario and orders them by coins a day (or `--by xp`, `--by sowdust`, `--by
collection --crop wheat`). Give it the player's profile, frequency and stats like any run:

```
gh prices --save prices.json
gh rank --profile normal --prices prices.json --every 3,4 --top 5
gh rank --only stoplight_petal,chorus_fruit,startlevine --profile normal --prices prices.json --every 3 --seeds 20
```

- `--every` takes one frequency or a list. The order is by the first; `perDayAtEvery` shows the others, and a note
  names a layout that loses more than half between the most and the least frequent. Always check the next slower
  frequency: on the prices of 2026-11-22 Glasscorn made 51.0M a day at every 3 and lost 1.6M a day at every 4.
- **Normal:** `perDay` is profit after buying inputs and selling the surplus. `buildCostOnce` is what the first
  layouts cost to buy (the start-up cost) and `boughtPerDay` the coins spent on inputs each day. The same run on
  2026-11-22 put Stoplight Petal first at 77.6M a day (34.1M to start, 4.8M a day of inputs) and Chorus Fruit second
  at 51.3M (18.5M to start). The figures lean on that day's prices, and the tool cannot tell how many items a day the
  Bazaar takes at that price: say both.
- **Ironman:** every layout is handed its inputs, so `perDay` is what the plots earn while the inputs last and
  `needsPerDay` what they use up. Devourer leads that list at 70.1M a day at every 3 while using 124 Zombud and 97
  Puffercloud a day. For a player who has to grow the inputs, follow with `gh upkeep --mutation <id>`.
- **It ranks the catalog's layouts only.** A ranked flow with steps or a script can beat all of them, by a factor
  of six for Sowdust on the day this was written. The first note says so and gives the `leaderboard list` command
  to read next. With `--by` anything but coins, each row has `coinsPerDay` too.
- The layouts are for a full 10 × 10 plot. For fewer unlocked cells, take the top few from here and solve each on
  the player's cells ([designing.md](designing.md), "Which mutation on a small grid").
- `--out FILE` holds every row, whatever `--top` prints, so a later lookup does not cost another run.
- On Normal, `coinsPerDayIfInstantSell` appears on a row whose coins would drop by 15% or more if sales only got
  the buy-order price, and a note names those rows. `--price ITEM=COINS` or `--price ITEM=x0.85` re-runs the
  ranking with one price changed (the result's `prices.whatIf` records it): the way to answer "how far can this
  price fall before another pick wins". Stoplight Petal led Chorus Fruit and Glasscorn by 4.5M a day and fell
  behind both at `x0.85`.
- 5 seeds by default: enough to order layouts that are clearly apart. Re-run the top few with `--only` and
  `--seeds 20` before quoting a close call. The catalog's layouts are the best known dedicated design per mutation,
  not proven best for coins on every profile.

## Reading plan

**`gh plan <flows>`** answers "I own nothing: how do I get to this flow". It finds the flow's starting items and runs
the site's own builder, the script behind the leaderboard's from-nothing numbers, from an empty inventory until it
owns them. No network is needed, and it takes a second or two.

- `startingItems`: the most of each mutation item the flow needs at one time (the most any of `--seeds` seeds needed).
- `owned`: `afterDays`, `afterCycles`, `logins`, and `daysOverSeeds` (the range over the seeds).
- `plots[].farms`: what the builder grew on each plot, in order, as "day 1.1: Coalroot + Cindershade, 57 cycles (8
  Cindershade, 8 Coalroot)"; `layouts` has a Designer link per farm.
- `meanwhile`: the coins a day and the effort per login while building.
- A layout works as well as a flows file: `gh plan <layout> --plots 3`.
- When the items were not all owned, `hint` says why if it can: an item never made at all is not a matter of more
  cycles (Chloronite at Mining Fortune 0 is the usual case).
- `afterThat`, only for a flow that keeps using items it does not grow: what it uses a day, how many days the
  starting items cover, and a warning that the flow will run short after that. Read it before telling the player to
  switch to the flow.
- `--stats me.json` plans at the player's stats, `--every N` at their login frequency, `--items a=3,b=5` for a list of
  items instead of a flow, and `--save builder.flows.json` writes the builder for the player to import and follow.

The builder decides each farm from the stock, so give the plan as a guide: the tiers come in the same order every
time, the days move. It treats Dead Plants and Fermento as at hand. What to tell the player meanwhile, and the
measured example, are in [leaderboard.md](leaderboard.md), "From nothing to a ranked flow".

## Reading away

**`gh away <flows|layout> --hours H`** answers "what does it cost me to be away for a while". Each seed runs the
player's routine (`--every`, `--online-at` and so on) for 600 cycles and on to a login, then splits in two: one half
carries on, the other has its next login H hours later and then the routine again. Both are counted over the absence
and 100 more cycles, because getting the plots back to normal is part of the cost.

- `lost`: coins lost against never leaving (median over 10 seeds); `lostAsDaysOfRoutine` is the same in days of
  normal income, so 1.95 for three days away means the plots still made about a third of their usual coins.
- `lostRangeOverSeeds`: the two halves roll different dice after the split, so a small loss is partly chance. A day
  away read 0 for All-in Aloe with a range from −41M to +40M: say "no clear loss", not "none".
- `plantsLostBeyondTheRoutine`: what dried out, decayed or was destroyed beyond the routine's own losses. A mutation
  that dries out starts growing again from the beginning, which is why a three-day absence costs Magic Jellybean
  plots five days of income.
- An absence as long as the routine's own gap loses exactly nothing, which is a quick check that the options are
  right.
- It takes one to three seconds. `--seeds`, `--warmup` and `--recover` change the sample, the lead-in and the window.

The player does nothing special before leaving. To judge planting something else for the absence, run `away` for
each thing they could keep planted and compare what each earns over the window (`earnedOverWindow.withAbsence`).

## Reading upkeep

**`gh upkeep <flows|layout>`**, or **`gh upkeep --mutation <id>`** for the catalog's design, answers "what does this
really earn once the plots that grow its inputs are counted". It is the profit-share method of
[economics.md](economics.md) done by the tool: the main scenario runs stocked, then each mutation item it uses is
grown by its producer (the catalog's design from `data layouts`, or `--producer ITEM=LAYOUT`) at the same schedule,
stats and profile, level by level down the chain. `gh help upkeep` states the method in full. Which key answers which
question:

- **`mainSharePercent`** (100 ÷ `scale`): the share of all plot time that goes to the main item once its inputs are
  grown. "What share of my greenhouse is really making All-in Aloe" is this number.
- **`chain[]`**, one row per input, largest first: `sharePercent` is that producer's share of plot time,
  `plotDaysPerMainPlotDay` the plot-days it needs per plot-day on the main item, `producerMakesPerDay` what one run of
  the producer makes, and `uses` what the producer itself needs from the next level. Inputs under 0.1% of plot time
  together are listed under `leftOut`. A small share does not mean the input can be left out of a real plan: a cell
  that loses one and finds none in stock stays empty for good, and the command says so in its notes.
- **`mainMadePerChainPlotDay`** and **`coinsPerChainPlotDay`**: the main item and the coins a day with the plot time
  split across the whole chain, for the same number of plots as the run.
- **`onThreePlots`**: a three-plot greenhouse split that way. `plotsPerItem` gives the fractional plots per item,
  `mainPlotsThatCanBeDedicated` the whole plots that can stay on the main item in a real rotation,
  `mainItemPerDay` the main item a day and `coinsPerDay` the coins a day from those three plots; beside it,
  `coinsPerDayIfHandedTheInputs` is what the same three plots would earn if every one grew the main item with its
  inputs supplied. For Thunderling at every 1: 31.5M a day self-supplied against 38.6M handed the inputs.
  `mainMadePerChainPlotDay` and `coinsPerChainPlotDay` are already for all the plots of the run together
  (`plotsPerRun`); do not multiply them by the plot count.
- **`notGrown`**: items that no layout grows (Dead Plants, which come from the player's own decayed plants, and
  Fermento, a rare drop). They are not in `scale`; say how much is needed. `usedPerDay` there is for the run's plots
  all staying on the main item. A note gives the Dead Plant need of a 3-plot greenhouse split by the shares: what it
  uses, what its own plots give back, and the rest that must come from elsewhere. One plot gives back roughly 1 to
  13 a day as its inputs decay and are cleared (per plot, on the catalog layouts: Magic Jellybean 1.2, Chorus Fruit
  7.6, Gloomgourd 9, Duskbloom 13). A chain that needs far more is not self-supplied: it runs for as long as the
  player's stock of Dead Plants lasts. Zombud at every 2 uses about 122 a day on 3 plots and gets 5 back, so it
  needs 117 a day from elsewhere, makes about one Zombud item per Dead Plant (141 a day stocked), and makes under
  one a day with none. A stock of 1,000 lasted 8 days (`gh sweep <zombud> --plots 3 --every 2 --stock
  plenty,dead_plant=1000` gives `firstShortOf`).
- A note says when `mainPlotsThatCanBeDedicated` is 0: every plot then has to switch layouts, each switch costs
  regrowth, and `onThreePlots.coinsPerDay` is a ceiling.
- **`noProducer`**: an item with no catalog design and no `--producer`. It is left out of `scale`, so the share is
  too high until you give it a producer.

`--by xp` (or `--by sowdust`, `--by collection --crop wheat`) adds `measured`: that measure per day for the main
plots while stocked and per chain plot-day, for a player who grows the inputs. Glasscorn at every 1 reads 1.18M
Farming XP a day stocked and 672k per chain plot-day, against 539k for Shadevine, which needs no inputs (2026-11-22).

Always state the assumptions with the answer: every plot at the same online frequency; long-run averages, so a
starting stock of each input is still needed; dedicated plots, not hybrid flows; on ironman the coins are NPC coins.
`upkeep` runs one frequency (`--every`, default every cycle), not a sweep, with 3 seeds by default (`--seeds` up to 20).
Turning the fractional plots into a real plan is in [economics.md](economics.md), "Plans that run for real".

Measured with version `8f761c440ce2b05b`: `gh upkeep --mutation all_in_aloe --seed 1 --seeds 5` gave `scale` 1.228,
`mainSharePercent` 81.4 and `plotDaysPerMainPlotDay` 0.13 / 0.0468 / 0.0265 / 0.0122 for PlantBoy Advance,
Thunderling, Snoozling and Soggybud, the worked example of [economics.md](economics.md); with `--every 4`, 74.5%.
`gh upkeep --mutation blastberry --every 3` gave `scale` 2.232 and 44.8%, with one plot of Chocoberry per plot of
Blastberries (`chain[0].plotDaysPerMainPlotDay` 0.995) and `mainPlotsThatCanBeDedicated` 1. A one-plot flows file
runs on one plot unless `--plots 3` is given, which is what the catalog numbers use.

## Finding out why

When a number looks wrong, use this method:

1. Reproduce it with one seed: `gh run` with the same file and options. Read `uptime.firstFailure`, `firstShortage`,
   `shortOf`, `lossesInTotal` and the notes.
2. Find the first bad cycle with `gh events <file> --first --kind <kinds>`, using kinds such as `destroyed`,
   `driedOut`, `exploded`, `decayed` or `bought`, and with `--plot`, `--cell R,C`, `--item` or `--text` to narrow it.
   Cycle 0 builds the plots, so with `--first` name the plant with `--item`, or the set-up events of other plants come
   first. `countsByKind` counts every event in those cycles, so it shows what else was happening. By default `events`
   simulates only 200 cycles, so give `--cycles` or `--to` for a later event (both together only when they agree).
   `matchedByKindAndPlant` groups the matches by kind, plant and, for a destroyed plant, its cause (`"destroyed
   soggybud by step change": 69`). Without `--count` the search stops once it has about four times `--limit`
   matches (default 60), and `matched` then reads "more than 281 (stopped looking at cycle 149)": those counts cover
   only the cycles looked at.
   **For totals over a whole run, use `--count`**, which counts every match of the range and prints no event text:

   ```
   gh events assets/examples/soggybud-bounce.flows.json --every 2 --from 0 --cycles 2000 --kind destroyed --item soggybud --count
     "matched": 3364,
     "matchedByKindAndPlant": { "destroyed soggybud by blocking target": 2586, "destroyed soggybud by step change": 778 },
     "matchedByPlot": { "plot 1": 1112, "plot 2": 1107, "plot 3": 1145 },
     "inCycles": { "count": 53, "first": 2, "last": 1928 }
   ```

   The file is [soggybud-bounce.flows.json](../assets/examples/soggybud-bounce.flows.json), a three-plot Soggybud
   flow whose plots all change step on the same two stock thresholds.
   `inCycles.count` is the number of cycles with a match: 53 cycles for 3,364 losses means they come in bursts, here
   the logins at which all three plots changed step together. What each cause of a destroyed plant means (step
   change, blocking target, blocking layout, blastberry explosion, chorus teleport, devourer root, broken by script,
   and the rest) is in `gh docs events` under `destroyedCauses` and at the end of `gh help events`.
3. Look inside that cycle with `gh trace <file> --cycle C --plot P --skip-idle`. Each stop is a game-tick phase, a
   session phase, or a player or script action, with the events it caused, in order. `--stops all` shows every kind.
4. Look at the state with `gh inspect <file> --cycle C+1 --plot P`, which shows the state just after cycle C. It gives
   a picture, the target counts, `unusual` plants and `phasesSwitchedOffByScript`. Add `--cell R,C` for one cell in
   full with its Sanity Check (what could spawn there and why not), `--kind <id>` for every plant of one kind, and
   `--vars` for the scripts' variables. `--stop n` shows the state just after stop `n` of a `trace`.

**Worked example.** A three-plot Duskbloom flow, online every 2 cycles with Shadevine and Dustgrain stocked, makes
461,773 coins a day over 500 cycles, where the same layouts without the script make millions.

```
gh run duskbloom.flows.json --cycles 500
  "uptime": { "percent": 1.7, "sustainable": false, ...
    "firstFailure": "Duskbloom at (3,1) on plot 1, step Duskbloom, first lacked its requirements at cycle 4" }
  "lossesInTotal": { "driedOut": { "moonflower": 66, "sunflower": 57 }, ...
gh events duskbloom.flows.json --first --kind driedOut --plot 1 --limit 2
  "answer": "First matching event in cycle 4.", "matchedByKindAndPlant": { "driedOut moonflower": 14, ... }
  "text": "Moonflower dried out at (0,0): halted until watered (no growth, no effects given, not counted ...)"
gh trace duskbloom.flows.json --cycle 4 --plot 1 --skip-idle
  { "n": 4, "text": "Game tick: Water loss", "events": [ "Moonflower dried out at (0,0) ...", ... ] },
  { "n": 21, "text": "Plot 1 script (onSession): watered Duskbloom at (7,6)" },
  { "n": 23, "text": "Session: Player arrives" }
gh inspect duskbloom.flows.json --cycle 5 --plot 1 --cell 0,0 --cell 3,1 --vars
  "script": { "phasesSwitchedOffByScript": ["water"] }
  (0,0): "status": "Dried out - halted until watered ...", "water": "-100 of 100 (dried out: halted at -100 or below)"
  (3,1): "why": ["needs 2× Sunflower (have 1, 1 dried out don't count)"]
  "scripts": { "metrics": { "waterings": 17 } }
```

The script switched off the built-in watering and waters only the Duskblooms. The base crops dry out, a dried-out crop
does not count as a requirement, and the targets stop spawning. The script's own metric keeps rising, which is a red
herring. When the run's numbers and a script's metric disagree, trust the run. For explosions, the same method works
with `--kind exploded,destroyed`. In `trace`, a script break that sets off an explosion reads
`Plot 1 script (afterSession): broke Blastberry at (1,4)`, followed by `Blastberry exploded at (1,4)` and the
destroyed neighbours. [scripts.md](scripts.md) covers debugging scripts in more depth.

## The solver commands

**`gh solver install`** puts the SkyShards local solver in the data folder: it downloads the release zip from GitHub
(about 80 KB), unpacks it to `skyshards-solver`, creates a Python virtual environment there, and installs OR-Tools
and the solver's packages with pip (about 100 MB). It needs 64-bit Python 3.10 to 3.14 (3.13 recommended) and an
internet connection. Progress is on stderr. It is safe to run again: when the solver works, the command answers
`alreadyInstalled` and changes nothing. `--force` reinstalls the files, `--python "py -3.13"` picks the Python, and
`--zip FILE` installs from a zip on disk. Check the result with `gh doctor --offline`, which should show
`"solving": true` and `solver.ready: true`.

**`gh solve --target <mutation>[=max|N] ...`** finds a layout on the player's computer. The site's
server is never used. Options:

- `--cells` or `--rect` give the player's unlocked cells (default: all 100).
- `--time-limit` sets the search time.
- `--priority`, `--weight`, `--lock` and `--unique` work as on the site's Calculator.

What `solve` returns:

- `status`. `OPTIMAL` is proven best. `FEASIBLE` is common, and its `meaning` explains it: usually the score
  reached its bound and only the tie-breaks (fewer priority points, then fewer cells) were not proven in time. Read
  `meaning` before you call a layout second-best.
- `score` and `expectedSpawnsPerCycle`.
- `mutations`, `cropsPlaced`, `cellsUsed` and `effectsOnTargets`.
- `layout`, with its picture, `code` and links. Pass the code, or the file `--out` wrote, to `layout check` and
  `run`.
- `request`, the exact request on one line. Save it to a file and rerun it with `gh solve --request req.json
  --time-limit 60` to search longer. `--request` cannot be combined with `--target` and the other options that build
  a request.

After a solve the finished layout is offered to the public SkyShards cache of solutions, as it is for anyone who runs
the local solver; `contribution` in the result says what happened. Tell the player once, the first time you solve
for them, and pass `--no-contribute` if they would rather not ([designing.md](designing.md), "Contributing to the
public cache", says what is sent). How to get good layouts out of the solver is in that file too.

Troubleshooting:

| Message (start) | What to do |
|---|---|
| `No supported Python was found on this computer.` (with `installSteps`) | Give the player the first of `installSteps` (on Windows a `winget` command), have them open a new terminal, and run `solver install` again |
| `--python py -3.8 cannot be used: did not run ...` | Leave out `--python`, or name a 3.10–3.14 Python |
| `This solver release (2026.11.19.1) is older than the command-line mode; it has no solve.py` | The published release cannot be run by this tool. Nothing was changed. Run `solver install` again once a newer release is out, or use a newer zip with `--zip`. Until then the player can solve on the site's Calculator page by hand |
| `pip could not install the solver's packages` (with `pipOutput`) | A network error in `pipOutput`: fix the connection and run again (it resumes). Otherwise run `solver install --force` |
| `Creating the solver's virtual environment ... failed.` | Follow the hint (on Debian or Ubuntu, install `python3.X-venv`), or choose another Python with `--python` |
| `The local solver is not ready: The solver is not installed.` | Run `gh solver install` |
| `The solver could not find any layout that satisfies all of your targets.` | Lower a `=N` count or use `=max`, unlock more cells, remove a `--lock`, or raise `--time-limit` |
| `--target shellfruit: ... can't be solved for.` | Shellfruit and Jerryflower cannot be solved for. Build those layouts by hand and check them with `layout check` |


## The network commands

These four commands only read. Nothing is posted, nothing is submitted, and nothing is done on the player's behalf.
Everything else works offline. `gh doctor` checks whether both services answer.

| Command | Fetches | From |
|---|---|---|
| `gh leaderboard list` (Normal rows carry `buildCostOnce`) | The public flow rankings, priced and ranked as the site's Flows page does | SkyShards API (`api.skyshards.com`) |
| `gh leaderboard get <id or link>` | One ranked flow: its numbers, its curve by frequency, its starting items; `--save f.flows.json` writes its flows file | SkyShards API |
| `gh prices` | Bazaar prices of greenhouse items, after tax and the chosen buy and sell sides (`--prices FILE` reads a saved snapshot instead) | Hypixel's public Bazaar API |
| `gh stats import <username>` | A player's greenhouse stats and owned items | SkyShards API, which reads Hypixel |

The normal profile also fetches live Bazaar prices on every `run`, `sweep`, `compare` and `leaderboard test`, unless it
is given `--prices FILE`. To keep results repeatable:

- **Prices.** Run `gh prices --save prices.json` once, then pass `--prices prices.json` to every normal-profile
  command, so that two runs differ only in what you changed. The output's `money.prices.source` and `lastUpdated`
  show which prices were used. `check`, `events`, `trace`, `inspect` and `flows make` put no coin value on anything,
  so they fetch no prices; they accept `--prices` and the other price options and ignore them, which lets you pass
  one set of options to every command.
- **Stats.** Run `gh stats import <name> --save me.json` once and pass `--stats me.json` everywhere. Read its output
  before you trust it:
  - `playerStats` is the full stats object.
  - `imported` says what came from the API.
  - `notImported` and `missing` list what did not come from the API.
  - `manualSources` lists about 20 sources the API cannot see. They count at their maximum until set with
    `--manual id=value`, so ask the player about the ones that matter.
  - `temporaryBuffs` says how much Farming Fortune the temporary ones (potions, cakes, Pesthunter, mixins and the
    like) add while counted as always on: 383 for one real player, whose figure fell from 959.6 to 576.6 with them
    off. For a player who does not keep them up, import with `--no-temporary`; one flow's daily figure dropped 3.7%.
  - `otherProfiles` lists the player's other profiles, which `--profile Banana` selects.
  - `items` lists what the player owns, when their Inventory API is on. `--stock owned` uses it, and refuses with an
    explanation when the file lists no items (the player owns none, or the Inventory API is off): then ask the player
    what they have and pass `--stock ITEM=N`.
- **Rankings for this player.** `gh leaderboard list --kit --stats me.json --owned` marks each row with `youOwn`:
  "yes: every starting item (10 kinds)", "yes: it needs no starting items" or "no: short of PlantBoy Advance 12 of
  45, Thunderling 19 of 22". `--owned-only` keeps only the flows the player can start today. Owning the starting items
  says the flow can start; whether it keeps running is the from-nothing listing and `upkeep`.
- **A list with `--stats` is for choosing candidates, not a result.** The yield stats scale the stored numbers, but
  the stats that change the simulation itself (growth speed, Flora, Bioanalysis, Mining Fortune, Mutation
  Serendipity) come from the nearest stat tier, a fixed set of stats. `yourStats.tierDiffersFromPlayer` lists each
  such stat as "tier 7, the player 0". Then measure the candidates with the player's stats and stock before quoting a
  number or an order:

  ```
  gh leaderboard get vawgJaP8Dni4 --save jbs.flows.json
  gh compare jbs=jbs.flows.json chorusjb=chorusjb.flows.json --stats me.json --stock owned --every 6 --cycles 6000
  ```

  Measured 2026-11-21 (version `8f761c440ce2b05b`) for one real player (growth near the maximum, no Flora shard, no
  Mutation Serendipity), at every 6: the list snapped to tier `high` (`floraShard` "tier 7, the player 0",
  `mutationSerendipity` "tier 7, the player 0") and showed "Ironman Jellybean + Shadevine" at 15.4M a day, 5th; the
  `compare` above gave it 24.1M, `better` than the list's 2nd, "Ironman Chorus + Jellybean" (21.6M, -10.5%).
- The leaderboard's numbers change as flows are submitted and re-verified, so quote them with the date. `gh doctor`
  compares the tool's simulator with the leaderboard server's (`leaderboardEngine.same`). When they differ, the
  tool's numbers can differ from the leaderboard's.

## When something fails

Every message below was triggered with this build. The exit code is 2 for a command-line mistake and 1 otherwise.

| Message | Cause and what to do |
|---|---|
| `"..." is not a layout code or link (it does not decode). A code that was cut short or mistyped looks like this.` | The text is not a whole code (a line wrap often cuts one short). Copy the whole `layout=` part of the link again, or pass the whole link |
| `The file missing.flows.json does not exist.` | Wrong path. The hint shows the full path that was tried, relative to the current folder |
| `Unknown option --cycels.` / `Did you mean --cycles?` | A typo. `gh help <command>` lists the options |
| `--no-contribute is not an option of "compare".` / `It belongs to: solve.` | The option is real but belongs to another command. Leave it out |
| `"run" takes one flows file or layout (got 2).` | An extra argument. The hint says when it looks like part of an option's value: a space typed instead of `=` (`--stat cropGrowth 120`), or a value PowerShell split at its commas (quote it). For several files, use `compare` |
| `--stat: unknown key "cropGrow".` / `Unknown item "chloronit".` / `--policy: unknown key ...` | A misspelled id. The hint gives the nearest one, and `gh docs stats`, `gh data list` and `gh docs policies` list them all |
| `--stat: "cropGrowth" must look like key=value.` | The `=value` part is missing |
| `--every must be a whole number from 1 to 1000 (got "0").` | Out of range |
| `--plots copies a one-plot flows file onto several plots; my.flows.json has 3 plots already.` | Leave out `--plots`: the file runs as it is |
| `--stock owned needs --stats FILE (the output of "stats import").` | Add `--stats me.json` |
| `--cycle N is required.` | `inspect` and `trace` need the cycle to look at, as numbered by `events` |
| `--to 2500 is past the last cycle of --cycles 2000 (cycle 1999).` | `events`: give `--to` alone, or a `--to` inside `--cycles` |
| `Plot 1, step 1: needs an id, a layout and an exits list.` (exit code 1) | A step without `exits`. A step that never leaves needs `"exits": []` |
| `Plot 1 has no step "9".` | `flows show --step PLOT:STEP`: the hint lists the plot's step numbers and ids |
| `Unknown mutation "wheat".` | `upkeep --mutation` and `data layouts --save` take a mutation id, not a base crop; `gh data list` prints them |
| `--owned needs --stats FILE (the output of "stats import", which lists the player's items).` | Add `--stats me.json` to `leaderboard list` |
| `The prices file nope.json does not exist.` | Save one with `gh prices --save FILE` first, or leave out `--prices` to use live prices |
| `The leaderboard would reject ... before simulating: Plot 1 script, line 4: forceEffects() is a debugging tool ...` | `leaderboard test` runs `leaderboard check` first. Fix what `gh leaderboard check <file>` lists ([leaderboard.md](leaderboard.md)) |
| `Player "..." not found.` | Check the spelling of the Minecraft username |
| `No flow with id ... on the leaderboard (it may be hidden or deleted).` | Take the id from `gh leaderboard list` or from the flow's link |
| `Could not reach ...` | No network. Simulating and solving still work. Retry later, or use a saved `--prices` or `--stats` file |
| Solver messages | See the troubleshooting table in "The solver commands" |
