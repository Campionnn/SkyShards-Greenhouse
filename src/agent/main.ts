/**
 * The agent CLI's dispatcher: finds the command, parses its options, prints the result.
 *
 * Contract with callers (an AI agent reads this output):
 * - stdout carries exactly one JSON document (or the text of `help` / `--format text`), nothing else.
 * - stderr carries progress and notes.
 * - exit code 0 = done; 1 = the command failed ({"error", "hint"} on stdout); 2 = bad usage.
 */
import { AGENT_BUILT, AGENT_VERSION, CliError, extraArgsHint, LEADERBOARD_ENGINE, flagOn, flagSpec, nearest, parseArgs, prettyJson, type Args, type Command, type Ctx, type OptionDoc } from "./core";
import { COMMANDS } from "./commands";

/** Options every command accepts. */
export const COMMON_OPTIONS: OptionDoc[] = [
  { flag: "--out FILE", help: "Also write the result JSON to FILE." },
  { flag: "--compact", help: "Print the JSON on one line instead of indented." },
  { flag: "--help", help: "Show this command's help." },
];

const TOPICS: Record<string, string[]> = {
  layout: [
    "A layout is one 10 x 10 plot: plants that stand there (inputs) and empty cells labelled with the mutation expected to spawn there (targets).",
    "Cells are [row, col], both 0 to 9. Row 0 is the top row, col 0 the left column. A plant or target bigger than 1 x 1 is named once, by its top-left cell.",
    "",
    "Wherever a command takes a layout it accepts any of:",
    "  a share code            7ZhBDoAgDAT...",
    "  a link carrying one     https://greenhouse.skyshards.com/designer?layout=CODE, https://api.skyshards.com/share/CODE",
    "  a JSON file, form 1     { \"inputs\": { \"wheat\": [[0,0],[0,2]] }, \"targets\": { \"gloomgourd\": [[0,1]] } }",
    "  a JSON file, form 2     { \"rows\": [\"aAa.......\", ... 10 strings of 10 ...], \"inputs\": { \"a\": \"wheat\" }, \"targets\": { \"A\": \"gloomgourd\" } }",
    "  -                       the same JSON, or a code, on stdin",
    "",
    "Optional in form 1: \"ground\": [{ \"ground\": \"sand\", \"row\": 3, \"col\": 4 }] for painted ground on cells nothing stands on.",
    "Kind ids are lower case with underscores (chorus_fruit); names in any case work too. \"data list\" prints every id.",
  ],
  output: [
    "Every command prints one JSON document on stdout. Progress and notes go to stderr, so piping stdout into a file gives clean JSON.",
    "On failure stdout holds { \"error\": \"...\", \"hint\": \"...\" } and the exit code is 1 (2 for a mistake in the command line).",
    "--out FILE writes the same JSON to a file as well. --compact prints it on one line.",
    "Numbers are rounded to a few significant digits. Rates are per simulated day (24 real hours of greenhouse time).",
  ],
};

/** What each shared option group is, for help headings and "help <group>". */
const GROUP_TITLE: Record<string, string> = {
  scenario: "Scenario options, what is simulated",
  prices: "Price options, for the normal profile",
  metric: "Measure options, what the number counts",
  measure: "Measure options, what the number counts",
  parallel: "Speed options",
};

/** "help <group>": every option of a shared group, in full. */
export function groupHelp(name: string, groups: Record<string, OptionDoc[]>, commands: readonly Command[], program: string): string {
  const users = commands.filter((c) => c.groups?.includes(name)).map((c) => c.name);
  return [GROUP_TITLE[name] ?? `${name} options`, "", ...optionLines(groups[name]), "", `Accepted by: ${users.join(", ")}.`, ...(name === "scenario" ? ["", `The same options give the same scenario in every command, so a number from "${program} run" can be explained with "events", "trace" and "inspect" by repeating them.`] : [])].join("\n");
}

function optionsOf(cmd: Command, groups: Record<string, OptionDoc[]>): OptionDoc[] {
  const out = [...(cmd.options ?? [])];
  for (const g of cmd.groups ?? []) {
    const list = groups[g];
    if (!list) throw new Error(`command ${cmd.name}: unknown option group ${g}`);
    out.push(...list);
  }
  return [...out, ...COMMON_OPTIONS];
}

function wrap(text: string, indent: number, width = 100): string[] {
  const out: string[] = [];
  let line = "";
  for (const word of text.split(/\s+/)) {
    if (line && line.length + 1 + word.length > width - indent) {
      out.push(line);
      line = word;
    } else line = line ? `${line} ${word}` : word;
  }
  if (line) out.push(line);
  return out;
}

