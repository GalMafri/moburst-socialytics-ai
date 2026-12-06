// Who may do what (spec 7). The client comes from the row acted on, never the body; every other id must belong to it.

import { AuthzError, bearerToken, OAUTH_READ_ONLY, oauthClientOf, SERVER_SECRET_HEADER } from "../_shared/auth/authz.ts";
import { requireMember } from "../_shared/auth/requireMember.ts";
import { createClient } from "../_shared/supabase.ts";
import { HttpError } from "./http.ts";

// deno-lint-ignore no-explicit-any
type Db = any;

export type TlAction =
  | "person.add" | "person.archive" | "person.restore" | "person.update" | "person.link" | "person.linkable_users" | "person.read" | "person.delete"
  | "proof.add" | "proof.remove" | "proof.refresh" | "plan.extend"
  | "piece.draft" | "piece.edit" | "piece.new_copy" | "piece.new_image" | "piece.upload_image" | "piece.send" | "piece.approve" | "piece.mark_posted" | "piece.discard" | "piece.redate"
  | "client.switch" | "spend.switch" | "client.sweep" | "estimate"
  | "linkedin.status" | "linkedin.connect" | "linkedin.disconnect" | "piece.post_linkedin"
  | "company.find" | "company.add";

export const TL_ACTIONS: readonly TlAction[] = [
  "person.add", "person.archive", "person.restore", "person.update", "person.link", "person.linkable_users", "person.read", "person.delete",
  "proof.add", "proof.remove", "proof.refresh", "plan.extend",
  "piece.draft", "piece.edit", "piece.new_copy", "piece.new_image", "piece.upload_image", "piece.send", "piece.approve", "piece.mark_posted", "piece.discard", "piece.redate",
  "client.switch", "spend.switch", "client.sweep", "estimate",
  "linkedin.status", "linkedin.connect", "linkedin.disconnect", "piece.post_linkedin",
  "company.find", "company.add",
];

export const isTlAction = (v: unknown): v is TlAction => typeof v === "string" && (TL_ACTIONS as readonly string[]).includes(v);

export interface TlCaller {
  userId: string;
  staff: boolean;
  admin: boolean;
}

export interface Target {
  clientId: string | null;
  personId?: string;
  pieceId?: string;
  linkedUserId: string | null;
  switchOn: boolean;
  demo?: boolean;
}

export type TlActionHandler = (db: Db, caller: TlCaller, target: Target, body: Record<string, unknown>) => Promise<unknown>;
export type TlActionTable = Partial<Record<TlAction, TlActionHandler>>;

type RowKind = "person" | "piece" | "proof" | "own_post";
const ROW: Record<RowKind, { key: string; table: string; columns: string }> = {
  person: { key: "person_id", table: "tl_people", columns: "id, client_id, user_id" },
  piece: { key: "piece_id", table: "tl_pieces", columns: "id, client_id, person_id" },
  proof: { key: "proof_id", table: "tl_proof", columns: "id, client_id, person_id" },
  own_post: { key: "own_post_id", table: "tl_person_posts", columns: "id, client_id" },
};
type Row = { id: string; client_id: string; user_id?: string | null; person_id?: string | null };

const BODY_CLIENT: ReadonlySet<TlAction> = new Set(["person.add", "proof.add", "client.switch", "estimate", "spend.switch", "proof.refresh", "client.sweep"]);
const ANCHOR: Partial<Record<TlAction, RowKind[]>> = {
  "person.archive": ["person"], "person.restore": ["person"], "person.update": ["person"], "person.link": ["person"],
  "person.linkable_users": ["person"], "person.read": ["person"], "person.delete": ["person"], "plan.extend": ["person"],
  "proof.remove": ["proof"],
  "piece.draft": ["piece"], "piece.edit": ["piece"], "piece.new_copy": ["piece"], "piece.new_image": ["piece"], "piece.upload_image": ["piece"],
  "piece.send": ["piece"], "piece.approve": ["piece"], "piece.mark_posted": ["piece"], "piece.discard": ["piece"], "piece.redate": ["piece"],
  "linkedin.status": ["person"], "linkedin.connect": ["person"], "linkedin.disconnect": ["person"], "piece.post_linkedin": ["piece"],
};

const NO_CLIENT: string | null = null;
// Finding or adding a company (actions/companies.ts): the company is what is looked for, so there is no client to start from.
const COMPANY: ReadonlySet<TlAction> = new Set(["company.find", "company.add"]);

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const NOT_FOUND = "That was not found.";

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

