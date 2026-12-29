// @vitest-environment node
// The report decks' table and request (29 Dec 2026), read as text like the strategy decks they follow: additive, safe
// to run again, read by staff only, written by the service role only, and asked for only by staff of the client.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { functionsDir } from "../paths.ts";

const NAME = "20261229120000_report_slides.sql";
const sql = readFileSync(join(functionsDir, "..", "migrations", NAME), "utf8").replace(/--[^\n]*/g, "").replace(/\s+/g, " ").trim();

describe(NAME, () => {
  it("is additive and safe to run again", () => {
    expect(sql).not.toMatch(/\bdrop table\b|\bdrop column\b|\btruncate\b|\bdrop function\b/i);
    expect(sql).not.toMatch(/create table (?!if not exists)|create (unique )?index (?!if not exists)/i);
  });

  it("lets staff who can access the client read a deck, and no signed-in person write one", () => {
    expect(sql).toContain("alter table public.report_slides enable row level security;");
    expect(sql).toContain("revoke all on public.report_slides from anon, authenticated; grant select on public.report_slides to authenticated;");
    expect(sql).toContain("for select to authenticated using (public.is_moburst_staff() and public.can_access_client(client_id));");
    for (const verb of ["insert", "update", "delete"]) expect(sql).toContain(`create policy "OAuth sessions cannot ${verb}" on public.report_slides as restrictive for ${verb} to authenticated`);
  });

  it("is about one report, with one deck under way for it", () => {
    expect(sql).toContain("check (num_nonnulls(report_id, competitive_report_id) = 1)");
    expect(sql).toContain("create unique index if not exists report_slides_one_open on public.report_slides (coalesce(report_id, competitive_report_id)) where status in ('queued', 'making');");
  });

  it("queues a deck of a finished report for staff of its client, and keeps every job kind there was", () => {
    const body = sql.slice(sql.indexOf("create or replace function public.report_slides_request"));
    const order = ["if public.is_oauth_session() then", "not in ('reports', 'competitive_reports')", "if v_client is null or not (public.is_moburst_staff() and public.can_access_client(v_client)) then", "not in ('complete', 'completed')", "insert into public.report_slides", "insert into public.scheduled_jobs"].map((s) => body.indexOf(s));
    expect(order.every((x) => x > 0)).toBe(true);
    expect(order).toEqual([...order].sort((a, b) => a - b));
    expect(body).toContain("jsonb_build_object('export_id', v_row.id), 'report_slides:' || v_row.id, 20, now()");
    expect(body).toContain("security definer set search_path = public");
    expect(body).toContain("revoke all on function public.report_slides_request(text, uuid) from public, anon; grant execute on function public.report_slides_request(text, uuid) to authenticated;");
    expect(sql).toContain("coalesce(v_kinds, '{}'::text[]) || array['report_slides']");
  });
});
