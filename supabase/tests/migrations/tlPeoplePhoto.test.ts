// @vitest-environment node
// 20261203150000_tl_people_photo.sql, applied to PGlite: a thought leadership
// person gains photo_path (where the read keeps a copy of their LinkedIn
// profile photo), null for people already there; the file can be run twice.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { functionsDir } from "../paths.ts";

const FILE = "20261203150000_tl_people_photo.sql";
const migration = readFileSync(join(functionsDir, "..", "migrations", FILE), "utf8");
const P1 = "00000000-0000-4000-8000-000000000020";

let db: PGlite;
beforeAll(async () => {
  db = new PGlite();
  await db.exec(`create table public.tl_people (id uuid primary key, full_name text); insert into public.tl_people values ('${P1}', 'Jonathan Wolf');`);
  await db.exec(migration);
});
afterAll(async () => { await db.close(); });

describe(FILE, () => {
  it("adds photo_path, null for people already there, and keeps a stored path", async () => {
    expect((await db.query<{ photo_path: string | null }>(`select photo_path from public.tl_people`)).rows).toEqual([{ photo_path: null }]);
    await db.exec(`update public.tl_people set photo_path = 'c1/people/${P1}/photo.jpg'`);
    expect((await db.query<{ photo_path: string | null }>(`select photo_path from public.tl_people`)).rows).toEqual([{ photo_path: `c1/people/${P1}/photo.jpg` }]);
  });

  it("can be run twice", async () => {
    await expect(db.exec(migration)).resolves.toBeDefined();
  });

  it("is additive and never touches Vault", () => {
    expect(migration).not.toMatch(/\bdrop\b|vault\./i);
  });
});
