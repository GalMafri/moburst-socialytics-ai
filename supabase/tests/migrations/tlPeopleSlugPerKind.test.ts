// @vitest-environment node
// 20261208230300_tl_people_slug_per_kind.sql, applied to PGlite (twice, as a rerun would): a company page and a person
// of the same company may share a LinkedIn slug; two of the same kind may not.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { functionsDir } from "../paths.ts";

const migration = readFileSync(join(functionsDir, "..", "migrations", "20261208230300_tl_people_slug_per_kind.sql"), "utf8");
const A = "00000000-0000-4000-8000-000000000001", B = "00000000-0000-4000-8000-000000000002";

let db: PGlite;
beforeAll(async () => {
  db = new PGlite();
  // tl_people as 20261130090000 and 20261208180000 leave it.
  await db.exec(`create table public.tl_people (id uuid primary key default gen_random_uuid(), client_id uuid not null,
    linkedin_slug text not null check (btrim(linkedin_slug) <> ''), kind text not null default 'person', unique (client_id, linkedin_slug), unique (id, client_id));`);
  await db.exec(migration);
  await db.exec(migration);
});
afterAll(async () => { await db.close(); });

const add = (client: string, kind: string, slug: string) => db.query("insert into public.tl_people (client_id, kind, linkedin_slug) values ($1, $2, $3)", [client, kind, slug]);

describe("a LinkedIn slug is unique per company and kind", () => {
  it("lets a company page and a person share a slug", async () => {
    await add(A, "person", "acme");
    await expect(add(A, "page", "acme")).resolves.toBeDefined();
  });
  it("still refuses a second of the same kind, and allows the same slug at another company", async () => {
    await expect(add(A, "person", "acme")).rejects.toThrow();
    await expect(add(A, "page", "acme")).rejects.toThrow();
    await expect(add(B, "person", "acme")).resolves.toBeDefined();
  });
});
