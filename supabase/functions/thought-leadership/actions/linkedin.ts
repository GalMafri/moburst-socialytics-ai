// Posting straight to a person's LinkedIn (2 Dec 2026), with the LinkedAI
// developer app. Connecting is the person's own LinkedIn sign-in
// (_shared/linkedin/connect.ts; the linkedin-auth function finishes it);
// posting is for a post the person approved at its current version, the
// exact version the confirm showed. Articles are never posted here: LinkedIn's
// API does not publish articles, so they keep the copy and LinkedIn's own
// article editor.
//
// One post per piece: an intent row (tl_linkedin_posts, one per piece) is
// written before LinkedIn is called. A refusal frees the piece to be tried
// again; a lost answer holds it as "unknown", since the post may be on
// LinkedIn, until a person checks and marks it as posted. Nothing here runs
// while the LinkedIn app's secrets are not set: the status says only
// { available: false } and the screens show nothing.

import type { TlActionTable } from "../access.ts";
import { HttpError } from "../http.ts";
import { IMAGE_BUCKET } from "../common.ts";
import { type ActionDeps, must, NOT_FOUND } from "./limits.ts";
import { accessFor, connectionStatus, disconnect, markExpired, POSTING_STALE_MS, startConnect } from "../../_shared/linkedin/connect.ts";
import { commentaryOf, createPost, LinkedInError, MAX_COMMENTARY, plainOf, postUrlOf, uploadImage } from "../linkedin/posts.ts";

// deno-lint-ignore no-explicit-any
type Db = any;

const NOT_SET_UP = "This is not available yet.";
// QA 8 Dec 2026, B8-05: a company page is written as the company, not as a member, so no personal sign-in is tied to it.
const PAGE_NOT_POSTED = "A company page is not posted to LinkedIn from here. Post it from the page itself, then mark it as posted.";

interface Piece {
  id: string; client_id: string; person_id: string; kind: string; status: string; hook: string | null; body: string | null; hashtags: string[] | null;
  image_path: string | null; image_source: string | null; current_version_id: string | null; approved_version_id: string | null;
}
interface Intent { piece_id: string; status: string; started_at: string; post_urn: string | null; post_url: string | null }

const first = (name: string | null | undefined) => String(name ?? "").trim().split(/\s+/)[0] || "this person";
const typeOf = (path: string) => (/\.jpe?g$/i.test(path) ? "image/jpeg" : /\.gif$/i.test(path) ? "image/gif" : "image/png");

