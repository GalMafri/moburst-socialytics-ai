// People: add, link (staff link client users, only admins staff accounts), read, delete (frees others' refs first).

import type { TlActionTable, TlCaller } from "../access.ts";
import { HttpError, Reply } from "../http.ts";
import { queueJob, spendOn } from "../jobs.ts";
import { isUploadedPhoto, pageSlugOf, pageUrl, profileUrl, slugOf, uploadedPhotoPath } from "../reader.ts";
import { IMAGE_BUCKET } from "../common.ts";
import { decodeImage } from "./pieces.ts";
import { addSignal } from "./preferences.ts";
import { type ActionDeps, DAY, LIMITS, limitJobs, must, NOT_FOUND, requester, TAG, textField } from "./limits.ts";

// deno-lint-ignore no-explicit-any
type Db = any;
type Topic = { name: string; state: string; why?: string; added?: boolean };

const REFS = "design-references";
const STATES = ["pinned", "added", "dropped", "learned"];

async function personOf(db: Db, id: string) {
  const p = must(await db.from("tl_people").select("id, status, archived_at, last_good_read_at, user_id, voice, topics, photo_path").eq("id", id).maybeSingle(), "read the person") as
    { id: string; status: string; archived_at: string | null; last_good_read_at: string | null; user_id: string | null; voice: unknown; topics: unknown; photo_path?: string | null } | null;
  if (!p) throw new HttpError(404, NOT_FOUND);
  return p;
}

async function roomForOne(db: Db, clientId: string) {
  const active = (must(await db.from("tl_people").select("id").eq("client_id", clientId).is("archived_at", null), "count the people") ?? []) as unknown[];
  if (active.length >= LIMITS.people) throw new HttpError(429, `A company can have at most ${LIMITS.people} active people. Archive someone first.`);
}

// A client user's reads a day: 10 per company, 3 per person.
async function readRoom(db: Db, caller: TlCaller, clientId: string, personId: string | null, now: Date) {
  if (caller.staff) return;
  await limitJobs(db, "tl_read", clientId, null, TAG.userRead, DAY, LIMITS.readsPerDay, now, `A company's people can be read ${LIMITS.readsPerDay} times a day. Try again tomorrow.`);
  if (personId) await limitJobs(db, "tl_read", clientId, personId, TAG.userRead, DAY, LIMITS.personReadsPerDay, now, `A person's posts can be read ${LIMITS.personReadsPerDay} times a day. Try again tomorrow.`);
}

export async function startRead(db: Db, caller: TlCaller, clientId: string, personId: string, now: Date): Promise<boolean> {
  const r = await queueJob(db, "tl_read", clientId, { person_id: personId, ...requester(caller) }, now, caller.staff ? TAG.read : TAG.userRead);
  // The system's own read of this person (the look upgrade, the weekly results) is under way: it becomes this read once the person is reading (its read
  // then records the dates and queues the full learning). Review, 8 Dec 2026.
  const taken = !r.queued && (must(await db.from("scheduled_jobs").select("id").eq("kind", "tl_read").eq("client_id", clientId).in("status", ["queued", "running"])
    .eq("payload->>person_id", personId).in("payload->>only", ["look", "results"]).limit(1), "read the person's open read") as unknown[] | null ?? []).length > 0;
  if (!r.queued && !taken) return false;
  must(await db.from("tl_people").update({ status: "reading" }).eq("id", personId).neq("status", "reading"), "mark the person reading");
  await firstProof(db, caller, clientId, now);
  return true;
}

/**
 * The company's first proof read, with whichever read comes first: queued when its site was never read (no proof
 * and no proof job, ever) and its tab is on. 3 Dec 2026, Wendover Housing: the person was added with spend off and
 * read later from the Read button, so the site was never read and the drafts had no facts or sources.
 */
