// What the /ai page offers: the prompt a player pastes into their agent, and the published files
// (scripts/build-agent.mjs writes them to /agent/ on every build: agent-skill/INSTALL.md becomes
// install.md, agent-skill/skyshards-greenhouse becomes the zip).

export const AGENT_PAGE_PATH = "/ai";

export const INSTALL_URL = "https://greenhouse.skyshards.com/agent/install.md";
export const SKILL_ZIP_PATH = "/agent/skyshards-greenhouse.zip";
export const INSTALL_PATH = "/agent/install.md";

/** The one thing a player copies. The agent fetches the URL and follows the steps there. */
export const INSTALL_PROMPT = `Install the SkyShards Greenhouse skill by following the instructions at ${INSTALL_URL}`;

/** Questions to try once it is installed. */
export const EXAMPLE_QUESTIONS = [
  "I'm on Ironman with max stats and log in every 3 hours. What should I run on my three plots?",
  "Import my stats (username Steve) and find the best ranked layout I can start today.",
  "Design a Duskbloom layout for the cells I've unlocked and test it against the ranked ones.",
  "Here's my flows file. Why does plot 2 make less than the others?",
  "I'm away for three days. What should I leave planted?",
];
