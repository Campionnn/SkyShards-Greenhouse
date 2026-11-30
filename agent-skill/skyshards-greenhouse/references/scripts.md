# Writing and debugging scripts

This file is about plot and controller scripts beyond the reference: when each hook runs relative to the game tick
and the player's session, what a script can and cannot do, how it works with the built-in player, the quirks of the
language and the engine, patterns that have been measured to work (with verified samples), and a method for
debugging a script that runs but does the wrong thing. Writing the flow around a script is in [flows.md](flows.md).

Contents: Reference the tool prints · The model · Quirks · Patterns that worked · Debugging a script · Debug tools and
the leaderboard · Limits

## Reference the tool prints

`gh docs scripts` prints the language, the limits, every hook and the whole API with a one-line meaning for each name;
`gh docs scripts --section NAME` prints one section in full (`hooks`, `sessionPhases`, `limits`, `language`, `"Plot:
actions"`, `Plant`, ...; a wrong name lists them all) and `gh docs scripts --find WORD` searches it (`gh docs --find
WORD` searches every topic, policies and settings too). `gh docs examples` lists the site's example scripts and `gh
docs examples ID` prints one. Look a name up there before using it; this file does not repeat it.

Every sample below was run on 2026-11-21 with tool version 37a87a17b1f9bb70. To try one, save it as a `.js` file and
put it in a flows file, for example `gh flows make <layout> --plots 3 --stock plenty --script 1=buff.js --script
2=buff.js --script 3=buff.js --out buff.flows.json`, then `gh script check buff.flows.json` and `gh run
buff.flows.json`.

## The model

- **One cycle, in order:** the game tick on every plot (growth, water loss, spawn rolls, decay); the event hooks for
  what the tick caused (`onSpawn`, ...); `onTick`; on online cycles only, the controller's `onSession`, then for each
  plot in plot order its plot script's `onSession`, the built-in session phases and its `afterSession`, then the
  controller's `afterSession`; last, `onCycleEnd`. `onStart` runs once, before cycle 0, which is online. To see it,
  put a script that logs from every hook on a plot (the order is the same for any layout) and run
  `gh trace hooks.flows.json --cycle 2 --stops all --skip-idle`: stops such as "Plot 1 script: onTick done" and
  "Session: Harvest spawns" are listed in the order they ran.
- **A game tick runs between one cycle's `afterSession` and the next cycle's `onSession`.** Whatever a script does in
  `afterSession` or `onCycleEnd` has been through a tick by the next visit. This is the single most important timing
  fact: an item placed in `afterSession` can no longer be picked back up next visit, and a placed Blastberry has primed.
- **Actions work only on online cycles.** Offline, `plot.place` and the other actions do nothing and return false;
  `plot.goto` returns false and leaves `plot.pending` set, and the change happens at the next online cycle. Settings
  (`plot.hold`, `plot.disable`, `plot.setPolicy`, `p.protect`) work any time. A script is the player's hands, so it
  cannot do anything the player could not do while away.
- **What a script sees:** the plots, plants, effects, inventory, the step and its counters, the schedule
  (`nextSessionIn`), the stats and settings, all read-only. It cannot see the seed or the dice: `random()` is its own
  seeded stream and does not move the game's rolls, so the same seed gives the same run with or without it.
- **Working with the built-in player:** the built-in phases (watering, harvest, step change, re-placing the layout and
  the rest, listed under `sessionPhases` in `docs scripts`) still run unless the script turns them off. Three ways to
  take over, from lightest to heaviest: `p.protect()` on single plants the built-in phases must leave alone;
  `plot.setPolicy({...})` to change what they do; `plot.disable("harvest")` to stop a phase and do its job yourself.
  `plot.hold()` keeps the flow's exits from firing while the script decides. A plot script's `onSession` runs before
  that plot's built-in harvest, so it gets first pick of the fully grown plants.
- **Where state lives:** top-level variables keep their values between cycles, per script; `shared` is one object every
  script reads and writes, the way plots and the controller pass data. Top-level code runs once, before `onStart`.

## Quirks

Each of these was checked with a small script on 2026-11-21; `docs scripts` does not state them.

- **Host objects are read-only.** Setting `p.stage = 5` stops the run with `You can't change "stage" on Thornshade at
  (1, 0) on Plot 1`. Scripts change the plot only through the action functions.
- **There is no `Object`, `Array`, `Map`, `Set`, `Date` or `console`**, nor the other JavaScript globals. Using one
  stops the run with `"Object" is not defined` when the line is reached, and so does `Math.random()` ("Use random()
  instead"). `gh script check` reports each as an error and says what to use: `keys()`, `values()`, `entries()`,
  `fromEntries()` and `assign()` for objects, `isArray()` and `range()` for arrays, `log()` for output, `random()`
  and `chance()` for randomness. `new` is a syntax error.
- **Water.** Every new plant starts at water 0. A crop a script plants in `onSession` is watered to 100 by the built-in
  phases that follow; one planted in `afterSession` or `onCycleEnd` is not watered until the next session and loses 20
  a tick (scaled by Water Retain and Drain): a Wheat planted in `afterSession` read −40 two ticks later, and with the
  player online every 8 cycles it dried out at −100 after 5 ticks. A dried-out plant stops growing, gives no effects and
  no longer counts as an input, so the targets around it stop spawning. A script that disables `water` takes over
  watering for every plant on the plot, base crops included (see the water example under "Debugging a script").
  Placed mutation items do not drink.
- **Picking an item back up.** Only a mutation item placed from the inventory with no tick since has
  `p.canPickUp` true; breaking it returns the item (stock 4 back to 5). Items from the starting layout and base crops
  are never picked up. After a tick, breaking the same item destroys it ("destroyed ... by broken by script") and the
  item is lost. So "place, then break in the same session" costs nothing, and anything placed for a moment must be
  taken back before the session ends. A primed Blastberry explodes when broken.
- **Holds and offline step changes.** An exit that comes due offline is queued (`plot.pending`), and `plot.hold(true)`
  set afterwards does not stop it: the change still happens at the next session. Call `plot.cancelPending()` as well.
  A hold set before the exit comes due keeps it from being queued at all.
- **`metric()` names are shared across scripts.** Three plot scripts writing `metric("aloes buffed", n)` show one
  value, whichever wrote last, while `inspect --vars` showed 123, 118 and 104 in their variables. Put the plot in the
  name: ``metric(`plot ${plot.id} aloes buffed`, n)``.
- **Placing sets the ground.** `plot.place` changes the ground under the item where its kind needs it (a Blastberry
  gets sand), and effort counts 1 for each changed cell on top of the placement.
- **Steps the script leaves itself** have no exits and get the warning "This step has no way out, so the plot will stay
  on it forever." from `check`. It is harmless; a long `cycles` exit as a safety net silences it and protects the run if
  the script never moves on, which is what the Shellfruit asset does.
- **Spawns roll on every empty cell**, so crops a script plants can cause spawns anywhere their requirements are met.
- **Breaking a plant that cannot be harvested yet destroys it**, with no drops (`p.break()`, `plot.breakAt`).
  `p.harvestable` says which case applies: it is true for a fully grown plant, and earlier for the two kinds that
  can be picked early (Magic Jellybean from stage 12, All-in Aloe from stage 4), where `break()` harvests just as
  `harvest()` does. For anything else that is still growing it is false. A growing Chorus Fruit moves to a new empty
  cell every tick, so its cell is almost never its target cell: a script that "clears what is off its target" breaks
  every growing Chorus (14,488 destroyed and 0 coins a day in one such file, against 43.1M without the script).
  Check `p.harvestable` before breaking a spawn, and prefer `p.harvest()`, which does nothing to a plant that is
  not ready.
- **A property that does not exist reads as undefined**, with no error until something is done with it. `p.age` is
  not a plant field (the reference has `p.fullyGrownAtCycle`, `p.stage` and so on), so `a.age - b.age` sorts nothing
  and `list[list.length - 1].age` stops the run only when the list is empty. `gh script check` lists such names
  under `notes` ("\".age\" is not in the script reference"); `gh docs scripts --section Plant` has the real ones.
  Guard an empty list before reading its first or last element: at cycle 0 nothing has grown yet.
- **Harvest order does not matter.** A script that only changes which fully grown spawn is harvested first ties
  with the built-in harvest (25.86M against 25.86M at every 1 on the Duskbloom layout): the built-in one takes them
  all in the same login anyway.
- **Tidying is already done.** The built-in player harvests every fully grown spawn wherever it stands, clears spawns
  of another kind off target cells and puts target ground back (`gh docs policies`: `clearTargetBlockers`,
  `fixGround`). A script written to keep a plot clear is usually not needed; read the policies first.

## Patterns that worked

**Shellfruit loop: break primed Blastberries one at a time and pick up each Shellfruit.** A blast destroys every
Shellfruit on its ring, so the script sets the Blastberries off one by one and harvests the new Shellfruit after each.
The ready file is [shellfruit-loop.flows.json](../assets/shellfruit-loop.flows.json): step 1 grows 16 Blastberries with
`spawnedHarvest: "never"` and leaves on `fullyGrown` 16; step 2 puts Turtlellinis on the 65 ring cells and the script
harvests the grown Blastberries; step 3 replants 16 Blastberries and the script breaks them once primed. The script
leaves steps 2 and 3 with `plot.next()`; their 40-cycle exits are safety nets. `gh flows show
shellfruit-loop.flows.json --script 1` prints it. The file carries no stock, so stock the inputs:

- `gh run shellfruit-loop.flows.json --cycles 500 --stock plenty`: 28.98M coins a day, 252.3 Shellfruit a day, 100%
  uptime, using 252.1 Turtlellini, 77.4 Ashwreath, 70.6 Chocoberry and 36.1 Blastberries a day; effort 85.5 per login
  (Busy), peak 396.
- `gh run shellfruit-loop.flows.json --every 2 --cycles 200 --stock plenty`: 24.59M a day, 216.1 Shellfruit and 218.7
  Turtlellini a day, which matches the measurement of the 2026-11-20 build in [designs.md](designs.md).
- With no stock (`gh run shellfruit-loop.flows.json --cycles 500`) it runs out of Turtlellini at cycle 12 and makes
  2.85M a day: on Ironman it needs Turtlellini, Chocoberry and Ashwreath supply.

A Shellfruit harvested in the same session as its blast already has its yield effects and Immunity from its
neighbours, but no Bonus Drops or XP effects, which count only after a tick locks its effects.

**A mutation item as a temporary buff (leaderboard-legal).** A Blastberry beside an All-in Aloe gives it Immunity and
Improved Harvest Boost for its harvest. The whole trick happens in one session: place, harvest, pick the Blastberry
back up. In the catalog's 15-spot Aloe layout every side of an Aloe is taken, so the script swaps a placed Magic
Jellybean out for the moment; the old Jellybean is destroyed when broken and a new one goes back, one Jellybean per
buffed Aloe.

```js
// Plot script: a Blastberry beside each All-in Aloe for its harvest, picked back up in the same session.
const SIDES = [[-1, 0], [1, 0], [0, -1], [0, 1]];
let buffed = 0;

