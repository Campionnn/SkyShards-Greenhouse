# The flow leaderboard: rules, testing and preparing a submission

This file covers the public rankings of submitted flows on greenhouse.skyshards.com: the three numbers every flow gets,
what the server keeps from a submitted file and what it replaces, what gets a flow rejected, how scripts are treated,
the checklist for preparing a submission with the tool, how to read a test and the rankings, and what the engine
version means. Submitting posts publicly under the player's Discord account, so you prepare the file and the player
logs in and submits.

Contents: The three numbers · What the server keeps and replaces · What gets a flow rejected · Scripts under the
rules · Preparing a submission · Reading the test · Reading the rankings · Ranking with the player's own stats · From
nothing to a ranked flow · A flow stuck at the leaderboard's stats · Engine versions

## The three numbers

Every submitted flow is simulated by the server on two **boards**, Ironman and Normal; the submitter does not choose.
That gives three numbers per flow, each a value per simulated day (coins by default):

- **Ironman from nothing** (`fromNothing`, the default Ironman ranking). The player starts with an empty inventory and
  nothing bought. The server first works out which mutation items the flow must own before it can run (its
  **starting items**). The site's own **builder** flow then grows exactly those items from nothing, and the submitted
  flow runs from them with no borrowing. The builder's days count against the score (its crops count meanwhile), so a
  flow with a big or slow-to-make set of starting items ranks lower. For a player this number answers: "if I start
  this today with nothing, what do I earn on average over the run?"
- **Ironman with the starting items** (`withStartingItems`; on the site the "I have the starting items" switch, in the
  tool `--kit`). The flow runs as if the player already owned what it places: it may place an item before owning
  one, and the most it ever owes becomes its starting items. This answers: "I already have a stock of these items;
  what does the flow earn?" It is never below the from-nothing number. If the flow keeps using an item it never grows,
  that daily amount is its **upkeep**: the player has to keep topping it up from elsewhere.
- **Normal** (`normal`). The Normal profile: the starting layouts are free (their price is shown once as a build cost,
  `buildCostOnce`), anything a placement is short of is bought and surplus mutation items are sold, at Bazaar prices.
  This answers: "with Bazaar access, what does the flow earn?" It depends on the prices of the moment (see
  [economics.md](economics.md), "Bazaar prices on the Normal profile").

Ironman numbers are valued at NPC prices, where mutation items are worth 0; Dead Plants and Fermento are unlimited
under the Ironman rules. A flow that never makes an input it uses (it relies on bought Thunderlings, say) does well on
Normal and shows upkeep with the starting items; from nothing it stops when its starting items run out, and the
ranking lists it apart. It is still accepted, not rejected.

**How the server runs them:**
- **Frequencies and seeds:** online every 1, 2, 3, 4, 6, 8 and 12 cycles, with secret seeds: 5 per frequency at max
  stats (the tier a flow is judged on), 3 at each of three lower stat tiers (high, mid, low). The seeds depend on the
  flow's content, so a flow cannot be tuned to them.
- **Length:** the submitter picks the length C, from 2,000 to 5,000 cycles (default 2,000). Each seed runs 1.25 × C
  cycles and is scored on its average rate per day from cycle C to the end, at points the flow's scripts can't see. A
  seed is **slowing** when its rate over the last 20% of the run is below 0.6 times its scored rate; a frequency where
  most seeds slow is scored at the late rate.
- **Result per frequency:** the median seed by value.
- **Ranking metrics:** coins per day, Sowdust, Farming XP, or the collection of one crop (`--by`). The rankings also
  show effort per day and "Forgiving".

## What the server keeps and replaces

