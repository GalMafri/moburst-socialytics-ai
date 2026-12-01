// Tailwind's line-clamp-N works by setting display: -webkit-box. A display
// utility on the same element (block, flex, grid, inline...) wins in the
// generated CSS and the clamp silently stops: Gilad Bechar's thought
// leadership cards showed 3-line titles on 1 Dec 2026 because the title span
// carried both "line-clamp-2" and "block". jsdom computes no Tailwind, so a
// render test cannot see it; this scans every class list in the app instead
// and fails when one mixes the two. A responsive or state variant
// (md:block, group-hover:flex) is a deliberate switch and is allowed.

import { describe, expect, it } from "vitest";
import { readdirSync, readFileSync, statSync } from "fs";
import { join, relative } from "path";

const ROOT = join(__dirname, "..", "..");

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return name === "test" ? [] : files(path);
    return /\.tsx?$/.test(name) ? [path] : [];
  });
}

const DISPLAY = new Set(["block", "inline-block", "inline", "flex", "inline-flex", "grid", "inline-grid", "table", "contents", "flow-root"]);

/** Every quoted string in the file that holds a line-clamp-N class, with its line. */
function clampStrings(text: string): Array<{ line: number; value: string }> {
  const out: Array<{ line: number; value: string }> = [];
  for (const m of text.matchAll(/(["'`])((?:(?!\1)[^\n])*\bline-clamp-\d(?:(?!\1)[^\n])*)\1/g)) {
    out.push({ line: text.slice(0, m.index).split("\n").length, value: m[2] });
  }
  return out;
}

/** Display classes on an element that is itself clamped (a variant such as [&>span]:line-clamp-1 clamps another element). */
function clampConflicts(value: string): string[] {
  const tokens = value.split(/\s+/);
  if (!tokens.some((token) => /^line-clamp-\d$/.test(token))) return [];
  return tokens.filter((token) => DISPLAY.has(token));
}

describe("line-clamp is never cancelled by a display class", () => {
  it("finds the conflict it guards against", () => {
    expect(clampConflicts("t-h4 line-clamp-2 block min-h-[44px]")).toEqual(["block"]);
    expect(clampConflicts("t-body line-clamp-3 flex-1 md:block")).toEqual([]);
    expect(clampConflicts("flex h-10 w-full [&>span]:line-clamp-1")).toEqual([]);
  });

  it("has no class list mixing line-clamp-N with block, flex, grid or inline", () => {
    const hits = files(join(ROOT, "src")).flatMap((path) => {
      const text = readFileSync(path, "utf8");
      return clampStrings(text)
        .filter((s) => clampConflicts(s.value).length > 0)
        .map((s) => `${relative(ROOT, path)}:${s.line}: "${s.value}"`);
    });
    expect(hits).toEqual([]);
  });
});
