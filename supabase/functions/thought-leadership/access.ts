// supabase/functions/thought-leadership/access.ts
//
// Who may do what in thought leadership (spec section 7,
// docs/superpowers/specs/2026-11-29-thought-leadership-design.md):
//
//   - targetOf: the client of an action comes from the row acted on (the
//     person, piece or proof), never the body. Only the work on a client
//     itself (adding a person, adding proof, the client switch, the estimate,
//     the client's spend switch, the proof refresh and the sweep) names its
//     client in the body. Every other id in the body must belong
//     to that client, else 404, so a body can never pair one company's client
//     with another company's row.
//   - callerFor: a signed-in person. The operational secret never stands in
//     for one (403); an OAuth token is refused by requireMember (connected
//     apps only read); the roles come from user_roles.
//   - allowed: the rule table. Admin only: the client switch, the spend
//     switch, deleting a person. Staff: linking, the accounts a person may be
//     linked to, the estimate. Anyone who can see the client: the sweep.
//     Approval: only the linked person. Mark posted: staff for an unlinked
//     person, or the linked person. Everything else: staff, or a client
//     member while the client's tab is on.
//
// Every staff member reaches every client (migration 20261111110000), so a
// staff caller can write to the client; a caller who passed requireMember and
// is not staff is a member of the client.

import { AuthzError, bearerToken, OAUTH_READ_ONLY, oauthClientOf, SERVER_SECRET_HEADER } from "../_shared/auth/authz.ts";
import { requireMember } from "../_shared/auth/requireMember.ts";
import { createClient } from "../_shared/supabase.ts";
import type { JobOutcome, ScheduledJob } from "../_shared/scheduled-jobs/types.ts";
import type { TlJobKind } from "./jobs.ts";
import { HttpError } from "./http.ts";

// deno-lint-ignore no-explicit-any
type Db = any;

export type TlAction =
  | "person.add" | "person.archive" | "person.restore" | "person.update" | "person.link" | "person.linkable_users" | "person.read" | "person.delete"
  | "proof.add" | "proof.remove" | "proof.refresh" | "plan.extend"
  | "piece.draft" | "piece.edit" | "piece.new_copy" | "piece.new_image" | "piece.upload_image" | "piece.send" | "piece.approve" | "piece.mark_posted" | "piece.discard"
  | "client.switch" | "spend.switch" | "client.sweep" | "estimate";

export const TL_ACTIONS: readonly TlAction[] = [
  "person.add", "person.archive", "person.restore", "person.update", "person.link", "person.linkable_users", "person.read", "person.delete",
  "proof.add", "proof.remove", "proof.refresh", "plan.extend",
  "piece.draft", "piece.edit", "piece.new_copy", "piece.new_image", "piece.upload_image", "piece.send", "piece.approve", "piece.mark_posted", "piece.discard",
  "client.switch", "spend.switch", "client.sweep", "estimate",
];

export const isTlAction = (v: unknown): v is TlAction => typeof v === "string" && (TL_ACTIONS as readonly string[]).includes(v);

export interface TlCaller {
  userId: string;
  staff: boolean;
  admin: boolean;
}

export interface Target {
  /** Null only for the global spend switch, which is no client's. */
  clientId: string | null;
  personId?: string;
  pieceId?: string;
  /** The account the person is linked to: the only one who may approve as them. */
  linkedUserId: string | null;
  /** The client's tab (clients.thought_leadership_enabled). */
  switchOn: boolean;
}

/** A handler of an action, run once the caller is allowed and the client swept. Refusals are thrown as HttpError; a Reply sets the status. */
export type TlActionHandler = (db: Db, caller: TlCaller, target: Target, body: Record<string, unknown>) => Promise<unknown>;
export type TlActionTable = Partial<Record<TlAction, TlActionHandler>>;

/** A handler of a job kind: one run of the job, answering the outcome the worker writes back. */
export type TlJobHandler = (db: Db, job: ScheduledJob, now: Date) => Promise<JobOutcome>;
export type TlJobTable = Partial<Record<TlJobKind, TlJobHandler>>;

// ── Rows ────────────────────────────────────────────────────────────────────