export function linkedinActions(deps: ActionDeps): TlActionTable {
  const config = () => deps.linkedin?.config() ?? null;

  const published = async (db: Db, p: Piece, urn: string, url: string, at: string) => {
    must(await db.from("tl_pieces").update({ status: "published", published_url: url, published_at: at, posted_without_approval: false, updated_at: at }).eq("id", p.id), "mark the piece posted");
    return { status: "published", published_url: url, post_urn: urn };
  };

  return {
    "linkedin.status": async (db, _c, t) => connectionStatus(db, t.personId!, deps.now(), !!config(), config()?.clientSecret),

    "linkedin.connect": async (db, caller, t, body) => {
      const c = config();
      if (!c || !deps.linkedin) throw new HttpError(400, NOT_SET_UP);
      const origin = typeof body.return_origin === "string" ? body.return_origin : null;
      const who = must(await db.from("tl_people").select("kind").eq("id", t.personId!).maybeSingle(), "read the person") as { kind: string | null } | null;
      if (who?.kind === "page") throw new HttpError(409, PAGE_NOT_POSTED);
      const url = await startConnect(db, c, { personId: t.personId!, clientId: t.clientId!, userId: caller.userId, redirectUri: deps.linkedin.redirectUri(), returnOrigin: origin, now: deps.now() });
      return { authorize_url: url };
    },

    "linkedin.disconnect": async (db, _c, t) => {
      await disconnect(db, t.personId!);
      return { connected: false };
    },

    "piece.post_linkedin": async (db, caller, t, body) => {
      const c = config();
      if (!c || !deps.linkedin) throw new HttpError(400, NOT_SET_UP);
      const f = deps.linkedin.fetch;
      const now = deps.now(), at = now.toISOString();

      const p = must(await db.from("tl_pieces").select("id, client_id, person_id, kind, status, hook, body, hashtags, image_path, image_source, current_version_id, approved_version_id").eq("id", t.pieceId!).maybeSingle(), "read the piece") as Piece | null;
      if (!p) throw new HttpError(404, NOT_FOUND);
      if (p.status === "published") throw new HttpError(409, "This piece is already posted.");
      if (p.status === "discarded") throw new HttpError(409, "This piece was discarded.");
      if (p.kind !== "post") throw new HttpError(409, "Articles are posted from LinkedIn's article editor.");
      const person = must(await db.from("tl_people").select("full_name, kind").eq("id", p.person_id).maybeSingle(), "read the person") as { full_name: string | null; kind: string | null } | null;
      const name = first(person?.full_name);
      if (person?.kind === "page") throw new HttpError(409, PAGE_NOT_POSTED);

      // One post per piece: what an earlier press did decides first.
      const earlier = must(await db.from("tl_linkedin_posts").select("piece_id, status, started_at, post_urn, post_url").eq("piece_id", p.id).maybeSingle(), "read the post") as Intent | null;
      if (earlier?.status === "posted" && earlier.post_urn && earlier.post_url) return published(db, p, earlier.post_urn, earlier.post_url, at);
      if (earlier?.status === "posting" && now.getTime() - Date.parse(earlier.started_at) < POSTING_STALE_MS) throw new HttpError(409, "This post is being sent to LinkedIn now.");
      if (earlier && earlier.status !== "failed") throw new HttpError(409, `This may already be on LinkedIn. Check ${name}'s profile, then use Mark as posted.`);

      if (!t.linkedUserId) throw new HttpError(409, `Posts go to LinkedIn once ${name} approves them. Link ${name} to an account first.`);
      if (p.status !== "approved" || !p.current_version_id || p.approved_version_id !== p.current_version_id) {
        throw new HttpError(409, `This post needs ${name}'s approval of its current version first.`);
      }
      if (body.version_id !== p.current_version_id) throw new HttpError(409, "This post changed since it was opened. Look at it again, then post.");
      if (p.image_source === "pending") throw new HttpError(409, "The image is still being made.");
      const length = plainOf(p).length;
      if (!length) throw new HttpError(409, "There is nothing to post yet.");
      if (length > MAX_COMMENTARY) throw new HttpError(409, `LinkedIn takes at most 3,000 characters in a post. This one has ${length.toLocaleString("en-US")}.`);

      const access = await accessFor(db, c, p.person_id, now);
      if (!access) throw new HttpError(409, `Connect ${name}'s LinkedIn first.`);

      // The intent, before LinkedIn is called.
      const intent = { client_id: p.client_id, person_id: p.person_id, version_id: p.current_version_id, member_urn: access.memberUrn, status: "posting", started_by: caller.userId, started_at: at, reason: null, finished_at: null };
      const claimed = earlier
        ? must(await db.from("tl_linkedin_posts").update(intent).eq("piece_id", p.id).eq("status", "failed").select("piece_id"), "claim the post")
        : must(await db.from("tl_linkedin_posts").upsert({ piece_id: p.id, ...intent }, { onConflict: "piece_id", ignoreDuplicates: true }).select("piece_id"), "claim the post");
      if (!((claimed ?? []) as unknown[]).length) throw new HttpError(409, "This post is being sent to LinkedIn now.");
      const settle = async (patch: Record<string, unknown>) => {
        must(await db.from("tl_linkedin_posts").update({ ...patch, finished_at: deps.now().toISOString() }).eq("piece_id", p.id), "record the post");
      };

      let imageUrn: string | null = null;
      let urn: string;
      try {
        if (p.image_path) {
          const file = await db.storage.from(IMAGE_BUCKET).download(p.image_path);
          if (file.error || !file.data) {
            await settle({ status: "failed", reason: "image_unreadable" });
            throw new HttpError(502, "The image could not be read. Nothing was posted. Try again.");
          }
          const bytes = new Uint8Array(await (file.data as Blob).arrayBuffer());
          imageUrn = await uploadImage(access.token, access.memberUrn, bytes, typeOf(p.image_path), f);
        }
        urn = await createPost(access.token, { author: access.memberUrn, commentary: commentaryOf(p), imageUrn, altText: p.hook }, f);
      } catch (e) {
        if (e instanceof HttpError) throw e;
        if (e instanceof LinkedInError) {
          console.warn("[thought-leadership] LinkedIn post:", e.status, e.message);
          if (e.status === 401) {
            await settle({ status: "failed", reason: "token_refused" });
            await markExpired(db, p.person_id, now);
            throw new HttpError(409, `${name}'s LinkedIn connection has run out. Connect it again.`);
          }
          if (e.definite) {
            await settle({ status: "failed", reason: `refused_${e.status ?? "no_answer"}`, image_urn: imageUrn });
            throw new HttpError(502, "LinkedIn did not take the post. Nothing was posted. Try again.");
          }
          await settle({ status: "unknown", reason: `lost_${e.status ?? "no_answer"}`, image_urn: imageUrn });
          throw new HttpError(502, `LinkedIn's answer was lost, so the post may be on LinkedIn. Check ${name}'s profile, then use Mark as posted.`);
        }
        // Anything else: whether LinkedIn has the post is not known, so it is never sent again on its own.
        await settle({ status: "unknown", reason: "error" }).catch(() => undefined);
        throw e;
      }
      // On LinkedIn now: the intent keeps the address first, so a later press repairs the piece instead of posting again.
      const url = postUrlOf(urn);
      await settle({ status: "posted", post_urn: urn, post_url: url, image_urn: imageUrn });
      return published(db, p, urn, url, deps.now().toISOString());
    },
  };
}
