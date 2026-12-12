// Run the story with you watching: it prints a console link, waits for you to open it, and when the agent
// hands you the screen, you look and press "Done, hand back".
//
//   npm install
//   export CAPSULATE_API_KEY="cap_live_..."   # dashboard: Settings, API and Keys
//   npm start
//
// The link is a credential for that capsule until it ends: open it yourself, do not paste it anywhere.

import { Capsulate } from "@capsulate/sdk";
import { runStory } from "./story.js";

if (!process.env.CAPSULATE_API_KEY) {
  console.error("Set CAPSULATE_API_KEY first (dashboard: Settings, API and Keys).");
  process.exit(1);
}

const cap = new Capsulate({
  apiKey: process.env.CAPSULATE_API_KEY,
});
const t0 = Date.now();
const log = (line: string) => console.log(`[${((Date.now() - t0) / 1000).toFixed(1).padStart(5)} s] ${line}`);

try {
  await runStory(
    cap,
    {
      async onLink(url) {
        console.log(`\nOpen the live screen now (a control link):\n\n  ${url}\n`);
        log("waiting 20 s for you to open it...");
        await new Promise((r) => setTimeout(r, 20_000));
      },
      log,
      answer: (name, value) => log(`${name}: ${JSON.stringify(value)}`),
    },
  );
  console.log("\nverified: the report came back with the checkpoint.");
} catch (e) {
  console.error(`FAIL: ${e instanceof Error ? e.message : String(e)}`);
  process.exit(1);
}
