# Design catalog

This file is a catalog of known plot designs, each with a Designer link and how well it did, grouped by mutation
family, with current re-measurements and the daily input upkeep for a sample, plus lessons for leaderboard flows that
start from nothing. All designs are for a full 10 × 10 plot; for fewer unlocked cells, solve on the player's own cells
("Solve options" in [designing.md](designing.md)).

Contents: How the numbers were taken · Max layout per mutation · Chorus Fruit · All-in Aloe · Jellybean, Shadevine and
Duskbloom · Snoozling family · Blastberry and Shellfruit · Starting from nothing (leaderboard)

## How the numbers were taken

**Old numbers** (every figure with a date before 2026-11-21) were measured on the website's Simulator, with inputs
stocked, the Ironman profile (NPC coins, mutation items worth 0) and maximum stats unless noted; cycles, seeds and
login frequency are given where they were recorded. They belong to the build of their date. Several things changed
after most of them: Lonelily's spawn weight was cut from 6 to 0.6 and crop NPC prices were cut (2026-10-29 and
2026-11-03), Mutation Serendipity was added (2026-11-18), and Blastberry chains ended and water loss became fixed
(2026-11-20). Normal-profile figures also depend on the Bazaar prices of their day.

**New numbers** (dated 2026-11-21, tool versions 37a87a17b1f9bb70 and c966fd62c30fb68f, the same engine) were measured
with the tool: the layout on 3 plots, `--stock plenty` (a million of every placed item, so nothing runs short),
Ironman, maximum stats, the default 20 seeds × 2,000 cycles from seed 12345. Coins and items made are medians per day
for all 3 plots; upkeep is `perDay.itemsUsed` of one `run` (seed 12345, online every cycle), also for all 3 plots.

Re-measure before quoting any number as current:

```
gh sweep <code or link> --plots 3 --stock plenty
gh sweep <code or link> --plots 3 --stock plenty --by made --item <mutation>
gh run <code or link> --plots 3 --stock plenty
```

The first gives coins a day at every login frequency, the second how many of the mutation the plots make a day, the
third the upkeep under `perDay.itemsUsed`. The upkeep is what the design uses up: on Ironman it has to be grown on
other plots, on Normal bought. These coins are those of plots that are handed their inputs: for what a mutation earns
once the plots that grow its inputs are counted, run `gh upkeep --mutation <id>`
([economics.md](economics.md) has the method). A design measured with `--stock plenty` and run with a
small stock stops when the stock runs out: the main Chorus Fruit design on 3 plots with `--stock 500` ran out of
Chloronite at cycle 293 and made 7.05M a day at 16.6% uptime, against 44.1M at 99.9% with plenty (2026-11-21).

Every code below was checked on 2026-11-21: all 49 decode with `gh layout show` and pass `gh layout check` with every
target able to spawn and nothing spawning outside the targets. Two flow steps are meant to read otherwise: the
Blastberry batch harvest step and Shellfruit loop step 2 report "0 of 16", because their spawners are removed on
purpose and the Blastberries there are grown ones carried over from the step before. Six layouts have no targets at
all (Shellfruit loop step 3, the two converters, the Bonus Drops design and the two Cocoa designs). One code, the
8-spawner Chorus Fruit week design, re-encodes to a different code with the same plants (`gh layout show` prints its current code).
Open a link to look at the layout; pass the link or its `layout=` code to any command.

## Max layout per mutation