export async function firstProof(db: Db, caller: TlCaller, clientId: string, now: Date): Promise<boolean> {
  const proof = (must(await db.from("tl_proof").select("id").eq("client_id", clientId).limit(1), "read the proof") ?? []) as unknown[];
  if (proof.length) return false;
  const ran = (must(await db.from("scheduled_jobs").select("id").eq("kind", "tl_proof").eq("client_id", clientId).limit(1), "read the proof jobs") ?? []) as unknown[];
  if (ran.length) return false;
  const c = must(await db.from("clients").select("thought_leadership_enabled").eq("id", clientId).maybeSingle(), "read the client") as { thought_leadership_enabled: boolean } | null;
  if (c?.thought_leadership_enabled !== true) return false;
  return (await queueJob(db, "tl_proof", clientId, { site: true, ...requester(caller) }, now, TAG.refresh)).queued;
}

function profile(body: Record<string, unknown>) {
  const out: Record<string, string | null> = {};
  for (const [k, max] of [["full_name", 120], ["role", 120], ["expertise", 500], ["about", 2000]] as const) {
    const v = textField(body, k, max);
    if (v !== undefined) out[k] = v;
  }
  return out;
}

const whole = (v: unknown, max: number) => Number.isInteger(v) && (v as number) >= 0 && (v as number) <= max;

function withTopic(current: unknown, change: unknown): { topics: Topic[]; signal: "pin" | "drop" | null; name: string } {
  const c = (change ?? {}) as Record<string, unknown>;
  const name = typeof c.name === "string" ? c.name.replace(/\s+/g, " ").trim().slice(0, 80) : "";
  const state = String(c.state);
  if (!name || !STATES.includes(state)) throw new HttpError(400, "Say which topic, and whether to pin, add, drop or reset it.");
  const topics = (Array.isArray(current) ? current : []).filter((t) => typeof t?.name === "string").map((t) => ({ ...t })) as Topic[];
  const hit = topics.find((t) => t.name.toLowerCase() === name.toLowerCase());
  // A topic typed in by hand remembers it (added: true), so Unpin and Bring back ("learned") return it to
  // "added" and the next read keeps it. QA 2 Dec 2026, T1-02: it became "learned" and the next read dropped it.
  if (hit) {
    if (hit.state === "added") hit.added = true;
    hit.state = state === "learned" && hit.added ? "added" : state;
  } else if (state === "learned") return { topics, signal: null, name };
  else if (topics.length >= 30) throw new HttpError(429, "A person can have at most 30 topics.");
  else topics.push(state === "dropped" ? { name, state } : { name, state: "added", added: true });
  return { topics, signal: state === "dropped" ? "drop" : state === "learned" ? null : "pin", name: hit?.name ?? name };
}

async function filesUnder(db: Db, bucket: string, folder: string): Promise<string[]> {
  const { data, error } = await db.storage.from(bucket).list(folder, { limit: 1000 });
  if (error) throw new Error(error.message);
  const out: string[] = [];
  for (const f of (data ?? []) as Array<{ name: string; id: string | null }>) {
    if (f.id === null) out.push(...(await filesUnder(db, bucket, `${folder}/${f.name}`)));
    else if (f.name) out.push(`${folder}/${f.name}`);
  }
  return out;
}

async function removeAll(db: Db, bucket: string, paths: string[]) {
  for (let i = 0; i < paths.length; i += 100) {
    const r = await db.storage.from(bucket).remove(paths.slice(i, i + 100));
    if (r.error) throw new Error(r.error.message);
  }
}

async function canReach(db: Db, user: string, client: string): Promise<boolean> {
  const { data, error } = await db.rpc("user_can_access_client", { _user: user, _client: client });
  if (error) throw new Error(`Could not check the account: ${error.message}`);
  return data === true;
}

/** Why a company with a content calendar cannot add its company page here (the screen holds Add with the same words). */
export const COMPANY_PAGE_IN_CALENDAR = "This company's LinkedIn page is planned in its content calendar. Add its people here.";

