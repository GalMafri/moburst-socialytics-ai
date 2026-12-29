// supabase/functions/_shared/calendar/approval.ts
//
// Approval links for a client's calendar (Lital, 17 Dec 2026; design:
// docs/superpowers/specs/2026-12-17-calendar-approval-link-design.md).
//
// Staff send a week of posts to the client as a private link. Anyone holding
// the link sees the posts as they were sent and approves each one, asks for
// changes, or comments, with no sign-in. The answers are kept per post, and an
// approval lands on the post's design in use, the same flag the calendar's
// approve chip sets, but only when that design is still the one the client
// saw. Nothing here ever writes a design's rejected fields: those hide the
// design and teach the design memory, which a client's "change the copy" must
// not do. No paid call.

export interface SnapshotMedia { url: string; kind: "image" | "video" }

/** One post as the link shows it: what the PDF export builds (src/lib/calendarExport.ts ExportPost). */
export interface SnapshotPost {
  key: string;
  date: string;
  time: string;
  platform: string;
  platformKey: string;
  /** The other platform of a post for both Facebook and Instagram; absent on every other post and on links sent before 29 Dec 2026. */
  alsoOn?: string;
  format: string;
  isStory: boolean;
  textOnly: boolean;
  copy: string;
  hashtags: string[];
  cta: string;
  media: SnapshotMedia[];
  stories: SnapshotPost[];
}

/** The posts a link was sent with (src/lib/calendarExport.ts CalendarExport). */
export interface ApprovalSnapshot {
  days: Array<{ date: string; label: string; posts: SnapshotPost[] }>;
  counts: { posts: number; stories: number };
  platforms: string[];
}

export type FeedbackKind = "approve" | "changes" | "comment";
/** What an answer did to the post's approval. */
export type ApprovalOutcome = "set" | "cleared" | "unchanged" | "no_design" | "design_changed";

export const LINK_DAYS = 30;
export const MAX_COMMENT = 2000;
export const MAX_NAME = 80;
export const MAX_ENTRIES = 500;
export const CLOSED_LINE = "This link is closed or has expired. Ask your Moburst team for a new one.";
export const FULL_LINE = "This link has taken all the answers it can. Ask your Moburst team for a new one.";

/** A refusal with the line the person reads and the status it is answered with. */
export class ApprovalRefused extends Error {
  status: number;
  constructor(status: number, line: string) {
    super(line);
    this.name = "ApprovalRefused";
    this.status = status;
  }
}

export interface LinkRecord {
  id: string;
  client_id: string;
  token: string;
  date_from: string;
  date_to: string;
  platforms: string[] | null;
  snapshot: ApprovalSnapshot;
  created_by: string | null;
  created_at: string;
  expires_at: string;
  closed_at: string | null;
  closed_by?: string | null;
}

export interface EntryRecord {
  id: string;
  link_id: string;
  client_id: string;
  post_key: string;
  kind: FeedbackKind;
  comment: string | null;
  author_name: string;
  created_at: string;
}

/** A design of the post that is neither turned down nor archived, with media. */
export interface LiveDesign { id: string; media_urls: string[]; variant_group_id: string | null; is_selected: boolean | null; variant_angle: string | null; created_at: string }
export interface ApprovalPatch { is_approved: boolean; approved_at: string | null; approved_by: null }
export interface ClientFace { name: string; logo_url: string | null; logo_background: string | null }