// A free side if there is one; otherwise a side holding a placed Magic Jellybean to swap out.
function sideFor(aloe) {
  let jelly = null;
  for (const [dr, dc] of SIDES) {
    const r = aloe.row + dr, c = aloe.col + dc;
    if (r < 0 || r > 9 || c < 0 || c > 9) continue;
    const q = plot.at(r, c);
    if (!q) return { r, c, swap: false };
    if (!jelly && q.kind === "magic_jellybean" && q.placed) jelly = { r, c, swap: true };
  }
  return jelly;
}

function onSession() {                     // runs before the built-in harvest
  for (const aloe of plot.spawns("all_in_aloe")) {
    if (aloe.stage < aloe.harvestStage) continue;
    if (!inventory.has("blastberry")) break;
    const s = sideFor(aloe);
    if (!s) continue;
    if (s.swap) plot.breakAt(s.r, s.c);    // an older placed Jellybean is destroyed, not returned
    if (plot.place("blastberry", s.r, s.c)) {
      if (aloe.hasEffect("improved_harvest_boost") && aloe.harvest()) buffed++;
      const b = plot.at(s.r, s.c);
      if (b && b.canPickUp) b.break();     // back to the inventory, same session
    }
    if (s.swap) plot.place("magic_jellybean", s.r, s.c);
  }
  metric(`plot ${plot.id} aloes buffed`, buffed);
}
```

Built with `gh flows make MzTUMTSrMUyt0UvSS0wEIiDW03ME0o5AFpgGSYD5EAkw3xEshKlQD6ZQTw-mUE8PzAcpBwA --plots 3 --stock
plenty --stock blastberry=3 --script 1=aloe-buff.js --script 2=aloe-buff.js --script 3=aloe-buff.js --out
aloe-buff.flows.json` (one Blastberry per plot is enough, since each is picked back up before the next is placed), and
the same without the scripts as `aloe-plain.flows.json`. What it does, checked:

- `gh run aloe-buff.flows.json --cycles 500`: 46.11M coins a day against 39.27M without the script; metrics 123, 118
  and 104 buffed harvests; 344 Jellybeans destroyed; 3 Blastberries still in stock at the end.
- `gh events aloe-buff.flows.json --cycles 500 --from 0 --kind exploded` matches nothing: no Blastberry ever exploded.
- `gh events aloe-buff.flows.json --first --item blastberry --plot 1` finds cycle 13, and
  `gh trace aloe-buff.flows.json --cycle 13 --plot 1` shows the five script actions in order: broke Magic Jellybean,
  placed Blastberry, harvested All-in Aloe, "picked Blastberry back up", placed Magic Jellybean.
- `gh compare plain=aloe-plain.flows.json buff=aloe-buff.flows.json --seeds quick --cycles 500`: "better" by 17.5%
  (±2.1M), effort 5.0 per login against 1.8.

These match the measurement of 2026-11-21 in the previous edition of this file (46.1M against 39.3M, 344 Jellybeans
for 345 buffed harvests).

**Jellybean buffs before full growth (base crops only).** A Magic Jellybean's effects lock when it becomes fully
grown (stage 120). In the session before that, the script swaps one neighbouring Sugar Cane for Cocoa Beans
(Immunity, which removes Harvest Loss) and another for Nether Wart (Improved Harvest Boost), and puts the Sugar Cane
back once no growing Jellybean beside the cell still needs it. All three are base crops, free on Ironman, so the
trick costs effort and nothing else. `nextSessionIn` makes "before the next login" work at any login frequency.

```js
// Plot script: Cocoa Beans (Immunity) and Nether Wart (Improved Harvest Boost) beside each spawned Magic Jellybean
// in the session before it is fully grown, when its effects lock. Sugar Cane goes back once no Jellybean needs it.
const SIDES = [[-1, 0], [1, 0], [0, -1], [0, 1]];
const swapped = {};                        // "r,c" of every Sugar Cane cell swapped out
let buffed = 0;