export function peopleActions(deps: ActionDeps): TlActionTable {
  return {
    "person.add": async (db, caller, t, body) => {
      const clientId = t.clientId!;
      const url = typeof body.linkedin_url === "string" ? body.linkedin_url : "";
      // 8 Dec 2026: a company page address adds the page, written as the company.
      const page = slugOf(url) ? null : pageSlugOf(url);
      const slug = page ?? slugOf(url);
      if (!slug) throw new HttpError(400, "That is not a LinkedIn profile or company page address. Paste one like https://www.linkedin.com/in/name or https://www.linkedin.com/company/name.");
      // Lital, 8 Dec 2026: a company page never overlaps the content calendar, which plans a client's LinkedIn page. Only a
      // company with thought leadership alone (clients.tl_only, no calendar) has its page written here.
      if (page) {
        const c = must(await db.from("clients").select("tl_only").eq("id", clientId).maybeSingle(), "read the client") as { tl_only: boolean | null } | null;
        if (!c?.tl_only) throw new HttpError(409, COMPANY_PAGE_IN_CALENDAR);
      }
      const now = deps.now();
      const fields = profile(body);
      const old = must(await db.from("tl_people").select("id, status, archived_at").eq("client_id", clientId).eq("linkedin_slug", slug).eq("kind", page ? "page" : "person").maybeSingle(), "read the person") as
        { id: string; status: string; archived_at: string | null } | null;
      const dup = new HttpError(409, page ? "This company page is already in the list." : "This person is already in the list.");
      if (old && !old.archived_at) throw dup;
      await roomForOne(db, clientId);
      const spend = await spendOn(db, clientId);
      const reads = spend && (!old || old.status === "new" || old.status === "read_failed");
      if (reads) await readRoom(db, caller, clientId, old?.id ?? null, now);
      let id = old?.id ?? "";
      if (old) must(await db.from("tl_people").update({ archived_at: null, ...fields }).eq("id", id), "restore the person");
      else {
        const { data, error } = await db.from("tl_people").insert({
          client_id: clientId, linkedin_url: page ? pageUrl(slug) : profileUrl(slug), linkedin_slug: slug, kind: page ? "page" : "person", ...fields, status: "new", created_by: caller.userId, created_at: now.toISOString(),
        }).select("id").single();
        if (error?.code === "23505") throw dup;
        if (error) throw new Error(`Could not add the person: ${error.message}`);
        id = String(data.id);
      }
      let queued = false, proofQueued = false;
      if (spend) {
        proofQueued = await firstProof(db, caller, clientId, now);
        if (reads) queued = await startRead(db, caller, clientId, id, now);
      }
      return new Reply({ person_id: id, restored: !!old, queued, proof_queued: proofQueued }, 202);
    },

    "person.archive": async (db, _c, t) => {
      must(await db.from("tl_people").update({ archived_at: deps.now().toISOString() }).eq("id", t.personId).is("archived_at", null), "archive the person");
      return { ok: true };
    },

    "person.restore": async (db, _c, t) => {
      if ((await personOf(db, t.personId!)).archived_at) {
        await roomForOne(db, t.clientId!);
        must(await db.from("tl_people").update({ archived_at: null }).eq("id", t.personId), "restore the person");
      }
      return { ok: true };
    },

    "person.update": async (db, caller, t, body) => {
      const patch: Record<string, unknown> = profile(body);
      if ("auto_draft" in body) {
        if (typeof body.auto_draft !== "boolean") throw new HttpError(400, "Auto-draft is on or off.");
        patch.auto_draft = body.auto_draft;
      }
      if ("cadence" in body) {
        const c = (body.cadence ?? {}) as Record<string, unknown>;
        if (!whole(c.posts_per_week, 7) || !whole(c.articles_per_month, 4)) throw new HttpError(400, "Choose 0 to 7 posts a week and 0 to 4 articles a month.");
        patch.cadence = { posts_per_week: c.posts_per_week, articles_per_month: c.articles_per_month };
      }
      let topic: ReturnType<typeof withTopic> | null = null;
      if ("voice_corrections" in body || "topic" in body) {
        const p = await personOf(db, t.personId!);
        if ("voice_corrections" in body) {
          const v = body.voice_corrections;
          if (!Array.isArray(v) || v.length > 20 || v.some((x) => typeof x !== "string")) throw new HttpError(400, "Send at most 20 corrections, each as text.");
          const voice = p.voice && typeof p.voice === "object" ? p.voice : {};
          patch.voice = { ...voice, corrections: (v as string[]).map((x) => x.trim().slice(0, 500)).filter(Boolean) };
        }
        if ("topic" in body) patch.topics = (topic = withTopic(p.topics, body.topic)).topics;
      }
      // Change photo (3 Dec 2026): a LinkedIn photo shown only to signed-in members cannot be read, so the team sets it.
      let oldPhoto: string | null = null;
      if ("photo" in body) {
        const img = decodeImage(body.photo);
        oldPhoto = (await personOf(db, t.personId!)).photo_path ?? null;
        const path = uploadedPhotoPath(t.clientId!, t.personId!, img.ext, deps.now());
        const up = await db.storage.from(IMAGE_BUCKET).upload(path, img.bytes, { contentType: img.ext === "png" ? "image/png" : "image/jpeg", upsert: true });
        if (up.error) throw new Error(`Could not store the photo: ${up.error.message}`);
        patch.photo_path = path;
      }
      if (!Object.keys(patch).length) throw new HttpError(400, "Nothing to change.");
      must(await db.from("tl_people").update(patch).eq("id", t.personId), "save the person");
      if (oldPhoto && oldPhoto !== patch.photo_path && isUploadedPhoto(oldPhoto)) await db.storage.from(IMAGE_BUCKET).remove([oldPhoto]);
      if (topic?.signal) await addSignal(db, caller, t.clientId!, t.personId!, topic.signal, { topic: topic.name }, deps.now());
      return { ok: true };
    },

    "person.link": async (db, caller, t, body) => {
      if (!("user_id" in body)) throw new HttpError(400, "Say which account to link, or none.");
      const userId = body.user_id === null ? null : String(body.user_id);
      const clientId = t.clientId!, personId = t.personId!;
      if ((await personOf(db, personId)).user_id === userId) return { linked: userId, changed: false, reset: 0 };
      if (userId) {
        const roles = ((must(await db.from("user_roles").select("role").eq("user_id", userId), "read the roles") ?? []) as Array<{ role: string }>).map((r) => r.role);
        if (roles.includes("admin") || roles.includes("moburst_user")) {
          if (!caller.admin) throw new HttpError(403, "Only an admin can link a person to a Moburst account.");
        } else if (!roles.includes("client")) throw new HttpError(400, "That account cannot be linked.");
        if (!(await canReach(db, userId, clientId))) throw new HttpError(404, NOT_FOUND);
      }
      const at = deps.now().toISOString();
      must(await db.from("tl_person_links").update({ cleared_at: at }).eq("person_id", personId).is("cleared_at", null), "close the link");
      if (userId) must(await db.from("tl_person_links").insert({ person_id: personId, client_id: clientId, user_id: userId, set_by: caller.userId, set_at: at, cleared_at: null }), "save the link");
      must(await db.from("tl_people").update({ user_id: userId }).eq("id", personId), "link the person");
      const off = { approved_version_id: null, approved_by: null, approved_at: null, updated_at: at };
      const was = ["approved", "waiting_approval"];
      const reset = (must(await db.from("tl_pieces").update({ status: "draft", ...off }).eq("person_id", personId).in("status", was).select("id"), "reset the approvals") ?? []) as unknown[];
      must(await db.from("tl_pieces").update({ status_before_claim: "draft", ...off }).eq("person_id", personId).eq("status", "drafting").in("status_before_claim", was), "reset the approvals");
      return { linked: userId, changed: true, reset: reset.length };
    },

    "person.linkable_users": async (db, caller, t) => {
      const clientId = t.clientId!;
      const c = must(await db.from("clients").select("hub_company_name, company_slug").eq("id", clientId).maybeSingle(), "read the client") as
        { hub_company_name: string | null; company_slug: string | null } | null;
      const ids = new Set<string>();
      const add = (rows: unknown) => ((rows ?? []) as Array<{ user_id: string }>).forEach((r) => ids.add(r.user_id));
      add(must(await db.from("client_users").select("user_id").eq("client_id", clientId), "read the users"));
      const company = c?.hub_company_name?.trim();
      if (company) add(must(await db.from("profiles").select("user_id").ilike("hub_company_name", `%${company.replace(/[%_\\]/g, "\\$&")}%`), "read the users"));
      if (c?.company_slug) add(must(await db.from("profiles").select("user_id").contains("allowed_company_slugs", [c.company_slug]), "read the users"));
      const roles = ids.size ? (must(await db.from("user_roles").select("user_id, role").in("user_id", [...ids]), "read the roles") ?? []) as Array<{ user_id: string; role: string }> : [];
      const staff = new Set(roles.filter((r) => r.role === "admin" || r.role === "moburst_user").map((r) => r.user_id));
      const users: Array<{ user_id: string; staff: boolean }> = [];
      for (const id of new Set(roles.filter((r) => r.role === "client" && !staff.has(r.user_id)).map((r) => r.user_id))) {
        if (await canReach(db, id, clientId)) users.push({ user_id: id, staff: false });
      }
      if (caller.admin) {
        const all = (must(await db.from("user_roles").select("user_id").in("role", ["admin", "moburst_user"]), "read the staff") ?? []) as Array<{ user_id: string }>;
        for (const id of new Set(all.map((r) => r.user_id))) users.push({ user_id: id, staff: true });
      }
      const profiles = users.length
        ? (must(await db.from("profiles").select("user_id, display_name, email").in("user_id", users.map((u) => u.user_id)), "read the profiles") ?? []) as Array<{ user_id: string; display_name: string | null; email: string | null }>
        : [];
      const named = users.map((u) => {
        const p = profiles.find((x) => x.user_id === u.user_id);
        return { ...u, name: p?.display_name ?? null, email: p?.email ?? null };
      });
      return { users: named.sort((a, b) => Number(a.staff) - Number(b.staff) || String(a.name ?? a.email).localeCompare(String(b.name ?? b.email))) };
    },

    "person.read": async (db, caller, t) => {
      const now = deps.now();
      const p = await personOf(db, t.personId!);
      if (p.archived_at) throw new HttpError(409, "This person is archived.");
      const next = p.last_good_read_at ? new Date(Date.parse(p.last_good_read_at) + LIMITS.refreshDays * DAY) : null;
      // Weekly for a ready person; a failed one may retry (readRoom).
      if (!caller.staff && p.status === "ready" && next && now < next) {
        throw new HttpError(429, `A person's posts can be read again once a week. Try again on ${next.toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" })}.`);
      }
      const spend = await spendOn(db, t.clientId!);
      if (spend) await readRoom(db, caller, t.clientId!, p.id, now);
      const queued = spend && (await startRead(db, caller, t.clientId!, p.id, now));
      return new Reply({ queued }, 202);
    },

    "person.delete": async (db, _c, t) => {
      const clientId = t.clientId!, personId = t.personId!;
      const ids = async (table: string) => ((must(await db.from(table).select("id").eq("person_id", personId), "read the person's rows") ?? []) as Array<{ id: string }>).map((r) => r.id);
      for (const [table, key] of [["tl_proof", "proof_id"], ["tl_person_posts", "own_post_id"]]) {
        const own = await ids(table);
        if (own.length) must(await db.from("tl_pieces").update({ [key]: null }).in(key, own).neq("person_id", personId), "free the pieces citing the person");
      }
      const pieces = (must(await db.from("tl_pieces").select("id, image_path").eq("person_id", personId), "read the pieces") ?? []) as Array<{ id: string; image_path: string | null }>;
      const versions = pieces.length ? (must(await db.from("tl_piece_versions").select("image_path").in("piece_id", pieces.map((p) => p.id)), "read the versions") ?? []) as Array<{ image_path: string | null }> : [];
      try {
        await removeAll(db, REFS, await filesUnder(db, REFS, `${clientId}/people/${personId}`));
        const images = new Set([...pieces, ...versions].map((r) => r.image_path).filter((p): p is string => !!p));
        for (const { id } of pieces) {
          const { data, error } = await db.storage.from(IMAGE_BUCKET).list(`${clientId}/tl`, { limit: 1000, search: `${id}-` });
          if (error) throw new Error(error.message);
          for (const f of (data ?? []) as Array<{ name: string; id: string | null }>) if (f.id !== null && f.name.startsWith(`${id}-`)) images.add(`${clientId}/tl/${f.name}`);
        }
        await removeAll(db, IMAGE_BUCKET, [...images]);
      } catch (e) {
        console.error(`[thought-leadership] files of ${personId} not deleted:`, e instanceof Error ? e.message : String(e));
        throw new HttpError(502, "The person's images could not be deleted. Try again.");
      }
      must(await db.from("tl_people").delete().eq("id", personId).eq("client_id", clientId), "delete the person");
      return { deleted: personId };
    },
  };
}
