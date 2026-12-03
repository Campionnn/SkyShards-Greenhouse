---
name: skyshards-greenhouse
description: Help Hypixel SkyBlock players with the Garden's Greenhouse by running the SkyShards greenhouse simulator and solver on their own computer (the engine of greenhouse.skyshards.com as a command-line tool, no browser) - find plot layouts for the mutations and unlocked cells they have, simulate layouts and multi-step flows, work out coins per day at their login frequency and with their stats, compare designs, debug flows and plot scripts cycle by cycle, measure upkeep and profit share, and get a flow ready for the site's flow leaderboard. Use this skill whenever the user asks about greenhouse layouts, mutations or crop spawning (Chorus Fruit, All-in Aloe, Magic Jellybean, Shellfruit, Blastberry, Duskbloom, Cindershade, Devourer and the rest), pastes a SkyShards Designer or share link or a flows JSON, mentions the SkyShards simulator, calculator, designer or flow rankings, or wants to know which greenhouse setup earns most, even if they don't name the site. Not for other SkyBlock topics (general farming, the wider Garden, the Bazaar, Skills) unless the greenhouse is involved. Needs a shell with Node.js 20 or newer; finding new layouts also needs Python 3.10 to 3.14.
---

# SkyShards greenhouse (local tools)

The Hypixel SkyBlock greenhouse is up to three 10 × 10 plots where base crops and placed mutations make new mutations
spawn on the cells between them. The site greenhouse.skyshards.com models it, and its engine is published as one
command-line file, `greenhouse.mjs`. With it you answer a player's greenhouse questions by measuring instead of
guessing, on their own computer and without opening the site:

- **Layouts:** read, check, edit and share one plot's layout. A layout is one short code, and a link carries it.
- **The solver:** find the best layout for the mutations and unlocked cells a player has. It is the site's
  Calculator, run locally.
- **The simulator:** run up to 3 plots for thousands of growth cycles. Each plot follows a **flow** (a list of steps,
  each with a layout and exits) and may have a script. It reports coins per day, what was made and used, what went
  wrong, and can show any cycle action by action.
- **The leaderboard:** read the site's public flow rankings, and run the leaderboard's own test on a flow.

The mechanics notes, measured effect weights and design catalog in the reference files come from long simulation work
in October and November 2026. The mechanics are general. Every number is tied to the build of its date, and the game
is patched often, so re-measure a number before quoting it as current.

## Setting up

The tool is in this skill at [scripts/greenhouse.mjs](scripts/greenhouse.mjs). Below, `gh` stands for
`node "<full path to that file>"`; type the real path each time, or define a shell function for it.

1. **Node.js 20 or newer.** Check with `node --version`. If it is missing or older, tell the player what you want to
   install and why, and after their yes install the current LTS: `winget install OpenJS.NodeJS.LTS` on Windows,
   `brew install node` on macOS, the distribution's `nodejs` package on Linux (or the installer from
   https://nodejs.org/). Open a new shell afterwards so `node` is found.
2. **`gh doctor`.** It reports what works on this computer and lists under `next` the commands that fix the rest. Run
   it once at the start of a session and follow it:
   - If it says a newer release is published, run `gh update`. Run from this skill, it replaces the whole skill
     folder (these instructions and the tool) with the published release: read SKILL.md again afterwards, it may
     have changed. A copy of the tool outside a skill is saved to `.skyshards-greenhouse` in the player's home
     folder instead, and `update` prints the command to use from then on (`tool.use`).
   - `ready.simulating` is always true: everything except finding new layouts works from here.