function sides(r, c) {
  return SIDES.map(([dr, dc]) => [r + dr, c + dc]).filter(([y, x]) => y >= 0 && y <= 9 && x >= 0 && x <= 9);
}

// A growing spawned Jellybean that will be fully grown before the next login.
function locksSoon(p) {
  return !!p && p.kind === "magic_jellybean" && p.spawned && !p.fullyGrown &&
    p.readyStage - p.stage <= (nextSessionIn ?? 1);
}

function onSession() {                     // runs before the built-in harvest
  // 1. Put Sugar Cane back where no neighbouring Jellybean still needs the buff.
  for (const key of keys(swapped)) {
    const [r, c] = key.split(",").map(Number);
    if (sides(r, c).some(([y, x]) => locksSoon(plot.at(y, x)))) continue;
    plot.breakAt(r, c);
    plot.place("sugar_cane", r, c);
    delete swapped[key];
  }
  // 2. Give each Jellybean that locks before the next login a Cocoa Beans side and a Nether Wart side.
  for (const j of plot.spawns("magic_jellybean")) {
    if (!locksSoon(j)) continue;
    const near = sides(j.row, j.col).map(([r, c]) => plot.at(r, c)).filter((q) => q);
    const cane = near.filter((q) => q.kind === "sugar_cane" && q.planted);
    for (const want of ["cocoa_beans", "nether_wart"]) {
      if (near.some((q) => q.kind === want)) continue;
      const q = cane.shift();
      if (!q) break;
      const r = q.row, c = q.col;
      plot.breakAt(r, c);
      if (plot.place(want, r, c)) swapped[`${r},${c}`] = true;
      else plot.place("sugar_cane", r, c);
    }
    buffed++;
  }
  metric(`plot ${plot.id} jellybeans buffed`, buffed);
}
```

Built on the catalog's Jellybean layout with `gh flows make M9MprTE0rNGDg8TEpEQw1kt0hEK9xKQkoAiQQBYjQl0SXB0Q6AEA
--plots 3 --stock plenty --script 1=jelly-buff.js --script 2=jelly-buff.js --script 3=jelly-buff.js --out
jelly-buff.flows.json`, and the same without the scripts as `jelly-plain.flows.json`. `gh script check
jelly-buff.flows.json` finds no errors. What it does, checked on 2026-11-21 with tool version 8f761c440ce2b05b
(Ironman, max stats):

- `gh compare plain=jelly-plain.flows.json buff=jelly-buff.flows.json --stock plenty --every 1,2,4` (20 seeds x 2,000
  cycles), every verdict "better":

| Every | Plain, coins a day | With the script | Gain | Effort per login |
|---|---|---|---|---|
| 1 | 14.75M | 20.57M | +39.5% | 4.2 to 8.4 |
| 2 | 14.72M | 20.50M | +39.0% | 5.3 to 13.4 |
| 4 | 14.22M | 19.50M | +37.0% | 7.6 to 21.6 |

- The buff in a harvest event: `gh events jelly-buff.flows.json --first --kind harvested --item magic_jellybean` finds
  cycle 119 with "Harvested Magic Jellybean: 530,745 Moonflower, 530,745 Sunflower, 1,061,491 Sugar Cane, ...", where
  the same command on `jelly-plain.flows.json` shows "379,104 Moonflower, 379,104 Sunflower, 758,208 Sugar Cane"
  (x1.40).
- The swaps: `gh trace jelly-buff.flows.json --cycle 118 --plot 1` shows "Plot 1 script (onSession): harvested Sugar
  Cane at (1,1)" followed by "planted Cocoa Beans at (1,1)", then the same for Nether Wart.
- `gh run jelly-buff.flows.json`: metrics 256, 256 and 256 Jellybeans buffed, 1.76 Duskbloom used a day against 1.65
  without the script, 3.63M interpreter steps in 2,000 cycles on 3 plots (about 1,800 a cycle).

The older figure of about +23% Jellybean coins (October 2026) belongs to an older build. This script is a simplified
version of a tester's script and gives the same run, coin for coin.

**Harvest before full growth.** No policy harvests at a chosen stage. A spawned Magic Jellybean drops more every 12
stages (3 items at stage 36), and a spawned All-in Aloe can be harvested from stage 4. Leave the built-in harvest on;
it still takes the ones that reach full growth.

```js
const PICK_STAGE = 36;                     // Jellybean drops step up every 12 stages: 12, 24, 36, ...
let early = 0;