/** Option names on as few lines as fit, never splitting one option across lines. */
function wrapFlags(flags: string[], width = 98): string[] {
  const out: string[] = [];
  let line = "";
  for (const f of flags) {
    if (line && line.length + 3 + f.length > width) {
      out.push(`  ${line}`);
      line = f;
    } else line = line ? `${line}   ${f}` : f;
  }
  if (line) out.push(`  ${line}`);
  return out;
}

function optionLines(options: readonly OptionDoc[]): string[] {
  const pad = Math.min(34, Math.max(...options.map((o) => o.flag.length)) + 2);
  return options.flatMap((o) => {
    const lines = wrap(o.help, pad + 2);
    const head = o.flag.length + 2 > pad ? [`  ${o.flag}`, `  ${" ".repeat(pad)}${lines[0]}`] : [`  ${o.flag.padEnd(pad)}${lines[0]}`];
    return [...head, ...lines.slice(1).map((l) => `  ${" ".repeat(pad)}${l}`)];
  });
}

export function commandHelp(cmd: Command, groups: Record<string, OptionDoc[]>, program: string): string {
  const lines = [`${cmd.name}: ${cmd.summary}`, "", "Usage:", ...cmd.usage.map((u) => `  ${program} ${u}`)];
  if (cmd.options?.length) lines.push("", "Options:", ...optionLines(cmd.options));
  // Shared groups are listed by name only: several commands take the same ones, and repeating
  // forty lines in every help page costs the reader more than one extra "help <group>".
  for (const g of cmd.groups ?? []) {
    lines.push("", `${GROUP_TITLE[g] ?? `${g} options`} (explained by "help ${g}"):`, ...wrapFlags(groups[g].map((o) => o.flag.replace(/ \.\.\.$/, ""))));
  }
  lines.push("", "Always available:", ...optionLines(COMMON_OPTIONS));
  if (cmd.notes?.length) lines.push("", ...cmd.notes.flatMap((n) => wrap(n, 0)));
  return lines.join("\n");
}

export function overview(commands: readonly Command[], program: string): string {
  const pad = Math.max(...commands.map((c) => c.name.length)) + 2;
  return [
    `SkyShards greenhouse tools (version ${AGENT_VERSION}${AGENT_BUILT ? `, built ${AGENT_BUILT.slice(0, 10)}` : ""})`,
    "The greenhouse.skyshards.com simulator, layout codes and solver, from the command line.",
    "",
    `Usage: ${program} <command> [arguments] [options]`,
    "",
    "Commands:",
    ...commands.map((c) => `  ${c.name.padEnd(pad)}${c.summary}`),
    "",
    `"${program} help <command>" shows a command's arguments and options.`,
    `"${program} help layout" explains how to give a layout; "${program} help scenario" lists the options that say what is simulated; "${program} help output" explains what is printed.`,
  ].join("\n");
}

/** The command named by the start of `argv` (two-word names win), and the rest of the arguments. */
export function findCommand(commands: readonly Command[], argv: readonly string[]): { cmd: Command; rest: string[] } | null {
  const two = argv.slice(0, 2).join(" ").toLowerCase();
  const one = (argv[0] ?? "").toLowerCase();
  const hit2 = argv.length >= 2 ? commands.find((c) => c.name === two) : undefined;
  if (hit2) return { cmd: hit2, rest: argv.slice(2) };
  const hit1 = commands.find((c) => c.name === one);
  return hit1 ? { cmd: hit1, rest: argv.slice(1) } : null;
}

export interface MainResult {
  code: number;
  stdout: string;
}

