// @vitest-environment node
// The competitor profile repair migration, read as text (the Lovable agent
// applies it): additive, safe to run twice, and it only adds the columns the
// search and the swap record themselves in.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const FILE = "20261201140000_competitor_profile_repair.sql";
const raw = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "..", "..", "migrations", FILE), "utf8");
const sql = raw.replace(/--[^\n]*/g, "").replace(/\s+/g, " ").trim();

describe(FILE, () => {
  it("is additive and safe to run twice", () => {
    expect(sql).not.toMatch(/\bdrop (?:table|column|constraint)\b|\btruncate\b|\bdelete from\b|\bupdate public\./i);
    const added = [...sql.matchAll(/alter table public\.(\w+) add column (if not exists )?(\w+)/g)];
    expect(added.map((m) => `${m[1]}.${m[3]}`)).toEqual([
      "social_profiles.searched_at", "competitors.profile_searched_at", "competitors.swapped_out_at", "competitors.replaced_by", "competitors.replaces",
    ]);
    expect(added.every((m) => m[2])).toBe(true);
  });

  it("starts nothing on its own", () => {
    expect(sql).not.toMatch(/cron\.schedule|insert into|create trigger/i);
  });
});
