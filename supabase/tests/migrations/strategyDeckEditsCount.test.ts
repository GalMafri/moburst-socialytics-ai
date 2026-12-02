// @vitest-environment node
// QA 2 Dec 2026, S1-02: a deck records how many people's versions of the strategy it was asked with, beside the
// newest one's time, so the page can tell a deck made before a section was handed back. Read as text, like the
// strategy v2 migration it extends: additive, safe to run again, and the request keeps its guards.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { functionsDir } from "../paths.ts";

const NAME = "20261202150000_strategy_deck_edits_count.sql";
const raw = readFileSync(join(functionsDir, "..", "migrations", NAME), "utf8");
const sql = raw.replace(/--[^\n]*/g, "").replace(/\s+/g, " ").trim();

describe(NAME, () => {
  it("adds the count to the exports, additive and safe to run again", () => {
    expect(sql).toContain("alter table public.content_strategy_exports add column if not exists edits_count integer;");
    expect(sql).not.toMatch(/\bdrop table\b|\bdrop column\b|\btruncate\b|\bdrop function\b/i);
  });

  it("asks for a deck with the count and the newest time of the people's versions, behind the same guards", () => {
    expect(sql).toContain("create or replace function public.strategy_deck_request(p_client uuid) returns jsonb language plpgsql security definer set search_path = public as $$");
    expect(sql).toMatch(/begin if public\.is_oauth_session\(\) then raise exception 'Connected apps can read Socialytics but cannot change it\.' using errcode = '42501'; end if; if not \(public\.is_moburst_staff\(\) and public\.can_access_client\(p_client\)\) then/);
    expect(sql).toContain("select max(edited_at), count(*) into v_edits, v_count from public.content_strategy_edits where client_id = p_client;");
    expect(sql).toContain("insert into public.content_strategy_exports (client_id, strategy_written_at, edits_at, edits_count, requested_by, requester_name) values (p_client, v_written, v_edits, v_count, auth.uid(), coalesce(v_name, ''))");
    expect(sql).toContain("return to_jsonb(v_row) - 'file_id';");
    expect(sql).toContain("grant execute on function public.strategy_deck_request(uuid) to authenticated;");
    expect(sql).toContain("revoke all on function public.strategy_deck_request(uuid) from public, anon;");
  });
});