function onSession() {
  for (const p of plot.spawns("magic_jellybean")) {
    if (p.stage >= PICK_STAGE && !p.fullyGrown && p.harvest()) early++;
  }
  metric("picked early", early);
}
```

On the catalog's Jellybean layout (`M9MprTE0rNGDg8TEpEQw1kt0hEK9xKQkoAiQQBYjQl0SXB0Q6AEA`, one plot, `--stock plenty`)
`gh run` gave 5.29M a day and 822 early harvests against 4.90M without the script, and
`gh events jelly-early.flows.json --first --kind harvested --item magic_jellybean` shows the first ones at cycle 35
with "3 Magic Jellybean" each. The site's `break-at-stage` example (`gh docs examples break-at-stage`) does the same.
`gh compare plain=jelly-plain.flows.json early=bas.flows.json --seeds quick --every 1,4` found it better by 9.7% online
every cycle and 5.5% online every 4, because with logins every N cycles a plant is picked up to N − 1 stages late.

**Which threshold.** Use a multiple of 12: the drops step up only at 12, 24, 36 and so on, so a threshold between
two steps waits for nothing and loses. Start the comparison at 12, the lowest, which was best in both schedules
measured (3 plots of the catalog layout, `--stock plenty`, 5 seeds, 2026-11-22):

| Pick from stage | Every 1 | Every 4 | Effort per login at every 4 |
|---|---|---|---|
| never (waits for 120) | 14.76M | 14.23M | 7.6 |
| 12 | 18.87M (+28%) | 15.72M (+10.2%) | 36.3 |
| 24 | 16.79M (+13.8%) | 15.31M (+7.2%) | 23.5 |
| 36 | 16.06M (+8.9%) | 14.94M (+4.8%) | 17.4 |
| 18 (not a multiple of 12) | 13.29M (−10.2%) | 11.92M (−16.9%) | 28.7 |

Early picking costs work and inputs: at stage 12 the effort per login is almost five times the plain flow's, and
each harvest re-places the Duskbloom around it sooner. Give the player the effort beside the coins.

**Replace the built-in harvest.** `plot.disable("harvest")` at the top level, then harvest what you choose in
`onSession`; the site's `manual-harvest` example is the template. On the Chorus Fruit layout it gave exactly the
policy's result (13.32M a day online every 4), as it should: the example harvests what the built-in harvest would.
Change its condition to get a different result.

**Coordinate the plots from the controller.** The site's `coordinate` example moves plot 2 to its second step once the
shared inventory holds 20 Chloronite. Tried on a two-plot file (plot 1 the Chloronite layout, plot 2 a two-step flow)
with `--stock chloronite=0`: `gh events coord.flows.json --first --kind stepChanged` shows plot 2 moving at cycle 9,
and `inspect --vars` shows `shared.chloroniteGoal` and the log line "Enough Chloronite, switching plot 2 to step 2".
With Chloronite already in stock it switches at cycle 0, so test such a controller with the stock the player has.

Measured on older builds, kept as results (no sample was re-run):

- **Replace an input before it rots:** use the `placedUpkeep: "replaceBeforeDecay"` policy (see [flows.md](flows.md));
  a script that breaks and re-places a placed input in `afterSession` spends one item each time, since the old one has
  been through a tick.
- **Hybrid stop rule (Snoozling → Puffercloud):** rebuild the spawner only when no Puffercloud is growing on its cells,
  and stop starting new Pufferclouds after a stage limit (9 to 14 tested equal; 14 was used).
- **Regrow Aloe spawners** at once when an Aloe spot is harvested; delaying the regrow never helped.
- **Devourer roots:** break every root each session, put a ring input back only while a spot it touches is empty
  (`onlyReplaceForEmptyTargets`), and fill other free cells with cheap crops. That cut inputs by 21 to 31%.

## Debugging a script

A script that runs without errors but makes less than no script is the usual case. The method:

1. **`gh script check my.flows.json`** first: syntax errors, misspelled hooks (`onTik` gets "Did you mean onTick?"),
   debug tools and `pause()` (under `notes`). It cannot see run-time problems such as a wrong id or an action in an
   exit condition.
2. **Compare with the script switched off.** `gh flows make my.flows.json --script all=none --out noscript.flows.json`
   writes the same file without its plot scripts (`--script 2=none` for one plot); run both with the same seed.
   Random rolls repeat with the seed, so the difference is the script's doing.
3. **Find the first bad moment** with `gh events my.flows.json --first --kind destroyed,exploded,driedOut,debt` (or
   `--item`, `--text`). Read `run`'s `uptime.firstFailure` and `uptime.firstShortage` too; they name a cell and a cycle.
4. **Step through that cycle** with `gh trace my.flows.json --cycle N --plot P`: every script action is a stop such as
   "Plot 1 script (afterSession): broke Blastberry at (1,4)", with the events it caused under it. Add `--stops all` to
   see the hook stops and the game tick's phases.
5. **Look at the plot at that stop**: `gh inspect my.flows.json --cycle N --stop K --plot P --cell R,C` shows the
   cell in full (stage, water, decay, effects, special state such as "primed") just after stop K.
6. **Read the script's own state** with `gh inspect my.flows.json --cycle N --vars`: `scripts.variables` (each
   script's top-level variables, and `shared`), `scripts.metrics` and `scripts.lastLogLines` (up to 15 lines before
   cycle N, as "cycle 2, Plot 1: ..."). `run` prints `scripts.metrics`, the run's total `scripts.steps` and the last 8
   log lines (as "[cycle 2] plot:1 ..."; `warn()` lines read "warn: ..."). A script error or `pause()` appears in
   `run` as `stoppedEarly` and `scripts.stopped`, with the hook, cycle and line. `gh trace ... --cycle N` lists the
   lines logged during cycle N under `scriptLogThisCycle`, so a `log()` beside the suspect action shows up in the
   same output as the action. Log lines do not appear in `events`.
7. **Do not trust the script's own metric.** A metric counts what the script did, not whether it helped.

Two flows with a planted bug each are in [../assets/examples/](../assets/examples/) for trying the method (the file
names below are in that folder; `aloe-base.flows.json` is the Aloe flow without its script):

- **`aloe-bug.flows.json`** (an Aloe buff done wrong). It places the Blastberry in `afterSession`, one visit before the
  harvest, and breaks it on the next visit; a tick has passed, so the Blastberry has primed and explodes. On Normal
  it buys its Blastberries: `gh run aloe-bug.flows.json --cycles 500 --profile normal` gave 27.66M a day, against
  39.50M for `aloe-base.flows.json` (live prices of 2026-11-22). `gh events aloe-bug.flows.json --first --kind exploded
  --profile normal` finds cycle 13; `gh trace aloe-bug.flows.json --cycle 13 --plot 1 --profile normal` shows "broke
  Blastberry at (1,4)" causing "Blastberry exploded" and six destroyed neighbours, an Aloe among them; and `gh inspect
  aloe-bug.flows.json --cycle 13 --stop 35 --plot 1 --cell 1,4 --profile normal` shows the Blastberry "primed: breaking
  it blows up the 8 cells around it" just before. On Ironman with no Blastberries in stock the script does nothing at
  all (metric 0), which is its own lesson: check the metric is above 0 before reading anything else.
- **`duskbloom-water-bug.flows.json`** (watering only what the script cares about). `gh run
  duskbloom-water-bug.flows.json --cycles 500` gives 462k a day at 1.7% uptime, "first lacked its requirements at
  cycle 4"; `gh events duskbloom-water-bug.flows.json --first --kind driedOut` shows every Moonflower and Sunflower
  drying out at cycle 4. The script disabled `water` and waters only spawned Duskblooms; its "waterings" metric keeps
  rising, which is the red herring.

## Debug tools and the leaderboard

The debug tools (`debug.spawn`, `debug.setStage`, `debug.growUp`, `debug.setDecay`, `debug.give`, `forceEffects` and
the rest, all in `docs scripts`) build a situation at once instead of waiting for it, or measure what an effect is
worth before building the real thing. The leaderboard refuses them:

- `gh leaderboard check` refuses any mention of them in a script or `script` exit condition, even in code that never
  runs: `duskbloom-leaderboard.flows.json` in [../assets/examples/](../assets/examples/) has `if (TESTING)
  forceEffects(...)` with `TESTING = false` and is refused.
  A script with `"enabled": false` is not checked.
- Under the leaderboard rules (`gh run my.flows.json --rules ironman`) a debug call stops the script: "debug.give() is
  a debugging tool and isn't allowed under the leaderboard rules".
- **A leftover `pause()` or `fail()` passes the rules** (`leaderboard check` still says `"ok": true`), but the run
  stops when it is reached, which fails the seed and gets the flow rejected. `gh leaderboard check` lists every
  `pause()` and `fail()` call with its line under `wouldFailIfReached`, `gh script check` lists `pause()` under
  `notes`, and `gh leaderboard test my.flows.json` shows whether a seed reaches one ("Seed 1 failed: script pause:
  ... A failed seed gets the flow rejected."). Run the test before handing over a flow for submission.

Rules, testing and submitting are in [leaderboard.md](leaderboard.md).

## Limits

The per-call and per-condition step limits, nesting depth and other caps are in `docs scripts` (under `limits`), and
the leaderboard's budget of 100,000 interpreter steps per simulated cycle on average is in `gh leaderboard check`'s
output. What matters in practice:

- **The budget is rarely the problem.** The Shellfruit asset used 124,004 steps in 500 cycles on 3 plots (about 250 per
  cycle) and the Aloe buff 268,741 (about 540 per cycle; 271,741 with tool version 8f761c440ce2b05b); the Jellybean
  buff above, which walks every neighbour each session, about 1,800 per cycle. `run` prints the total as
  `scripts.steps`.
- **`plot.spawnChances(row, col)` costs about 2,000 steps per call** (measured: 2,019 steps for a run with one call
  against 16 without), so do not call it for every cell every cycle.
- **Host calls are cheap:** about 5 steps for a call such as `plot.isEmpty`, and about 11 for a `plot.place` plus
  `plot.breakAt` pair (measured 2026-11-21 by running 100 of them in one hook). An earlier edition of this file gave
  about 40 steps per host action; that figure belongs to an older build.
