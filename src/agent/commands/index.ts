/**
 * Every command of the agent CLI, in the order `help` lists them, and the option groups commands
 * share. To add a command: export it from a file in this folder and add it to that file's list.
 */
import { JOBS_OPTION, type Command, type OptionDoc } from "../core";
import { PRICE_OPTIONS } from "../prices";
import { MEASURE_OPTIONS, METRIC_OPTIONS } from "../report";
import { SCENARIO_OPTIONS } from "../scenario";
import { DATA_COMMANDS } from "./data";
import { DEBUG_COMMANDS } from "./debug";
import { DOCS_COMMANDS, setHelpSource } from "./docs";
import { FLOWS_COMMANDS } from "./flows";
import { LAYOUT_COMMANDS } from "./layout";
import { LEADERBOARD_COMMANDS } from "./leaderboard";
import { NETWORK_COMMANDS } from "./network";
import { PLAN_COMMANDS } from "./plan";
import { RANK_COMMANDS } from "./rank";
import { SETUP_COMMANDS } from "./setup";
import { SIM_COMMANDS } from "./sim";
import { SOLVER_COMMANDS } from "./solver";
import { UPKEEP_COMMANDS } from "./upkeep";

const groups: Record<string, OptionDoc[]> = {
  scenario: SCENARIO_OPTIONS,
  prices: PRICE_OPTIONS,
  metric: METRIC_OPTIONS,
  measure: MEASURE_OPTIONS,
  parallel: [JOBS_OPTION],
};

const list: Command[] = [
  ...SETUP_COMMANDS, // doctor, update
  ...LAYOUT_COMMANDS, // layout show / check / edit
  ...DATA_COMMANDS, // data list / show / effects
  ...FLOWS_COMMANDS, // flows show / make, script check
  ...SIM_COMMANDS, // check, run, sweep, compare
  ...UPKEEP_COMMANDS, // upkeep
  ...RANK_COMMANDS, // rank
  ...DEBUG_COMMANDS, // events, trace, inspect
  ...SOLVER_COMMANDS, // solver install, solve
  ...LEADERBOARD_COMMANDS, // leaderboard test / list / get
  ...PLAN_COMMANDS, // plan
  ...NETWORK_COMMANDS, // prices, stats import
  ...DOCS_COMMANDS, // docs <topic>
];

// "docs --find" also searches every command's own options and notes (shared option groups included).
setHelpSource(() => [...list, ...Object.entries(groups).map(([name, options]): Command => ({ name, summary: "", usage: [], options, run: () => null }))]);

export const COMMANDS = { list, groups };
