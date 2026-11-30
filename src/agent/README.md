# The agent CLI (`src/agent`)

A command-line front end to the site's own engine, for AI agents and anyone with Node. It is bundled
by `scripts/build-agent.mjs` (part of `pnpm build`) into **one file**, `public/agent/greenhouse.mjs`,
which the site serves at `https://greenhouse.skyshards.com/agent/greenhouse.mjs` next to
`/agent/index.json` (version, size, SHA-256). A player's agent downloads that file and runs
`node greenhouse.mjs <command>`: no browser, no dependencies, Node 20+.

It reuses the app's code instead of copying it, so a number from the CLI is the number the page shows:

| Need | Module used |
|---|---|
| Simulate | `src/simulator` (`createEngine`, `run`, `replayCycle`, `sanityCheck`, `analyse`) |
| Read a flows file | `components/simulator/scenarioEdit.ts` `importFlows` (the page's own import) |
| Sweep over online frequencies | `components/simulator/frequency/sweep.ts` |
| Bazaar valuation | `simulator/economy/valuation.ts`, `components/simulator/bazaarFormat.ts` |
| Event and stop sentences | `components/simulator/format.ts`, `page/stopText.ts` |
| Layout codes | `utilities/designEncoding.ts` |
| Leaderboard test and ranking | `src/leaderboard` (`verify.ts`, `view.ts`, `rules.ts`) |
| Stats import | `services/playerImport.ts` (parsing only; the CLI does its own fetch) |

Nothing in the app imports `src/agent`, and `src/agent` is not part of the leaderboard verify bundle,
so it cannot change a page or `ENGINE_VERSION`. The build fails if the bundle pulls in a `.tsx` file
or React: a helper the CLI needs must live in a React-free `.ts` module.

## Layout

| File | What |
|---|---|
| `entry.ts` | Node entry: runs one command line, or (as a worker thread) engine tasks |
| `node.ts` | The real `Ctx`: files, fetch, child processes, worker threads |
| `main.ts` | Dispatch, option parsing against each command's documented options, help text |
| `core.ts` | `Command`, `Ctx`, `CliError`, argument helpers, id lookup, number and JSON formatting |
| `layout.ts` | Layout JSON forms, codes, links, pictures |
| `scenario.ts` | The scenario options (`--every`, `--stats`, `--stock`, ...) -> the `Scenario` to simulate |
| `prices.ts` | Bazaar prices (live or from a file) |
| `report.ts` | A finished run -> the numbers reported |
| `tasks.ts` | Plain-data engine jobs (one simulation each), runnable on worker threads |
| `catalog.ts` | One producer layout (or flow) per mutation, for `upkeep` and `data layouts` |
| `commands/*.ts` | The commands, grouped; `commands/index.ts` lists them in help order |
| `testCtx.ts` | An in-memory `Ctx` and `cli()` for tests |

## Conventions (a command must follow all of them)

1. **A command is data plus one function.** Export a `Command` (`core.ts`) with `name`, `summary`,
   `usage`, `options`, optional `groups` (`scenario`, `prices`, `metric`) and `notes`, and
   `run(ctx, args)`. Add it to its file's exported list; `commands/index.ts` picks the list up.
2. **Every option is documented or it does not parse.** `main.ts` parses arguments against the
   command's `options` (+ groups + the common ones), so an option that is not in the list is an
   "Unknown option" error with the nearest name. Read options only through the helpers in
   `core.ts` (`flag`, `flagOn`, `flagList`, `intFlag`, `numFlag`, `choiceFlag`, `pairs`).
3. **One JSON document out.** `run` returns a JSON-serialisable value; `main` prints it. Never write
   to stdout. Progress and notes go through `ctx.note` (stderr).
4. **Errors are `CliError`.** `usage(message, hint)` for a mistake in the command line (exit 2),
   `new CliError(message, { hint })` for anything else the caller can act on (exit 1). The message
   says what is wrong; the hint says what to do. Never throw a bare `Error` for an expected failure,
   and never return `{ error }` from `run`.
5. **All I/O goes through `ctx`.** No `node:` imports outside `node.ts`, `entry.ts` and `testCtx.ts`;
   no `process`, `console`, `Date.now()`, `Math.random()` or global `fetch` in a command. That is what
   lets tests run a command with no process and no network.
6. **Accept what a person would type.** Ids or names (`kindId`, `mutationId`, `itemId`), any layout
   form (`layoutArg`), `-` for stdin, a BOM at the start of a file.
7. **Output is for a reader with limited attention.** Lead with the answer; round with `sig` / `dp`;
   use the reader's words for keys (`coinsPerDay`, not `cpd`); leave out empty sections; cap long
   lists and say how many were left out; give percentages as numbers in a key ending in `Percent`.
   Say what a number means in the command's `notes`, not in the output.
8. **Say what produced a number.** A command that simulates includes `setup` (`Setup.describe` from
   `scenarioFromArgs`), the cycles and the seeds.
9. **Deterministic.** The same command line gives the same result, except for commands that read
   the network (`prices`, `leaderboard`, `stats`, `doctor`, `update`).
10. **Tests sit next to the code** (`*.test.ts`, Vitest, `testCtx` + `cli`). Test the command through
    `cli([...])`, and test numbers against the engine or the page helper they must equal.

## Build and check

```powershell
pnpm build:agent                         # public/agent/greenhouse.mjs + index.json
node scripts/build-agent.mjs --out tmp/agent   # a scratch copy
node public/agent/greenhouse.mjs help
npx vitest run src/agent
npx tsc -b; npx eslint src/agent
```

`public/agent/` is generated and gitignored; `pnpm build` regenerates it before `vite build` copies
`public/` into `dist/`. `public/_headers` gives `/agent/*` a short cache, open CORS and `noindex`.
