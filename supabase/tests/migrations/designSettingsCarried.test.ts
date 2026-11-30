// @vitest-environment node
// 20261130100000_design_settings_carried_rows.sql, applied twice to PGlite:
// only a row from before the source column with no person on it goes back to the lifecycle.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { PGlite } from "@electric-sql/pglite";
import { describe, expect, it } from "vitest";

const migration = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "..", "..", "migrations", "20261130100000_design_settings_carried_rows.sql"), "utf8");

describe("design settings rows no person set", () => {
  it("go back to the lifecycle, and a person's rows stay theirs", async () => {
    const db = new PGlite();
    await db.exec(`
      create table public.design_brand_settings (client_id text primary key, source text not null default 'person', confirmed_by text, updated_at timestamptz not null);
      insert into public.design_brand_settings values
        ('bader', 'person', null, '2026-10-13 20:11:31+00'),
        ('moburst', 'person', 'lital', '2026-10-13 16:23:02+00'),
        ('betterbee', 'person', 'staff', '2026-11-27 10:00:00+00'),
        ('later', 'person', null, '2026-10-25 10:00:00+00'),
        ('olo', 'lifecycle', null, '2026-11-20 10:00:00+00');
    `);
    await db.exec(migration);
    await db.exec(migration);
    const { rows } = await db.query<{ client_id: string; source: string }>("select client_id, source from public.design_brand_settings order by client_id");
    expect(Object.fromEntries(rows.map((r) => [r.client_id, r.source]))).toEqual({
      bader: "lifecycle", betterbee: "person", later: "person", moburst: "person", olo: "lifecycle",
    });
    await db.close();
  });
});
