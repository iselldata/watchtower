#!/usr/bin/env node
// Commands for the Telegram topic list. See the README, "One topic per app".
//   npx watchtower-topic list
//   npx watchtower-topic add Passa 9
//   npx watchtower-topic delete 12 13 14
import { readFileSync } from "node:fs";
import { createInterface } from "node:readline/promises";
import { topicCommand } from "../dist/topic.js";

const rl = createInterface({ input: process.stdin, output: process.stdout });
const code = await topicCommand(process.argv.slice(2), {
  env: process.env,
  fetch,
  ask: (q) => rl.question(q),
  print: (t) => console.log(t),
  readFile: (p) => { try { return readFileSync(p, "utf8"); } catch { return undefined; } },
});
rl.close();
process.exit(code);