`gh leaderboard check <flows>` prints what the server keeps (`keeps`), what it replaces (`replaces`) and which sections
of this file it will ignore (`ignoredFromThisFile`), so don't restate them; run it. In short, the server keeps the
plots with their steps, layouts, exits and policy overrides, the scripts, and the default policies
(`settings.policies`); everything else in the file is dropped without an error. So a starting inventory, a tuned
advanced setting, a schedule or a favourite seed has no effect on the board, and a flow that only works with them will
do worse there than in the player's own runs. The default policies do travel, so a flow that relies on one
(`placedUpkeep: replaceBeforeDecay`, say) keeps it. Unknown policy keys and invalid values are dropped.

Limits, from the server's configuration: 1 to 3 plots, 256 KB of JSON, a title of at most 60 characters (required), a
description of at most 2,000 (optional; Markdown without links or images), and 5 submissions per rolling 24 hours per
account. Login is Discord only, and the Discord account must be at least 30 days old.

## What gets a flow rejected

Rejection is decided at max stats, over 5 seeds at each of the 7 frequencies, on both boards:

1. **The rules check fails** before any simulation: a debug function anywhere in a script, a script syntax error, a
   step without `id`, `layout` or `exits`, an exit to a step that doesn't exist, more than 3 plots, or over 256 KB.
   `gh leaderboard check` runs exactly this check.
2. **A seed fails:** a script stops the run (a runtime error, `fail()`, or a `pause()` left in), the scripts go over
   the step cap, or the run exceeds the server's time limit.
3. **The seeds disagree too much:** at some frequency the best seed's sales are more than twice the median seed's
   (`spread` above 2). This is checked for "with the starting items" and Normal, not for "from nothing". It catches
   flows whose result hangs on one lucky roll.

Not reasons for rejection: an unsustainable flow, debt, upkeep, low profit, or starting items the builder can't make in
time. Those flows are listed apart or rank low.

## Scripts under the rules

`gh leaderboard check` prints the script rules (`scripts`); what to do about them:
- **Delete every use of** `forceEffects`, `unforceEffects`, `resetForcedEffects` and `debug.*`. The check reads the
  script text and refuses any mention, including in code that never runs: putting them behind an `if` does not help.
  The legal way to get a temporary effect is the real item: place it, harvest, and pick it back up in the same online
  cycle ("Patterns that worked" in [scripts.md](scripts.md)). `gh script check` only notes these uses as fine for
  testing; `gh leaderboard check` is the one that rejects them.
- **Remove `pause()` and any `fail()` that can fire.** They pass the check, but a run that reaches one stops, and on the
  server a stopped run is a failed seed. `log`, `warn` and `metric` are harmless.
- **Step cap:** 100,000 interpreter steps per simulated cycle on average, all scripts together. A script that scans
  every cell every cycle can reach it; working out an action list once and replaying it does not. A `scripts.steps`
  figure in a `gh run` result shows how close a run is (divide by the cycles).
- **A flow with a script is tagged "scripted"** on the rankings, even when the script is switched off
  (`"enabled": false`): a switched-off script travels with the flow, does not run and is not checked. A script that
  only logs or records metrics changes nothing in the result, so offer to delete it
  (`gh flows make flow.json --script 1=none --out clean.json`, once per scripted plot): the flow is then listed
  without the tag.

## Preparing a submission

Each step below was run on 2026-11-21 on
[duskbloom-leaderboard.flows.json](../assets/examples/duskbloom-leaderboard.flows.json) (called "the example" below:
a one-plot Duskbloom flow whose script calls `forceEffects` behind `if (TESTING)` and has a `fail()` in
`onCycleEnd`), on the clean
[shellfruit-loop.flows.json](../assets/shellfruit-loop.flows.json), and on a ranked flow saved with
`gh leaderboard get vawgJaP8Dni4 --save jelly.flows.json`.

1. **Read the flow:** `gh flows show <flows>`. Check that every plot the player wants to run has the flow, and look at
   `optionalSections`: a starting inventory, schedule, advanced settings or seed listed there will be ignored by the
   server. The example lists a 400-item starting inventory, every 3 cycles, `allowMutationDebt` and seed 99: tell the
   player the board won't see any of them.
