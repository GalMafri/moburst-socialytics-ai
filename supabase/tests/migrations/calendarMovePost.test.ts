// @vitest-environment node
// 20261202160000_calendar_move_post_with_story.sql, applied twice to PGlite
// over the calendar table. Moving a post moves its Story to the same date, so
// the Story is posted on the post's new day and the post keeps its "Story"
// chip in another week; moving a Story alone moves only the Story.
// QA 2 Dec 2026, C1-05.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { functionsDir } from "../paths.ts";
import { weekBoard, type CalendarPostRow } from "../../../src/lib/calendarPosts";

const migration = readFileSync(join(functionsDir, "..", "migrations", "20261202160000_calendar_move_post_with_story.sql"), "utf8");
const C = "00000000-0000-4000-8000-0000000000c1";
const C2 = "00000000-0000-4000-8000-0000000000c2";
const P1 = "00000000-0000-4000-8000-000000000001";
const S1 = "00000000-0000-4000-8000-000000000002";
const P2 = "00000000-0000-4000-8000-000000000003";
const OTHER = "00000000-0000-4000-8000-000000000004";

// The table as far as this migration needs it; the two rules stand in for the real access checks.
const SETUP = `
create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
create table public.calendar_posts (
  id uuid primary key, client_id uuid not null, report_id uuid, post_date date not null, posting_time text,
  platform text not null, format text, pillar text, copy text not null default '', hashtags text[] not null default '{}',
  cta text, visual_direction text, rationale text, language text, reasons jsonb not null default '[]'::jsonb,
  source text not null default 'ad_hoc', plan_id uuid, post_key text not null, story_of text, raw jsonb,
  touched_at timestamptz, created_at timestamptz not null default now()
);
create function public.is_oauth_session() returns boolean language sql as $$ select current_setting('test.oauth', true) = 'on' $$;
create function public.can_write_client(c uuid) returns boolean language sql as $$ select coalesce(current_setting('test.staff', true), 'on') = 'on' $$;
`;

type Row = { id: string; post_date: string; touched: boolean };
const rows = async () =>
  (await db.query<Row>("select id, to_char(post_date, 'YYYY-MM-DD') as post_date, touched_at is not null as touched from public.calendar_posts order by id")).rows;

let db: PGlite;
beforeAll(async () => {
  db = new PGlite();
  await db.exec(SETUP);
  await db.exec(`
    insert into public.calendar_posts (id, client_id, post_date, posting_time, platform, format, post_key, story_of, copy) values
      ('${P1}', '${C}', '2026-11-09', '10:00', 'Instagram', 'Single image', 'post:${P1}', null, 'A feed post'),
      ('${S1}', '${C}', '2026-11-09', '10:00', 'Instagram', 'Story', 'post:${S1}', 'post:${P1}', 'Its Story'),
      ('${P2}', '${C}', '2026-11-10', '12:00', 'LinkedIn', 'Single image', 'post:${P2}', null, 'Another post'),
      ('${OTHER}', '${C2}', '2026-11-09', '10:00', 'Instagram', 'Story', 'post:${OTHER}', 'post:${P1}', 'Another client''s row');
  `);
  await db.exec(migration);
  await db.exec(migration);
}, 30_000);
afterAll(async () => { await db.close(); });

describe("calendar_move_post", () => {
  it("moves the post and its Story to the new date, and only them", async () => {
    await db.query("select public.calendar_move_post($1, $2)", [P1, "2026-11-18"]);
    expect(await rows()).toEqual([
      { id: P1, post_date: "2026-11-18", touched: true },
      { id: S1, post_date: "2026-11-18", touched: true },
      { id: P2, post_date: "2026-11-10", touched: false },
      { id: OTHER, post_date: "2026-11-09", touched: false },
    ]);
  });

  it("keeps the post's Story chip in the week it moved to", async () => {
    const week = (await db.query<CalendarPostRow>(
      `select id, client_id, report_id, to_char(post_date, 'YYYY-MM-DD') as post_date, posting_time, platform, format, pillar, copy,
              hashtags, cta, visual_direction, rationale, language, reasons, source, plan_id, post_key, story_of, raw,
              created_at::text as created_at
         from public.calendar_posts
        where client_id = $1 and post_date between '2026-11-16' and '2026-11-22'`, [C])).rows;
    const wednesday = weekBoard(week, "2026-11-16").find((d) => d.day === "Wednesday")!;
    const post = wednesday.posts.find((p) => p._calendarPostId === P1)!;
    expect(post._storyKey).toBe(`post:${S1}`);
    const story = wednesday.posts.find((p) => p._calendarPostId === S1)!;
    expect(story._storyFollows).toBe(true);
  });

  it("moves a Story on its own and leaves its post where it is", async () => {
    await db.query("select public.calendar_move_post($1, $2)", [S1, "2026-11-20"]);
    const after = await rows();
    expect(after.find((r) => r.id === S1)!.post_date).toBe("2026-11-20");
    expect(after.find((r) => r.id === P1)!.post_date).toBe("2026-11-18");
  });

  it("moves a post with no Story on its own", async () => {
    await db.query("select public.calendar_move_post($1, $2)", [P2, "2026-11-12"]);
    const after = await rows();
    expect(after.find((r) => r.id === P2)).toEqual({ id: P2, post_date: "2026-11-12", touched: true });
    expect(after.find((r) => r.id === S1)!.post_date).toBe("2026-11-20");
  });

  it("answers a second press, and a post that is gone, without error", async () => {
    await db.query("select public.calendar_move_post($1, $2)", [P2, "2026-11-12"]);
    await db.query("select public.calendar_move_post($1, $2)", ["00000000-0000-4000-8000-0000000000ff", "2026-11-12"]);
    expect((await rows()).find((r) => r.id === P2)!.post_date).toBe("2026-11-12");
  });

  it("refuses a caller who cannot write the client's calendar, and a connected app", async () => {
    await db.exec("set test.staff = 'off'");
    await expect(db.query("select public.calendar_move_post($1, $2)", [P1, "2026-12-01"])).rejects.toMatchObject({ code: "42501" });
    await db.exec("set test.staff = 'on'; set test.oauth = 'on'");
    await expect(db.query("select public.calendar_move_post($1, $2)", [P1, "2026-12-01"])).rejects.toMatchObject({ code: "42501" });
    await db.exec("set test.oauth = 'off'");
    expect((await rows()).find((r) => r.id === P1)!.post_date).toBe("2026-11-18");
  });

  it("refuses a move with no date", async () => {
    await expect(db.query("select public.calendar_move_post($1, $2)", [P1, null])).rejects.toBeTruthy();
    expect((await rows()).find((r) => r.id === P1)!.post_date).toBe("2026-11-18");
  });
});