One plot each, meant for the same layout on all 3 plots (2026-10-26):
- Commons and Soggybud were solved with the Shadevine effect split, the rest as a plain maximize.
- Four were then re-solved for input cost: PlantBoy, Noctilume, All-in Aloe (15) and Zombud.
- Three rows are steps of a flow (the Blastberry batch harvest and the two Shellfruit loop steps, see "Blastberry and
  Shellfruit").
- Chorus Fruit and Godseed are hand designs.
- Jerryflower has no spawner layout, because it never spawns by an ordinary roll.
- A layout with only commons as inputs suits any profile; the ones with mutation inputs need those inputs supplied
  (supply plots on Ironman, the Bazaar on Normal).

The last three columns are the new measurements (2026-11-21, see "How the numbers were taken"): median coins a day
and items of the mutation made a day for 3 plots at online every 1 / 4 / 12 cycles, and the upkeep for 3 plots at
online every cycle. `gh data layouts` prints the same producer layouts from the tool (Blastberry and Shellfruit as
their flows), and `gh data show <mutation>` ends with its row's code.

| Layout | Spots | Effect weights | Designer | Coins/day, 3 plots, every 1 / 4 / 12 | Made/day, 3 plots, every 1 / 4 / 12 | Upkeep per day, 3 plots |
|---|---|---|---|---|---|---|
| Ashwreath | 45 | Shadevine | [link](https://greenhouse.skyshards.com/designer?layout=s9BJrcmoSXRMcgQiIJUIgmDkCAdAHkQQSQyHOixiMFEA) | 21.06M / 12.99M / 5.67M | 546 / 330 / 146 | none |
| Choconut | 72 | Shadevine | [link](https://greenhouse.skyshards.com/designer?layout=M63JrHFMdAQCKJEIosEEQgxMJ0JRoiOSehiVCIdIIDERIQgA) | 34.95M / 19.98M / 8.19M | 1,029 / 588 / 240 | none |
| Dustgrain | 72 | Shadevine | [link](https://greenhouse.skyshards.com/designer?layout=M6jJqnEEgkQgdEwEAkcID0YlwqSQhKGcRLgkqhawYCJcO4QGAA) | 41.33M / 23.62M / 9.64M | 1,029 / 588 / 240 | none |
| Gloomgourd | 72 | Shadevine | [link](https://greenhouse.skyshards.com/designer?layout=M9YxqcmucQSCRMckIJkEoRwTwSRQEEKA6CSIEoiEoyNMTyJMayKyVBKGLAA) | 40.62M / 23.30M / 9.46M | 1,029 / 582 / 235 | none |
| Lonelily | 100 | Shadevine | [link](https://greenhouse.skyshards.com/designer?layout=q8mpcaQDAAA) | 7.90M / 7.28M / 6.00M | 28.8 / 26.5 / 22.0 | none |
| Scourroot | 72 | Shadevine | [link](https://greenhouse.skyshards.com/designer?layout=M9Qx0kmsya1xTHJMdIQAEJ2UCEJAGiKUBBNPhlBgyUSIeBJCOhGqCm4KFCVBJAE) | 41.50M / 23.71M / 9.68M | 1,029 / 588 / 240 | none |
| Shadevine | 72 | Shadevine | [link](https://greenhouse.skyshards.com/designer?layout=M9Mxr8mrcUwCwkRHKAKyQQjCdoTxE8EQLgBWm4RFMUgIKAFBCJAIAA) | 38.14M / 21.78M / 8.93M | 1,029 / 588 / 240 | none |
| Veilshroom | 72 | Shadevine | [link](https://greenhouse.skyshards.com/designer?layout=s9RJ1Emuya9xTHJ0TAQRIApMJybBuXAqCUaBaRTVqNKOCGmwYGIykAYA) | 33.53M / 19.24M / 7.81M | 1,029 / 588 / 239 | none |
| Witherbloom | 52 | Shadevine | [link](https://greenhouse.skyshards.com/designer?layout=S6spqElMdIRBRxgbSEMAiE4EA4icoyOCBmOYHJIGuHkIkwE) | 33.73M / 19.28M / 7.89M | 742 / 424 / 174 | 46.4 Dead Plant |
| Chocoberry | 16 | None (plain) | [link](https://greenhouse.skyshards.com/designer?layout=y9TJrims0UOApKTERDDSS3RMdEwCYiALAoBiSQgxiLrEJLC6RGQxsN4kmBhUayIA) | 19.55M / 15.12M / 7.96M | 77.9 / 60.1 / 31.6 | 37.6 Choconut, 13.1 Gloomgourd |
| Cindershade | 16 | None (plain) | [link](https://greenhouse.skyshards.com/designer?layout=y9ApqCmq0UtMSkoC4sREvSTHRDBM0gPyIKJAMRCEigFFgVAvESEG1pkEFksEiwFNSUyCKNSDAwA) | 21.34M / 18.77M / 15.64M | 62.9 / 54.5 / 45.9 | 22.7 Ashwreath, 21.7 Witherbloom |
| Coalroot | 16 | None (plain) | [link](https://greenhouse.skyshards.com/designer?layout=y9DJrSmu0YODpKTEJDDWS3JMBMMkvcTERKAIkASKgSBIDMQFCyehCsIVJqKKJSUBAA) | 23.70M / 18.66M / 10.08M | 62.9 / 49.6 / 26.9 | 26.8 Ashwreath, 16.8 Scourroot |
| Creambloom | 16 | None (plain) | [link](https://greenhouse.skyshards.com/designer?layout=y6wpqdGDg0QY0Et0hEIqiQEA) | 22.93M / 17.79M / 8.18M | 77.8 / 60.4 / 27.6 | 51.2 Choconut |
| Duskbloom | 16 | None (plain) | [link](https://greenhouse.skyshards.com/designer?layout=PYu7FYBQCEMX4rADo-RTWdjZveENFgJp7iUs1VX3eQ4oMEFjPBu26BCLzRCOJtYh3OtFCIy28hXT-srLAGYN9j8v) | 25.93M / 20.28M / 11.57M | 62.9 / 49.3 / 28.3 | 11.4 Shadevine, 10.4 Dustgrain |
| Thornshade | 16 | None (plain) | [link](https://greenhouse.skyshards.com/designer?layout=S9HJrymrSUxMAsNEvURHKNRLSgKLJSUhiRFWlwRXB8Z6CAAA) | 22.38M / 17.58M / 8.70M | 62.9 / 49.5 / 24.6 | 22.1 Veilshroom |
| Blastberry: growing | 16 | None (plain) | [link](https://greenhouse.skyshards.com/designer?layout=K9TJqCmv0YODpKTEJDDWS3JMdARjvUQYAIpBoV5SYiJQFZBAEkNWB9OLMA8A) | 25.62M / 20.08M / 11.29M (as a plain spawner) | 77.8 / 60.7 / 34.2 | 345 Chocoberry, 224 Ashwreath |
| Blastberry: batch harvest step | 16 | — | [link](https://greenhouse.skyshards.com/designer?layout=qymv0cMGHKGQSmIA) | flow step | |  |
| Shellfruit loop, step 2 (explode grown, 65 Turtlellinis) | 16 Blastberry | — | [link](https://greenhouse.skyshards.com/designer?layout=M0yuKa_Rg4NEGNBLdIRCKokBAA) | flow step | |  |
| Shellfruit loop, step 3 (replant + break) | — (16 Blastberry placed) | — | [link](https://greenhouse.skyshards.com/designer?layout=K9cxTK6p0YODJBjQS0qEQiqJAQA) | flow step | |  |
| Cheesebite | 16 | None (plain) | [link](https://greenhouse.skyshards.com/designer?layout=S9cpqamo0QODpKQkEAaCREcgyzERBBMT9YA4KTEpCSwGgolgdSCxRLhYElwdTCwRrg5krp4eAA) | 27.46M / 20.11M / 8.34M | 52.7 / 38.6 / 16.0 | 24.2 Creambloom |
| Chloronite | 16 | None (plain) | [link](https://greenhouse.skyshards.com/designer?layout=K9Ypq6ms0YODpKREMEzSS3RMdEwC4kS9RBjQS4KKAWWh6lDEcKtLTNIDAA) | 24.65M / 20.49M / 11.78M | 211 / 175 / 101 | 27.8 Coalroot, 11.9 Thornshade |
| Do-not-eat-shroom | 16 | None (plain) | [link](https://greenhouse.skyshards.com/designer?layout=PYu5DQAwCAMXitiBUew-Sh8xfDAi8BWHb68TNwxgDgmj06EtlhQcxp-DcqjOr0SdZuUS7U49) | 25.71M / 19.99M / 10.79M | 62.9 / 49.1 / 26.6 | 22.7 Veilshroom, 21.7 Scourroot |
| Fleshtrap | 16 | None (plain) | [link](https://greenhouse.skyshards.com/designer?layout=K9LJqTE0qNFDgMTEpEQw1kt0THIEY72kRCgEikEhQTGYXrh5AA) | 12.57M / 9.62M / 4.23M | 39.8 / 30.5 / 13.5 | 17.3 Cindershade, 13.4 Lonelily |
| Magic Jellybean | 16 | None (plain) | [link](https://greenhouse.skyshards.com/designer?layout=M9MprTE0rNGDg8TEpEQw1kt0hEK9xKQkoAiQQBYjQl0SXB0Q6AEA) | 14.75M / 14.22M / 8.38M | 52.7 / 50.7 / 30.0 | 1.65 Duskbloom |
| Noctilume | 9 | None (plain) | [link](https://greenhouse.skyshards.com/designer?layout=K9XJqTE0qkkCg8REIOGol-ioByKT9PQS9fSAJFAcKANBMNmkJIgUEIE0gvQmJqHIJkIQSBvEcAA) | 38.45M / 16.02M / 3.19M | 57.4 / 23.9 / 4.80 | 28.4 Lonelily, 25.1 Duskbloom |
| Snoozling | 4 | None (plain) | [link](https://greenhouse.skyshards.com/designer?layout=RYzBDYBQCEMXIk2MEzgKtFw8eVBPf3jhx2iTkgYePe2y3W47xrIO_Eoy1QO5Ad4Gax99qwyoTMjDQ-7xcZqcJqf3g6im9GTyAQ) | 22.44M / 15.01M / 8.78M | 7.29 / 4.87 / 2.85 | 3.33 Creambloom, 2.45 Thornshade, 2.37 Duskbloom, 1.97 Dustgrain, 1.97 Witherbloom |
| Soggybud | 48 | Shadevine | [link](https://greenhouse.skyshards.com/designer?layout=RYtRCgAgCEMvFEHQBXaUzc-u0OGbCKaMPcfcg-PctS8ZIKwJoJgR6AnKgZc_ck_ZS0J9E7KpjpKaHg) | 9.45M / 8.79M / 6.85M | 63.5 / 59.1 / 46.0 | 11.2 Gloomgourd |
| Chorus Fruit | 9 | — | [link](https://greenhouse.skyshards.com/designer?layout=q9QxNNQpqjE0rUlKSkwCYj09vSTHRBDUS9ZLTEwEikLEwKIgFkgwCSQLEksCiyVCgB4cJENwsh4qAAA) | 44.45M / 40.08M / 31.88M | 74.1 / 66.8 / 53.5 | 23.3 Chloronite, 0.09 Magic Jellybean, 0.04 Cindershade |
| PlantBoy Advance | 4 | None (plain) | [link](https://greenhouse.skyshards.com/designer?layout=MzTWMUyqMTSr0UvU00tKStKDAEc9EAvCA7McYfJJcHmYaiR5uB6weBKCDQEA) | 37.13M / 33.86M / 25.33M | 11.4 / 10.4 / 7.79 | 10.4 Thunderling, 1.48 Snoozling |
| Puffercloud | 11 | None (plain) | [link](https://greenhouse.skyshards.com/designer?layout=q9IxNK4xNK_R09NLhAC9JD09x0QQ1AMLJoEIPSihB5ZwRKhOBKlLdATrAapAqAQrcoRwE8FYDwA) | 29.10M / 23.66M / 11.97M | 27.4 / 22.3 / 11.3 | 18.5 Do-not-eat-shroom, 1.48 Snoozling |
| Startlevine | 16 | None (plain) | [link](https://greenhouse.skyshards.com/designer?layout=K9epqDG0rNGDg6SkxCQw1ktyTHQEY72kxESgCJAAikEhfjGYZiAJNhAsCAA) | 37.49M / 31.92M / 22.73M | 38.1 / 32.2 / 23.0 | 33.6 Cheesebite, 22.1 Blastberry |
| Stoplight Petal | 4 | None (plain) | [link](https://greenhouse.skyshards.com/designer?layout=MzTSMTSuMUys0dNLBCMoAaUck4AYSCeBhSAkEkgES0IoqDYMNUgAAA) | 31.24M / 26.19M / 18.59M | 11.4 / 9.52 / 6.76 | 2.59 Noctilume, 1.97 Snoozling |
| Thunderling | 13 | None (plain) | [link](https://greenhouse.skyshards.com/designer?layout=MzTSMTSpMUyqSYIBvSRHKNRLhEMEQMgidIAFE_WgOkB8iA7HpCRHiCaIOgA) | 38.68M / 35.92M / 27.04M | 28.8 / 26.8 / 20.2 | 16.6 Soggybud, 4.44 Noctilume |
| Turtlellini | 16 | None (plain) | [link](https://greenhouse.skyshards.com/designer?layout=y9QxNKkxTK7RA4LExKTERDCZ5JjoCGQBSSA7KUkPiBMTkcUw1CXC1SU5JoHFgHRiIlgdiAQBAA) | 12.44M / 7.67M / 3.39M | 190 / 118 / 52.3 | 40.6 Choconut, 23.2 Soggybud |
| Zombud | 16 | None (plain) | [link](https://greenhouse.skyshards.com/designer?layout=RYzBDcAwCAMXilAzgkc5qDpA3hk-FCUK4Ietw18brT-zv9PAgQBDIeRK5_vQXovESnazgvA4r_FnVZeyOws) | 26.26M / 24.27M / 19.62M | 144 / 136 / 114 | 142 Dead Plant, 8.07 Cindershade |
| All-in Aloe | 15 | None (plain) | [link](https://greenhouse.skyshards.com/designer?layout=MzTUMTSrMUyt0UvSS0wEIiDW03ME0o5AFpgGSYD5EAkw3xEshKlQD6ZQTw-mUE8PzAcpBwA) | 39.22M / 37.09M / 30.52M | 64.6 / 61.1 / 50.5 | 1.55 PlantBoy Advance (plus 59.4 fragments turned into All-in Aloe, not upkeep) |
| Devourer | 16 | None (plain) | [link](https://greenhouse.skyshards.com/designer?layout=MzTXMUypMUyr0YODpKTEJDDWS3JMdARjvaTExCQwBIpBIUQMjNAFoQrhmmEGAgA) | 82.09M / 63.60M / 28.51M | 30.5 / 23.8 / 11.0 | 91.3 Puffercloud, 90.3 Zombud |
| Glasscorn | 9 | None (plain) | [link](https://greenhouse.skyshards.com/designer?layout=q9QxtKwxTK9JSkyEoMRERz0oStTTS4KgpMQksCyQdNRLQpYFkiA9IFmgNFw2Ca4XJJEEUQIA) | 69.87M / 4.76M / 9.83M | 35.8 / 2.44 / 5.05 | 22.9 Chloronite, 15.0 Startlevine |
| Godseed | 8 | None (plain) | [link](https://greenhouse.skyshards.com/designer?layout=M9Ux0zHXSdRJ1kmpMcyocdTT0wNhOIBw0uCctMQ0BCcFrjQZrgFJKVw2CS6bCsQA) | 7.83M / 7.38M / 6.03M | 5.36 / 5.08 / 4.15 | none |
| Phantomleaf | 16 | None (plain) | [link](https://greenhouse.skyshards.com/designer?layout=MzTVMbSoMcyqSUxMAsNEvURHKNRLSgKLJSUhiRFSl-QIxkB1IJVAoIcAAA) | 32.58M / 30.19M / 23.46M | 35.8 / 33.2 / 25.7 | 21.0 Chorus Fruit, 20.7 Shellfruit |
| Timestalk | 16 | None (plain) | [link](https://greenhouse.skyshards.com/designer?layout=RYzBCcAwDAMXCgI_CvlmFEnPrJDhq5qW-nyfA7uuUXMUT-2DfyhTtAguL0XCaUFOU5PGxuzWyn73OxXyinzEDQ) | 41.50M / 35.99M / 27.62M | 37.9 / 32.8 / 25.2 | 13.8 Stoplight Petal, 11.7 Chorus Fruit, 10.7 Shellfruit |

Reading the table:
- **The commons need no upkeep:** their inputs are base crops, which are replanted for free. Their coins a day agree
  with the leaderboard's single-mutation flows of the same day (`gh leaderboard list`: Gloomgourd 40.40M, Shadevine
  38.06M, Choconut 34.96M at every 1). They fall steeply with longer gaps between logins because each spot is
  harvested only when the player is online.
- **Lonelily is slow:** 28.8 a day on 3 plots, under 10 a plot, since its spawn weight was cut. A design that places
  many (Noctilume uses 28.4 a day, Fleshtrap 13.4) needs most of a plot for them.
- **Coins with the inputs handed over are not what a chain earns.** Devourer reads 82.09M a day here while using 91.3
  Puffercloud and 90.3 Zombud a day, and its uptime is 89.9% even stocked, because its roots destroy its own inputs.
- **Glasscorn collapses between logins:** 69.87M at every 1, 4.76M at every 4 and 9.83M at every 12, because it has
  to be harvested in a short window ([mechanics.md](mechanics.md)).
- **Dead Plants** (Witherbloom, Zombud) come from the player's own decayed plants, not from a layout.
- **Blastberry as a plain spawner** uses 344.8 Chocoberry a day, because each harvest blows up its own inputs: on
  Ironman use the batch-harvest flow (see "Blastberry and Shellfruit").

**Later edits (2026-10-27):**
- **Free cells:** Chloronite, Snoozling, PlantBoy Advance, Stoplight Petal, Thunderling and Timestalk did better with
  Nether Wart or Cocoa Beans on free cells (Chloronite also Cactus, Red Mushroom, Wild Rose). Target output was the
  same within noise, and NPC coins per supply plot-day rose 7–34%.
- **Devourer:** a root-breaking script ("Patterns that worked" in [scripts.md](scripts.md)) cut its inputs by 21–31%.
  This predates the 2026-11-20 change after which a Devourer rolls for a new root only on a tick it grows a stage.

## Chorus Fruit

- **Main design:** the Chorus Fruit row above: 9 spawners, 24 Chloronite, 16 Magic Jellybean, 5 Cindershade. About 24
  Chorus a day per plot at every 1 (old). The solver's 16-spot maximize made only about 13, because grown Chorus park
  on empty spawn cells.
  - New (2026-11-21): 75.0 Chorus a day on 3 plots (25 a plot), 44.1M coins a day at 99.9% uptime, using 23.3
    Chloronite a day, because Chloronite decays. On Ironman that Chloronite has to be grown on another plot; on 3 plots
    with only 500 of each input it ran out at cycle 293 (see "How the numbers were taken"). `gh run <code> --plots 3
    --stock plenty`.
  - **For an Ironman player with nothing saved, quote the self-supplied figure, not the stocked one.** Two plots of
    this design and one plot that grows the whole input chain in rotation made 40.8 Chorus a day at every 4 with
    nothing in stock (29.4M coins a day, maximum stats), against 69.4 for three stocked plots. "Nothing in stock"
    still has the simulator place the starting layouts for free (48 Chloronite and 32 Magic Jellybean): `gh plan`
    says how a new player gets those. It is a worked example, not the best Chorus flow: the ranked "Ironman Chorus +
    Jellybean" made 44.0M coins a day at every 2 against this file's 34.2M, at 41 effort per login against 141
    (stocked, 2026-11-22). The ready file is
    [chorus-self-supply.flows.json](../assets/chorus-self-supply.flows.json); the figures and what they show are in
    [flows.md](flows.md), "Worked example: a supply-rotation plot".
  - New: a fresh 16-spot solver maximize (`gh solve --target chorus_fruit --time-limit 20`) made 21.4M a day against
    44.4M for the main design, uptime 92.4% (`gh compare main=<A> solverMax=<B> --plots 3 --stock plenty --every 1`).
- **More Cindershade** (harvest every cycle, 384 runs × 1,000 cycles, 2026-10-13):

  | Cindershades | Change vs 5 |
  |---|---|
  | 6 | +0.95% |
  | 7 | +1.6% |
  | 9 | +2.05% |
  | 10 | +2.32% |

  Pairs sticking out from the Chloronite edge carry Immunity and yield outward. Gains flattened past 9–10.

  A re-test on the 2026-11-20 build did not reproduce the gain. With extra Cindershade pairs placed by hand on the
  empty side, at online every 4, 7 Cindershade tied with 5 and 9–10 were about 1% worse (41.6M, 41.6M, 41.1M and 41.2M
  median coins a day for 3 plots with 5, 7, 9 and 10; Ironman, default stats, `placedUpkeep: replaceBeforeDecay`,
  inputs stocked, 20 seeds × 2,000 cycles), and at online every 1 they were 0.4–0.9% worse. The original variant
  layouts were not saved, so the placements differ. Keep the main design's 5 unless a re-test of a specific variant
  wins. The tool reproduces the 5-Cindershade figure: 41.61M at every 4 (2026-11-21, `gh sweep <code> --plots 3
  --stock plenty --policy placedUpkeep=replaceBeforeDecay`).
- **Replace Chloronite before it decays** (`--policy placedUpkeep=replaceBeforeDecay`), so spawners never sit dead.
  Skipping it cost about 5% at every 5 (old). New (2026-11-21, the same sweep with and without the policy): no
  difference at every 1, +3.8% at every 4, +12.2% at every 8 and +6.3% at every 12 with it (41.61M against 40.08M at
  every 4; uptime 98.0% against 94.6%).
- **A week offline:** spawning ends on day 3, when the Chloronite rots, so a week earns about what 4 days do. The best
  design was 8 spawners as a vertical 2 × 4 block with an 11-Cindershade grid, ≈ 49.0M a week (old).
  [8-spawner link](https://greenhouse.skyshards.com/designer?layout=NYvBDcAwDAIXipD86AAeBbxBfpU8fEXq8EDogHdFrN3xNIoUCYupJFDAYeU4DMNcFpOXSZqHd__DOq257QM).
  Blastberry buffs win at 5 or fewer spawners; Cindershade wins at 7 or more, because overflow explodes Blastberries.
  - New (2026-11-21): over one week on 3 plots (`gh compare main=<A> week8=<B> --plots 3 --stock plenty --every 96
    --cycles 100`) the 8-spawner design made 11.65M a day against 11.56M for the main design, a "tie". At online every
    1 it made 42.30M against 44.45M, using 27.0 Chloronite a day. So today the main design is as good for a week away;
    the old 49.0M a week does not say how many plots it was for, so it is not compared.
- **Never fill free cells on a Chorus plot.** Chorus teleports only to empty cells; with fewer of them, the extra
  Chorus overflow and destroy random occupied cells, inputs included. Filling them cost 25% (old). New (2026-11-21):
  filling every free cell of the main design with Nether Wart cost 96% at every 1 (1.70M against 44.45M a day); see
  "Designs the solver can't score" in [designing.md](designing.md).

## All-in Aloe

- **Max:** 16 spawners. Only 17 such layouts exist (114 with rotations and mirrors). The catalog row above is the
  15-spot layout re-solved for input cost. New (2026-11-21): 39.22M a day on 3 plots at every 1 and 30.52M at every
  12, using 1.55 PlantBoy Advance a day; the Magic Jellybeans never decay in practice (none used). The
  `all_in_aloe_fragment` entry under `itemsUsed` (59.4 a day) is fragments combined into All-in Aloe, 9 to 1, not
  upkeep ([economics.md](economics.md)).
- **Pre-grown Jellybeans:** spawners plus pre-grown Jellybeans can't exceed 30, so 16 + 14 is the maximum, and only
  one layout does it.
- **Hybrid Aloe flow:** Hybridize → Aloe (16 Aloe + 14 pre-grown Jellybeans) → Shadevine step. A script regrows
  harvested Aloe spots, buffs the Jellybeans (Cocoa Beans + Nether Wart) and does the Blastberry tech. About 55–56M NPC
  coins a day (old).
  - Delaying the regrow never helped: every 50 cycles made 48M, no regrow 42.8M.
  - One Aloe harvest is worth about 7.7M, against about 95k for a Shadevine (old). In the simulator today a harvest
    of the catalog layout reads "(4.0M coins)" in `gh events <code> --stock plenty --cycles 200 --item
    all_in_aloe_fragment`; the value depends on the stage it is harvested at.
- **The Blastberry tech:** +30% yield and Immunity at harvest, at a cost of 1 Jellybean per Aloe; the multiplier goes
  to ×1.75, from ×1.45 in these layouts (a PlantBoy's Harvest Boost already cancels the Jellybeans' Harvest Loss) or
  from ×1.25 where an Aloe has no Harvest Boost. On the leaderboard, use real placement and pick-up ("Patterns that
  worked" in [scripts.md](scripts.md)), because `forceEffects` is banned there.
- **Simple version (2026-11-13):** only the Blastberry-before-harvest script on the Aloe flow gave +19–24% at every
  interval from 1 to 12.

## Jellybean, Shadevine and Duskbloom

Old work (2026-10-24):
- **Shadevine around 16 locked Jellybeans:** Jellybeans on rows and cols 1, 3, 5, 7, with one Cindershade and one
  Zombud allowed on row 9 / col 9, not touching Jellybeans. The best designs max-buff every Jellybean, which gave
  +4.3% over the plain flow (≈ 109.6M vs 105.1M a day). The top designs are within noise of each other.
- **Fewest ground swaps** (profit kept within about 0.3%):
  - plots 1–2 as a pair with 6 swaps (−0.11%)
  - plot 3 as a fixed Duskbloom farm in cols 5–9 with 8 Jellybeans and 0 swaps (−0.14%)
  - combined ≈ 110.5M a day
- **Shadevine ground:** sand or farmland.
- **Duskbloom:** designs that spread Immunity and +30% yield onto the Duskblooms keep earning when checking only every
  14 stages.

New designs (2026-11-21, solved with the effect splits in [designing.md](designing.md); both beat the catalog rows):

| Layout | Spots | Effect weights | Designer | Coins/day, 3 plots, every 1 / 2 / 4 / 12 | Upkeep per day, 3 plots | Against the catalog row |
|---|---|---|---|---|---|---|
| Duskbloom | 16 | Shadevine | [link](https://greenhouse.skyshards.com/designer?layout=JYqxDYBADMQWiugY4EdJ7nKRKOjoGJ57Ubiw5TMyKhCMK-73eZscGrCxsGSYI2EgTe1Gg_2J8tv_ZbwM4Q5aB7PYDtuAruyGeGR9) | 28.79M / 26.07M / 22.22M / 12.21M | 10.43 Shadevine, 10.36 Dustgrain | +11.0% at every 1, +5.2% at every 12 ("better") |
| Magic Jellybean | 16 | Jellybean | [link](https://greenhouse.skyshards.com/designer?layout=M9Ox0EnUSdEprTE0rElKSUlJBIFkMOmY6piYAsSOqYmpqYkpIALEA7JAZGJiaiKUgAvCFaZCNINJhIFA45MB) | 16.44M / 16.44M / 15.23M / 8.47M | 1.85 Duskbloom | +11.6% at every 2 against a fresh plain solve |

The Duskbloom layout uses Wild Rose, Brown Mushroom and Cocoa Beans as buff crops; the Magic Jellybean layout keeps
18 Duskbloom on the plot (its requirement) plus Wild Rose and Brown Mushroom. Neither has been tried in the
Jellybean-and-Shadevine flows above. The leaderboard's top Ironman flows of the day are of this family (`gh leaderboard
list`: "Ironman Jellybean + Shadevine" 45.4M a day from nothing at every 1, "Ironman Duskbloom" 41.7M); `gh
leaderboard get <id> --save flow.flows.json` saves one to study.

## Snoozling family

Old work (2026-10-19):
- **Snoozling + Puffercloud hybrid:** spawn a Snoozling, swap to Puffercloud spawners around it, and rebuild the
  spawner only when no Puffercloud is growing. 21.6M NPC coins a day vs 17.4M plain; on Normal ≈ 31.5M vs 26.6M.
  - Stop starting new Pufferclouds after stage 14 (9–14 tie).
  - Snoozlings sit at (1,1), (1,5), (5,1) and (5,5).
- **Dedicated maxima** (proven), Normal profile:
  - Puffercloud ×11: 24.1M
  - Stoplight ×4 + Thunderling ×2: 23.5M
  - Thunderling ×13: 19.6M

  All are below the hybrid, because the hybrid also harvests the Snoozlings (about 3.25M item + 5.6M drops each).

New (2026-11-21): the three maxima were re-proven `OPTIMAL` by `gh solve` (Puffercloud 11, Thunderling 13, Stoplight
Petal 4). On Normal with the Bazaar prices of 2026-11-22 03:32 UTC (`gh prices --save prices.json`, then `gh sweep
<code> --plots 3 --stock plenty --profile normal --prices prices.json --every 1`), the catalog rows made: Puffercloud
46.1M, Thunderling 37.0M and the Stoplight Petal row (4 spots with 7 Noctilume and 4 Snoozling, not the Thunderling
variant) 101.0M a day for 3 plots. These are far above the old figures, which were per one layout on the prices of
2026-10-19; Normal numbers follow the Bazaar (a Stoplight Petal sold for about 6.6M that day), so re-measure with
today's prices before comparing designs, and compare on Ironman for a price-free ranking. On Ironman (table above)
Thunderling leads the family at every frequency, and every row needs Snoozling, Noctilume or Soggybud upkeep.

## Blastberry and Shellfruit

Mechanics change often here (see "Model changes" in [mechanics.md](mechanics.md)). In the current simulator a blast
destroys the 8 surrounding cells except Blastberries and Turtlellinis, so blasts don't chain (since 2026-11-20). A
Turtlellini hit twice becomes a Shellfruit, and any later blast destroys that Shellfruit. A new Shellfruit has its
yield effects and Immunity from its current neighbours at once, and gets Bonus Drops (and XP and water effects) only
after its first tick, when its effects lock. Numbers below dated before 2026-11-20, or undated, were measured while
blasts still chained into other Blastberries; treat them as from that build.

Every Shellfruit uses up one Turtlellini, because it is the Turtlellini converted. So on Ironman a Shellfruit design
needs Turtlellini, Chocoberry and Ashwreath supply plots, and the designs that re-place Blastberries after each blast
only make sense with bought Blastberries (Normal).

- **4×4 Blastberry grid:** 16 spawners on rows 2/4/6/8 × cols 1/3/5/7, with 31 Chocoberry (the proven minimum) and
  34 Ashwreath (the "Blastberry: growing" row). As a plain spawner it made 25.5 Blastberries a day (measured before the
  no-chain rule). An older layout uses 38 Chocoberries and 38 Ashwreath (its Shellfruit step had 48 Turtlellini cells):
  [growing](https://greenhouse.skyshards.com/designer?layout=TUw5CgAgDPuQ9A95SjK5Orn08SaIYEPJ0WON2bur5KJkJgIrkNRrZCCTDRyZo5PHQt_yPQ7uw_yuOg).
  - New (2026-11-21): as a plain spawner, 77.6 Blastberries a day on 3 plots (25.9 a plot), 25.62M coins a day, but
    using 344.8 Chocoberry and 224.5 Ashwreath a day, because each grown Blastberry harvested on its own blows up its
    ring. Never run it as a plain spawner on Ironman; use the batch harvest.
- **Batch harvest:** grow all 16, remove the spawners, then harvest them together, because a grown Blastberry
  harvested on its own blows up its own spawner ring. About 1.9 Chocoberry per Blastberry instead of 4.5; +42%
  Blastberries per supply plot-day at every 1 (measured before the no-chain rule). Re-measured 2026-11-21 on one plot
  with `--stock plenty`: the batch flow makes about half as many Blastberries a day as the plain spawner (13.4 against
  25.7) but still uses under half the inputs for each, so it is the choice when inputs are the limit, not plot time. A
  worked flow is "Worked example: a Blastberry batch harvest" in [flows.md](flows.md).
- **Shellfruit 3-step loop:** suits Ironman with supply plots, since it grows its own Blastberries. The supply is
  the catch: stocked, three plots make 259 Shellfruit a day at every 1 and use about 253 Turtlellini, 78 Ashwreath
  and 71 Chocoberry a day. `gh upkeep --mutation shellfruit` puts the loop at a quarter of the plot time once those
  are grown too, with no plot able to stay on it: at best about 64 Shellfruit and 19.0M coins a day on three
  self-supplied plots, against 30.2M handed the inputs (2026-11-22). No self-supplied Shellfruit file ships with
  the skill; for a player without a stockpile, give that ceiling and say the loop runs for as long as their
  Turtlellini last.
  1. Grow 16 Blastberries (the "Blastberry: growing" layout).
  2. Put Turtlellinis on all 65 ring cells, then harvest the grown Blastberries.
  3. Replant the 16 harvested Blastberries in the same spots and break them when primed. A script breaks them one at a
     time and picks up each Shellfruit.

  A ready flows file ships with the skill: [shellfruit-loop.flows.json](../assets/shellfruit-loop.flows.json). Step 1
  exits on `fullyGrown` 16; the plot script leaves steps 2 and 3 with `plot.next()`. As a safety net, steps 2 and 3
  also return to step 1 after 40 cycles, which from step 2 skips the replant. The file carries no starting inventory,
  so stock the inputs (`--stock plenty` to measure it). The player imports it with Simulator → Flows → Import flows
  ([flows.md](flows.md)).
  - Measured as a flow on the 2026-11-20 build (Ironman, default stats, online every 2 cycles, 3 plots, one seed,
    200 cycles, unlimited inputs): about 216 Shellfruit a day (24.6M NPC coins a day), using about 218 Turtlellini,
    65 Ashwreath and 59 Chocoberry a day. With only a few dozen of each input in stock it stalled at cycle 21, so stock
    or supply the inputs first.
  - New (2026-11-21): the same setting (`gh run shellfruit-loop.flows.json --stock plenty --every 2 --cycles 200`)
    gives 216.1 Shellfruit and 24.59M a day, the same as before. Over 2,000 cycles it is 221.6 Shellfruit and 25.37M a
    day, using 220.9 Turtlellini, 68.3 Ashwreath, 62.3 Chocoberry and 31.9 Blastberry a day.
    `gh sweep shellfruit-loop.flows.json --stock plenty`: 30.14M at every 1, 25.67M at every 2, 20.07M at every 4,
    10.53M at every 12, uptime 100% down to every 8. It is the most work per login in this catalog (88 weighted actions
    at every 1).
  - Older figure, from before the no-chain rule: 110 Shellfruit per loop, about 257 a day on 3 plots at every 1.
- **Four Shellfruit per Blastberry:** 13 Blastberries on (2·row + col) mod 5 = 2 (rows and cols 1–8), 70 Turtlellinis
  and 17 fixed Pumpkins give exactly 4 Shellfruit per Blastberry (designed before the no-chain rule).
  [link](https://greenhouse.skyshards.com/designer?layout=K9cxTNYxrqlJBoKkpKRkKJ2YBAGJUCIxCV0QqAwqCNaAVwfUaAA).
  A similar replant converter (13 Blastberries on a mirrored diagonal, 70 Turtlellinis):
  [link](https://greenhouse.skyshards.com/designer?layout=K9cxTK6p0UtKStKDEolACkjoQSiQGEwoCU5hlcYmhGQwAA).
- **Most Blastberries primed every stage, with Bonus Drops (2026-11-18, Normal with bought Blastberries, measured
  before the no-chain rule):** re-place each Blastberry right after its blast, with fixed Zombuds on cells no blast
  reaches, so the Shellfruit get Bonus Drops after their first tick. 12 a stage, 15 Zombuds, 69 Turtlellinis: 96% Bonus
  Drops, 88% +30%, 1,974 Shellfruit a day; +10.3M a day on buy orders, −51.4M at instant buy.
  [link](https://greenhouse.skyshards.com/designer?layout=PYpRDgAgCEIv1Ng6ktAd-unwaWpsTyawx9SY6xySCgCae4Byo6TqCb3_FV-eOJaLVAcdxr0).
- **Cocoa collection in one stage, no chains (2026-11-20):** for players ranking or playing for Cocoa collection, with
  bought Blastberries and Turtlellinis.
  - **With ground swaps:** 75 Blastberries + 25 Turtlellini cells, 171 Shellfruit a stage, the ceiling (342 touching
    pairs × 1 hit). Broken Blastberry cells hold temporary Turtlellinis until their later neighbours have gone off.
    About 248.7M Cocoa a day on 3 plots at every 1. Its script replays precomputed actions to fit the leaderboard step
    budget. [link](https://greenhouse.skyshards.com/designer?layout=K9cxTK6pSUyCQgRIokQMmzIA).
  - **No ground swaps:** 5 Blastberry rows alternating with 5 Turtlellini rows (Blastberries on sand, Turtlellinis on
    farmland). Break, place back, harvest the neighbours, in any order. 126 a stage (the maximum without swaps), 100%
    +30%, about 183.4M Cocoa a day.
    [link](https://greenhouse.skyshards.com/designer?layout=K9cxTK6pSYKDRDigthgA).
- **Money check:** bought-Blastberry Shellfruit flows swing between profit and loss with buy-order vs instant-buy
  pricing. On Normal with max stats, the plain 72-spot Choconut plot made +43.9M a day with nothing bought, about 3×
  any bought-Blastberry Shellfruit flow. Per cell, Choconuts beat Shellfruit. New (2026-11-21): the Choconut row made
  41.1M a day on 3 plots on Normal at every 1 with the prices of 2026-11-22 03:32 UTC.

## Starting from nothing (leaderboard)

Today's rule (details in [leaderboard.md](leaderboard.md)): for the "from nothing" number, the site's builder first
makes the flow's starting items from an empty inventory, then the flow runs from exactly those items. The time the
builder needs counts against the score, so a large or slow-to-make set of starting items costs score. Nothing is
rejected for debt or for a late payback. `gh leaderboard list` shows the ranking with each flow's starting items and
how long they take to make ("Starting items: 36 Dustgrain, 36 Shadevine · made in under a day"; "... made in ~35
days").

The general lesson still holds: swap layouts as rarely as possible. Every swap regrows a layout from scratch, so plots
that stay on one step get close to the profit share, and plots that rotate fall far below it. Keeping some plots
dedicated to the main mutation helped most, and building the input chain deepest first kept the dedicated plots fed.
The Ironman ranking of 2026-11-21 at every 1 agrees: the top four are flows that keep plots on few steps with small
starting items (made in under a day to about 35 days, 41.7M to 45.4M a day), and single-common flows with no starting
items at all follow close behind (Scourroot 41.5M, Dustgrain 41.2M, Gloomgourd 40.4M).

Results from earlier rules, not comparable with today's numbers:
- **Before 2026-10-18** (the flow alone from an empty inventory): chorus 65.2M a day, hybrid-chorus 73.8M,
  hybrid-aloe 86.3M at 2,000 cycles (93.6M at 5,000).
- **2026-10-18 to 2026-10-25** (starting layouts borrowed and repaid by cycle 1,000): a Lonelily-field-first chain
  failed, because its Soggybud loan would only be repaid around cycle 1,600. Today that Soggybud would simply count as
  a starting item the builder has to make.
