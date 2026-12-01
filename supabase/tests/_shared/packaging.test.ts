// @vitest-environment node
// What a deploy packages: a function's own folder and _shared, never another
// function's folder (mcp failed to deploy on 2 Nov 2026 because it imported
// ../api/store.ts). For every function, every local file its index.ts reaches
// (imports and re-exports, type-only and dynamic ones included) must exist
// and sit in that function's folder or in _shared.
//
// The graph is read with TypeScript's preProcessFile, so the check needs no
// Deno and runs in CI. Where Deno is installed, the mcp and api graphs are
// also read with `deno info --json` and must be exactly the same files, so the
// reader cannot drift from what Deno resolves.
import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { describe, expect, it } from "vitest";
import { functionsDir } from "../paths.ts";

const functions = readdirSync(functionsDir, { withFileTypes: true }).filter((d) => d.isDirectory() && d.name !== "_shared").map((d) => d.name).sort();
const rel = (file: string) => relative(functionsDir, file).split(sep).join("/");

/** Every local file reachable from a function's index.ts, and the relative imports that resolve to nothing. */
function localGraph(fn: string): { files: string[]; missing: string[] } {
  const seen = new Set<string>();
  const missing: string[] = [];
  const queue = [join(functionsDir, fn, "index.ts")];
  while (queue.length) {
    const file = queue.pop()!;
    if (seen.has(file)) continue;
    seen.add(file);
    const { importedFiles } = ts.preProcessFile(readFileSync(file, "utf8"), true, true);
    for (const { fileName } of importedFiles) {
      if (!fileName.startsWith("./") && !fileName.startsWith("../")) continue; // URLs, npm:, jsr: and node: are fetched, not packaged
      const target = resolve(dirname(file), fileName);
      if (existsSync(target)) queue.push(target);
      else missing.push(`${rel(file)} -> ${fileName}`);
    }
  }
  return { files: [...seen].map(rel).sort(), missing };
}

const outside = (fn: string, files: string[]) => files.filter((f) => !f.startsWith(`${fn}/`) && !f.startsWith("_shared/"));

// A deploy uploads the function's folder and all of _shared as they are, and
// refuses an upload over about 4.5 MB (run-scheduled-jobs, mcp and api at
// 4.6 MB on 3 Nov 2026, from 1.1 MB of fixtures in _shared). Test data lives
// in supabase/fixtures and tests in supabase/tests (1.25 MB of tests sat in
// _shared on 9 Nov 2026); the budget leaves room under the limit.
const UPLOAD_BUDGET = 4_000_000;
function bytesUnder(dir: string): number {
  return readdirSync(dir, { withFileTypes: true }).reduce((sum, d) => {
    const path = join(dir, d.name);
    return sum + (d.isDirectory() ? bytesUnder(path) : d.isFile() ? statSync(path).size : 0);
  }, 0);
}
function fixtureFolders(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).filter((d) => d.isDirectory()).flatMap((d) => {
    const path = join(dir, d.name);
    return d.name === "fixtures" ? [rel(path)] : fixtureFolders(path);
  });
}

