// A person changing a client's chosen competitors from Client setup.
//
// Every client gets three competitors chosen automatically (the lifecycle's
// competitors step). Moburst staff may change them: replace one, remove one,
// reorder them, add one when fewer than three are chosen, and correct a
// competitor's handle on a platform. The edit works on the set reports use
// (pickRunSelection's runnable set), in place: the weekly reads
// (social-read/profiles.ts) and the strategy follow the newest confirmed
// set's selected competitors, so the same set changing is picked up as it is.
// A competitor that leaves the three stays in the set as a candidate, so
// reports already run keep pointing at it.
//
// The contract with the automatic swap: a set whose confirmed_by is set
// belongs to a person, and the automatic swap leaves it alone. So every write
// here on a confirmed set first stamps confirmed_by (the editing person) and
// confirmed_at (now), guarded so nothing lands while a report runs on the set
// (status analyzing). A draft gets its owner when it is confirmed
// (confirm-competitor-set).

import { classifyProfileUrl, isProfileUrlInput } from "@/lib/profileUrl";
import { invokeResendable, sendQuietly, writeResendable } from "@/lib/quietSend";
import { pickRunSelection, type SetRow } from "@/lib/competitiveFlow";

/** How many competitors a set analyses. */
export const MAX_CHOSEN = 3;

/** The platforms Socialytics reads publicly (supabase/functions/social-read/readers/index.ts READ_PLATFORMS). */
export const READ_PLATFORMS = ["instagram", "facebook", "tiktok", "linkedin"] as const;
export type ReadPlatform = (typeof READ_PLATFORMS)[number];

export type EditRow = {
  id: string;
  name: string;
  website_url: string | null;
  similarity_score: number | null;
  is_selected: boolean;
  selected_rank: number | null;
  source?: string | null;
  profile_detection?: unknown;
};

/** One of the chosen three: a competitor already in the set, or a company a person typed. */
export type Slot = { kind: "existing"; id: string } | { kind: "new"; name: string; website_url: string | null };

/** edit: the set reports use. readonly: a report runs on it. pick: a draft, or no set yet. */
export type EditMode = "edit" | "readonly" | "pick";

type SetLike = Pick<SetRow, "id" | "status" | "created_at" | "confirmed_at">;

/** The set the editor works on, and how. */
export function editTarget<T extends SetLike>(sets: T[]): { set: T | null; mode: EditMode } {
  const { latest, runnable } = pickRunSelection(sets as unknown as SetRow[]);
  if (runnable) return { set: runnable as unknown as T, mode: runnable.status === "analyzing" ? "readonly" : "edit" };
  return { set: (latest as unknown as T) ?? null, mode: "pick" };
}

/** The selected competitors, in rank order. */
export function slotsFrom(rows: EditRow[]): Slot[] {
  return rows.filter((r) => r.is_selected)
    .sort((a, b) => (a.selected_rank ?? 9) - (b.selected_rank ?? 9))
    .slice(0, MAX_CHOSEN)
    .map((r) => ({ kind: "existing" as const, id: r.id }));
}

/** Two typed companies are the same one when they share a name or a website. */
const sameTyped = (a: Extract<Slot, { kind: "new" }>, b: Extract<Slot, { kind: "new" }>) =>
  a.name.trim().toLowerCase() === b.name.trim().toLowerCase() || (!!hostOf(a.website_url) && hostOf(a.website_url) === hostOf(b.website_url));

const sameSlot = (a: Slot, b: Slot) =>
  a.kind === "existing" && b.kind === "existing" ? a.id === b.id
    : a.kind === "new" && b.kind === "new" && sameTyped(a, b);

/**
 * A typed company that is already in the set (the same name or website) is
 * that competitor. QA 1 Dec 2026: typing a company already among the three
 * showed three cards, but the save mapped both onto the one competitor and
 * left the set with two.
 */
export function resolveSlot(rows: EditRow[], slot: Slot): Slot {
  if (slot.kind !== "new") return slot;
  const row = matchingRow(rows, slot);
  return row ? { kind: "existing", id: row.id } : slot;
}

export function moveSlot(slots: Slot[], index: number, delta: -1 | 1): Slot[] {
  const to = index + delta;
  if (index < 0 || index >= slots.length || to < 0 || to >= slots.length) return slots;
  const next = [...slots];
  [next[index], next[to]] = [next[to], next[index]];
  return next;
}

export function removeSlot(slots: Slot[], index: number): Slot[] {
  return slots.filter((_, i) => i !== index);
}

/** Put `slot` at `index`. One already among the three (a typed company matched against `rows` too) swaps places with it. */
export function replaceSlot(slots: Slot[], index: number, chosen: Slot, rows: EditRow[] = []): Slot[] {
  const slot = resolveSlot(rows, chosen);
  const next = [...slots];
  const at = next.findIndex((s) => sameSlot(s, slot));
  if (at === index) return slots;
  if (at >= 0) next[at] = next[index];
  next[index] = slot;
  return next;
}

