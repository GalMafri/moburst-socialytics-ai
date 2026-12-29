// @vitest-environment node
// 20261229180000_shared_posts.sql, applied twice to PGlite: which posts can be
// on both Facebook and Instagram, who can share one and until when it can be
// undone, and one send at a time for each post and page.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { functionsDir } from "../paths.ts";

const migration = readFileSync(join(functionsDir, "..", "migrations", "20261229180000_shared_posts.sql"), "utf8");
const C = "00000000-0000-4000-8000-0000000000c1";
const IG = "00000000-0000-4000-8000-000000000001";
const FB = "00000000-0000-4000-8000-000000000002";
const STORY = "00000000-0000-4000-8000-000000000003";
const LI = "00000000-0000-4000-8000-000000000004";
const PAGE_IG = "00000000-0000-4000-8000-0000000000a1";
const PAGE_FB = "00000000-0000-4000-8000-0000000000a2";

const SETUP = `
create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
create table public.clients (id uuid primary key, name text);
create table public.calendar_posts (
  id uuid primary key, client_id uuid not null, platform text not null, format text, copy text not null default '',
  post_key text not null, story_of text, touched_at timestamptz
);
create table public.calendar_posts_archive (like public.calendar_posts);
create table public.scheduled_posts (
  id uuid primary key default gen_random_uuid(), client_id uuid not null, calendar_post_key text, profile_id uuid, platform text, status text not null
);
create unique index scheduled_posts_one_held on public.scheduled_posts (client_id, calendar_post_key)
  where status in ('sending', 'asked', 'unconfirmed') and calendar_post_key is not null;
create function public.is_oauth_session() returns boolean language sql as $$ select current_setting('test.oauth', true) = 'on' $$;
create function public.can_write_client(c uuid) returns boolean language sql as $$ select coalesce(current_setting('test.who', true), 'staff') in ('', 'staff') $$;
create function public.is_client_member(c uuid) returns boolean language sql as $$ select current_setting('test.who', true) = 'client' $$;
`;

let db: PGlite;
beforeAll(async () => {
  db = new PGlite();
  await db.exec(SETUP);
  await db.exec(migration);
  await db.exec(migration);
}, 30_000);
afterAll(async () => { await db.close(); });
beforeEach(async () => {
  await db.exec(`
    set test.who = 'staff'; set test.oauth = 'off';
    delete from public.scheduled_posts; delete from public.calendar_posts;
    insert into public.calendar_posts (id, client_id, platform, format, post_key, story_of) values
      ('${IG}', '${C}', 'Instagram', 'Carousel', 'post:${IG}', null),
      ('${FB}', '${C}', 'Facebook', 'Image', 'post:${FB}', null),
      ('${STORY}', '${C}', 'Instagram', 'Story', 'post:${STORY}', 'post:${IG}'),
      ('${LI}', '${C}', 'LinkedIn', 'Image', 'post:${LI}', null);
  `);
});

const share = async (post: string, on: boolean) => (await db.query<{ a: string | null }>("select public.calendar_post_share($1, $2) as a", [post, on])).rows[0].a;
const alsoOn = async (post: string) => (await db.query<{ also_on: string | null }>("select also_on from public.calendar_posts where id = $1", [post])).rows[0].also_on;
const sent = (post: string, platform: string, profile: string, status: string) =>
  db.query("insert into public.scheduled_posts (client_id, calendar_post_key, platform, profile_id, status) values ($1, $2, $3, $4, $5)", [C, `post:${post}`, platform, profile, status]);

describe("sharing a post", () => {
  it("puts an Instagram post on Facebook and a Facebook post on Instagram, and takes it back", async () => {
    expect(await share(IG, true)).toBe("Facebook");
    expect(await share(FB, true)).toBe("Instagram");
    expect(await share(IG, true)).toBe("Facebook");
    expect(await share(IG, false)).toBeNull();
    expect(await alsoOn(IG)).toBeNull();
  });

  it("refuses a Story and any other platform", async () => {
    await expect(share(STORY, true)).rejects.toThrow(/Only Facebook and Instagram posts/);
    await expect(share(LI, true)).rejects.toThrow(/Only Facebook and Instagram posts/);
  });

  it("is for staff and the client's own people, never a connected app or anyone else", async () => {
    await db.exec("set test.who = 'client'");
    expect(await share(IG, true)).toBe("Facebook");
    await db.exec("set test.who = 'stranger'");
    await expect(share(IG, false)).rejects.toThrow(/cannot change this post/);
    await db.exec("set test.who = 'staff'; set test.oauth = 'on'");
    await expect(share(IG, false)).rejects.toThrow(/Connected apps/);
  });

  it("can be undone after the main page was sent, and not once the other page was", async () => {
    await share(IG, true);
    await sent(IG, "Instagram", PAGE_IG, "scheduled");
    expect(await share(IG, false)).toBeNull();
    await share(IG, true);
    await sent(IG, "Facebook", PAGE_FB, "failed");
    expect(await share(IG, false)).toBeNull();
    await share(IG, true);
    await sent(IG, "Facebook", PAGE_FB, "scheduled");
    await expect(share(IG, false)).rejects.toThrow(/already sent to Facebook/);
    expect(await alsoOn(IG)).toBe("Facebook");
  });
});

describe("a value that cannot be", () => {
  it("is cleared whoever writes it", async () => {
    await db.query("update public.calendar_posts set also_on = 'Instagram' where id = any($1)", [[IG, LI, STORY]]);
    for (const p of [IG, LI, STORY]) expect(await alsoOn(p)).toBeNull();
    await db.query("update public.calendar_posts set also_on = 'facebook' where id = $1", [IG]);
    expect(await alsoOn(IG)).toBe("Facebook");
    await db.query("update public.calendar_posts set format = 'Story' where id = $1", [IG]);
    expect(await alsoOn(IG)).toBeNull();
  });
});

describe("sending each page", () => {
  it("lets the second page go while the first is held, and holds each page against a second send", async () => {
    await sent(IG, "Instagram", PAGE_IG, "unconfirmed");
    await sent(IG, "Facebook", PAGE_FB, "sending");
    await expect(sent(IG, "Instagram", PAGE_IG, "sending")).rejects.toThrow(/duplicate key/);
    await expect(sent(IG, "Facebook", PAGE_FB, "asked")).rejects.toThrow(/duplicate key/);
  });
});

it("keeps the column in the archive, and starts every client with sharing off", async () => {
  await db.query("insert into public.clients (id, name) values ($1, 'A client')", [C]);
  expect((await db.query<{ s: boolean }>("select share_meta_posts as s from public.clients")).rows[0].s).toBe(false);
  await db.query("select also_on from public.calendar_posts_archive");
});
