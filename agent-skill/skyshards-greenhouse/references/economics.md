# Economics: upkeep, profit share, profit per day

This file covers what a high-tier mutation really earns once the plots that grow its inputs are counted: the
profit-share formula, measuring upkeep with `gh upkeep` (and by hand where it does not reach), what the tool's item
counts include, a worked All-in Aloe example measured on 2026-11-21, the October 2026 results, what lowers the
overhead, how Bazaar prices enter a Normal-profile figure, and how to turn the plot shares into a 3-plot plan that runs
for real, with a measured Blastberry plan.

Contents: The profit-share formula · Measuring upkeep with the tool · What itemsUsed and itemsMade count ·
Worked example: All-in Aloe (2026-11-21) · Results (October 2026) · What lowers the overhead · Bazaar prices on the
Normal profile · Plans that run for real

## The profit-share formula

A high-tier mutation needs inputs that other plots have to grow. The **profit share** says what fraction of plot time
really goes to the main mutation once that upkeep is counted. It is a time-share model of dedicated plots, not hybrids.

For a main mutation M:
- **c_j:** items of input j that M's plot uses up per day.
- **p_j:** items of j that j's own dedicated plot makes per day.
- **r_j:** plot-days of j needed per plot-day of M. Directly, r_j = c_j / p_j. For nested inputs, stack through the
  chain: r_k gets Σ_j r_j × (k used per day by j's plot) / p_k.
- **s:** the scale, 1 + Σ r_j.
- **Uptimes:** the main plot's uptime is 1/s, the profit share. Each input plot's is r_j / s.
- **Collapsing a sub-chain:** a finished sub-chain behaves like one plot making p̃ = p ÷ s_sub. So
  s_parent = 1 + (c / p) × s_sub.
- **Outputs:** items per chain plot-day = made_M / s. NPC coins per chain plot-day = Σ r_p × coins_p ÷ s, where the sum
  runs over every plot of the chain with r_M = 1.
- **Example:** an Aloe plot needs about 2.4 PlantBoys a day and a PlantBoy plot makes 9.9 a day. Aloe uptime =
  9.9 / (9.9 + 2.4) = 80.5%. (The worked example below measures the whole chain with the tool.)

The tool reports counts for all the plots of a run together. Measure the consumer and each producer on the same number
of plots (all on 3, `--plots 3`) and the plot count cancels in every ratio; divide coins by 3 for one plot. `gh upkeep`
(next section) works out all of this; its output names r_j `plotDaysPerMainPlotDay` and s `scale`.

**State these assumptions with any answer:**
- all plots at the same online frequency
- long-run averages (a starting stock is still needed)
- NPC profit only, unless asked for Bazaar
- dedicated plots, not hybrids

## Measuring upkeep with the tool

`gh upkeep` does the whole procedure: it runs the main plots with every input stocked, then each input's producer at
the same schedule, stats, profile and policies, level by level down the chain, and combines them with the formula
above. `gh help upkeep` states the method and the assumptions to give with an answer. The forms:

```
gh upkeep --mutation blastberry --every 3
gh upkeep bb.flows.json --every 3
gh upkeep --mutation blastberry --every-hours 5 --stats stats.json
gh upkeep --mutation startlevine --producer blastberry=bb.flows.json --every 3
```

- **`--mutation ID`** takes the catalog's producer of that mutation as the main plots (`gh data layouts` lists every
  producer; `gh data layouts --save blastberry=bb.flows.json` writes one as a one-plot flows file).
- **A file or layout of the player's** (a layout code or link, a layout JSON, or a flows file) is the main plots
  instead. A single layout runs on 3 plots; a flows file runs on its own plots, so a one-plot file runs on 1 unless
  you add `--plots 3`. The ratios come out the same either way, but `mainMadePerChainPlotDay` and
  `coinsPerChainPlotDay` are for the plots of the run (`plotsPerRun`), so 1 plot gives a third (4.78 against 14.45
  for the Blastberry batch file at every 3). `--main ITEM` names the item to measure when the flow makes several
  (default: the one it made most of).
