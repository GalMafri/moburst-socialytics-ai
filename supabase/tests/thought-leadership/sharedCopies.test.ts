// @vitest-environment node
// The modules both thought leadership functions use: the source lives in
// thought-leadership and thought-leadership-jobs keeps a copy at the same
// path, because a function may import only its own folder and _shared.
// scripts/tl-copy-shared.mjs writes the copies; each must be its header and
// the source, byte for byte.
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { describe, expect, it } from "vitest";
import { functionsDir } from "../paths.ts";
import { copyOf, copyPath, header, SHARED } from "../../../scripts/tl-copy-shared.mjs";

const FILES = ["common.ts", "http.ts", "jobs.ts", "reader.ts", "proof/normalise.ts"];
const AGAIN = "edit the source in thought-leadership and run node scripts/tl-copy-shared.mjs to copy it again";

const tree = (fn: string): string[] => {
  const root = join(functionsDir, fn);
  const walk = (dir: string): string[] => readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? walk(path) : [relative(root, path).split(sep).join("/")];
  });
  return walk(root);
};

describe("thought leadership shared copies", () => {
  it("are the files the copy script copies", () => {
    expect([...SHARED].sort()).toEqual([...FILES].sort());
  });

  it.each(FILES)("thought-leadership-jobs/%s is its header and the source, byte for byte", (path) => {
    expect(existsSync(copyPath(path)), `thought-leadership-jobs/${path} is missing: ${AGAIN}`).toBe(true);
    const copy = readFileSync(copyPath(path), "utf8");
    expect(copy.startsWith(header(path)), `thought-leadership-jobs/${path} has lost its header: ${AGAIN}`).toBe(true);
    expect(copy === copyOf(path), `thought-leadership-jobs/${path} differs from thought-leadership/${path}: ${AGAIN}`).toBe(true);
  });

  it("lists every file the two folders both have", () => {
    const jobs = new Set(tree("thought-leadership-jobs"));
    const both = tree("thought-leadership").filter((f) => jobs.has(f) && f !== "index.ts");
    expect(both.sort(), "a file at the same path in both folders is a copy: add it to FILES here and to SHARED in scripts/tl-copy-shared.mjs").toEqual([...FILES].sort());
  });
});
