// @vitest-environment node
// Step 3's migration, read as text (the Lovable agent applies it): the weekly
// reads call social-read with the secret from Vault, the feed queue leaves
// RivalIQ-linked sets to the existing queue, and it can run twice.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const FILE = "20261129100000_public_feed_and_weekly_reads.sql";
const raw = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "..", "..", "migrations", FILE), "utf8");
const sql = raw.replace(/--[^\n]*/g, "").replace(/\s+/g, " ").trim();

describe(FILE, () => {
  it("is additive and safe to run twice", () => {
    expect(sql).not.toMatch(/\bdrop table\b|\bdrop column\b|\btruncate\b|\bdelete from\b/i);
    expect(sql).toContain("create or replace function public.enqueue_public_feed_jobs(");
    expect([...sql.matchAll(/cron\.schedule\('([a-z-]+)'/g)].map((m) => m[1])).toEqual(["social-reads-enqueue", "public-feed-enqueue"]);
  });

  it("reads every day at 03:00 UTC through social-read, with the secret from Vault and never written out", () => {
    expect(sql).toContain("cron.schedule('social-reads-enqueue', '0 3 * * *'");
    expect(sql).toContain("/functions/v1/social-read");
    expect(sql).toContain(`'{"mode":"plan","dry_run":false}'::jsonb`);
    expect(sql).toContain("(select decrypted_secret from vault.decrypted_secrets where name='socialytics_n8n_secret')");
  });

  it("queues feeds only for sets with no RivalIQ landscape whose profiles were read, once a day per client", () => {
    expect(sql).toContain("where nullif(btrim(s.rivaliq_landscape_id), '') is null");
    expect(sql).toContain("p.active and p.confirmed and p.last_read_status = 'done'");
    expect(sql).toContain("'feed:' || pc.client_id || ':' || to_char(p_now at time zone 'UTC', 'YYYY-MM-DD')");
    expect(sql).toContain("on conflict (dedupe_key) do nothing");
    expect(sql).toContain("grant execute on function public.enqueue_public_feed_jobs(timestamptz, boolean) to service_role");
    expect(sql).toContain("revoke all on function public.enqueue_public_feed_jobs(timestamptz, boolean) from public, anon, authenticated");
  });
});