/** Add `slot` at the end, while fewer than three are chosen and it is not chosen already (a typed company matched against `rows` too). */
export function addSlot(slots: Slot[], chosen: Slot, rows: EditRow[] = []): Slot[] {
  const slot = resolveSlot(rows, chosen);
  if (slots.length >= MAX_CHOSEN || slots.some((s) => sameSlot(s, slot))) return slots;
  return [...slots, slot];
}

/** The set's other competitors, closest first. */
export function candidatesFor(rows: EditRow[], slots: Slot[]): EditRow[] {
  const taken = new Set(slots.flatMap((s) => (s.kind === "existing" ? [s.id] : [])));
  return rows.filter((r) => !taken.has(r.id)).sort((a, b) =>
    (b.similarity_score ?? -1) - (a.similarity_score ?? -1) || a.name.localeCompare(b.name));
}

/** A company a person typed; null without a name. A website with no scheme gets https. */
export function newSlot(name: string, website: string): Slot | null {
  const n = name.trim();
  if (!n) return null;
  const w = website.trim();
  return { kind: "new", name: n, website_url: w ? (/^https?:\/\//i.test(w) ? w : `https://${w}`) : null };
}

/** Whether the three on screen differ from the saved selection. */
export function slotsDiffer(rows: EditRow[], slots: Slot[]): boolean {
  const saved = slotsFrom(rows);
  return saved.length !== slots.length || saved.some((s, i) => !sameSlot(s, slots[i]));
}

function hostOf(url: string | null | undefined): string {
  if (!url) return "";
  try {
    return new URL(/^https?:\/\//i.test(url) ? url : `https://${url}`).hostname.replace(/^www\./, "").toLowerCase();
  } catch {
    return "";
  }
}

/** A typed company that is already in the set (the same name or the same website). */
export function matchingRow(rows: EditRow[], slot: Extract<Slot, { kind: "new" }>): EditRow | undefined {
  const name = slot.name.trim().toLowerCase();
  const host = hostOf(slot.website_url);
  return rows.find((r) => r.name.trim().toLowerCase() === name || (!!host && hostOf(r.website_url) === host));
}

export type SavePlan = {
  /** Rows whose rank changes or which leave the three: rank cleared first (one competitor per rank in a set). */
  clear: string[];
  /** Rows given a rank after the clear. */
  rank: Array<{ id: string; rank: number }>;
  /** Typed companies new to the set. */
  insert: Array<{ name: string; website_url: string | null; rank: number }>;
};

/** The competitors `slots` come to: set rows by id with their rank, and typed companies new to the set. One company counts once. */
function chosenCompanies(rows: EditRow[], slots: Slot[]): { want: Map<string, number>; insert: SavePlan["insert"] } {
  const want = new Map<string, number>();
  const insert: SavePlan["insert"] = [];
  slots.slice(0, MAX_CHOSEN).forEach((slot, i) => {
    const id = slot.kind === "existing" ? slot.id : matchingRow(rows, slot)?.id;
    if (id) {
      if (!want.has(id)) want.set(id, i + 1);
    } else if (slot.kind === "new" && !insert.some((c) => sameTyped({ kind: "new", ...c }, slot))) {
      insert.push({ name: slot.name, website_url: slot.website_url, rank: i + 1 });
    }
  });
  return { want, insert };
}

/** How many distinct competitors a save of `slots` leaves chosen. Save is offered only when this is three. */
export function chosenAfterSave(rows: EditRow[], slots: Slot[]): number {
  const { want, insert } = chosenCompanies(rows, slots);
  return want.size + insert.length;
}

/** What a save writes to turn the saved selection into `slots`. */
export function planSave(rows: EditRow[], slots: Slot[]): SavePlan {
  const { want, insert } = chosenCompanies(rows, slots);
  const byId = new Map(rows.map((r) => [r.id, r]));
  const clear = rows.filter((r) => (r.is_selected || r.selected_rank != null) && (want.get(r.id) !== r.selected_rank || !r.is_selected)).map((r) => r.id);
  const rank = [...want].filter(([id, n]) => {
    const r = byId.get(id);
    return !r || !r.is_selected || r.selected_rank !== n;
  }).map(([id, n]) => ({ id, rank: n }));
  return { clear, rank, insert };
}

/** The set belongs to this person from now: the automatic swap leaves it alone. */
export function ownershipPatch(userId: string, now: Date): { confirmed_by: string; confirmed_at: string } {
  return { confirmed_by: userId, confirmed_at: now.toISOString() };
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- the Supabase client or a test double, typed loosely like the other write helpers
type Db = any;
type Reply = { data?: unknown; error: unknown };
type SendOpts = { waits?: number[] };
type SetRef = { id: string; status: string };

const send = <T extends Reply>(fn: () => PromiseLike<T>, opts: SendOpts) => sendQuietly(fn, { again: writeResendable, ...(opts.waits ? { waits: opts.waits } : {}) });

/**
 * Mark a confirmed set as the person's before any change to it. False when a
 * report is running on it (the write is guarded on the status). A draft has
 * nothing to mark.
 */
async function claim(db: Db, set: SetRef, userId: string, now: Date, opts: SendOpts): Promise<boolean> {
  if (set.status === "draft") return true;
  const { data, error } = await send(() => db.from("competitor_sets").update(ownershipPatch(userId, now))
    .eq("id", set.id).neq("status", "analyzing").select("id"), opts);
  if (error) throw error;
  return Array.isArray(data) && data.length > 0;
}

/**
 * Save the chosen three. Keeps the same set: marks it as the person's,
 * clears the ranks that change, adds typed companies (source manual) and
 * gives the new ranks. With no set, a draft is made to hold them. Returns the
 * ids of the competitors new to the set, whose profiles are then looked up.
 */
export async function saveCompetitorEdits(db: Db, args: {
  set: SetRef | null; clientId: string; userId: string; now: Date; rows: EditRow[]; slots: Slot[];
} & SendOpts): Promise<{ saved: boolean; setId: string | null; newIds: string[] }> {
  // Two slots that are one company would save fewer competitors than shown: nothing is written.
  if (chosenAfterSave(args.rows, args.slots) < Math.min(args.slots.length, MAX_CHOSEN)) return { saved: false, setId: args.set?.id ?? null, newIds: [] };
  const plan = planSave(args.rows, args.slots);
  let set = args.set;
  if (!set) {
    const { data, error } = await send(() => db.from("competitor_sets").insert({ client_id: args.clientId }).select("id").single(), args);
    if (error || !(data as { id?: string } | null)?.id) throw error ?? new Error("no set");
    set = { id: (data as { id: string }).id, status: "draft" };
  }
  if (!(await claim(db, set, args.userId, args.now, args))) return { saved: false, setId: set.id, newIds: [] };
  if (plan.clear.length) {
    const { error } = await send(() => db.from("competitors").update({ is_selected: false, selected_rank: null }).eq("set_id", set!.id).in("id", plan.clear), args);
    if (error) throw error;
  }
  let newIds: string[] = [];
  if (plan.insert.length) {
    const { data, error } = await send(() => db.from("competitors").insert(plan.insert.map((c) => ({
      set_id: set!.id, client_id: args.clientId, name: c.name, website_url: c.website_url, source: "manual", is_selected: true, selected_rank: c.rank,
    }))).select("id"), args);
    if (error) throw error;
    newIds = ((data ?? []) as Array<{ id: string }>).map((r) => r.id);
  }
  for (const r of plan.rank) {
    const { error } = await send(() => db.from("competitors").update({ is_selected: true, selected_rank: r.rank }).eq("id", r.id).eq("set_id", set!.id), args);
    if (error) throw error;
  }
  return { saved: true, setId: set.id, newIds };
}

/**
 * Remove a competitor from a set on the Competitors page. QA 2 Dec 2026,
 * K1-05: Remove used to delete the row, and the database then deleted its
 * read profiles, stored posts, snapshots and read history with it (on delete
 * cascade). A competitor Socialytics has read (any social_profiles row) now
 * leaves the three and stays in the set as a candidate, as in the editor
 * above; only one never read is deleted, with the handles found for it.
 * `keep` says the page already knows it was read. Throws when nothing changed.
 */
export async function removeFromSet(db: Db, args: { setId: string; competitorId: string; keep?: boolean } & SendOpts): Promise<"kept" | "deleted"> {
  let keep = !!args.keep;
  if (!keep) {
    const { data, error } = await send(() => db.from("social_profiles").select("id").eq("competitor_id", args.competitorId).limit(1), args);
    if (error) throw error;
    keep = Array.isArray(data) && data.length > 0;
  }
  if (keep) {
    const { data, error } = await send(() => db.from("competitors").update({ is_selected: false, selected_rank: null })
      .eq("id", args.competitorId).eq("set_id", args.setId).select("id"), args);
    if (error) throw error;
    if (!Array.isArray(data) || data.length === 0) throw new Error("not removed");
    return "kept";
  }
  const { error } = await send(() => db.from("competitors").delete().eq("id", args.competitorId).eq("set_id", args.setId), args);
  if (error) throw error;
  return "deleted";
}

/** A typed handle or a pasted profile address, read; null when it is not a profile (a post, a page, another site). */
export function readTypedHandle(raw: string, platform: string) {
  const text = raw.trim();
  if (!text) return null;
  // A pasted profile URL is read for its handle; anything else is taken as the handle itself.
  const fromUrl = classifyProfileUrl(text);
  if (isProfileUrlInput(text) && !fromUrl) return null;
  const handle = (fromUrl?.handle || text).replace(/^@/, "").trim();
  return handle ? { platform: fromUrl?.platform || platform, handle, fromUrl } : null;
}

/** A person's handle for a competitor on a platform: source manual, so automatic lookups leave it as it is. False when not saved (a report runs, or it is not a profile). */
export async function saveHandle(db: Db, args: {
  set: SetRef; clientId: string; userId: string; now: Date; competitorId: string; platform: string; raw: string;
} & SendOpts): Promise<boolean> {
  const typed = readTypedHandle(args.raw, args.platform);
  if (!typed) return false;
  if (!(await claim(db, args.set, args.userId, args.now, args))) return false;
  const { error } = await send(() => db.from("competitor_handles").upsert({
    competitor_id: args.competitorId, client_id: args.clientId, platform: typed.platform, handle: typed.handle,
    profile_url: typed.fromUrl?.profile_url || null, is_active: true, detection_confidence: 1, source: "manual",
  }, { onConflict: "competitor_id,platform" }), args);
  if (error) throw error;
  return true;
}

/** A handle a person removed: kept as rejected, so automatic lookups do not add it back. */
export async function clearHandle(db: Db, args: { set: SetRef; userId: string; now: Date; handleId: string } & SendOpts): Promise<boolean> {
  if (!(await claim(db, args.set, args.userId, args.now, args))) return false;
  const { error } = await send(() => db.from("competitor_handles").update({ is_active: false, source: "rejected" }).eq("id", args.handleId), args);
  if (error) throw error;
  return true;
}

export type HandleLike = {
  id: string; competitor_id: string; platform: string; handle: string | null; profile_url?: string | null;
  is_active?: boolean | null; source?: string | null; detection_confidence?: number | string | null;
};
export type ReadLike = { competitor_id: string | null; platform: string; handle: string; confirmed: boolean | null; last_read_at: string | null; last_read_status: string | null };
export type ProfileState = "read" | "not_found" | "waiting";

const clean = (h: unknown) => String(h ?? "").trim().replace(/^@/, "").toLowerCase();
/**
 * Whether a read is of this handle. A read is stored under the name in the profile's address, which for a Facebook
 * page can be its number (facebook.com/376730853080334) while the handle is its name (TopDogLaw).
 */
const isReadOf = (h: HandleLike, r: ReadLike) => clean(r.handle) === clean(h.handle)
  || String(h.profile_url ?? "").toLowerCase().split(/[/?#]+/).includes(clean(r.handle));

/**
 * Each read platform's state for a competitor: read; not found (no handle, or
 * the check found no such profile); or waiting for its first read. The handle
 * the reads use comes first: a person's, then RivalIQ's, then the strongest
 * detection (social-read/profiles.ts wantedProfiles).
 */
export function profileStates(competitorId: string, handles: HandleLike[], reads: ReadLike[]): Array<{ platform: ReadPlatform; state: ProfileState; handle?: HandleLike; readAt?: string | null }> {
  const weight = (h: HandleLike) => (h.source === "manual" ? 3 : h.source === "rivaliq" ? 2 : 0) + Number(h.detection_confidence ?? 0);
  return READ_PLATFORMS.map((platform) => {
    const handle = handles
      .filter((h) => h.competitor_id === competitorId && String(h.platform).toLowerCase() === platform && h.is_active !== false && h.source !== "rejected" && clean(h.handle))
      .sort((a, b) => weight(b) - weight(a))[0];
    if (!handle) return { platform, state: "not_found" as const };
    const read = reads.find((r) => r.competitor_id === competitorId && r.platform === platform && isReadOf(handle, r));
    const state: ProfileState = read?.last_read_status === "done" ? "read" : read?.confirmed === false ? "not_found" : "waiting";
    return { platform, state, handle, readAt: read?.last_read_at ?? null };
  });
}

/**
 * Look up the social profiles of competitors new to a set, four at a time,
 * through detect-competitor-handles (the lookup Competitors uses). Best
 * effort: a lookup that does not finish is run again by the next one.
 */
export async function detectHandles(invoke: (name: string, opts: { body: unknown }) => PromiseLike<Reply>, ids: string[]): Promise<void> {
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(4, ids.length) }, async () => {
    while (next < ids.length) {
      const id = ids[next++];
      await sendQuietly(() => invoke("detect-competitor-handles", { body: { competitor_id: id } }), { again: (e) => invokeResendable(e, { idempotent: true }) })
        .catch(() => undefined);
    }
  }));
}