/** Run one command line. Never throws: a failure becomes {"error"} and a non-zero code. */
export async function main(argv: readonly string[], ctx: Ctx, program = "node greenhouse.mjs", commands: readonly Command[] = COMMANDS.list, groups: Record<string, OptionDoc[]> = COMMANDS.groups): Promise<MainResult> {
  const fail = (e: unknown): MainResult => {
    if (e instanceof CliError) return { code: e.code, stdout: prettyJson({ error: e.message, ...(e.hint ? { hint: e.hint } : {}), ...(e.extra ?? {}) }) };
    const message = e instanceof Error ? e.message : String(e);
    ctx.note(e instanceof Error && e.stack ? e.stack : message);
    return { code: 1, stdout: prettyJson({ error: `Unexpected error: ${message}`, hint: "This is a bug in the tool, not in your input. The stack trace is on stderr." }) };
  };
  try {
    const first = (argv[0] ?? "").toLowerCase();
    if (!argv.length || first === "--help" || first === "-h") return { code: 0, stdout: overview(commands, program) };
    if (first === "--version" || first === "version") return { code: 0, stdout: prettyJson({ name: "skyshards-greenhouse-agent", version: AGENT_VERSION, built: AGENT_BUILT || null, leaderboardEngine: LEADERBOARD_ENGINE }) };
    if (first === "help") {
      const rest = argv.slice(1);
      if (!rest.length) return { code: 0, stdout: overview(commands, program) };
      const topic = TOPICS[rest.join(" ").toLowerCase()];
      if (topic) {
        const related = commands.filter((c) => c.name.startsWith(`${rest[0].toLowerCase()} `));
        return { code: 0, stdout: [...topic, ...(related.length ? ["", "Commands:", ...related.map((c) => `  ${c.name}: ${c.summary}`)] : [])].join("\n") };
      }
      const found = findCommand(commands, rest);
      if (found) return { code: 0, stdout: commandHelp(found.cmd, groups, program) };
      if (rest.length === 1 && groups[rest[0].toLowerCase()]) return { code: 0, stdout: groupHelp(rest[0].toLowerCase(), groups, commands, program) };
      const group = commands.filter((c) => c.name.startsWith(`${rest[0].toLowerCase()} `));
      if (group.length) return { code: 0, stdout: [...group.map((c) => `${c.name}: ${c.summary}`), "", `"${program} help ${group[0].name}" shows one command's arguments and options.`].join("\n") };
      throw new CliError(`No command or help topic "${rest.join(" ")}".`, { code: 2, hint: `Run "${program} help" for the list.` });
    }
    const found = findCommand(commands, argv);
    if (!found) {
      const group = commands.filter((c) => c.name.startsWith(`${first} `));
      if (group.length) {
        const subs = group.map((c) => c.name.slice(first.length + 1));
        const typed = argv[1] && !argv[1].startsWith("-") ? argv[1] : null;
        const near = typed ? nearest(typed, subs) : null;
        throw new CliError(typed ? `"${first}" has no subcommand "${typed}".` : `"${first}" needs a subcommand.`, { code: 2, hint: `${near ? `Did you mean "${first} ${near}"? ` : ""}Subcommands: ${subs.join(", ")}.` });
      }
      throw new CliError(`Unknown command "${argv[0]}".`, { code: 2, hint: `Run "${program} help" for the list.` });
    }
    const { cmd, rest } = found;
    const options = optionsOf(cmd, groups);
    // The same scenario options are passed to one command after another; a command that values
    // nothing (events, trace, inspect, check, flows make) takes the price options and ignores them.
    const unusedPrices = cmd.groups?.includes("scenario") && !cmd.groups.includes("prices") ? (groups.prices ?? []) : [];
    options.push(...unusedPrices);
    // Fail at build/test time, not for a user: every documented option must parse.
    for (const o of options) flagSpec(o.flag);
    let args: Args;
    try {
      args = parseArgs(rest, options);
    } catch (e) {
      // An option this command does not have, but other commands do: say which, so it is clear the
      // option is real and simply does not belong here.
      const m = e instanceof CliError && e.code === 2 && !/^Did you mean/.test(e.hint ?? "") ? /^Unknown option --([a-z0-9-]+)\.$/.exec(e.message) : null;
      if (m) {
        const owners = commands.filter((c) => c !== cmd && optionsOf(c, groups).some((o) => flagSpec(o.flag).name === m[1])).map((c) => c.name);
        if (owners.length) {
          const list = owners.length > 6 ? `${owners.slice(0, 6).join(", ")} and ${owners.length - 6} more` : owners.join(", ");
          throw new CliError(`--${m[1]} is not an option of "${cmd.name}".`, { code: 2, hint: `It belongs to: ${list}. Leave it out here. "${program} ${cmd.name} --help" lists this command's options.` });
        }
      }
      throw e;
    }
    if (flagOn(args, "help")) return { code: 0, stdout: commandHelp(cmd, groups, program) };
    const ignored = unusedPrices.map((o) => flagSpec(o.flag).name).filter((n) => n in args.flags);
    if (ignored.length) {
      ctx.note(`${cmd.name}: ${ignored.map((n) => `--${n}`).join(", ")} ${ignored.length === 1 ? "is" : "are"} not used here (this command does not put a coin value on anything).`);
      for (const n of ignored) delete args.flags[n];
    }
    let result: unknown;
    try {
      result = await cmd.run(ctx, args);
    } catch (e) {
      // "takes one flows file" with extra arguments that look like a value PowerShell split at its commas.
      if (e instanceof CliError && e.code === 2 && args._.length > 1 && / takes (one|no) /.test(e.message)) {
        const more = extraArgsHint(args._.slice(1));
        if (more) throw new CliError(e.message, { code: 2, hint: `${e.hint ? `${e.hint} ` : ""}${more.trim()}`, extra: e.extra });
      }
      throw e;
    }
    const text = typeof result === "string" ? result : flagOn(args, "compact") ? JSON.stringify(result) : prettyJson(result);
    const out = args.flags.out;
    if (typeof out === "string") {
      ctx.writeText(ctx.resolve(out), `${text}\n`);
      ctx.note(`Wrote ${ctx.resolve(out)}`);
    }
    return { code: 0, stdout: text };
  } catch (e) {
    return fail(e);
  }
}