describe("deploy packaging", () => {
  it("covers every function folder", () => {
    expect(functions.length).toBeGreaterThan(30);
    expect(functions).toEqual(expect.arrayContaining(["api", "mcp"]));
    for (const fn of functions) expect(existsSync(join(functionsDir, fn, "index.ts")), fn).toBe(true);
  });

  it.each(functions)("%s imports only its own folder and _shared, and every import resolves", (fn) => {
    const { files, missing } = localGraph(fn);
    expect(missing).toEqual([]);
    expect(outside(fn, files)).toEqual([]);
  });

  // Half of an emoji in a request body is refused by the database ("Empty or
  // invalid json") and by the Messages API. Both boundaries drop it in one
  // place each (supabase.ts, anthropic.ts), so no function may go around them.
  const sources = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((d) => {
    const path = join(dir, d.name);
    if (d.isDirectory()) return sources(path);
    return d.isFile() && d.name.endsWith(".ts") && !/\.test\.ts$|fake/.test(d.name) ? [path] : [];
  });
  // The address itself is written once, in the paying desk's provider
  // registry (_shared/cost); anthropic.ts is the one module that sends to it.
  it("reaches the Anthropic API only through _shared/anthropic.ts", () => {
    const named = sources(functionsDir).filter((f) => readFileSync(f, "utf8").includes("api.anthropic.com")).map(rel);
    expect(named).toEqual(["_shared/cost/registry.ts"]);
    const sends = sources(functionsDir).filter((f) => !/^_shared\/(cost|paid)\//.test(rel(f))).filter((f) => /\.(?:fetch|record)\(\s*[^,]+,\s*["']anthropic["']/.test(readFileSync(f, "utf8"))).map(rel);
    expect(sends).toEqual(["_shared/anthropic.ts"]);
  });
  it("makes every Supabase client through _shared/supabase.ts", () => {
    const own = sources(functionsDir).filter((f) => /import\s*\{[^}]*\bcreateClient\b[^}]*\}\s*from\s*["'](?:https:\/\/esm\.sh\/|npm:|jsr:)@supabase\/supabase-js/.test(readFileSync(f, "utf8"))).map(rel);
    expect(own).toEqual(["_shared/supabase.ts"]);
  });

  it("keeps test data out of the deployed folders", () => {
    expect(fixtureFolders(functionsDir)).toEqual([]);
  });

  // The exceptions are _shared/api and _shared/cost: those cores are copied
  // verbatim from AdVisor with their tests, and CORE.sha256 covers both, so
  // their tests stay where the sync puts them.
  it("keeps tests out of the deployed folders", () => {
    const tests = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((d) => {
      const path = join(dir, d.name);
      if (d.isDirectory()) return tests(path);
      return /\.(test|spec)\.tsx?$|\.snap$/.test(d.name) ? [rel(path)] : [];
    });
    expect(tests(functionsDir)).toEqual([]);
  });

  // Every function carries all of _shared, so a function near the limit is a
  // deploy away from failing (run-scheduled-jobs had 137 KB left on 1 Dec
  // 2026). Each keeps at least HEADROOM free; `node scripts/function-sizes.mjs`
  // lists the sizes.
  const HEADROOM = 150_000;
  it("keeps every function's upload at least 150 KB under the deploy limit", () => {
    const shared = bytesUnder(join(functionsDir, "_shared"));
    const near = functions.map((fn) => ({ fn, bytes: shared + bytesUnder(join(functionsDir, fn)) })).filter((u) => u.bytes > UPLOAD_BUDGET - HEADROOM)
      .map((u) => `${u.fn} uploads ${u.bytes} bytes, ${UPLOAD_BUDGET - u.bytes} under the ${UPLOAD_BUDGET}-byte budget: move code only it uses out of _shared into its folder`);
    expect(near).toEqual([]);
  });

  // _shared is for code several functions (or a function and the web app)
  // run. Code one function uses lives in that function's folder, so it is not
  // uploaded with every other function. The AdVisor cores (_shared/api and
  // _shared/cost) are copied whole and stay as they are; a file another
  // _shared file imports stays with it.
  it("keeps code that only one function uses in that function's folder", () => {
    const reachedBy = new Map<string, string[]>();
    for (const fn of functions) for (const f of localGraph(fn).files) if (f.startsWith("_shared/")) reachedBy.set(f, [...(reachedBy.get(f) ?? []), fn]);
    const fileOf = (p: string) => [p, `${p}.ts`, `${p}.tsx`, join(p, "index.ts")].find((c) => existsSync(c) && statSync(c).isFile());
    const importsOf = (file: string) => ts.preProcessFile(readFileSync(file, "utf8"), true, true).importedFiles
      .filter(({ fileName }) => fileName.startsWith("./") || fileName.startsWith("../")).map(({ fileName }) => fileOf(resolve(dirname(file), fileName))).filter((f): f is string => !!f);
    const appDir = resolve(functionsDir, "..", "..", "src");
    const appFiles = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((d) => {
      const path = join(dir, d.name);
      if (d.isDirectory()) return d.name === "test" ? [] : appFiles(path);
      return d.isFile() && /\.tsx?$/.test(d.name) && !/\.test\.tsx?$/.test(d.name) ? [path] : [];
    });
    const sharedFiles = sources(join(functionsDir, "_shared"));
    const imported = new Set([...appFiles(appDir), ...sharedFiles].flatMap(importsOf).map(rel));
    const single = [...reachedBy].filter(([f, by]) => by.length === 1 && !/^_shared\/(api|cost)\//.test(f) && !imported.has(f))
      .map(([f, [fn]]) => `${f} is used only by ${fn}: move it to ${fn}/${f.slice("_shared/".length)}`);
    expect(single).toEqual([]);
  });

  const deno = spawnSync("deno", ["--version"], { encoding: "utf8" }).status === 0;
  it.skipIf(!deno).each(["mcp", "api"])("%s: deno info reads the same local files", (fn) => {
    const out = spawnSync("deno", ["info", "--json", "--no-lock", "--node-modules-dir=none", "--allow-import", join(functionsDir, fn, "index.ts")], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024, timeout: 120_000 });
    expect(out.status, out.stderr).toBe(0);
    const graph = JSON.parse(out.stdout) as { modules: Array<{ specifier: string; error?: string }> };
    const local = graph.modules.filter((m) => m.specifier.startsWith("file://"));
    expect(local.filter((m) => m.error).map((m) => `${m.specifier}: ${m.error}`)).toEqual([]);
    const files = local.map((m) => rel(fileURLToPath(m.specifier))).sort();
    expect(outside(fn, files)).toEqual([]);
    expect(files).toEqual(localGraph(fn).files);
  }, 150_000);
});
