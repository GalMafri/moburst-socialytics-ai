// @vitest-environment node
// The thought leadership migration, read as text (the Lovable agent applies
// it): additive and safe to run twice; the company (when its switch is on)
// and staff read, only the service role writes; every row stays under its own
// client; OAuth sessions and demo rows are kept out; only an admin turns the
// two switches; seven job kinds with one open job each and nothing scheduled;
// spend starts off. Spec: docs/superpowers/specs/2026-11-29-thought-leadership-design.md, section 10.
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const FILE = "20261130090000_thought_leadership.sql";
const raw = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "..", "..", "migrations", FILE), "utf8");
const sql = raw.replace(/--[^\n]*/g, "").replace(/\s+/g, " ").trim();

const TABLES = ["tl_people", "tl_person_links", "tl_person_posts", "tl_reads", "tl_proof", "tl_pieces", "tl_piece_versions", "tl_signals"];
// Reads (with their dollars) and the link history (it names staff accounts) are staff only.
const STAFF_ONLY = ["tl_person_links", "tl_reads"];
const VISIBLE = TABLES.filter((t) => !STAFF_ONLY.includes(t));
const KINDS = ["tl_read", "tl_learn", "tl_proof", "tl_plan", "tl_draft", "tl_image", "tl_pref"];
// The indexed expression of each kind's one-open-job index.
const ONE_OPEN: Record<string, string> = {
  tl_read: "(payload->>'person_id')",
  tl_learn: "(payload->>'person_id')",
  tl_plan: "(payload->>'person_id')",
  tl_pref: "(payload->>'person_id')",
  tl_draft: "(payload->>'piece_id')",
  tl_image: "(payload->>'piece_id')",
  tl_proof: "client_id",
};
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** The column list of a table, as written in its create statement. */
function body(table: string): string {
  const m = sql.match(new RegExp(`create table if not exists public\\.${table} \\((.*?)\\);`));
  expect(m, `create table for ${table}`).not.toBeNull();
  return m![1];
}

/** The text of a function's definition, from its name to the end of its body. */
function fn(name: string): string {
  const m = sql.match(new RegExp(`create or replace function public\\.${name}\\((.*?)\\$\\$(.*?)\\$\\$`));
  expect(m, `function ${name}`).not.toBeNull();
  return m![0];
}

const hasColumn = (b: string, col: string) => new RegExp(`(?:^|,) ?"?${col}"? [a-z]`).test(b);

// Spec section 10, column for column.
const COLUMNS: Record<string, string[]> = {
  tl_people: ["id", "client_id", "full_name", "linkedin_url", "linkedin_slug", "headline", "about", "role", "expertise", "user_id", "status", "archived_at", "auto_draft", "voice", "angles_built_at", "performance", "topics", "look", "preferences", "cadence", "last_read_at", "last_good_read_at", "created_by", "created_at"],
  tl_person_links: ["person_id", "client_id", "user_id", "set_by", "set_at", "cleared_at"],
  tl_person_posts: ["id", "person_id", "client_id", "key", "published_at", "url", "text", "format", "reactions", "comments", "reposts", "angle", "topic", "first_read_at", "read_at"],
  tl_reads: ["id", "person_id", "client_id", "job_id", "status", "reason", "runs", "usd", "started_at", "finished_at"],
  tl_proof: ["id", "client_id", "person_id", "kind", "status", "title", "url", "outside_domain", "published_on", "facts", "page_text", "read_at", "removed_at"],
  tl_pieces: ["id", "person_id", "client_id", "kind", "status", "status_before_claim", "planned_for", "date_passed", "topic", "angle", "why_now", "proof_kind", "proof_id", "own_post_id", "proof_snapshot", "title", "seo_title", "seo_description", "hook", "body", "sections", "hashtags", "image_path", "image_source", "current_version_id", "approved_version_id", "approved_by", "approved_at", "claim_job_id", "claimed_at", "check", "drafted_by", "edited_by", "published_at", "published_url", "posted_without_approval", "created_at", "updated_at"],
  tl_piece_versions: ["id", "piece_id", "client_id", "title", "hook", "body", "sections", "hashtags", "image_path", "by", "at", "reason"],
  tl_signals: ["id", "person_id", "client_id", "kind", "payload", "at", "merged_at"],
};

