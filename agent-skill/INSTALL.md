# Install the SkyShards Greenhouse skill

These steps are for an AI agent (Claude Code, Codex, Gemini CLI, Cursor, GitHub Copilot, OpenCode and the like)
whose user asked to set up the SkyShards Greenhouse skill from greenhouse.skyshards.com. The skill lets you answer
Hypixel SkyBlock Greenhouse questions by running the site's own simulator on this computer: design layouts, build and
debug flows, test them over days of game time, and compare them with the layouts ranked on the site.

Follow the steps in order. Say in a sentence what you are doing at each step. Ask the user before you install any
program (Node.js, Python).

## 1. Check Node.js

Run `node --version`. It must be 20 or newer.

If Node.js is missing or older, tell the user the skill needs it and ask before installing it. With their yes, install
the current LTS:

- Windows: `winget install OpenJS.NodeJS.LTS`
- macOS: `brew install node`, or the installer from https://nodejs.org/
- Linux: the distribution's `nodejs` package when it is 20 or newer, otherwise the installer from https://nodejs.org/

Then open a new terminal so `node` is found, and check again.

## 2. Pick the skills folder

Use the folder your own harness reads personal skills from:

| Harness | Option for step 3 | Folder |
|---|---|---|
| Claude Code | `--for claude` | `~/.claude/skills` |
| Codex, Gemini CLI, Cursor, GitHub Copilot, OpenCode and most others that support Agent Skills | `--for agents` | `~/.agents/skills` |
| Another harness with a known skills folder | `--dir <that folder>` | that folder |

Install in one folder only: a harness that reads both folders would list the skill twice. If your harness has no
skills at all, use `--dir ~/skyshards` and see step 5.

## 3. Download the tool and install the skill

Run these two commands in a temporary folder. They work in bash, zsh, PowerShell and cmd:

```
node -e "fetch('https://greenhouse.skyshards.com/agent/greenhouse.mjs').then(r=>r.ok?r.arrayBuffer():Promise.reject(new Error('HTTP '+r.status))).then(b=>require('fs').writeFileSync('greenhouse.mjs',Buffer.from(b)))"
node greenhouse.mjs skill install --for claude
```

Use the option from step 2 in place of `--for claude`. The second command downloads the skill (about 500 KB),
checks it against the SHA-256 published in https://greenhouse.skyshards.com/agent/index.json, and unpacks it to
`<skills folder>/skyshards-greenhouse`. It replaces an older copy of this skill there and refuses to touch a folder
that holds anything else. Its result gives the folder and, under `tool`, the command that runs the installed tool.

Then delete the temporary `greenhouse.mjs`.

## 4. Check the computer

Run `doctor` with the installed tool (the `tool` command from step 3):

```
node "<skills folder>/skyshards-greenhouse/scripts/greenhouse.mjs" doctor
```

`ready.simulating` should be true: designing, simulating and testing flows work from here. `ready.solving` stays
false until the local solver is installed. Leave that for now: the skill installs it, with the user's permission, the
first time a new layout has to be found (it needs Python and downloads about 100 MB).

## 5. Finish

Tell the user:

- The skill is installed, and where.
- Most harnesses list a new skill from their next session: ask them to start a new one (in Gemini CLI,
  `/skills reload` also works).
- They can then ask in plain words, for example: "I'm on Ironman with max stats and log in every 3 hours. What
  should I run on my three plots?", "Import my stats (username Steve) and find the best ranked flow I can start
  today", or "Why does plot 2 of this flow make less than the others?"

If your harness has no skills: read `<skills folder>/skyshards-greenhouse/SKILL.md` now and follow it for the rest of
this conversation, and tell the user to start later conversations with "Read
<skills folder>/skyshards-greenhouse/SKILL.md and follow it."

## Updating

The installed tool's `doctor` says when a newer release is published. `update`, run with the installed tool, replaces
the whole skill folder (instructions and tool):

```
node "<skills folder>/skyshards-greenhouse/scripts/greenhouse.mjs" update
```

Following these steps again does the same.

## What the skill does on this computer

- Everything runs locally. The tool goes online only to import a player's stats by username, read the public layout
  rankings, fetch Bazaar prices and check for updates.
- It never logs in and never submits anything to the leaderboard.
- When the local solver finds a layout, it offers the layout (the cells, targets, settings and the layout itself,
  nothing about the user) to the site's shared cache of solutions. The skill tells the user once; `--no-contribute`
  turns it off.
- The solver and its Python environment live in `~/.skyshards-greenhouse`. To uninstall, delete that folder and the
  skill folder.