/** What the rules read and write, so they can run on any store. */
export interface ApprovalStore {
  /** Which of these post keys are calendar posts of the client. */
  postKeysOf(clientId: string, keys: string[]): Promise<Set<string>>;
  insertLink(row: Omit<LinkRecord, "id" | "closed_at" | "closed_by">): Promise<LinkRecord>;
  closeLink(id: string, userId: string, at: string): Promise<void>;
  linkByToken(token: string): Promise<LinkRecord | null>;
  clientFace(clientId: string): Promise<ClientFace>;
  /** This link's answers, oldest first. */
  entries(linkId: string): Promise<EntryRecord[]>;
  countEntries(linkId: string): Promise<number>;
  insertEntry(row: Omit<EntryRecord, "id">): Promise<EntryRecord>;
  /** The post's designs with media, turned-down and archived ones left out. */
  liveDesigns(clientId: string, postKey: string): Promise<LiveDesign[]>;
  /** Writes the patch to these designs and every design of these variant groups, within the client. */
  setApproval(clientId: string, ids: string[], groups: string[], patch: ApprovalPatch): Promise<void>;
}

/** 32 random bytes, base64url without padding: 43 characters. */
export function newToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/** Every post of the snapshot and every Story inside one, in order. */
export function snapshotPosts(s: ApprovalSnapshot): SnapshotPost[] {
  const out: SnapshotPost[] = [];
  const walk = (p: SnapshotPost) => { out.push(p); for (const st of p.stories ?? []) walk(st); };
  for (const d of s?.days ?? []) for (const p of d.posts ?? []) walk(p);
  return out;
}

const DESIGN_OPTION = /^Design option \d+$/;

/**
 * The designs a post goes out with, by the rule the link's snapshot used
 * (src/lib/postMediaTiles.ts mediaInUse): every design in use, oldest first,
 * else the post's newest design option.
 */
export function designsShown(rows: LiveDesign[]): LiveDesign[] {
  const withMedia = rows.filter((r) => (r.media_urls ?? []).length > 0);
  const byAge = (a: LiveDesign, b: LiveDesign) => (a.created_at || "").localeCompare(b.created_at || "");
  const inUse = withMedia.filter((r) => r.is_selected).sort(byAge);
  if (inUse.length) return inUse;
  const newest = withMedia.filter((r) => DESIGN_OPTION.test(String(r.variant_angle ?? ""))).sort(byAge).at(-1);
  return newest ? [newest] : [];
}

const sameSet = (a: string[], b: string[]) => {
  const x = new Set(a);
  const y = new Set(b);
  return x.size === y.size && [...x].every((v) => y.has(v));
};

export function linkOpen(link: { closed_at: string | null; expires_at: string }, now: Date): boolean {
  return !link.closed_at && new Date(link.expires_at).getTime() > now.getTime();
}

export async function createLink(store: ApprovalStore, a: {
  clientId: string;
  userId: string;
  dateFrom: string;
  dateTo: string;
  platforms: string[] | null;
  snapshot: ApprovalSnapshot;
  /** The address every picture must start with: this project's public generated-media files. */
  mediaPrefix: string;
  now?: Date;
}): Promise<{ id: string; token: string; expires_at: string }> {
  const posts = snapshotPosts(a.snapshot);
  if (!posts.length) throw new ApprovalRefused(400, "There are no posts to send.");
  const keys = [...new Set(posts.map((p) => String(p.key ?? "")))];
  const known = await store.postKeysOf(a.clientId, keys);
  if (keys.some((k) => !known.has(k))) throw new ApprovalRefused(400, "Some of these posts are not on this client's calendar.");
  const urls = posts.flatMap((p) => (p.media ?? []).map((m) => String(m?.url ?? "")));
  if (urls.some((u) => !u.startsWith(a.mediaPrefix))) throw new ApprovalRefused(400, "Some of these designs are not stored in Socialytics.");
  const now = a.now ?? new Date();
  const link = await store.insertLink({
    client_id: a.clientId,
    token: newToken(),
    date_from: a.dateFrom,
    date_to: a.dateTo,
    platforms: a.platforms,
    snapshot: a.snapshot,
    created_by: a.userId,
    created_at: now.toISOString(),
    expires_at: new Date(now.getTime() + LINK_DAYS * 86_400_000).toISOString(),
  });
  return { id: link.id, token: link.token, expires_at: link.expires_at };
}