2. **Check the scripts:** `gh script check <flows>`. Fix every error. Its `notes` flag debug tools ("forceEffects() on
   line 4 is a debugging tool: fine for testing, but the leaderboard refuses a flow that uses it") and `pause()`.
3. **Check the rules:** `gh leaderboard check <flows>`. It must say `"ok": true`. On the example it says `"ok": false`
   with the error "Plot 1 script, line 4: forceEffects() is a debugging tool and isn't allowed on the leaderboard",
   and `gh leaderboard test` refuses to start ("The leaderboard would reject ... before simulating"). Deleting that one
   line made the check pass. Then read `wouldFailIfReached`: it lists every `pause()` and `fail()` call with its
   line. They pass the rules, but a seed that reaches one fails. Remove a leftover `pause()`, and keep a `fail()`
   only where a healthy run can never reach it; the test in the next step shows whether one fires.
4. **Test like the server:** `gh leaderboard test <flows>`. It runs the server's own code and posts nothing. The
   options that matter:
   - `--seeds N` (default 3; the server runs 5) and `--every LIST` (default 1 only). For a careful check use
     `--seeds 5 --every 1,2,3,4,6,8,12`, the server's full grid at max stats.
   - `--boards ironman` skips Normal, which needs Bazaar prices (a live fetch, or `--prices FILE`).
   - `--tier` tests a lower stat tier; rejection is judged at max only.
   - `--cycles` is the length the player will choose in the submit form (2,000 to 5,000).

   It takes seconds: 6 runs (the default: 3 seeds, every 1, both boards) of the 3-plot Shellfruit loop took 10 s, 10
   runs of the Jellybean flow (5 seeds at every 1 and 12, Ironman only) 14 s, and the full grid with Normal (5 seeds ×
   7 frequencies) 36 s. From-nothing runs take longest, because the builder runs first. On the cleaned example, seed 2
   failed: "script error: too few Duskblooms by cycle 500 at cycle 501. A failed seed gets the flow rejected." That
   `fail()` had to go too.
5. **Read the result** (next section). Every number should say `"wouldPass": true`. Also check that no plot gets
   stuck on a step at the board's stats ("A flow stuck at the leaderboard's stats"): the test does not say so.
6. **Hand over.** Give the player a `--flows-only` file: the server keeps only the plots, scripts and policies, and a
   full file would also overwrite their settings and inventory on the site when they import it. Tell the player what
   you changed and why, what the test showed for each number, and what is left for them on the website:
   - open the Simulator and import the flows file (Flows → Import flows);
   - open the **Leaderboard** results tab, whose "Submit to the leaderboard" card holds the form;
   - type a **Title** (required, at most 60 characters) and optionally a **Description** (Markdown, at most 2,000);
     choose **Cycles** (2,000 to 5,000; say which length you tested);
   - press **Log in with Discord to submit** (what they typed is kept while they log in), then
     **Submit to leaderboard**. The page then links to the flow's own page, where its status goes from pending to live
     or rejected, with the reason.

**After submitting,** the player can, on the flow's own page: edit the title and description (no re-verification);
change the length, or submit a changed flow over it, which re-verifies it and counts as a submission against the
limit of 5 a day; and delete it. Submitting the same flow again from the same account updates that entry instead of
adding one. A rejection is final for an unchanged flow under the same engine version: the same flow gets the same
seeds and the same verdict, so change the flow, not the button.

**A flow someone else already submitted.** The server only matches a submission against the same account's own
entries, so a flow identical to another player's live one is accepted as a new entry and shows beside it with nearly
the same numbers. `gh leaderboard test <flows> --rank` checks for this: `sameAsLiveFlow` names a live flow whose
plots have the same step counts, start layouts, targets and placed items. Tell the player so before they submit; it
adds nothing to the board, and it is theirs to decide. (A neighbour in `rankNow` with almost the same number is the
other sign; `gh leaderboard get <id> --save` and `gh flows show` compare two flows step by step.) A flow can also
disappear from the board between two commands (its author
withdrew it, or it was hidden): `gh leaderboard get` then answers "No flow with id ...", so check a flow is still
there before recommending it.

## Reading the test

`gh leaderboard test` prints one entry per frequency under `results`, each with `fromNothing`, `withStartingItems` and
`normal`, plus `setup` (seeds, length, prices used). The fields that need explaining:

- **`perDay`**: the median seed's value. **`seeds`**: how many of the seeds succeeded; a failed one is listed under
  `problems` with its error, and gets the flow rejected.
- **`spread`**: best seed's sales over the median seed's. Above 2 on `withStartingItems` or `normal`, the server would
  reject the flow as inconsistent. **`wouldPass`** sums this up.
- **`uptimePercent`**: share of target-cell time holding a mutation. A from-nothing uptime of a few percent next to
  100% with the items means the flow sits idle without its items (the Shellfruit loop: 2.7% against 100%).
- **`effortPerDay`**: weighted player actions a day, over every login (the site's effort number); **`effortPerLogin`**:
  the same per login.
- **From nothing:** `startingItems` lists what the builder had to make and `builderDays` how long it took (it grows at
  higher frequencies: 6.4 days at every 1 and 10.6 at every 12 for the Jellybean flow). The notes say when the
  builder can't make the items within the run, or when the flow **stops from nothing** once its starting items run
  out because it uses something it never grows; both mean the flow is listed apart from the from-nothing ranking,
  not rejected.
- **With the starting items:** `needsToStart` (the most owed at once of each item), `upkeepPerDay` (what it keeps
  using up and never grows back), `usedUpOnce` (items consumed once and never returned) and a one-line `summary`.
  `needsToStart` is what an Ironman player should own before starting. It can be more than one build of the layouts
  (`placedItems.needed` of `gh check`), because losses can pile up before the first harvests. A Normal player needs
  to own none of it: the run buys what is missing, and `buildCostOnce` is the price of the first build. When there is
  upkeep, the notes tell two cases apart: "Nothing in the flow makes Soggybud, Noctilume, so from nothing it stalls
  once the starting items are used up" (no step grows the item), and "The flow makes Soggybud but uses more than it
  makes ("upkeepPerDay" is the gap per day), so its stock of it shrinks" (a step grows it, too slowly: give that step
  more time). In the second case the from-nothing number can still be `ranked`, with a stall mark.
- **`listing`** says how the site would show each number: `ranked`, or `listed apart` with the reason. A flow listed
  apart is still accepted; it just has no rank on that view. The with-the-starting-items number is listed apart by
  default when the flow does not keep running from nothing ("stalls without the starting items"), even though it
  earns well with them.
- **`rankNow`** appears with `--rank`: where each number would stand among the live flows at the same tier and
  frequency right now, with the flows just above and below. It reads the public rankings (one request per number and
  frequency) and posts nothing. Quote it as approximate: the server's own seeds move the number a little, and the
  board changes as flows are submitted, withdrawn and re-verified.
- **Normal:** `buildCostOnce` (the price of the starting layouts, once) and `boughtCoinsPerDay`.
- **`notes`** also say when a flow is **slowing** (scored at its last-20% rate) and when layout cells sit empty for lack
  of stock (a stall mark on the rankings).

A from-nothing result far below the others is the usual sign of a flow that uses an input it never makes; the
`withStartingItems.upkeepPerDay` names the input and the amount. The Shellfruit loop is one: 2.4M from nothing against
30.4M with the starting items, with upkeep of 261 Turtlellini, 81 Ashwreath and 74 Chocoberry a day. What to tell the
player depends on the board they care about:
- **Normal:** nothing to fix. The flow buys the input and is ranked normally there.
- **Ironman:** the flow is listed apart from the from-nothing ranking and ranked only with the starting items. To rank
  from nothing it has to grow what it uses, often a chain several levels deep (`gh data show <input>` lists an
  input's requirements). `gh upkeep <flows>` gives the size of the job: each input's producer and its share of plot
  time (`onThreePlots.plotsPerItem`). Usually the small producers fit on one plot whose steps each grow one input and
  leave on a stock threshold: "Worked example: a supply-rotation plot" in [flows.md](flows.md) builds one, and
  "Plans that run for real" in [economics.md](economics.md) says how to split the plots. Then test again. That lowers
  the main output, so show the player both versions and let them choose.

The server's seeds are secret, so its numbers differ from a local test within the spread.

## Reading the rankings

`gh leaderboard list` prints the rankings as the site's /flows page computes them; `gh help leaderboard list` has
every option. Fields that need explaining:

- **`perDay`**: the ranked value at the chosen board, tier and frequency (`--every`, snapped to 1, 2, 3, 4, 6, 8 or
  12). A login schedule in hours turns into cycles with the player's cycle length (1.75 hours at maximum stats;
  longer with lower growth stats, so the same schedule is fewer cycles apart): `gh run <flow> --stats me.json
  --every-hours 12` prints the conversion under `setup.everyHours`, and the same option works in `compare`. The
  length also depends a little on how many base-crop kinds a flow plants, so the same hours can be a different number
  of cycles for two flows; `compare` shows `hoursBetweenLogins` for each.
- **`startingItems`**: for the from-nothing board, what the builder makes first and how long that takes ("made in ~35
  days"). At lower stats it takes longer, and no command gives a from-nothing figure at the player's own stats; say so.
- **`upkeep`**: what the flow uses up per day and never grows.
- **`effortPerDay`**: weighted actions a day, over every login. The site shows it as Relaxed (under 100), Light (under
  200), Moderate (under 400), Busy (under 800) or Intense, and `--sort effort` / `--sort perEffort` use it.
  **`effortPerLogin`**: the average per login.
- **`forgivingPercent`**: how much of the value is kept when the player logs in up to twice as rarely as planned.
  Over 100 means logging in later earns more.
- **`flags`**: "estimated" (this stat tier is not verified yet, so the max-tier result stands in), "stale" (scored by
  an older engine; re-verification is queued and the numbers may change), "slowing", "stall" (layout cells empty for
  lack of stock), "scaled to your stats" ("Ranking with the player's own stats") and "not verified yet".
- **`youOwn`**: only with `--owned` or `--owned-only` and a stats file ("Ranking with the player's own stats").
- **`setApart`**: flows not ranked, with the reason: starting items that can't be made within the run, "Stops from
  nothing once its starting items run out" (with what it needs a day), with `--kit` the flows that stall without a
  large stockpile (`--with-stalling` ranks them), and with `--by collection` the flows that make none of the crop.
- `link` is given for the first three rows; every row has an `id`.

`gh leaderboard get <id>` gives one flow: its three `numbers`, `byEvery` (one board's number at each frequency; pick
the board with `--board` and `--kit`), `startingItems` (with `builderDays`), `flow` (targets, placed items, steps,
whether it is scripted), `status`, `likes` and the flow page `link` for the player. `--save FILE` writes its flows file,
which `run`, `sweep`, `compare` and `leaderboard test` accept, and which the player can import on the site. Starting
from a ranked flow close to what the player wants is often faster than building one.

## Ranking with the player's own stats

**The list with `--stats` chooses candidates; a measurement decides.** `gh leaderboard list --stats FILE` (a
`gh stats import` file) is an estimate, as on the site: the server only ran each flow at four stat tiers. The yield
stats (fortune, Plant Yield, Evergreen, Overbloom, armor, Farming Wisdom) scale the stored counts; the stats that
change the simulation itself (growth speed, Flora, Bioanalysis, Mining Fortune, Mutation Serendipity) come from the
nearest tier, a fixed stat set (`gh docs stats`, `leaderboardTiers`) that can be far from the player's. Its numbers
and its order can be wrong by tens of percent, so never quote them. The sequence:

```
gh stats import <username> --save me.json
gh leaderboard list --kit --stats me.json --owned --every 6
gh leaderboard get vawgJaP8Dni4 --save jelly.flows.json
gh leaderboard get SScol2UvuuHN --save chorus.flows.json
gh compare jelly=jelly.flows.json chorus=chorus.flows.json --stats me.json --stock owned --every 6
```

- **`--owned`** marks each row with `youOwn`: "yes: every starting item (5 kinds)", "yes: it needs no starting items"
  or "no: short of PlantBoy Advance 12 of 45, Thunderling 19 of 22" (the stats file's `items` against the most of each
  item the flow needs at once). `--owned-only` keeps only the rows the player can start today and says under `leftOut`
  how many were left out. Owning the items means the flow can start; whether it keeps running is the from-nothing
  listing and `upkeep`. `youOwn` appears only with `--owned` or `--owned-only`.
- **`yourStats`** says how far the tier is from the player: `tierUsed`, `hoursPerCycleBeforeCropVariety` (the tier's
  and the player's), and `tierDiffersFromPlayer`, one line per simulation stat that differs ("floraShard": "tier 7,
  the player 0"). Each line is a reason the list can be off; a flow that depends on that stat (Mutation Serendipity
  for one that re-mutates in place, Flora for growth) is the one most likely to move.
- **Take several candidates**, not only the top row: the measurement can reorder them. Measure at the player's
  frequency with `--stock owned`, so what they lack shows as `seedsShortOfStock` and `missedPerDay`. For a schedule in
  hours use one `--every N` for every variant (find N with one `gh run <flow> --stats me.json --every-hours 12`, under
  `setup.everyHours`); for set hours of the day, `--online 7-8,19-20`.
- **A Normal-profile player** buys what a flow needs, so owning the starting items does not matter: list with
  `gh leaderboard list --board normal --stats me.json --every N` (no `--kit`, no `--owned`), and measure with
  `--profile normal --prices prices.json` in place of `--stock owned` (save the prices once with `gh prices --save
  prices.json`). Without `--profile normal` the comparison runs on Ironman. `gh run <flow> --profile normal ...`
  gives the start-up cost as `money.buildCostOnce`. One Normal player's list read 22.1M a day for the top flow and
  the measurement 27.1M (2026-11-22).
- **Temporary buffs.** A stats import counts every temporary buff as always on (`temporaryBuffs` in its output says
  how much Farming Fortune that is). For a player who does not keep them up, import with `--no-temporary`: the same
  flow measured 28.1M with them and 27.1M without.

**Measured example** (2026-11-21, tool 8f761c440ce2b05b; a player with Crop Growth 200, no speed attribute, no Flora
shard and no Mutation Serendipity, owning their inventory, online every 6 cycles). The list snapped to tier `high`
(`tierDiffersFromPlayer`: Flora tier 7 against 0, Mutation Serendipity 7 against 0, speed 5 against 0, Crop Growth
160 against 200) and ranked "Ironman Aloe + Jellybean" first at 29.4M (`youOwn`: "no: short of PlantBoy Advance 12 of
45, Thunderling 19 of 22"), "Ironman Chorus + Jellybean" second at 23.2M and "Ironman Jellybean + Shadevine" fifth at
15.4M. `gh compare` of four candidates with the same stats file, `--stock owned --every 6` (20 seeds, 2,000 cycles,
29 s) measured:

| Flow | List with `--stats` | Measured | Note |
|---|---|---|---|
| Ironman Jellybean + Shadevine (`vawgJaP8Dni4`) | 15.4M, 5th | 24.1M, best | uptime 99.7%, 229 effort per login |
| Ironman Chorus + Jellybean (`SScol2UvuuHN`) | 23.2M, 2nd | 21.3M, worse by 11.1% | 96 effort per login |
| Ironman Aloe + Jellybean (`unh3VdbiRx7j`) | 29.4M, 1st | 17.9M, worse by 25.4% | 9.2M to 27.1M; short of stock: 20 seeds |
| Ironman Duskbloom (`rIA1h7GsFkgj`) | 18.0M, 3rd | 17.2M, worse by 28.5% | |

The list had the best flow 36% low and in fifth place. (An earlier test, 2026-11-21 with tool 37a87a17b1f9bb70, a
player between the high and mid tiers at every 1: the list read "Ironman Jellybean + Shadevine" 32.6M and "Gloomgourd"
30.3M, measured 31.0M and 27.6M; the order held but the list read 5% and 10% high.) The Jellybean flow gains from
this player's lack of Mutation Serendipity (see "A flow stuck at the leaderboard's stats" below), which the tier
cannot show. Report the measured numbers, and offer the low-effort runner-up where the effort differs this much.

A `compare` or `run` like this starts the flow with its starting layouts free and the stock you give it. `--rules
ironman` reproduces the from-nothing rules but fixes the stats to a tier, so it cannot be combined with `--stats`
("--stats cannot be combined with --rules: the leaderboard fixes it."); no command gives a from-nothing figure at
the player's own stats. `gh plan <flows> --stats me.json --every N` does give the first half at their stats: how long
the site's builder takes to make the flow's starting items, and what it grows on the way.

## From nothing to a ranked flow

A player who owns no mutations cannot start a flow that places them. The from-nothing board already ranks flows with
the time to make their starting items counted (`gh leaderboard list`, the default view; each row says "No starting
items" or "made in ~N days"), so it is the list to choose from, and `gh plan` turns the choice into steps:

```
gh leaderboard list --every 3
gh leaderboard get SScol2UvuuHN --save chorus-jelly.flows.json
gh plan chorus-jelly.flows.json --every 3 --save builder.flows.json
```

`plan` runs the site's own builder, the script the leaderboard runs before a flow's from-nothing number, from an
empty inventory until it owns the flow's starting items. It prints `startingItems` (the most any of 3 seeds needed),
`owned.afterDays` with the range over the seeds, and per plot the farms it ran in order: "day 0: Commons farm, 15
cycles (...)", "day 1.1: Coalroot + Cindershade, 57 cycles (...)". `layouts` has a Designer link for each farm, and
`--save` writes the builder as a flows file the player can import and follow in the Simulator. For "Ironman Chorus +
Jellybean" at every 3 and maximum stats it took 7.7 to 9.7 days (2026-11-22), the plots making 16.3M coins a day
meanwhile.

Give the plan as a guide. The builder chooses each farm from the stock, so the order and the days move with the seed
and with luck; the order of tiers (commons, then the uncommons made from them, then the rares) is the part that
holds. It counts Dead Plants and Fermento as at hand, as the leaderboard's Ironman rules do. Until the items are
owned the player needs something to run today: a flow the list shows with "No starting items".

**Owning the starting items is not the same as keeping the flow fed.** A flow the list sets apart as "Stops from
nothing" uses items it never grows, so its starting items only start it. `plan` prints `afterThat` for such a flow:
what it keeps using a day (`flowKeepsUsingPerDay`), how many days the starting items cover (`startingItemsLastDays`)
and a warning. Measured 2026-11-22 for "Stoplight Petal + Thunderling and Gloomgourds" with one real player's
stats at a login a day (`gh plan stoplight.flows.json --every-hours 24 --stats me.json`): 55 to 69 days to own 40
Noctilume, 30 Snoozling and 25 Soggybud, and then the flow uses 2.4 Noctilume, 2.1 Soggybud and 1.5 Snoozling a day
that it does not grow; run from exactly those items it ran short from about cycle 260 and fell to 49% uptime. Do not
tell such a player to "switch to the flow when the items are ready". Either give them a supply for those inputs
(`gh upkeep <flows>` for the size of it, the supply-rotation example in [flows.md](flows.md) for the shape), or
point them to a flow the from-nothing board ranks. And measure what the flow earns at their stats and frequency
(`gh run <flows> --stats me.json --every N --stock plenty`): the board's figure is at maximum stats.

`plan` takes `--every-hours H` as well as `--every N`; its `setup.everyHours` says which whole number of cycles the
hours became at the plan's stats.

A `run` or `compare` of the target flow with an empty stock is not a from-nothing figure: on Ironman the simulator
builds the starting layouts for free, and the run's notes say so ("The starting layouts hold 32 Duskbloom, ... that
the starting stock does not cover").

## A flow stuck at the leaderboard's stats

The server runs every flow at the tier's stats, and the max tier, the one a flow is judged on, has Mutation
Serendipity 10 (high 7, mid 3, low 0). Serendipity lets a harvested mutation re-mutate in place. An exit that counts
exactly as many spawns or harvests as the step has targets can then stay one short for good: the plot stops going
round its steps and earns what the step it is stuck on earns. Other losses (one plant destroyed) do the same.

The ranked "Ironman Jellybean + Shadevine" (`vawgJaP8Dni4`) is one: its step 1 leaves on "16 x magic_jellybean
spawned" and step 2 on "16 x magic_jellybean harvested", with no other exit. Measured 2026-11-21 (tool
8f761c440ce2b05b):
- `gh run jelly.flows.json --rules ironman-kit --every 6` notes "Plot 2 seems to have stopped going round its steps
  (it has been on step "Jellybean + Shadevine" for 554 cycles, where its earlier visits lasted 120 at most) ...".
- `gh sweep jelly.flows.json --stock plenty --cycles 6000 --seeds 10 --every 1,6` gives 45.4M / 23.3M a day at every
  1 / 6 with 1 round trip and all 10 seeds stuck; adding `--stat mutationSerendipity=0` gives 51.7M / 34.7M with 46 /
  44 round trips. At tier `high` (Serendipity 7) every 6 it was 26.5M stuck, and 30.8M with Serendipity 0.
- Adding a cycles exit of 200 to each step (to the next step) unstuck it: the same sweep at max stats gave 48.9M /
  31.8M with 35 round trips, and `gh leaderboard test` (Ironman, 5 seeds) rose from 44.9M / 26.0M from nothing at
  every 1 / 6 to 47.6M / 30.5M.

**Preparing a submission:** `gh leaderboard test` looks for this in one run per frequency and, when it finds it,
adds `stuck` to that frequency's row ("plot 2 has been on step "Jellybean + Shadevine" for 2104 cycles, where its
earlier visits lasted 120 at most (seed 1, with the starting items)") and a `stuckNote` that explains it. The flow
is still accepted; its number is that of the stuck flow. The note is a sign to check, not proof: a step that only
waits longer than before for a stock threshold reads the same, so look at the step's exits
(`gh flows show <flows> --step 2:2`) and ask whether they can still hold. `gh sweep <flows> --stock plenty` counts
`seedsStuckOnAStep` over many seeds. Give every step whose exit counts spawns or harvests a cycles exit beside it as
a safety net, a little longer than a normal visit, and test again.

**Recommending a ranked flow to a player:** the board's number is at the tier's stats, Serendipity included. A player
with less Serendipity may get more from such a flow than the board says (the example above), one with a step that
sticks only at their stats less; measure with their stats ("Ranking with the player's own stats"), and if the flow
sticks at max, offer the safety-net version and say it differs from the ranked file.

## Engine versions

The server verifies with one version of the engine; when that changes, every live flow is re-verified, and until its
new numbers land the rankings mark it "stale". `gh doctor` reports `leaderboardEngine` with the tool's `bundled`
version, the `server`'s and whether they are the `same`; `gh leaderboard list` adds an `engineNote` when they differ.
With the same version, a local test differs from the server only by its seeds. With a different one, the local test may
not match the server at all (a mechanic may have changed either way), so run `gh update` first, and if the versions
still differ, tell the player the test is only a guide.