- **The player's schedule and stats** go in as in any run (`--every`, `--every-hours`, `--online`, `--stats`,
  `--profile normal`); `setup` repeats them. `--stock` is ignored: the main plots always run stocked.
- **`--producer ITEM=LAYOUT|FILE`** grows an input with the player's own layout or one-plot flows file instead of the
  catalog's; the `chain` row then says `"producer": "yours: ..."`.
- **`--seeds N`** (default 3, the scenario's seed and the ones after it) and **`--cycles N`** (default 2,000). The
  Aloe chain, 16 scenarios × 5 seeds, took 27 s.

**Reading the result** (`gh upkeep --mutation blastberry --every 3`, 2026-11-21, tool 8f761c440ce2b05b, Ironman,
maximum stats, 3 seeds, 2,000 cycles):
- **`main`**: what the main plots make and earn stocked (32.25 Blastberries a day on 3 plots) and their uptime.
- **`chain`**: one row per input, deepest last. `producerMakesPerDay` is p, `usedPerDay` what the whole chain uses of
  it, `plotDaysPerMainPlotDay` is r_j, `sharePercent` its share of all plot time, `uses` what its producer itself
  needs (the next level down), and `producerUptimePercent` whether the producer ran well. Chocoberry: p 62.59, r 0.995,
  44.58%; Ashwreath 0.173; Choconut 0.0474; Gloomgourd 0.016.
- **`scale`** (s, 2.232) and **`mainSharePercent`** (1/s, 44.8%).
- **`mainMadePerChainPlotDay`** (14.45) and **`coinsPerChainPlotDay`** (13.7M): the main item and the NPC coins per
  day once the plots of the run are split across the chain.
- **`onThreePlots`**: the same split for a 3-plot greenhouse. `plotsPerItem` (Blastberry 1.34, Chocoberry 1.34,
  Ashwreath 0.23, Choconut 0.06, Gloomgourd 0.02), `mainPlotsThatCanBeDedicated` (floor(3 × share − 0.15), here 1) and
  `mainItemPerDay` (14.45). These are fractional plots: "Plans that run for real" says how to turn them into a plan.
- **`leftOut`**: inputs under 0.1% of plot time each, left out of s (with their total share); **`notGrown`**: Dead
  Plants and Fermento used, which no layout grows; **`noProducer`**: an input with no catalog layout and no
  `--producer`, left out of s, so the share is too high until you give one.

**When to measure by hand.** The command assumes dedicated plots, one producer per item. Measure by hand to check a
figure it prints, for a hybrid (a plot that makes its main item and an input), or when a producer is itself a
multi-step flow on several plots:
1. Run each producer alone, with its inputs stocked: `gh run <layout> --plots 3 --stock plenty --every <N>`, and read
   c and p from `perDay.itemsUsed` and `perDay.itemsMade` (next section says what they count).
2. Run long enough. The per-day figures are averages from cycle 0, warm-up included. The default 2,000 cycles (about
   146 days at maximum stats) is enough for the Aloe chain: one seed gave 1.371 / 1.501 / 1.481 PlantBoys used a day
   at 500 / 2,000 / 6,000 cycles. For a deep chain add `--cycles 6000` and check that the figure no longer moves.
3. Use several seeds: `gh sweep <layout> --plots 3 --stock plenty --every N --by used --item plantboy_advance` gives
   the median over seeds of one count (`--by made` for what a producer makes). Five seeds were enough: the spread of
   the Aloe chain's counts was about ±3%.
4. Apply the formula at the same frequency for every plot. Net out items a plot makes and uses itself (the Shellfruit
   loop's own Blastberries), and leave out `all_in_aloe_fragment` (the conversion of fragments, not upkeep). Only base
   crops and Fire are free. A plot gives roughly 1 to 13 Dead Plants a day as its own inputs decay and are cleared
   (Magic Jellybean 1.2, Chorus Fruit 7.6, Gloomgourd 9, Duskbloom 13 on the catalog layouts), which is a real limit:
   a chain whose `notGrown` Dead Plant need is far above that is not self-supplied without another source, and `gh
   upkeep` notes the need scaled to 3 plots. Dead Plants come from the player's own decayed plants, so they cost what
   it takes to have plants decay; Fermento is a rare drop worth 250k NPC, and re-placing it on Ironman is charged at
   that value. (Under the leaderboard's Ironman rules both are unlimited.)

**Choosing producers:** when several layouts make the same item, run `gh upkeep` once with each as `--producer` and
keep the one with the higher `mainMadePerChainPlotDay` across the player's frequencies. Keep the existing one unless
the new one wins by about 1%; `gh compare` says whether a coin difference is real or a tie.

## What itemsUsed and itemsMade count

Both come from the run's ledger of the shared inventory.

**itemsUsed** counts every paid placement that went through, after the starting layouts:
- mutation items, Fermento and Dead Plants placed by a layout: re-placing after decay or destruction (explosions,
  roots, Chorus overflow), a later step's layout, a swap by `placedUpkeep: replaceBeforeDecay`, script placements, and
  Zombud's Dead Plant ring fill;
- on the Normal profile, units bought for a placement too: they are bought into the stock and then used, so `bought`
  and itemsUsed show the same units (a PlantBoy plot: 10.41 Thunderlings a day in both);
- the fragments turned into All-in Aloe, under `all_in_aloe_fragment`.

Not counted: the starting layouts of each plot (free; a 5-cycle run of the PlantBoy layout shows an empty itemsUsed on
both profiles, and the Normal profile reports their price once as `money.buildCostOnce`), base-crop replanting, Fire,
a placement that failed for lack of stock (it shows under `shortOf` instead), and an item picked back up before the
next tick: the pick-up refunds it. A script that placed a Magic Jellybean and broke it in the same online cycle used 0;
the same script breaking it one session later used 13.71 a day.

**itemsMade** counts everything that entered the inventory: every harvest's drops (the mutation item, the crop bundle,
rare crops such as Ethereal Vine and Harvest Bounty drops), cleared Dead Plants, All-in Aloe made from fragments, and
the mobs of a decaying Zombud. The mutation's own count is the one to use as p.

## Worked example: All-in Aloe (2026-11-21)

Tool version 37a87a17b1f9bb70. Layouts: the "Max layout per mutation" rows of the catalog in
[designs.md](designs.md) (All-in Aloe 15 spots, PlantBoy Advance, Thunderling, Snoozling, Soggybud, Noctilume and the
commons they use), each on 3 plots, Ironman, maximum stats, `--stock plenty`, 2,000 cycles, seeds 1 to 5. The direct
step, for one frequency:

```
gh run MzTUMTSrMUyt0UvSS0wEIiDW03ME0o5AFpgGSYD5EAkw3xEshKlQD6ZQTw-mUE8PzAcpBwA --plots 3 --stock plenty --every 4 --seed 1
gh run MzTWMUyqMTSr0UvU00tKStKDAEc9EAvCA7McYfJJcHmYaiR5uB6weBKCDQEA --plots 3 --stock plenty --every 4 --seed 1
```

The first prints `perDay.itemsUsed.plantboy_advance` (c), the second `perDay.itemsMade.plantboy_advance` (p) and
`itemsUsed` of Thunderling and Snoozling, the next level down. Medians over seeds 1 to 5, per day for 3 plots:

| Online every | Aloe made | PlantBoys used (c) | PlantBoys made (p) | Direct share p/(p+c) | Whole chain 1/s | Aloe per chain plot-day |
|---|---|---|---|---|---|---|
| 1 | 63.0 | 1.47 | 11.32 | 88.5% | 81.4% | 51.3 |
| 4 | 61.1 | 1.87 | 10.30 | 84.6% | 74.5% | 45.5 |
| 8 | 54.8 | 2.09 | 9.19 | 81.5% | 68.9% | 37.7 |
| 14 | 49.4 | 2.88 | 8.51 | 74.7% | 51.8% | 25.6 |

- **The whole chain** stacks every level: PlantBoys need Thunderlings (10.41 a day at every 1) and Snoozlings (1.48);
  Thunderlings need Soggybud and Noctilume; Snoozlings need five commons; and so on. At every 1 the plot-days per Aloe
  plot-day were PlantBoy 0.130, Thunderling 0.047, Snoozling 0.027, Soggybud 0.012, all others under 0.004 each
  (s = 1.228). The commons at the bottom (Shadevine, Choconut, Veilshroom) were left out: they change s by under 0.1%.
- **Coins:** NPC coins per chain plot-day for 3 plots were 37.4M / 35.0M / 30.5M / 23.5M at every 1 / 4 / 8 / 14,
  against 38.3M / 37.2M / 33.2M / 30.0M for the Aloe plots alone: the producers earn crops too, so coins lose less than
  uptime does.
- **With `gh upkeep`** (2026-11-21, tool 8f761c440ce2b05b) the whole chain is one command per frequency:

  ```
  gh upkeep --mutation all_in_aloe --every 1 --seed 1 --seeds 5
  ```

  It printed `main.madePerDay` 63.02, PlantBoy `usedPerDay` 1.474 and `producerMakesPerDay` 11.32, `chain` r_j of
  PlantBoy 0.13, Thunderling 0.0468, Snoozling 0.0265, Soggybud 0.0122, `scale` 1.228, `mainSharePercent` 81.4,
  `mainMadePerChainPlotDay` 51.32 and `coinsPerChainPlotDay` 37.4M: the table's figures. With `--every 4 / 8 / 14`
  it gave `mainSharePercent` 74.5 / 68.8 / 51.7 and `mainMadePerChainPlotDay` 45.52 / 37.72 / 25.53 (0.1 point
  from the table's 68.9 and 51.8 of the hand method, which stacked the medians differently), and
  `coinsPerChainPlotDay` 35.0M / 30.5M / 23.5M. `onThreePlots` at every 1: 2.44 plots of
  Aloe, 0.32 PlantBoy, 0.11 Thunderling, the rest under 0.1 each; `mainPlotsThatCanBeDedicated` 2.
- **Against the old figures:** the October table below gave All-in Aloe 81 / 74 / 68 / 51%; the re-measured whole
  chain gives 81.4 / 74.5 / 68.9 / 51.8%, the same within noise. The old one-step example (2.4 used against 9.9 made,
  80.5%) does not match the direct step now (1.47 against 11.32, 88.5% at every 1); 80.5% is close to the whole chain's
  share instead.

## Results (October 2026, production engine of 2026-10-24)

These tables belong to that build and predate later changes: Lonelily's spawn weight fell from 6 to 0.6 on 2026-10-29
(so its row is now far too high), then came the crop NPC price cuts of 2026-10-29 and 2026-11-03, Mutation Serendipity
(2026-11-18), no Blastberry chains and fixed water loss (2026-11-20). The absolute coin figures are no longer current,
and the Blastberry, Shellfruit, Startlevine and Devourer rows depend on mechanics that changed; the method and the
ranking pattern still hold, and the All-in Aloe row re-measured the same on 2026-11-21. Re-measure before quoting a
number as current.

Main uptime at intervals 1 / 4 / 8 / 14, after redesigns:

| Group | Uptime |
|---|---|
| Commons, Lonelily, Godseed (base crops only) | 100% |
| Uncommons | 82–98% |
| Soggybud | 98→97% |
| Magic Jellybean | 97→96% |
| Duskbloom / Thornshade | about 96–98% |
| Zombud | about 87% |
| Snoozling | about 88% |
| Chorus | 84 / 82 / 79 / 66% |
| All-in Aloe (15 spots) | 81 / 74 / 68 / 51% |
| Cheesebite | about 76% |
| Thunderling | 75 / 68 / 58 / 38% |
| Stoplight | 72 / 63 / 59 / 47% |
| Noctilume | 65 / 70 / 75 / 86% (rises because output falls) |
| Puffercloud | 65 / 59 / 58 / 53% |
| Phantomleaf | 60 / 54 / 47 / 44% |
| Chloronite | 59 / 58 / 57 / 54% |
| PlantBoy | 58 / 54 / 49 / 35% |
| Blastberry (batch) | 46 / 45 / 42 / 42% |
| Glasscorn | about 40% (best at N = 1 to 3; output collapses at N = 4 and 8 and is good again at 5 and 6: the table is in [mechanics.md](mechanics.md), "Special mutations") |
| Timestalk | 32 / 27 / 23 / 15% |
| Startlevine | 32 / 30 / 26 / 25% |
| Shellfruit (3-step loop) | 25 / 25 / 22 / 20% (but 76% more Shellfruit per chain plot-day than without replanting) |
| Devourer | 17 / 12 / 8 / 7% with the root script |

NPC profit per chain plot-day at every 1, highest first (the unit was not recorded with the table; the 2026-11-21
re-measure gives the whole All-in Aloe chain 37.4M and the catalog's Gloomgourd layout 40.6M, both for 3 plots at
every 1, so the gap between them has narrowed since):

| Mutation | M coins |
|---|---|
| Lonelily | 39.0 |
| Gloomgourd | 36.4 |
| Veilshroom | 34.6 |
| Dustgrain | 34.2 |
| Scourroot | 34.1 |
| Shadevine | 33.0 |
| Choconut | 32.7 |
| All-in Aloe | 25.8 |
| Glasscorn | 25.4 |
| Chorus | 23.5 |
| Devourer | 23.4 |

**Why commons lead on NPC:** their dense 72-spot layouts make a lot of crop drops. Higher tiers earn their value by
selling the mutation item on the Bazaar, which NPC numbers leave out. Offer Bazaar pricing when the player wants true
profit.

## What lowers the overhead

- **Worked:**
  - Batch-harvesting Blastberries: +42% Blastberries per chain plot-day at every 1 (measured before the no-chain rule).
  - Replanting harvested Blastberries in the Shellfruit loop: +44–76% Shellfruit (measured before the no-chain rule).
  - Choosing which inputs share the 4-way middle cells: PlantBoy +9%.
  - The Devourer root script: −21–31% inputs (before the 2026-11-20 change to Devourer root rolls).
  - **Filling free cells with commons the chain needs:**
    - Rules: a filler cell must be outside every spawn ring, because a filler in a ring changes what the ring
      requires, and not next to an Effect Spread plant, because the plant would relay the filler's negative effects.
    - Gains: +5% for Chocoberry, Do-not-eat-shroom and Creambloom (all three reached 100% uptime), a few % for others.
    - Ceiling: commons are at most about 9% of any chain's plot time.
    - Never fill free cells on Chorus plots: Chorus teleports only to empty cells, and with fewer of them the extra
      Chorus overflow and destroy random occupied cells, inputs included.
- **Didn't help:** removing spots never won (except Aloe 16→15). Cost-weighted re-solves of most mutations gained under
  1%.
- **Inherent:**
  - Devourer roots
  - Startlevine's Blastberries
  - Glasscorn's harvest window
  - Chorus overflow
  - Chocoberry supply, a big share of Shellfruit, Startlevine, Phantomleaf and Glasscorn
  - Stoplight Petal supply, about 40% of Timestalk

## Bazaar prices on the Normal profile

On the Normal profile a run buys every input it is short of and sells its surplus mutation items, all at the Bazaar
prices of the moment (`gh help prices` says which side of the book each uses). So a producer's figure moves with
the price of what it sells and of what it buys. On 2026-11-21 the PlantBoy layout on 3 plots made 43.1M a day on Normal:
7.7M of it from selling 11.35 PlantBoys a day at about 678k each, and it paid 3.0M a day for Thunderlings and
Snoozlings (`money.revenuePerDay.mutationItems`, `money.boughtPerDay`). A 10% move in the PlantBoy price alone moves
the figure by about 0.8M a day. Ironman figures never use these prices.

`money.buildCostOnce` is what buying the starting layouts costs, once. It is not the whole answer to "how much do I
need to start": a flow with steps buys for its later steps before anything sells. `money.cash.neededToStart` in `gh
run` is that answer, the deepest the balance falls (8.0M to build and 41.3M needed for one ranked flow).
`money.boughtPerDay` is what the inputs cost each day, already taken off `coinsPerDay`. `gh rank --profile normal
--prices prices.json --every N,N+1` puts every mutation's catalog layout through the same run and orders them, with
both figures per row ([tool.md](tool.md), "Reading rank"). The tool prices a sale at the sell-offer side by default
and flags a wide gap to the buy orders (`coinsPerDayIfInstantSell`); `--price ITEM=x0.85` tests a lower price. Two
things it cannot know: how many items a day the Bazaar takes at the quoted price (a layout selling ten Stoplight
Petals a day at 5.4M each leans on that one price), and tomorrow's prices. Say both with a Normal recommendation.

**Buy an input or grow it, on Normal.** The profit share above is the Ironman question. On Normal the question is
whether a plot earns more on the main item or on the input's own layout, and a comparison answers it: write one file
with every plot on the main layout and one with a plot swapped to the input's layout (`gh flows make --layout <A>
--layout <A> --layout <B> --out mixed.flows.json`), and run `gh compare buy=all.flows.json grow=mixed.flows.json
--profile normal --prices prices.json --every N,N+1`. Measured on the prices of 2026-11-22 at every 2: three All-in
Aloe plots that buy their PlantBoys made 38.4M a day, two Aloe plots and one PlantBoy plot 39.2M, "better" by 2.6%
for 40% more effort per login. It was close because a PlantBoy plot earns about as much as an Aloe plot there, not
because PlantBoys are dear (1.3M a day for three Aloe plots). Use `compare`, not two single runs: one seed pointed
the other way.

To make a comparison repeatable, save one snapshot and value every run with it:

```
gh prices --save prices.json
gh run MzTWMUyqMTSr0UvU00tKStKDAEc9EAvCA7McYfJJcHmYaiR5uB6weBKCDQEA --plots 3 --profile normal --prices prices.json
```

`money.prices` in the result names the snapshot and its time. Tell the player the date of the prices with any Normal
figure, and use the same file for every variant of a comparison (`sweep`, `compare` and `leaderboard test` accept
`--prices` too).

## Plans that run for real

The formula assumes plots that never stop. A real rotation from nothing regrows a layout from scratch at every swap,
which cost All-in Aloe 18.5% of plot time to input regrowth in one test (October 2026). To get close to the profit
share:
- **Rounds:** run long rounds, sized in days of main output, instead of swapping often. Commons-fed uncommons do well
  with 1–14 day rounds; deep chains need 14–30.
- **Dedicated plots:** keep some plots on the main step permanently while the others make inputs. With k plots on main,
  k ≤ floor(3 × uptime − 0.15).
- **Patience:** deep chains (Glasscorn, Timestalk, Devourer, Startlevine) take 100–240 days to reach steady state from
  nothing. Say so when a player asks why their numbers lag.

**From fractional plots to a 3-plot plan.** `onThreePlots.plotsPerItem` of `gh upkeep` is the ideal split; a real
greenhouse has whole plots. Build the plan this way:
1. **Main plots:** put `mainPlotsThatCanBeDedicated` plots on the main item permanently.
2. **Whole producer plots:** give a whole plot to a producer whose share is near a whole plot (about 0.8 or more).
3. **One rotating supply plot** for everything left: the main item's remainder and the small producers. Each step
   grows one item and leaves when the stock of it reaches a threshold (an `inventoryAtLeast` exit checked on arrival,
   so a stocked item is skipped), with a cycles exit beside it as a safety net. Thresholds steer the plot's time to
   whatever runs short, which fixed step lengths cannot; "Worked example: a supply-rotation plot" in
   [flows.md](flows.md) builds one step by step.
4. **Check the whole plan from an empty inventory:** `gh sweep <plan> --every N --stock none --by made --item <main>`
   (or `gh run ... --stock none` and read `shortOf`). The run starts with the starting layouts free and nothing else,
   so it shows whether the plan feeds itself. A small `missedPerDay` is fine; raise the threshold of an item missed
   more than a few a day, and compare thresholds with `gh compare a=<plan> b=<plan2> --every N --stock none`.

**Measured example: Blastberry on Ironman, every 3 cycles** (2026-11-21, tool 8f761c440ce2b05b, maximum stats,
2,000 cycles, 5 seeds). `gh upkeep --mutation blastberry --every 3` gives 1.34 plots each of Blastberry and
Chocoberry, 0.23 Ashwreath, 0.06 Choconut and 0.02 Gloomgourd, one dedicated plot, and 14.45 Blastberries a day as the
fractional ideal. The plan: plot 1 runs the catalog's Blastberry batch flow (`gh data layouts --save
blastberry=bb.flows.json`), plot 2 the catalog's Chocoberry layout with `"exits": []`, and plot 3 rotates:

| Plot 3 step | Leaves when (checked on arrival) | Safety exit |
|---|---|---|
| Ashwreath (catalog layout) | inventory ashwreath ≥ 300 | 60 cycles |
| Choconut | inventory choconut ≥ 300 | 40 cycles |
| Gloomgourd | inventory gloomgourd ≥ 100 | 30 cycles |
| Chocoberry | inventory chocoberry ≥ 60 | 80 cycles |
| Grow 16 Blastberries, then Harvest them together | the batch flow's own exits | 60 cycles |

```
gh sweep bb-3plot.flows.json --every 3 --stock none --by made --item blastberry --seeds 5
```

It made 13.82 Blastberries a day (range 13.73 to 14.00), uptime 99.2%, missing 0.28 Chocoberry and 0.11 Gloomgourd
placements a day, 83.9 effort per login; at `--cycles 6000` 14.04. Plot 3 spent 33% of its time on Chocoberry, 30% on
Blastberries, 24% on Ashwreath and 13% on Choconut and Gloomgourd. Thresholds of 200 / 200 / 80 / 40 made 13.27
(missing 3.7 Chocoberry a day), 150 / 150 / 60 / 30 made 12.72, and 400 / 400 / 150 / 100 was a tie with 300.

- **Ideal against real:** 13.82 is 4.4% under the ideal 14.45 (2.8% at 6,000 cycles). The gap is the start from
  nothing, which the per-day average includes, regrowth at every swap on plot 3 (a step change breaks what the next
  step does not keep), and the small shortfalls. `gh events bb-3plot.flows.json --every 3 --stock none --from 0
  --cycles 2000 --kind destroyed --item ashwreath --count` counted 4,284 Ashwreath "destroyed by step change": 3,264
  on plot 1, which the batch flow does by design and the ideal already contains, and 1,020 on plot 3, the cost of
  rotating.
- **The same plan with a fixed-length plot 3** (Choconut 30 cycles, Gloomgourd 15, Ashwreath 45, no Blastberry
  step), the one a player test built, made 10.64 a day: Blastberries had only plot 1, and half of plot 3 went to
  Ashwreath, which needs a quarter of a plot. Give the main item's remainder a step on
  the supply plot, and let thresholds, not cycle counts, size the steps.

Two ready plans of this shape ship with the skill: [thunderling-self-supply.flows.json](../assets/thunderling-self-supply.flows.json)
and [chorus-self-supply.flows.json](../assets/chorus-self-supply.flows.json), both measured in [flows.md](flows.md).
The Chorus one shows why step 3 says "everything left": dropping the Magic Jellybean steps, 0.21% of plot time by
`gh upkeep`, cost 20% of the Chorus Fruit, because a spawner that loses a Jellybean it cannot replace stays dead.

To check a real rotation, write it as a flow ([flows.md](flows.md)) and run it from the player's own stock
(`--stock owned` with their stats file) or from an empty one (`--stock none`); `gh leaderboard test` shows what it
does from nothing under the board's rules ([leaderboard.md](leaderboard.md)).