3. **The solver, only when a layout has to be found.** `gh solver install` downloads the SkyShards local solver
   (https://github.com/Campionnn/SkyShards-Solver), builds its Python environment and checks it. It needs 64-bit Python
   3.10 to 3.14; when none is found, the error lists the install command for this computer. It downloads about 100 MB,
   so ask the player first. After each solve the solver offers the finished layout to the site's public cache of
   solutions (the cells, targets, priorities, effect weights and the layout; nothing about the player). Tell the
   player once; `--no-contribute` turns it off for a solve.

Never solve through the site's server, and don't drive the website in a browser to get an answer: both are replaced by
this tool. The tool itself only reads from the network, and only for three things: a player's stats
(`gh stats import`), the public rankings (`gh leaderboard list` and `get`) and Bazaar prices (`gh prices`, and any
run on the Normal profile).

If you have no shell at all, you cannot measure anything. Say so, answer from the reference files with their dates,
and offer to continue where a shell is available.

`gh help` lists every command, `gh help <command>` gives its options, `gh help scenario` explains the options that
say what is simulated, and `gh docs` is the built-in reference for file formats, settings and the script language.
`gh data table` and `gh data show <id>` print every mutation's requirements and numbers, `gh data layouts` the best
known layout for each, and `gh rank` what each of those layouts earns under the player's set-up. A mutation id stands
for its catalog layout wherever a layout goes: `gh run chorus_fruit --plots 3 --every 3 --stock plenty` measures one
(`gh rank --only chorus_fruit,glasscorn` compares a few). `gh docs` has the
reference tables (file format, exits, policies, settings, the script language); `gh docs --find WORD` searches them.
[references/tool.md](references/tool.md) explains how to read what the commands print.

## Before you measure

**The player's set-up decides the answer**, so find it out first. Ask for what the question depends on; where they
haven't said and it would only refine the answer, use the default and say so.

| What | Why it matters | If they don't say |
|---|---|---|
| Plots and unlocked cells | A layout for a full 10 × 10 plot doesn't fit a greenhouse with 46 cells | Ask before designing a layout. For comparing designs, 3 full plots with the same flow on each (`--plots 3`). A player with one or two plots: `--plots 2` for layouts and `gh rank --plots 2`; the ranked flows are written for three plots, so cut one down with `gh flows make <flows> --keep-plots 1,2` and compare which plots to keep. `gh upkeep` splits three plots: for two, multiply `mainSharePercent` by 2 |
| Profile: Ironman or Normal | Ironman has no Bazaar, and mutation items are worth 0 coins there, so the two profiles can rank designs in opposite orders | Ask when the answer could flip. Otherwise Ironman, the tool's default |
| How often they log in | Everything waits for the player: harvests, re-placing, step changes. The best design at every cycle is often not the best at every 6. The tool counts in cycles (1.75 hours at maximum stats, longer with lower growth stats) | Give the result across frequencies (`gh sweep` does all of them at once). When they answer in hours, pass `--every-hours 8` to `sweep` or `compare`: hours that fall between two whole numbers of cycles are run at both, and the two can differ tenfold (Glasscorn: 4.8M at every 4, 43.4M at every 5), so quote both and say which side a late login lands on. A single `gh run` takes only the nearer one. When they say "about" or "give or take", add `--give-or-take 1` (hours): every cycle count in that range is run and `gh rank` orders by each pick's worst one, which is the honest answer for a player whose logins drift. For a player who looks in at set times, `--online-at 7,18,23` (one login per visit); `--online 7-9,19-22` is for a player who stays on through those hours |
| Stats | Cycle length and crop drops scale with them | The defaults are the maximum of every stat: say the result is an upper bound, or get theirs with `gh stats import <username> --save stats.json` and pass `--stats stats.json`. An import counts every temporary buff (potions, cakes, Pesthunter) as always on; add `--no-temporary` for a player who does not keep them up. No username: write the stats they tell you as a JSON file (`gh docs stats` has the keys and values). **Every stat left out of that file stays at its maximum**, so also ask about, or set to what a player at their stage has, Mining Fortune, Bioanalysis (`mutationChanceBonus`), Mutation Serendipity, Overbloom, Flora and the speed attribute; `setup.statsNotInTheFile` lists what was left at the maximum |
| Mining Fortune | It sets how many Chloronite a harvest gives: 4 at 2,000, 3 at 1,000, 2 at 500, 1 at 100, none at 0. Chorus Fruit, Glasscorn and Startlevine all need Chloronite | Ask before quoting any flow that grows Chloronite. An import reads it; the default is 2,000 |
| Inputs in stock | On Ironman every re-placed mutation item must come from the inventory; with none, cells stay empty and the result collapses | To judge a design on its own, `--stock plenty`. To judge what the player can run today, `--stock owned` with their stats file |

**What is the player's to do.** You work in files and hand over results. Opening a link, importing a flows file into
the site's Simulator, logging in with Discord, submitting a flow, liking flows and anything else that posts publicly is
the player's: prepare it, show them what will be submitted, and tell them where to click.

**Keep the player's computer tidy.** Work in one folder, name files for what they hold, and tell the player where the
files they asked for are. Don't install anything beyond Node, Python and the solver, and ask before each.

## How to answer

- **Layouts:** give the Designer link (every layout command prints it under `links.designer`) and the picture when the
  shape matters.
- **Flows:** give a flows file the player can import (Simulator → Flows → Import flows).
  `gh flows make ... --flows-only` writes one that leaves their own settings alone. To show what a step looks like,
  `gh flows show <file> --step 1:2` prints that step's picture and Designer link.
- **Numbers:** a small table, with what produced it: the date, profile, stats, online frequency, plots, cycles, seeds
  and stock. Every result's `setup` block has these. A difference smaller than the spread between seeds is a tie
  (`gh compare` says "tie"); say so.
- **Their own designs and tricks:** read what they pasted and measure it before suggesting changes. Model an in-game
  technique the way they describe it; if the simulator can't express it, say what the limit is.
- **Their metric:** rank by what they asked for (`--by made --item shellfruit`, `--by collection --crop wheat`, `--by
  sowdust`, `--by xp`), not a neighbouring number. `run`, `sweep`, `compare` and `rank` take all of them; the
  leaderboard commands take coins, collection, Sowdust and XP only, so for an item find the flows with `gh leaderboard
  list --search <item>` and measure them with `compare --by made --item <item>`. "How long until I have N of it" is
  `gh run <its layout> --plots 3 --stock <what they have> --until <item>=N` (add `--start-from-stock` when they still
  have to place the layouts; several items, `--until a=64,b=100`, stop when all are held). For a crop collection,
  remember that planted base crops are left standing by default, so only what mutations drop is counted; a player
  pushing a collection harvests them too, which is `--policy baseCropUpkeep=harvestWhenGrown` (the tool notes when
  this applies).
- **Costs no layout can fix:** some losses are game mechanics (Devourer roots, Chorus overflow, Glasscorn's harvest
  window). Say so plainly instead of searching for a layout that avoids them
  ([references/mechanics.md](references/mechanics.md)).
- **Long work:** a sweep takes seconds, a long solve a minute or more, the first solver install a few minutes. A
  comparison runs every variant for every seed, and a scripted flow with thousands of actions per login takes
  seconds per run (six ranked flows at 20 seeds took 3.5 minutes): shortlist with `--seeds quick` first. Tell the
  player what is running.

## Workflows

### Read or compare a layout

1. `gh layout show <code, link or file>` prints what is on it, a picture, its code and links.
2. `gh layout check <layout>` says, without simulating, whether each target can spawn, how likely, with which effects,
   and what else would spawn. The catalog in [references/designs.md](references/designs.md) may already know the
   design and what was measured on it.
3. To judge it or compare it with another, simulate both ("Test and compare"). Don't rank layouts by eye.

### Design a layout

1. **Cells first.** For a player with fewer than 100 unlocked cells, get their cells and pass them (`--cells`,
   `--rect`); the solve prints them back as a picture to confirm.
2. **Solve:** `gh solve --target <mutation> --time-limit 30`. The result has the layout's picture, code and links.
3. **Decide what to optimise beyond the count.** Effect weights (`--weight`) make the solver place buff crops; use the
   measured values in [references/designing.md](references/designing.md), not guesses. Priorities (`--priority`) make
   it use an expensive input less. On small grids, solve both with and without effect weights and simulate both.
4. **What the solver can't score** (Chorus teleporting, explosions, Shellfruit, input upkeep, long absences): start
   from its layout or a catalog design, change it with `gh layout edit` or a layout JSON file, and let the simulator
   score each candidate.
5. **Validate:** `gh layout check` should say every target can spawn; then `gh run <layout> --stock plenty` should
   show the target spawning and uptime near 100%.

### Build a flow

`gh flows make` writes a flows file from layouts or from an existing file, and `gh flows show` reads one back in
words. `gh docs flows` and `gh docs exits` have the format and every exit condition;
[references/flows.md](references/flows.md) has the judgement. A script adds what exits can't express: read
[references/scripts.md](references/scripts.md) first, and run `gh script check` on every script. The catalog has ready
pieces, including a complete Shellfruit loop in
[assets/shellfruit-loop.flows.json](assets/shellfruit-loop.flows.json), and a ranked flow is often the fastest start:
`gh leaderboard get <id> --save flow.json`.

On Ironman, work out what the flow uses up before promising it runs. A flow that spends an input it doesn't grow
needs supply plots or a stockpile; `perDay.itemsUsed` of a `--stock plenty` run says how much, and every design you
recommend should come with that figure. `gh upkeep` says how much plot time growing the inputs takes, and
[references/flows.md](references/flows.md) has a worked example of a plot that grows a whole input chain in rotation,
with two ready files ([Thunderling](assets/thunderling-self-supply.flows.json),
[Chorus Fruit](assets/chorus-self-supply.flows.json)). They show the technique; before handing one over, compare it
with the ranked flows for the same mutation, which are often better. A figure measured with `--stock plenty` is not
what a player with nothing saved gets: for them, quote the self-supplied one. A stock given as a number
(`--stock duskbloom=60`) that runs out part-way gives figures that describe the stock, not the design; the notes say
when it ran out.

### Test and compare

1. `gh check <flows or layout>` first: it lists errors and what the layouts place.
2. `gh run <flows or layout> --stock plenty --every <N>` (add `--plots 3` for a single layout or a one-plot file),
   then look at `uptime` before believing `money.coinsPerDay`. An Ironman run without stock goes short within days
   and looks like a real, terrible result; `shortOf` and the notes say when that happened. For a flow that grows one
   of its own inputs, stock every other input by name instead (`--stock noctilume=100000`), or `plenty` hides what
   the flow is for.
3. For "is change X worth it if I log in every N cycles": `gh compare base=<A> new=<B> --every <N>` with the same
   options for both (decide once whether placed inputs are replaced before they decay, `--policy
   placedUpkeep=replaceBeforeDecay`, and use it for every variant; when the player has not said, leave it out, which
   is the site's default, and name it in the answer). It runs the same 20 seeds for each and gives a
   verdict of better, worse or tie, with the change in effort per day. Keep a change only when it is "better"; on a
   tie, add seeds (`--seeds thorough`) or leave it. Read the `notes` first: a flow that goes round its steps only a
   few times in the run (`roundTrips` under 10) can get the opposite verdict from a longer run, so raise `--cycles`
   as the note suggests before you trust it. A note that a plot "seems to have stopped going round its steps" is
   different: if the flow is stuck, more cycles will not help and the figure is that of a stuck flow ("Things that
   bite").
4. For how the answer moves with the login frequency: `gh sweep <flows or layout>` covers every frequency.
5. Report with the set-up, and say what a change costs the player in extra work (`effort`: a weighted count of
   their actions per login, `gh docs effort` has the weights). On Normal, say the figure
   uses the Bazaar prices of the moment, which move; `gh prices --save p.json` and `--prices p.json` keep a
   comparison on one set of prices. Normal coins a day are profit: the inputs bought each day (`money.boughtPerDay`)
   are already taken off, and the one-off cost of buying the first layouts (`money.buildCostOnce`) is not in it.
   **What a Normal player needs in hand is `money.cash.neededToStart`** in `gh run` (`cashNeededToStart` per row in
   `sweep` and `compare`), the deepest their balance falls before sales catch up. It can be far above the build
   cost: one ranked flow costs 8.0M to build and needs 41.3M. `backAboveZeroOnDay` is the payback time.
   **A Normal figure assumes every sale fills at the sell-offer price.** When an item's buy orders sit far below
   its sell offers, the tool adds `coinsPerDayIfInstantSell` and a note: Stoplight Petal read 54.8M a day that way
   and 28.2M at the buy-order price, which moved it from first to last of three. Give the player both figures and
   say which item it rests on. For "how far can the price fall", re-run with `--price stoplight_petal=x0.85`.

### Pick what to run

"What should I run?" has two routes. Both end in a measurement with the player's own profile, stats and frequency.

**`gh rank` covers the catalog only**: one plain layout per mutation. A ranked flow with steps or a script can beat
every one of them, most of all for Sowdust, a collection or Farming XP (the best catalog layout made 7.3M Sowdust a
day; a scripted Shellfruit flow from the rankings made 44.9M, while losing 867M coins a day). So before saying "the
most", read both: `gh rank --by <metric>` and `gh leaderboard list --by <metric> --every <N>`, then measure the top
of each with `gh compare`. With a measure other than coins the rows also carry `coinsPerDay`; quote it.

**Going away for days:** `gh away <flows or layout> --hours 72 --every <N> --plots 3 --stock plenty` keeps the
player's routine, leaves once for that long, and counts what the absence costs against never leaving, with what dried
out or was destroyed meanwhile. Run it for what they grow now and for the alternatives. Three days away at a routine
of every 3 cycles cost the catalog Chorus Fruit plots 82.6M (1.95 days of income) and the Magic Jellybean plots 60.2M
(4.9 days: 47 Jellybeans dried out and started again). A repeating `--every 41` is a different question: there every
gap starts from plots already run down. For weeks away, [references/designs.md](references/designs.md) has a Chorus
Fruit design made for it.

**A Normal player with a budget:** `gh leaderboard list --board normal --every <N>` has `buildCostOnce` on every
row and `gh rank --profile normal` too, which rules out what they cannot build. For the two or three that fit, run
each (`gh run <flow> --profile normal --prices prices.json --every <N>`) and compare `money.cash.neededToStart`
with their budget; give `backAboveZeroOnDay` as how long until the money is back.

**The best single mutation** (the same layout on every plot): `gh rank --profile normal --prices prices.json --every
<N>,<N+1> --stats me.json` runs every mutation's catalog layout and orders them, with the start-up cost
(`buildCostOnce`) and the daily input cost on Normal. Check the next slower frequency too, as the example does: some
layouts collapse when a login slips. On Ironman it ranks layouts that are handed their inputs, so follow with
`gh upkeep --mutation <id>` before recommending one to a player who must grow them (`--by xp` on both for a player
after Farming XP). The catalog's layouts are for a full plot: for fewer unlocked cells, solve the top few on the
player's cells and compare them ([references/designing.md](references/designing.md)).

**A player who owns nothing** (a new greenhouse, Ironman): choose from the from-nothing board, `gh leaderboard list
--every <N>`. Each row says "No starting items" (they can run it today) or "made in ~N days". Give them a flow with
no starting items to run now, and for the one worth working towards run `gh plan <its flows file> --every <N>`: it
prints, plot by plot, what to grow first and for how long until they own the flow's starting items, with a Designer
link for each farm ([references/leaderboard.md](references/leaderboard.md), "From nothing to a ranked flow"). A run
of the target flow with an empty stock is not a from-nothing figure; its notes say why. Four checks before you
answer:
- **Is the goal worth it for them?** Measure the goal flow against what they can run today, at their stats and
  logins. For one low-stat player a ranked flow that takes 26 days to build made 12% less than plain Gloomgourd.
- **Does the flow keep itself fed?** A flow the list sets apart as "Stops from nothing" uses items it never grows:
  the starting items only start it. `plan` prints `afterThat` with what it keeps using a day and how long the
  starting items last. Such a player also needs a supply for those items, or a flow the board ranks.
- **The player's own stats and frequency.** The board is at maximum stats. Pass `--stats me.json` to `plan`, and
  measure what the flow earns once it runs with `gh run <flow> --stats me.json --every <N> --stock plenty`.
- **Single layouts.** `gh rank --stock none --every <N>` orders the catalog's layouts with nothing in stock, which
  shows what a new player can grow today.

**Usually on time, sometimes late:** no option mixes two gaps in one run. `--give-or-take` runs each gap as a
steady habit, which is the worst case, not the mix. For the mix, measure the routine (`gh sweep ... --every 3`),
then what one late login costs with `gh away <flow> --every 3 --hours <the late gap in hours>`, and take off that
loss as often as it happens (one login in four late is a quarter of the logins). Give it as an estimate: `away`
has a wide spread across seeds for short absences. One such answer: Glasscorn 49.8M a day never late, about 37M
with one login in four a cycle or two late, against 46.2M for Chorus Fruit on the same habit.

**A plot that is only partly unlocked, beside full ones:** solve a layout for its cells (`gh solve --rect ...`),
then put the plots in one file with `gh flows make --layout <full> --layout <full> --layout <small> --out
mine.flows.json`.

**A different goal on each plot** (coins on one, Farming XP on another, a collection on the third): choose each
plot's flow or layout by its own measure, then put them in one file with `gh flows make --layout a.flows.json:1
--layout b.flows.json:2 --layout <layout> --out three.flows.json` (a `--layout` can be one plot of a flows file). A
run's `plots[]` gives coins per plot; for one plot's XP or items, run that plot alone (`--keep-plots N`).

**A player with a stockpile of every input:** add `--with-stalling` to `gh leaderboard list --kit`. The flows the
list sets apart as stalling without their starting items are often the best ones for such a player (Buffed Aloe,
Aloe + Jellybean), and without the option they are not ranked. **Check the stockpile against each row's `upkeep`
before recommending it**: divide what they own by what the flow uses a day. The top Shellfruit flow reads 131M a
day and uses about 1,760 Turtlellini and 770 Blastberry a day, so 5,000 of each last a day and a half and the real
figure is 2.6M; Aloe + Jellybean at 57M uses about 7 Duskbloom and 3 PlantBoy a day and runs for months.
`gh run <flow> --stock turtlellini=5000,...` says when a real stock runs out.

**A ranked flow** from the site's rankings:

1. `gh stats import <username> --save me.json` reads their stats and, when their Inventory API is on, their items.
2. List the candidates on the player's board. Ironman: `gh leaderboard list --kit --stats me.json --owned --every
   <N>` says for each flow whether the player owns its starting items (`youOwn`); `--owned-only` keeps the ones they
   can start today. Normal: `gh leaderboard list --board normal --stats me.json --every <N>` (no `--kit` or
   `--owned`: a Normal player buys what a flow needs).
3. **Do not quote this list's numbers.** With `--stats` they are estimates from a fixed stat tier, and both the
   numbers and the order can be far off (one flow read 15.4M a day in the list and measured 24.0M). Save two to four
   candidates with `gh leaderboard get <id> --save a.flows.json` and measure them. Ironman:
   `gh compare a=a.flows.json b=b.flows.json --stats me.json --stock owned --every <N>`. Normal: the same with
   `--profile normal --prices prices.json` instead of `--stock owned`. No username: the stats file can hold just
   what they tell you they own, `{ "items": { "duskbloom": 300, "shadevine": 120 } }`, for `--owned` and
   `--stock owned`. The list takes `--every` only: choose candidates at the nearest frequency, then measure with the
   player's real schedule.
4. Recommend from the comparison, with each flow's effort per day. `missedPerDay` in a row means that flow runs
   short of something the player does not own enough of, and a note that it was short "almost from the start" means
   the player cannot start it with what they own: its figure is not what they would earn. On Normal, `gh run <flow>
   --profile normal ...` gives the money needed to start as `money.cash.neededToStart`.

### Debug a flow or script

The profit says that something is wrong. The simulator can show what, so collect evidence before changing anything.
The same seed and settings always give the same run, so every command below looks at the same events.

1. **Reproduce and isolate.** `gh flows show <flows>` prints the steps, exits and policies in words, and `gh check`
   warns about a setting that cannot work. Run it, note the seed and read the run's `notes`: they name a target
   mutation that is never harvested, or destroyed instead of harvested, an input nothing in the flow grows, and a
   plot that seems to have stopped going round its steps. If a script is
   suspected, run again with it removed (`gh flows make flow.json --script all=none --out noscript.json`) and
   compare: the gap is the script's doing.
2. **Follow the items.** Compare `perDay.itemsUsed`, `itemsMade` and, on Normal, `bought` between the good and bad
   runs. An input used or bought far more often than it should be means something keeps destroying it;
   `lossesInTotal` counts what was destroyed, decayed and dried out, `plots[].stepChanges` how often each plot
   changed step, and `gh events <flows> --from 0 --cycles 2000 --kind destroyed --count` totals the losses by plant
   and cause.
3. **Find when it starts:** `gh events <flows> --first --kind destroyed --item <plant>` (or `exploded`, `driedOut`,
   `decayed`, `debt`) stops at the first cycle it happens and prints that cycle's events in plain words.
4. **Watch it happen:** `gh trace <flows> --cycle <N> --plot <P>` lists everything inside that cycle in order, each
   player and script action with the events it caused.
5. **Look at the plot:** `gh inspect <flows> --cycle <N>` draws each plot and lists what is unusual; `--cell R,C`
   gives one cell in full (stage, water, decay, effects, whether a Blastberry is primed, and what could spawn there
   and why not); `--stop K` looks inside the cycle at step K of the trace; `--vars` shows script variables and logs.
6. **Test the explanation.** Fix it, run the same seed, and confirm the event itself is gone before looking at profit.

### Upkeep and profit share

A high-tier mutation needs inputs that other plots have to grow. `gh upkeep --mutation <id> --every <N>` (or
`gh upkeep <the player's layout or flows file>`) measures the main plots and every producer down the chain and prints
the share of plot time that really goes to the main mutation, what each input takes, and how three plots would be
split. `onThreePlots.coinsPerDay` is what three self-supplied plots earn, beside `coinsPerDayIfHandedTheInputs`.
When `mainPlotsThatCanBeDedicated` is 0 that figure is a ceiling, and a large Dead Plant need is a limit of its own;
the notes say both. The method, its assumptions, how to turn the split into a plan that runs, and earlier results
are in [references/economics.md](references/economics.md). That is the Ironman question. On Normal, "buy the input
or grow it" is a comparison of two files, one with a plot swapped to the input's layout
(`gh flows make --layout <A> --layout <A> --layout <B> --out mixed.flows.json`, then `gh compare`).

### Leaderboard

[references/leaderboard.md](references/leaderboard.md) has the rules and a preparation checklist. In short: every
submitted flow is ranked on both boards, Ironman and Normal; the server keeps the flows, scripts and policies and
replaces the inventory, stats, schedule, advanced settings and seed; debug functions and a leftover `pause()` get a
flow rejected, and so does a `fail()` that fires. `gh leaderboard check <flows>` checks the rules,
`gh leaderboard test <flows>` runs the server's own test locally (always run it before calling a flow ready; with
`--rank` it also says where each number would stand in the live rankings), and
`gh leaderboard list` reads the public rankings. The rankings are measured at the leaderboard's own stat tiers: for a
player's own stats, measure the flow ("Pick what to run"). Submitting is the player's: they
import the file on the site, log in and press Submit.

## Things that bite

- **Unstocked inputs.** On Ironman the starting layouts are built for free, but every later re-placement comes out of
  the inventory. Use `--stock plenty` (or the player's own stock) before any comparison, or the Normal profile, which
  buys what is missing.
- **Maximum stats by default.** Every number is an upper bound until the player's stats are in.
- **Spawns happen on every empty cell** that has ground and meets some mutation's requirements, not only on target
  cells. A target is a label. To stop a spawn somewhere, occupy the cell.
- **A step change clears the plot.** Whatever is still growing on a cell the next step uses is destroyed, not
  harvested, so a flow that changes step often throws away its own crop.
- **The inventory is shared by all plots.** Plots with the same inventory exit change step in the same login, and two
  thresholds that are close together make a flow bounce between steps
  ([references/flows.md](references/flows.md)).
- **An exit that counts every target can stick for good.** "16 Jellybeans harvested" on a step with 16 of them never
  fires once one is lost or re-mutates in place. Mutation Serendipity (level 10 at the default stats) does exactly
  that, so a flow can run for a player without it and be stuck at the maximum stats. The tool says a plot "seems to
  have stopped going round its steps"; a cycles exit beside the count keeps the flow moving
  (`gh flows make <flows> --safety-exit all=150 --out fixed.flows.json` adds one to every step).
- **A step that waits for plants to stand fully grown must not harvest them.** "16 Blastberries fully grown" never
  holds while the default harvest picks each one as it finishes: the plot never leaves the step. The fix is the
  step's own policy (`gh flows make <flows> --step-policy all:1:spawnedHarvest=never`), and `gh check` warns about
  it. A safety exit alone moves the flow on but loses the batch the step was built for: one such flow still burned
  355 Chocoberry a day with only the safety exit, and 76 with the policy.
- **100% uptime is not income.** Uptime counts a target cell as up while it holds its mutation, harvested or not. A
  flow that never harvests shows 100% uptime and 0 coins. Two settings do it: the harvest policy `beforeDecay` on
  Magic Jellybean, Fleshtrap or All-in Aloe, which never decay, and a growth chore switched off (`gate.` policies:
  an undischarged Thunderling or a sleeping Snoozling stops growing for good). `gh check` warns about both. Read
  `perDay.harvested` beside the uptime.
- **A small share is still needed.** An input that takes under 1% of plot time in `gh upkeep` cannot be left out of
  a real plan: a cell that loses one and finds none in stock stays empty for good. Leaving Magic Jellybean out of a
  self-supplied Chorus Fruit plan cost 20% of the Chorus.
- **Decay needs both a timer and use.** A placed input decays when its timer runs out and its kind has fed enough
  spawns on that plot. Magic Jellybean, Fleshtrap and All-in Aloe never decay.
- **A tick separates one login from the next.** A mutation item a script or the player places can be picked back up
  only in the same online cycle. After the next tick it is spent, and a placed Blastberry is primed: breaking it then
  explodes the 8 cells around it.
- **Blastberries:** a fully grown or primed one explodes when harvested or broken, destroying its neighbours except
  other Blastberries and Turtlellinis. A Turtlellini hit twice becomes a Shellfruit; the next blast destroys that
  Shellfruit, so collect it first.
- **Scripts act only when the player is online.** Offline, actions do nothing and return false.
- **`--every` means two things.** In `run`, `events`, `trace` and `inspect` it is the player's schedule. In `sweep`
  and `compare` it is the list of frequencies to test.
- **Commas in PowerShell.** A value with a comma passed through a PowerShell function or variable is split apart.
  The tool mends values made of numbers; quote the others (`--stock 'a=1,b=2'`, `--kind 'destroyed,decayed'`).
- **`sustainable: false` is not an alarm by itself**, and neither is `seedsWithRequirementGaps` in a sweep or
  comparison. Both also show when an input decays between two logins and is re-placed at the next. Low uptime,
  `shortOf` and `missedPerDay` are the alarms. When uptime is a few percent short for that reason
  (`downtimeCellCycles.missingRequirements`, with placed inputs under `lossesInTotal.decayed`), try
  `--policy placedUpkeep=replaceBeforeDecay` and compare: on the catalog Chorus Fruit design at every 4 it took
  uptime from 94.6% to 98.0% and coins up 3.9%. The run's notes suggest it when it applies.
- **Base crops left standing can rot.** By default the player does not harvest base crops, so at long gaps or low
  growth stats the Pumpkins and Melons a common needs decay and its targets wait. `--policy
  baseCropUpkeep=harvestWhenGrown` harvests and re-plants them each login: for one low-stat player on Gloomgourd,
  two logins a day, it took uptime from 91.6% to 98.8% and coins up 21%, for a third more actions per login. It is
  not only for collections; the run's notes suggest it when crops rotted.
- **Two files that differ:** `gh flows diff A B` lists what differs in the flows themselves (layouts, steps,
  exits, policies as they take effect, scripts) and in the settings each file carries; `compare` lists the
  setting differences under `setupDiffersFromFirst`. To say what each one is worth, make one
  variant per difference from the first file (`gh flows make A --stat farmingFortune=3059 --out a-ff.flows.json`,
  `--policy ...`, a different `--every`) and compare them all with A. In one such pair Farming Fortune was worth
  +61%, Crop Growth +4.7%, the login frequency +3.4% and the upkeep policy +1.6%; only the policy can be copied.
- **Only compare runs with identical settings.** One step's "break everything" switch once moved a result by 0.35%.
  A flows file saved with its settings brings its own stats, policies and schedule into `run` and `compare`, and a
  layout or a flows-only file does not: one comparison read "better by 9.3%" where the designs differed by 2.2%,
  because one file carried Crop Growth 150. `compare` notes it; pass `--stats` or `--stat` so every variant uses
  the same.
- **Old numbers.** Anything measured before a mechanics change may no longer hold; the dated list of changes is in
  [references/mechanics.md](references/mechanics.md).

## References

| File | Read when |
|---|---|
| [references/tool.md](references/tool.md) | Using any command beyond the basics: giving layouts and flows, what each option does to a number, reading a run, finding out why, the solver and network commands, errors |
| [references/mechanics.md](references/mechanics.md) | How the simulator models the game: cycle order, spawning, effects, water, decay, drops, each special mutation, dated changes |
| [references/flows.md](references/flows.md) | Writing a flow: which exits and policies to use and their traps, hybrid flows, a worked example |
| [references/scripts.md](references/scripts.md) | Writing or debugging a plot or controller script: the model, quirks, patterns that work, debugging |
| [references/designing.md](references/designing.md) | Getting good layouts from the solver: what it optimises, measured effect weights, cheaper inputs, small grids, what it can't score |
| [references/designs.md](references/designs.md) | Known designs with links and measurements, by mutation family |
| [references/economics.md](references/economics.md) | Upkeep, profit share and profit per day |
| [references/leaderboard.md](references/leaderboard.md) | Anything about the rankings or submitting: what is measured, what is rejected, the preparation checklist |
| [scripts/greenhouse.mjs](scripts/greenhouse.mjs) | The tool. `gh help`, `gh docs` |
| [assets/shellfruit-loop.flows.json](assets/shellfruit-loop.flows.json) | A ready three-step Shellfruit flow with its script |
| [assets/thunderling-self-supply.flows.json](assets/thunderling-self-supply.flows.json) | A worked example of a supply rotation: two Thunderling plots and one plot that grows their whole input chain |
| [assets/chorus-self-supply.flows.json](assets/chorus-self-supply.flows.json) | The same technique for Chorus Fruit (about 41 a day at maximum stats once its starting layouts are placed; it keeps itself fed after that). An example to build from, not the best Chorus flow: the ranked "Ironman Chorus + Jellybean" earns about 30% more coins for less than half the effort per login |
| [assets/examples/](assets/examples/) | Small flows with a known fault each, used as worked examples in scripts.md and leaderboard.md |
