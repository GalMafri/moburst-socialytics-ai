#!/usr/bin/env node
// Copies the modules both thought leadership functions use from
// supabase/functions/thought-leadership (the source) into
// thought-leadership-jobs at the same path, each under a one-line header.
// A function may import only its own folder and _shared, so each keeps a copy.
// supabase/tests/thought-leadership/sharedCopies.test.ts fails when a copy differs.
//   node scripts/tl-copy-shared.mjs
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

export const SHARED = ["common.ts", "http.ts", "jobs.ts", "reader.ts", "proof/normalise.ts"];

const functionsDir = join(dirname(fileURLToPath(import.meta.url)), "..", "supabase", "functions");
export const sourcePath = (path) => join(functionsDir, "thought-leadership", path);
export const copyPath = (path) => join(functionsDir, "thought-leadership-jobs", path);
export const header = (path) => `// Copy of thought-leadership/${path}; edit the source and run scripts/tl-copy-shared.mjs\n`;
export const copyOf = (path) => header(path) + readFileSync(sourcePath(path), "utf8");

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  for (const path of SHARED) {
    mkdirSync(dirname(copyPath(path)), { recursive: true });
    writeFileSync(copyPath(path), copyOf(path));
    console.log(`copied thought-leadership/${path}`);
  }
}
