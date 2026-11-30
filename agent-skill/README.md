# Agent skill

`skyshards-greenhouse/` is a skill for AI agents (Claude Code and the like): instructions that let an agent answer
a player's greenhouse questions by running the site's own engine on the player's computer.

It is not used by the site. `pnpm build` (scripts/build-agent.mjs) zips it with the freshly built
`greenhouse.mjs` placed at `scripts/greenhouse.mjs` and writes `public/agent/skyshards-greenhouse.zip`, so the
skill and its tool always come from the same build. Nothing links to it yet; the file is served at
`/agent/skyshards-greenhouse.zip`.

- Edit the Markdown here; don't add `scripts/greenhouse.mjs` (it is gitignored and replaced at build time).
- `src/agent/skill.test.ts` checks that every link in the skill resolves and every flows file in `assets/`
  passes `check`.
- The tool's source is `src/agent/`.
