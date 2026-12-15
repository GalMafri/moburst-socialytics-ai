// supabase/functions/design-request/satelliteCards.ts
//
// A Satellite site's posts are designed as text cards in the site's brand colors (_shared/satellite/cards), the same
// from Socialytics as from Satellites (Lital, 15 Dec 2026). Every design the app starts comes through startRequest
// (index.ts): the post's design button, Regenerate with a note, the week's design button and a new design after a
// rejection. For a Satellite site's still or carousel, startRequest makes the request as usual and hands it here
// instead of to the picture planner, so the screen shows it being prepared and then ready like any design. A video
// post is designed as before.
//
// In Socialytics only an admin designs a Satellite site's posts (Lital, 15 Dec 2026): the Satellites team works on
// them from Satellites, whose routes act as the key's owner and are not affected. startRequest refuses anyone else
// for every way a design starts, and create answers the press with the reason.
//
// Free of Deno and network imports: index.ts hands in the database and the card maker.

import { designKind } from "./design/weekRules.ts";
import type { CardOptions, CardPost } from "../_shared/satellite/cards/make.ts";

// deno-lint-ignore no-explicit-any
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Db = any;
// deno-lint-ignore no-explicit-any
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Row = Record<string, any>;

/** Whether a post is designed as text cards: a Satellite site's still or carousel, never a video or filmed footage. */
export function designedAsCards(client: { satellite_site_id?: number | null } | null | undefined, format: string | null | undefined, platform: string | null | undefined, footagePath?: string | null): boolean {
  return client?.satellite_site_id != null && !footagePath && designKind(format, platform) !== "video";
}

/** What a person who is not an admin is told when they ask for a Satellite site's design in Socialytics. */
export const SATELLITE_ADMIN_ONLY = "Only an admin designs a Satellite site's posts here. The Satellites team designs them in Satellites.";

/** Whether this person has the admin role (user_roles, read with the service role). */
export async function isAdminUser(db: Db, userId: string | null | undefined): Promise<boolean> {
  if (!userId) return false;
  const { data } = await db.from("user_roles").select("role").eq("user_id", userId).eq("role", "admin").maybeSingle();
  return !!data;
}

/** The request a set of cards is made under: one option, already past planning (the picture planner never takes it up). */
export const CARD_REQUEST = { options_wanted: 1, stage: "designing" } as const;

export interface CardRequestDeps {
  db: Db;
  /** _shared/satellite/cards/make.ts makeCards, bound to the database. */
  make(post: CardPost, opts: CardOptions): Promise<unknown>;
  now(): Date;
}

/**
 * Make the cards of a request, put them on the post as its design in use, and end the request: ready with them, or
 * closed as no_design with the reason (the screen then says the design was not made). A request ended meanwhile
 * (cancelled) is left as it is.
 */
export async function makeRequestCards(d: CardRequestDeps, r: Row): Promise<void> {
  const at = () => d.now().toISOString();
  try {
    await d.make(
      { id: r.id, client_id: r.client_id, post_key: r.calendar_post_key, platform: r.platform ?? "", format: r.format ?? null, copy: r.post_copy ?? null },
      { actAs: r.requested_by ?? null, actor: "user", executionId: r.id, note: r.note ?? null },
    );
    await d.db.from("design_requests").update({ status: "ready", stage: "ready", options_ready: 1, ended_at: at(), updated_at: at() })
      .eq("id", r.id).eq("status", "preparing");
  } catch (e) {
    const reason = e instanceof Error ? e.message : String(e);
    console.error("[design-request] cards not made:", reason);
    await d.db.from("design_requests").update({ status: "closed", end_reason: "no_design", ended_at: at(), updated_at: at(), error: reason.slice(0, 1000) })
      .eq("id", r.id).eq("status", "preparing");
  }
}
