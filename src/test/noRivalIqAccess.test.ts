// Socialytics stopped using Rival IQ on 1 Dec 2026, and on 9 Dec the owner
// asked that nothing in it can reach Rival IQ any more: the landscapes it had
// made there were deleted and the key was taken away. Two leftovers had kept
// access alive: setup-rivaliq-landscape was still deployed (its folder left git
// on 16 Nov, but nothing removed the deployed copy) and import-rivaliq-landscape
// still had a folder and a config entry. This guard keeps the backend free of
// any function, key read or call that could reach Rival IQ again.
//
// Old reports made with Rival IQ stay readable: the stored tables and columns
// (rivaliq_snapshots, rivaliq_landscape_id) are data, not access.

import { describe, expect, it } from "vitest";
import { readdirSync, readFileSync, statSync } from "fs";
import { join, relative } from "path";

const ROOT = join(__dirname, "..", "..");
const FUNCTIONS = join(ROOT, "supabase", "functions");

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return files(path);
    return /\.(ts|js|mjs|json)$/.test(name) ? [path] : [];
  });
}

/** A key read (RIVALIQ_* or RIVAL_IQ_*) or a call to Rival IQ's API host. */
const REACHES_RIVAL_IQ = /RIVAL_?IQ_[A-Z_]*KEY|api\.rivaliq\.com/i;

describe("nothing in the backend can reach Rival IQ", () => {
  it("recognises a key read and an API call, and leaves stored data names alone", () => {
    expect(REACHES_RIVAL_IQ.test('Deno.env.get("RIVALIQ_API_KEY")')).toBe(true);
    expect(REACHES_RIVAL_IQ.test("Deno.env.get('RIVAL_IQ_API_KEY')")).toBe(true);
    expect(REACHES_RIVAL_IQ.test("fetch('https://api.rivaliq.com/v3/landscapes')")).toBe(true);
    expect(REACHES_RIVAL_IQ.test('db.from("rivaliq_snapshots").select("landscape_id")')).toBe(false);
  });

  it("has no function folder named for Rival IQ", () => {
    const named = readdirSync(FUNCTIONS).filter((name) => /rival[-_]?iq/i.test(name));
    expect(named).toEqual([]);
  });

  it("has no Rival IQ function in the deploy config", () => {
    const config = readFileSync(join(ROOT, "supabase", "config.toml"), "utf8");
    expect(config.match(/\[functions\.[^\]]*rival[-_]?iq[^\]]*\]/gi) ?? []).toEqual([]);
  });

  it("reads no Rival IQ key and calls no Rival IQ address in any function", () => {
    const hits = files(FUNCTIONS)
      .filter((path) => REACHES_RIVAL_IQ.test(readFileSync(path, "utf8")))
      .map((path) => relative(ROOT, path));
    expect(hits).toEqual([]);
  });
});
