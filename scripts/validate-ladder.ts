/**
 * Validates ladder JSON files (README section 14). The private content
 * repository runs this in CI before ladders are loaded.
 *
 * Usage: npm run content:validate -- path/to/ladder.json [...]
 */
import { readFileSync } from "node:fs";
import { validateLadder } from "../src/server/content.ts";

const files = process.argv.slice(2);
if (files.length === 0) {
  console.error("Usage: npm run content:validate -- <ladder.json> [...]");
  process.exit(2);
}
let failed = 0;
for (const file of files) {
  let data: unknown;
  try {
    data = JSON.parse(readFileSync(file, "utf8"));
  } catch (e) {
    console.error(`${file}: cannot read JSON (${(e as Error).message})`);
    failed++;
    continue;
  }
  const result = validateLadder(data);
  if (result.ok) console.log(`${file}: ok`);
  else {
    failed++;
    for (const err of result.errors) console.error(`${file}: ${err}`);
  }
}
process.exit(failed ? 1 : 0);