type RowKind = "person" | "piece" | "proof" | "own_post";
const ROW: Record<RowKind, { key: string; table: string; columns: string }> = {
  person: { key: "person_id", table: "tl_people", columns: "id, client_id, user_id" },
  piece: { key: "piece_id", table: "tl_pieces", columns: "id, client_id, person_id" },
  proof: { key: "proof_id", table: "tl_proof", columns: "id, client_id, person_id" },
  own_post: { key: "own_post_id", table: "tl_person_posts", columns: "id, client_id" },
};
type Row = { id: string; client_id: string; user_id?: string | null; person_id?: string | null };

/**
 * The actions whose client is named in the body: work on the client itself
 * (the proof refresh and the sweep are client-wide). spend.switch only with
 * client_id; without it, the global switch.
 */
const BODY_CLIENT: ReadonlySet<TlAction> = new Set(["person.add", "proof.add", "client.switch", "estimate", "spend.switch", "proof.refresh", "client.sweep"]);
/** For every other action, the row that carries its client. */
const ANCHOR: Partial<Record<TlAction, RowKind[]>> = {
  "person.archive": ["person"], "person.restore": ["person"], "person.update": ["person"], "person.link": ["person"],
  "person.linkable_users": ["person"], "person.read": ["person"], "person.delete": ["person"], "plan.extend": ["person"],
  "proof.remove": ["proof"],
  "piece.draft": ["piece"], "piece.edit": ["piece"], "piece.new_copy": ["piece"], "piece.new_image": ["piece"], "piece.upload_image": ["piece"],
  "piece.send": ["piece"], "piece.approve": ["piece"], "piece.mark_posted": ["piece"], "piece.discard": ["piece"],
};

/** The global spend switch's client: none. Named, so the cost guard does not read the target as a cost recorded without a client. */
const NO_CLIENT: string | null = null;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const NOT_FOUND = "That was not found.";

/** An id named in the body: absent (undefined or null) or a uuid; anything else names no row. */
function idIn(body: Record<string, unknown>, key: string): string | null {
  const v = body[key];
  if (v === undefined || v === null) return null;
  if (typeof v !== "string" || !UUID.test(v)) throw new HttpError(404, NOT_FOUND);
  return v;
}

async function rowOf(db: Db, kind: RowKind, id: string): Promise<Row> {
  const { table, columns } = ROW[kind];
  const { data, error } = await db.from(table).select(columns).eq("id", id).maybeSingle();
  if (error) throw new Error(`Could not read ${table}: ${error.message}`);
  if (!data) throw new HttpError(404, NOT_FOUND);
  return data as Row;
}

/**
 * The client an action is on, read from the row it acts on, with the person,
 * the piece, the person's linked account and the client's tab. Throws 400
 * when the body names no row (or no client where the client is named), 404
 * for a missing row or any id in the body of another client.
 */
export async function targetOf(db: Db, action: TlAction, body: Record<string, unknown>): Promise<Target> {
  const ids = {
    client: idIn(body, "client_id"),
    person: idIn(body, "person_id"),
    piece: idIn(body, "piece_id"),
    proof: idIn(body, "proof_id"),
    own_post: idIn(body, "own_post_id"),
    user: idIn(body, "user_id"),
  };

  let clientId: string;
  let anchor: { kind: RowKind; row: Row } | null = null;
  if (BODY_CLIENT.has(action)) {
    if (!ids.client) {
      if (action === "spend.switch") return { clientId: NO_CLIENT, linkedUserId: null, switchOn: false };
      throw new HttpError(400, "Say which client this is for.");
    }
    clientId = ids.client;
  } else {
    const kind = (ANCHOR[action] ?? []).find((k) => ids[k]);
    if (!kind) throw new HttpError(400, "Say which person, piece or proof this is for.");
    const row = await rowOf(db, kind, ids[kind]!);
    anchor = { kind, row };
    clientId = row.client_id;
    if (ids.client && ids.client !== clientId) throw new HttpError(404, NOT_FOUND);
  }

  const { data: client, error } = await db.from("clients").select("id, thought_leadership_enabled").eq("id", clientId).maybeSingle();
  if (error) throw new Error(`Could not read the client: ${error.message}`);
  if (!client) throw new HttpError(404, NOT_FOUND);

  // Every other row the body names belongs to the same client.
  const rows: Partial<Record<RowKind, Row>> = anchor ? { [anchor.kind]: anchor.row } : {};
  for (const kind of Object.keys(ROW) as RowKind[]) {
    const id = ids[kind];
    if (!id || rows[kind]) continue;
    const row = await rowOf(db, kind, id);
    if (row.client_id !== clientId) throw new HttpError(404, NOT_FOUND);
    rows[kind] = row;
  }
  // A user named in the body is someone who can reach this client (who may be linked is decided by the link action).
  if (ids.user) {
    const { data: reaches, error: userErr } = await db.rpc("user_can_access_client", { _user: ids.user, _client: clientId });
    if (userErr) throw new Error(`Could not check the user: ${userErr.message}`);
    if (reaches !== true) throw new HttpError(404, NOT_FOUND);
  }

  // The person acted on: the person row, the piece's person, or the person the proof is on.
  const personId = anchor?.kind === "person" ? anchor.row.id : anchor?.kind === "piece" || anchor?.kind === "proof" ? (anchor.row.person_id ?? null) : ids.person;
  let linkedUserId: string | null = null;
  if (personId) {
    const person = rows.person?.id === personId ? rows.person : await rowOf(db, "person", personId);
    if (person.client_id !== clientId) throw new HttpError(404, NOT_FOUND);
    linkedUserId = person.user_id ?? null;
  }

  const target: Target = { clientId, linkedUserId, switchOn: (client as { thought_leadership_enabled: boolean }).thought_leadership_enabled === true };
  if (personId) target.personId = personId;
  if (anchor?.kind === "piece") target.pieceId = anchor.row.id;
  return target;
}

