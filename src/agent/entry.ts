// Node entry of the agent CLI (scripts/build-agent.mjs -> public/agent/greenhouse.mjs).
// On the main thread it runs one command line; started as a worker thread it runs engine tasks.
import { fileURLToPath } from "node:url";
import { main } from "./main";
import { nodeCtx, onMainThread, workerLoop } from "./node";

if (!onMainThread()) {
  workerLoop();
} else {
  const major = Number(process.versions.node.split(".")[0]);
  if (major < 20) {
    process.stdout.write(`${JSON.stringify({ error: `Node ${process.versions.node} is too old: this tool needs Node 20 or newer.`, hint: "Install the current LTS from https://nodejs.org/ and run the command again." }, null, 2)}\n`);
    process.exitCode = 2;
  } else {
    const self = fileURLToPath(import.meta.url);
    // Run from source (tsx, tests) there is no bundle to start workers from.
    const bundled = /\.mjs$/i.test(self);
    main(process.argv.slice(2), nodeCtx(bundled ? self : null)).then(
      ({ code, stdout }) => {
        process.stdout.write(`${stdout}\n`);
        process.exitCode = code;
      },
      (e) => {
        process.stdout.write(`${JSON.stringify({ error: e instanceof Error ? e.message : String(e) })}\n`);
        process.exitCode = 1;
      }
    );
  }
}