describe(FILE, () => {
  it("is additive and safe to run twice", () => {
    expect(sql).not.toMatch(/\bdrop (?:table|column|function|index|type|schema|view)\b|\btruncate\b|\bdelete from\b/i);
    // The only constraint dropped is the job-kind check, added back with the new kinds.
    for (const m of sql.matchAll(/drop constraint if exists (\w+)/g)) expect(m[1]).toBe("scheduled_jobs_kind_check");
    expect(sql).not.toMatch(/drop constraint (?!if exists)/);
    for (const m of sql.matchAll(/create (?:unique )?(?:table|index) (\S+)/g)) expect(m[1]).toBe("if");
    for (const m of sql.matchAll(/add column (\S+)/g)) expect(m[1]).toBe("if");
    expect(sql).not.toMatch(/create function/);
    for (const t of TABLES) expect(sql).toContain(`create table if not exists public.${t} (`);
    // Every policy and trigger is dropped by name just before it is made again.
    for (const m of sql.matchAll(/create policy ("[^"]+") on (public\.\w+)/g)) {
      expect(sql, `${m[1]} on ${m[2]}`).toContain(`drop policy if exists ${m[1]} on ${m[2]};`);
    }
    expect(sql).toContain("drop trigger if exists clients_tl_admin_only on public.clients;");
    // Constraints added outside a create table are guarded by a look at pg_constraint.
    for (const m of sql.matchAll(/alter table public\.tl_pieces add constraint (\w+)/g)) {
      expect(sql).toContain(`conname = '${m[1]}'`);
    }
  });

  it("has every column of the spec", () => {
    for (const [t, cols] of Object.entries(COLUMNS)) {
      const b = body(t);
      for (const c of cols) expect(hasColumn(b, c), `${t}.${c}`).toBe(true);
    }
    expect(body("tl_people")).toMatch(/status text not null default 'new' check \(status in \('new', 'reading', 'ready', 'read_failed'\)\)/);
    expect(body("tl_people")).toContain("auto_draft boolean not null default true");
    expect(body("tl_people")).toContain("unique (client_id, linkedin_slug)");
    expect(body("tl_person_posts")).toContain("unique (person_id, key)");
    expect(body("tl_proof")).toContain("check (kind in ('site_page', 'manual_url'))");
    expect(body("tl_proof")).toContain("check (status in ('pending', 'read', 'failed'))");
    expect(body("tl_proof")).toMatch(/char_length\(page_text\) <= 50000/);
    expect(body("tl_pieces")).toContain("check (kind in ('post', 'article'))");
    expect(body("tl_pieces")).toContain("check (status in ('idea', 'drafting', 'draft', 'waiting_approval', 'approved', 'published', 'discarded'))");
    expect(body("tl_pieces")).toContain("check (proof_kind in ('proof', 'own_post', 'opinion'))");
    expect(body("tl_pieces")).toContain("check (image_source in ('pending', 'generated', 'uploaded', 'none'))");
    expect(body("tl_signals")).toContain("check (kind in ('edit', 'note', 'pin', 'drop'))");
    expect(sql).toMatch(/create index if not exists \w+ on public\.tl_pieces \(status, planned_for\)/);
  });

  it("lets the company and staff read and only the service role write", () => {
    expect(sql).toContain(`array['${TABLES.join("', '")}']`);
    expect(sql).toContain("alter table public.%I enable row level security");
    expect(sql).toContain("revoke all on public.%I from anon, authenticated");
    expect(sql).toContain("grant select on public.%I to authenticated");
    expect(sql).toContain("grant select, insert, update, delete on public.%I to service_role");
    expect(sql).not.toMatch(/grant (?:all|insert|update|delete)[^;]* to (?:anon|authenticated)/);
    // Only select policies are permissive: no one writes from the browser.
    for (const m of sql.matchAll(/create policy "[^"]+" on public\.(tl_\w+) (as restrictive )?for (\w+)/g)) {
      if (!m[2]) expect(m[3], m[1]).toBe("select");
    }
    for (const t of VISIBLE) {
      expect(sql).toMatch(new RegExp(`on public\\.${t} for select to authenticated using \\(public\\.tl_visible\\(client_id\\)\\)`));
    }
    for (const t of STAFF_ONLY) {
      expect(sql).toMatch(new RegExp(`on public\\.${t} for select to authenticated using \\(public\\.is_moburst_staff\\(\\) and public\\.can_access_client\\(client_id\\)\\)`));
      expect(sql).not.toMatch(new RegExp(`on public\\.${t} for select to authenticated using \\(public\\.tl_visible`));
    }
    // Exactly one permissive select policy per table, and only the staff-only tables skip tl_visible.
    const selects = [...sql.matchAll(/create policy "[^"]+" on public\.(tl_\w+) for select to authenticated using \((public\.\w+)\(/g)];
    expect(selects.map((m) => m[1]).sort()).toEqual([...TABLES].sort());
    for (const m of selects) expect(m[2], m[1]).toBe(STAFF_ONLY.includes(m[1]) ? "public.is_moburst_staff" : "public.tl_visible");

    const visible = fn("tl_visible");
    expect(visible).toMatch(/^create or replace function public\.tl_visible\(_client_id uuid\) returns boolean language sql stable security definer set search_path = public/);
    expect(visible).toContain("public.can_access_client(_client_id)");
    expect(visible).toContain("public.is_moburst_staff()");
    expect(visible).toContain("thought_leadership_enabled");
    expect(sql).toContain("revoke all on function public.tl_visible(uuid) from public, anon;");
    expect(sql).toContain("grant execute on function public.tl_visible(uuid) to authenticated, service_role;");
  });

  it("keeps rows under their own client", () => {
    for (const t of ["tl_people", "tl_pieces", "tl_proof", "tl_person_posts"]) expect(body(t), t).toContain("unique (id, client_id)");
    const person = "foreign key (person_id, client_id) references public.tl_people(id, client_id) on delete cascade";
    for (const t of ["tl_person_posts", "tl_reads", "tl_proof", "tl_pieces", "tl_person_links", "tl_signals"]) expect(body(t), t).toContain(person);
    expect(body("tl_piece_versions")).toContain("foreign key (piece_id, client_id) references public.tl_pieces(id, client_id) on delete cascade");
    expect(body("tl_pieces")).toContain("foreign key (proof_id, client_id) references public.tl_proof(id, client_id)");
    expect(body("tl_pieces")).toContain("foreign key (own_post_id, client_id) references public.tl_person_posts(id, client_id)");
    expect(sql).toMatch(/add constraint \w+ foreign key \(current_version_id\) references public\.tl_piece_versions\(id\)/);
    expect(sql).toMatch(/add constraint \w+ foreign key \(approved_version_id\) references public\.tl_piece_versions\(id\)/);
    // Every client reference cascades, since delete-client deletes only the client row.
    for (const t of TABLES) expect(body(t), t).toMatch(/client_id uuid not null references public\.clients\(id\) on delete cascade/);
    const refs = [...sql.matchAll(/references public\.clients\(id\)( on delete cascade)?/g)];
    expect(refs.length).toBe(TABLES.length);
    for (const r of refs) expect(r[1]).toBe(" on delete cascade");
  });

  it("keeps OAuth sessions and demo rows out", () => {
    for (const t of TABLES) {
      expect(sql).toContain(`create policy "OAuth sessions cannot insert" on public.${t} as restrictive for insert to authenticated with check (not (select public.is_oauth_session()));`);
      expect(sql).toContain(`create policy "OAuth sessions cannot update" on public.${t} as restrictive for update to authenticated using (not (select public.is_oauth_session())) with check (not (select public.is_oauth_session()));`);
      expect(sql).toContain(`create policy "OAuth sessions cannot delete" on public.${t} as restrictive for delete to authenticated using (not (select public.is_oauth_session()));`);
    }
    expect(sql).toContain(`foreach t in array array['${TABLES.join("', '")}'] loop execute format('drop policy if exists "Demo rows are for admins only" on public.%I', t);`);
    expect(sql).toContain(`execute format('create policy "Demo rows are for admins only" on public.%I as restrictive for select to authenticated using (public.is_admin() or not public.is_demo_client(client_id))', t);`);
  });

  it("lets only an admin turn the switches", () => {
    expect(sql).toContain("alter table public.clients add column if not exists thought_leadership_enabled boolean not null default false;");
    expect(sql).toContain("alter table public.clients add column if not exists tl_spend_allowed boolean not null default false;");
    expect(sql).toContain("create trigger clients_tl_admin_only before insert or update on public.clients for each row execute function public.clients_tl_admin_only();");
    const guard = fn("clients_tl_admin_only");
    expect(guard).toContain("returns trigger");
    expect(guard).toMatch(/if auth\.uid\(\) is null or public\.is_admin\(\) then return new; end if;/);
    expect(guard).toContain("new.thought_leadership_enabled or new.tl_spend_allowed");
    expect(guard).toContain("new.thought_leadership_enabled is distinct from old.thought_leadership_enabled");
    expect(guard).toContain("new.tl_spend_allowed is distinct from old.tl_spend_allowed");
    expect(guard).toMatch(/raise exception/);

    const who = fn("user_can_access_client");
    expect(who).toMatch(/^create or replace function public\.user_can_access_client\(_user uuid, _client uuid\) returns boolean language sql stable security definer set search_path = public/);
    expect(who).not.toContain("auth.uid()");
    // The rules of can_access_client and is_client_member, for the given user.
    for (const part of ["role in ('admin', 'moburst_user')", "public.user_roles", "public.client_users", "hub_company_name", "allowed_company_slugs", "cardinality(", "company_slug = any ("]) {
      expect(who, part).toContain(part);
    }
    expect(sql).toContain("revoke all on function public.user_can_access_client(uuid, uuid) from public, anon, authenticated;");
    expect(sql).toContain("grant execute on function public.user_can_access_client(uuid, uuid) to service_role;");
  });

  it("keeps user_can_access_client's member rules equal to the latest is_client_member, the role and restricted-session checks included", () => {
    const dir = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "migrations");
    const flat = (s: string) => s.replace(/--[^\n]*/g, "").toLowerCase().replace(/\s+/g, " ").replace(/\( /g, "(").replace(/ \)/g, ")").trim();
    // For a given user, without table aliases: auth.uid() is _user, _client_id is _client.
    const canon = (s: string) => flat(s).replace(/auth\.uid\(\)/g, "_user").replace(/\b_client_id\b/g, "_client").replace(/(public\.\w+) (?:ur|cu|c|p)\b/g, "$1").replace(/\b(?:ur|cu|c|p)\./g, "");
    const latest = (name: string) => {
      let body: string | null = null;
      for (const f of readdirSync(dir).filter((x) => x.endsWith(".sql") && x !== FILE).sort()) {
        const m = flat(readFileSync(join(dir, f), "utf8")).match(new RegExp(`create or replace function public\\.${name}\\([^)]*\\).*? as \\$\\$(.*?)\\$\\$`));
        if (m) body = m[1];
      }
      expect(body, name).not.toBeNull();
      return canon(body!);
    };
    const clauses = (s: string) => {
      const out: string[] = [];
      for (let at = s.indexOf("exists ("); at >= 0; at = s.indexOf("exists (", at + 1)) {
        let depth = 0, end = at + 7;
        for (; end < s.length; end++) if (s[end] === "(") depth++; else if (s[end] === ")" && --depth === 0) break;
        out.push(s.slice(at, end + 1));
      }
      return out;
    };
    const restricted = latest("is_company_restricted").replace(/^select /, "");
    const member = latest("is_client_member").replace("public.is_company_restricted()", restricted);
    const missing = (who: string) => [...clauses(member), `not ${restricted}`].filter((c) => !who.includes(c));
    const who = canon(fn("user_can_access_client"));
    expect(clauses(member).length).toBeGreaterThanOrEqual(5);
    expect(member).toContain("exists (select 1 from public.user_roles where user_id = _user)");
    expect(missing(who)).toEqual([]);
    // The check catches drift: without the role check, or with the restricted check dropped, it fails.
    expect(missing(who.replace("exists (select 1 from public.user_roles where user_id = _user)", "true"))).not.toEqual([]);
    expect(missing(who.replace(`not ${restricted}`, "true"))).not.toEqual([]);
  });

  it("adds seven job kinds, one open job each, and schedules nothing", () => {
    expect(sql).toContain(`|| array['${KINDS.join("', '")}']`);
    expect(sql).toContain("pg_get_constraintdef(oid)");
    expect(sql).toContain("conname = 'scheduled_jobs_kind_check'");
    expect(sql).toContain("add constraint scheduled_jobs_kind_check check (kind = any (%L::text[]))");
    for (const k of KINDS) {
      expect(sql).toContain(
        `create unique index if not exists scheduled_jobs_one_open_${k} on public.scheduled_jobs (${ONE_OPEN[k]}) where kind = '${k}' and status in ('queued', 'running');`,
      );
    }
    expect(sql).not.toMatch(/cron\.schedule/);
    // Only the enqueuers insert jobs, and nothing here calls them.
    const outsideFunctions = sql.replace(/create or replace function .*?\$\$.*?\$\$/g, "");
    expect(outsideFunctions).not.toMatch(/insert into (?:public\.)?scheduled_jobs/);
    expect(outsideFunctions).not.toMatch(/enqueue_tl_(?:plan|draft)_jobs\(\)(?! (?:returns|from|to))/);
    for (const name of ["enqueue_tl_plan_jobs", "enqueue_tl_draft_jobs"]) {
      const f = fn(name);
      expect(f).toMatch(new RegExp(`^create or replace function public\\.${name}\\(\\) returns integer language plpgsql security definer set search_path = public`));
      expect(f, name).toContain("tl_spend_approved");
      expect(f, name).toContain("tl_spend_allowed");
      expect(f, name).toContain("thought_leadership_enabled");
      expect(f, name).toContain("archived_at is null");
      expect(f, name).toContain("on conflict do nothing");
      expect(sql).toContain(`revoke all on function public.${name}() from public, anon, authenticated;`);
      expect(sql).toContain(`grant execute on function public.${name}() to service_role;`);
    }
    expect(fn("enqueue_tl_plan_jobs")).toMatch(new RegExp(esc("'tl_plan:' || ")));
    expect(fn("enqueue_tl_draft_jobs")).toMatch(new RegExp(esc("'tl_draft:' || ")));
    expect(fn("enqueue_tl_draft_jobs")).toContain("auto_draft");
  });

  it("starts with spend off", () => {
    expect(sql).toMatch(/insert into public\.app_settings \(key, value\) values \('tl_spend_approved', 'false'\) on conflict (?:\(key\) )?do nothing;/);
  });
});