export async function targetOf(db: Db, action: TlAction, body: Record<string, unknown>): Promise<Target> {
  const ids = {
    client: idIn(body, "client_id"),
    person: idIn(body, "person_id"),
    piece: idIn(body, "piece_id"),
    proof: idIn(body, "proof_id"),
    own_post: idIn(body, "own_post_id"),
    user: idIn(body, "user_id"),
  };

  if (COMPANY.has(action)) return { clientId: NO_CLIENT, linkedUserId: null, switchOn: false };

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

  const { data: client, error } = await db.from("clients").select("id, thought_leadership_enabled, demo_job_id").eq("id", clientId).maybeSingle();
  if (error) throw new Error(`Could not read the client: ${error.message}`);
  if (!client) throw new HttpError(404, NOT_FOUND);

  const rows: Partial<Record<RowKind, Row>> = anchor ? { [anchor.kind]: anchor.row } : {};
  for (const kind of Object.keys(ROW) as RowKind[]) {
    const id = ids[kind];
    if (!id || rows[kind]) continue;
    const row = await rowOf(db, kind, id);
    if (row.client_id !== clientId) throw new HttpError(404, NOT_FOUND);
    rows[kind] = row;
  }
  if (ids.user) {
    const { data: reaches, error: userErr } = await db.rpc("user_can_access_client", { _user: ids.user, _client: clientId });
    if (userErr) throw new Error(`Could not check the user: ${userErr.message}`);
    if (reaches !== true) throw new HttpError(404, NOT_FOUND);
  }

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
  if ((client as { demo_job_id?: string | null }).demo_job_id) target.demo = true;
  return target;
}

export function sessionToken(req: Request): string {
  if (req.headers.get(SERVER_SECRET_HEADER) || req.headers.get("x-cron-secret")) throw new AuthzError(403, "This needs a signed-in person.");
  const jwt = bearerToken(req.headers.get("Authorization"));
  if (!jwt) throw new AuthzError(401, "Sign-in required.");
  return jwt;
}

export async function sessionUser(jwt: string): Promise<string> {
  if (oauthClientOf(jwt)) throw new AuthzError(403, OAUTH_READ_ONLY);
  const asCaller = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY")!, {
    global: { headers: { Authorization: `Bearer ${jwt}` } }, auth: { persistSession: false },
  });
  const { data, error } = await asCaller.auth.getUser(jwt);
  if (error || !data?.user) throw new AuthzError(401, "Invalid or expired session.");
  return data.user.id;
}

export async function callerFor(req: Request, clientId: string | null, db: Db, verified?: string): Promise<TlCaller> {
  const jwt = sessionToken(req);
  const userId = clientId ? await requireMember(req, clientId) : verified ?? await sessionUser(jwt);
  const { data, error } = await db.from("user_roles").select("role").eq("user_id", userId);
  if (error) throw new AuthzError(500, `Role check failed: ${error.message}`);
  const roles = new Set(((data ?? []) as Array<{ role: string }>).map((r) => r.role));
  const admin = roles.has("admin");
  return { userId, staff: admin || roles.has("moburst_user"), admin };
}

export function standing(caller: TlCaller): { member: boolean; canWrite: boolean } {
  return { member: !caller.staff, canWrite: caller.staff };
}

export function allowed(action: TlAction, caller: TlCaller, t: Target & { member: boolean; canWrite: boolean }): boolean {
  const staff = caller.staff && t.canWrite;
  const linked = t.linkedUserId !== null && caller.userId === t.linkedUserId;
  if (t.demo && !caller.admin) return false; // a demo client is for admins only
  switch (action) {
    case "client.switch":
    case "spend.switch":
    case "person.delete":
      return caller.admin;
    case "person.link":
    case "person.linkable_users":
    // Giving a piece a new date is the team's call, like linking a person.
    case "piece.redate":
    case "estimate":
    case "company.find":
    case "company.add":
      return staff;
    case "client.sweep":
      return t.member || t.canWrite;
    case "piece.approve":
      return linked && (caller.staff || t.switchOn);
    // Staff record that a post went out, for a person with or without an account (QA 6 Dec 2026, TLS-05); the handler
    // still wants a linked person's piece approved at its current version. The linked person does it for their own.
    case "piece.mark_posted":
      return staff || (linked && t.switchOn);
    // A person's own LinkedIn: staff, or the person themselves while the switch is on; never another client user.
    case "linkedin.connect":
    case "linkedin.disconnect":
    case "piece.post_linkedin":
      return staff || (linked && t.switchOn);
    default:
      return staff || (t.member && t.switchOn);
  }
}