// ── The caller ──────────────────────────────────────────────────────────────

/**
 * The person's token, refusing the operational secret (user actions are a
 * person's, never the project's) and a request without a session.
 */
export function sessionToken(req: Request): string {
  if (req.headers.get(SERVER_SECRET_HEADER) || req.headers.get("x-cron-secret")) throw new AuthzError(403, "This needs a signed-in person.");
  const jwt = bearerToken(req.headers.get("Authorization"));
  if (!jwt) throw new AuthzError(401, "Sign-in required.");
  return jwt;
}

/** The signed-in user behind a token, checked as requireStaff checks it (for the global spend switch, which has no client). */
async function sessionUser(jwt: string): Promise<string> {
  if (oauthClientOf(jwt)) throw new AuthzError(403, OAUTH_READ_ONLY);
  const asCaller = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY")!, {
    global: { headers: { Authorization: `Bearer ${jwt}` } }, auth: { persistSession: false },
  });
  const { data, error } = await asCaller.auth.getUser(jwt);
  if (error || !data?.user) throw new AuthzError(401, "Invalid or expired session.");
  return data.user.id;
}

/**
 * Who is asking, for the client (null: the global spend switch). Refuses the
 * operational secret with 403; otherwise requireMember (a member of the
 * client, or staff) and the caller's roles from user_roles, read with the
 * service-role client `db`.
 */
export async function callerFor(req: Request, clientId: string | null, db: Db): Promise<TlCaller> {
  const jwt = sessionToken(req);
  const userId = clientId ? await requireMember(req, clientId) : await sessionUser(jwt);
  const { data, error } = await db.from("user_roles").select("role").eq("user_id", userId);
  if (error) throw new AuthzError(500, `Role check failed: ${error.message}`);
  const roles = new Set(((data ?? []) as Array<{ role: string }>).map((r) => r.role));
  const admin = roles.has("admin");
  return { userId, staff: admin || roles.has("moburst_user"), admin };
}

/** What a caller who passed callerFor has on the client: staff write to every client; anyone else got in as a member. */
export function standing(caller: TlCaller): { member: boolean; canWrite: boolean } {
  return { member: !caller.staff, canWrite: caller.staff };
}

// ── The rules ───────────────────────────────────────────────────────────────

export function allowed(action: TlAction, caller: TlCaller, t: Target & { member: boolean; canWrite: boolean }): boolean {
  const staff = caller.staff && t.canWrite;
  const linked = t.linkedUserId !== null && caller.userId === t.linkedUserId;
  switch (action) {
    case "client.switch":
    case "spend.switch":
    case "person.delete":
      return caller.admin;
    case "person.link":
    case "person.linkable_users":
    case "estimate":
      return staff;
    case "client.sweep":
      return t.member || t.canWrite;
    // A linked client user acts only while the switch is on; a person linked to a staff account (admin-only links) always may.
    case "piece.approve":
      return linked && (caller.staff || t.switchOn);
    case "piece.mark_posted":
      return t.linkedUserId === null ? staff : linked && (caller.staff || t.switchOn);
    default:
      return staff || (t.member && t.switchOn);
  }
}