export async function closeLink(store: ApprovalStore, linkId: string, userId: string, now: Date = new Date()): Promise<void> {
  await store.closeLink(linkId, userId, now.toISOString());
}

async function openLink(store: ApprovalStore, token: string, now: Date): Promise<LinkRecord> {
  const link = token ? await store.linkByToken(token) : null;
  if (!link || !linkOpen(link, now)) throw new ApprovalRefused(404, CLOSED_LINE);
  return link;
}

export interface ViewAnswer {
  client: ClientFace;
  link: { date_from: string; date_to: string; expires_at: string };
  snapshot: ApprovalSnapshot;
  entries: Array<Pick<EntryRecord, "post_key" | "kind" | "comment" | "author_name" | "created_at">>;
}

export async function viewLink(store: ApprovalStore, token: string, now: Date): Promise<ViewAnswer> {
  const link = await openLink(store, token, now);
  const [client, entries] = await Promise.all([store.clientFace(link.client_id), store.entries(link.id)]);
  return {
    client,
    link: { date_from: link.date_from, date_to: link.date_to, expires_at: link.expires_at },
    snapshot: link.snapshot,
    entries: entries.map(({ post_key, kind, comment, author_name, created_at }) => ({ post_key, kind, comment, author_name, created_at })),
  };
}

const KINDS: readonly FeedbackKind[] = ["approve", "changes", "comment"];

export async function decide(
  store: ApprovalStore,
  token: string,
  d: { postKey: string; kind: FeedbackKind; comment?: string | null; authorName: string },
  now: Date,
): Promise<{ entry: EntryRecord; approval: ApprovalOutcome }> {
  const link = await openLink(store, token, now);
  const seen = snapshotPosts(link.snapshot).find((p) => p.key === d.postKey);
  if (!seen) throw new ApprovalRefused(400, "This post is not on this link.");
  if (!KINDS.includes(d.kind)) throw new ApprovalRefused(400, "Approve, ask for changes, or comment.");
  const name = String(d.authorName ?? "").trim();
  if (!name) throw new ApprovalRefused(400, "Write your name first.");
  if (name.length > MAX_NAME) throw new ApprovalRefused(400, `Keep your name to ${MAX_NAME} characters.`);
  const comment = String(d.comment ?? "").trim();
  if (comment.length > MAX_COMMENT) throw new ApprovalRefused(400, `Keep the comment to ${MAX_COMMENT} characters.`);
  if (d.kind === "changes" && !comment) throw new ApprovalRefused(400, "Say what to change.");
  if (d.kind === "comment" && !comment) throw new ApprovalRefused(400, "Write a comment first.");
  if ((await store.countEntries(link.id)) >= MAX_ENTRIES) throw new ApprovalRefused(429, FULL_LINE);

  const at = now.toISOString();
  const entry = await store.insertEntry({
    link_id: link.id, client_id: link.client_id, post_key: seen.key, kind: d.kind, comment: comment || null, author_name: name, created_at: at,
  });
  if (d.kind === "comment") return { entry, approval: "unchanged" };

  // The approval lands only on the very design the client saw: the same rule and the same media, no more, no less.
  const designs = designsShown(await store.liveDesigns(link.client_id, seen.key));
  if (!designs.length) return { entry, approval: "no_design" };
  const sawUrls = (seen.media ?? []).map((m) => m.url);
  if (!sawUrls.length || !sameSet(sawUrls, designs.flatMap((r) => r.media_urls))) return { entry, approval: "design_changed" };

  const approve = d.kind === "approve";
  const patch: ApprovalPatch = { is_approved: approve, approved_at: approve ? at : null, approved_by: null };
  const groups = [...new Set(designs.map((r) => r.variant_group_id).filter((g): g is string => !!g))];
  await store.setApproval(link.client_id, designs.map((r) => r.id), groups, patch);
  return { entry, approval: approve ? "set" : "cleared" };
}

const COLOR = /^#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i;
const LINK_COLUMNS = "id, client_id, token, date_from, date_to, platforms, snapshot, created_by, created_at, expires_at, closed_at, closed_by";
const ENTRY_COLUMNS = "id, link_id, client_id, post_key, kind, comment, author_name, created_at";

// deno-lint-ignore no-explicit-any
type Db = any;

const must = <T>(r: { data: T; error: { message: string } | null }): T => {
  if (r.error) throw new Error(r.error.message);
  return r.data;
};

/** The store over Supabase, with the service role. `publicUrl` turns a generated-media path into its public address. */
export function supabaseApprovalStore(db: Db, publicUrl: (path: string) => string): ApprovalStore {
  return {
    async postKeysOf(clientId, keys) {
      if (!keys.length) return new Set();
      const rows = must<Array<{ post_key: string }> | null>(await db.from("calendar_posts").select("post_key").eq("client_id", clientId).in("post_key", keys));
      return new Set((rows ?? []).map((r) => r.post_key));
    },
    async insertLink(row) {
      return must<LinkRecord>(await db.from("calendar_approval_links").insert(row).select(LINK_COLUMNS).single());
    },
    async closeLink(id, userId, at) {
      must(await db.from("calendar_approval_links").update({ closed_at: at, closed_by: userId }).eq("id", id).is("closed_at", null));
    },
    async linkByToken(token) {
      return must<LinkRecord | null>(await db.from("calendar_approval_links").select(LINK_COLUMNS).eq("token", token).maybeSingle());
    },
    async clientFace(clientId) {
      const row = must<{ name?: string | null; logo_url?: string | null; design_brand_settings?: unknown } | null>(
        await db.from("clients").select("name, logo_url, design_brand_settings(logo_path, background)").eq("id", clientId).maybeSingle(),
      );
      const raw = row?.design_brand_settings as { logo_path?: string | null; background?: string | null } | Array<{ logo_path?: string | null; background?: string | null }> | null | undefined;
      const settings = (Array.isArray(raw) ? raw[0] : raw) ?? null;
      const stored = settings?.logo_path ? publicUrl(settings.logo_path) : null;
      const bg = settings?.background && COLOR.test(settings.background.trim()) ? settings.background.trim() : null;
      return { name: row?.name ?? "", logo_url: stored || row?.logo_url || null, logo_background: bg };
    },
    async entries(linkId) {
      return must<EntryRecord[] | null>(await db.from("calendar_approval_feedback").select(ENTRY_COLUMNS).eq("link_id", linkId).order("created_at", { ascending: true }).limit(MAX_ENTRIES)) ?? [];
    },
    async countEntries(linkId) {
      const r = await db.from("calendar_approval_feedback").select("id", { count: "exact", head: true }).eq("link_id", linkId);
      if (r.error) throw new Error(r.error.message);
      return r.count ?? 0;
    },
    async insertEntry(row) {
      return must<EntryRecord>(await db.from("calendar_approval_feedback").insert(row).select(ENTRY_COLUMNS).single());
    },
    async liveDesigns(clientId, postKey) {
      const rows = must<LiveDesign[] | null>(await db.from("post_iterations").select("id, media_urls, variant_group_id, is_selected, variant_angle, created_at")
        .eq("client_id", clientId).eq("calendar_post_key", postKey)
        .is("rejected_at", null).is("archived_at", null));
      return (rows ?? []).filter((r) => Array.isArray(r.media_urls) && r.media_urls.length > 0);
    },
    async setApproval(clientId, ids, groups, patch) {
      if (ids.length) must(await db.from("post_iterations").update(patch).eq("client_id", clientId).in("id", ids));
      if (groups.length) must(await db.from("post_iterations").update(patch).eq("client_id", clientId).in("variant_group_id", groups));
    },
  };
}
