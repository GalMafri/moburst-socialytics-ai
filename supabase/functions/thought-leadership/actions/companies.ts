// Finding or adding a company for thought leadership (3 Dec 2026). Lital: "it
// should be able to identify an existing client TL if it exists and if not,
// set it up with that guardrail".
//
// company.find  The clients that may be the company: the same website
//               (registrable domain), the same LinkedIn company page, or a
//               name that contains the typed one or is contained in it. Active
//               and archived, never a demo copy; at most five, website and
//               LinkedIn matches first. Writes nothing.
// company.add   With a client picked: an active client gets the tab on (by
//               an admin, as client.switch) and nothing else changes (a
//               social client stays social); an
//               archived one is brought back as TL-only, the tab on and its
//               spend off. With none picked: refused, with the matches, when
//               any exist (a name-only match may be passed over with
//               new_anyway); otherwise a new client that buys only thought
//               leadership (clients.tl_only), so nothing social ever runs for
//               it (20261203130000_tl_only_clients.sql). Spend starts off.
// Staff only (access.ts). Spec: docs/superpowers/specs/2026-12-03-tl-only-companies-design.md.

import type { TlActionTable, TlCaller } from "../access.ts";
import { HttpError, Reply } from "../http.ts";
import { sharedPlatformKind, siteKeyOf } from "../../_shared/net/domains.ts";
import { type ActionDeps, must, NOT_FOUND, textField } from "./limits.ts";

// deno-lint-ignore no-explicit-any
type Db = any;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_MATCHES = 5;
const MIN_NAME = 3;

type By = "website" | "linkedin" | "name";
export interface CompanyMatch {
  client_id: string;
  name: string;
  website_url: string | null;
  logo_url: string | null;
  archived: boolean;
  tl_only: boolean;
  tl_on: boolean;
  by: By[];
}

interface ClientRow {
  id: string;
  name: string | null;
  website_url: string | null;
  logo_url: string | null;
  archived_at: string | null;
  tl_only: boolean | null;
  thought_leadership_enabled: boolean | null;
  demo_job_id: string | null;
}
const CLIENT_COLUMNS = "id, name, website_url, logo_url, archived_at, tl_only, thought_leadership_enabled, demo_job_id";

/** A LinkedIn company page's slug, from its address (any of its pages) or the slug alone; null for anything else. */
export function linkedinSlugOf(value: string | null | undefined): string | null {
  const s = String(value ?? "").trim();
  if (!s) return null;
  const page = s.match(/^(?:https?:\/\/)?(?:[a-z]{2,3}\.)?linkedin\.com\/company\/([a-z0-9_-]+)(?:[/?#]|$)/i);
  if (page) return page[1].toLowerCase();
  return /^[a-z0-9_-]{2,}$/i.test(s) ? s.toLowerCase() : null;
}

/** Lowercase words, punctuation and company suffixes' dots aside: "Pine-Street Labs, LLC" reads "pine street labs llc". */
const nameKey = (v: string | null | undefined) => String(v ?? "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

/** A LinkedIn company page's address (not a bare slug): what was typed in the website box may be one. */
const isLinkedinPage = (value: string) => /^(?:https?:\/\/)?(?:[a-z]{2,3}\.)?linkedin\.com\/company\//i.test(value);

/**
 * The website as stored for a new company: https and its host, without www.
 * A page on a shared platform (an Instagram profile, a Linktree) keeps its
 * path, since the host alone is every company on it. Null for a LinkedIn
 * company page (kept as the LinkedIn page instead) and for anything that is
 * not a web address.
 */
function websiteOf(value: string | null | undefined): string | null {
  const s = String(value ?? "").trim();
  if (!s || /\s/.test(s) || !siteKeyOf(s) || isLinkedinPage(s)) return null;
  try {
    const url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(s) ? s : `https://${s}`);
    const host = url.hostname.toLowerCase().replace(/^www\./, "");
    const path = sharedPlatformKind(s) ? url.pathname.replace(/\/+$/, "") : "";
    return `https://${host}${path}`;
  } catch {
    return null;
  }
}

interface Query { name: string; site: string | null; slug: string | null }

function queryOf(body: Record<string, unknown>): Query {
  const name = nameKey(textField(body, "name", 200));
  const website = String(textField(body, "website", 500) ?? "").trim();
  // A page on a shared platform says nothing about which company it is by its host; a LinkedIn company page there is the company's page.
  const site = website && !sharedPlatformKind(website) ? siteKeyOf(website) : null;
  const slug = linkedinSlugOf(textField(body, "linkedin", 500)) ?? (isLinkedinPage(website) ? linkedinSlugOf(website) : null);
  return { name: name.length >= MIN_NAME ? name : "", site, slug };
}

/** Whether the signed-in person reaches the client, by the same rule the rest of the screens use (user_can_access_client). */
async function reaches(db: Db, caller: TlCaller, clientId: string): Promise<boolean> {
  const { data, error } = await db.rpc("user_can_access_client", { _user: caller.userId, _client: clientId });
  if (error) throw new Error(`Could not check the company: ${error.message}`);
  return data === true;
}

async function findCompanies(db: Db, caller: TlCaller, q: Query): Promise<CompanyMatch[]> {
  const clients = (must(await db.from("clients").select(CLIENT_COLUMNS).is("demo_job_id", null), "read the clients") ?? []) as ClientRow[];
  const pages = q.slug
    ? (must(await db.from("client_public_profiles").select("client_id, handle, url, source").eq("platform", "linkedin"), "read the LinkedIn pages") ?? []) as
      Array<{ client_id: string; handle: string | null; url: string | null; source: string | null }>
    : [];
  const onPage = new Set(pages.filter((p) => p.source !== "removed" && (linkedinSlugOf(p.url) === q.slug || linkedinSlugOf(p.handle) === q.slug)).map((p) => p.client_id));
  const matches: CompanyMatch[] = [];
  for (const c of clients) {
    if (c.demo_job_id) continue;
    const by: By[] = [];
    if (q.site && siteKeyOf(c.website_url) === q.site) by.push("website");
    if (q.slug && onPage.has(c.id)) by.push("linkedin");
    const name = nameKey(c.name);
    if (q.name && name.length >= MIN_NAME && (name.includes(q.name) || q.name.includes(name))) by.push("name");
    if (!by.length) continue;
    matches.push({
      client_id: c.id, name: String(c.name ?? ""), website_url: c.website_url, logo_url: c.logo_url, archived: c.archived_at !== null,
      tl_only: c.tl_only === true, tl_on: c.thought_leadership_enabled === true, by,
    });
  }
  const strong = (m: CompanyMatch) => (m.by.includes("website") || m.by.includes("linkedin") ? 0 : 1);
  const sorted = matches.sort((a, b) => strong(a) - strong(b) || Number(a.archived) - Number(b.archived) || a.name.localeCompare(b.name));
  // QA 8 Dec 2026, B8-01: only the companies the caller reaches are listed (and counted against the five).
  const mine: CompanyMatch[] = [];
  for (const m of sorted) {
    if (mine.length >= MAX_MATCHES) break;
    if (await reaches(db, caller, m.client_id)) mine.push(m);
  }
  return mine;
}

async function usePicked(db: Db, caller: TlCaller, clientId: string) {
  if (!UUID.test(clientId)) throw new HttpError(404, NOT_FOUND);
  const c = must(await db.from("clients").select(CLIENT_COLUMNS).eq("id", clientId).maybeSingle(), "read the client") as ClientRow | null;
  if (!c || c.demo_job_id) throw new HttpError(404, NOT_FOUND);
  // A company the caller cannot reach is not found: never listed, never brought back, never switched on.
  if (!(await reaches(db, caller, clientId))) throw new HttpError(404, NOT_FOUND);
  if (c.archived_at !== null) {
    // Brought back for thought leadership only: no social work starts for it, and nothing it spends until an admin says so.
    // Its report schedules stay paused (clients_archive_schedules, 20261203130000).
    const { error } = await db.from("clients").update({ archived_at: null, tl_only: true, thought_leadership_enabled: true, tl_spend_allowed: false }).eq("id", clientId);
    // The one-client-per-brand rule (20261202100000) words its refusal: "<name> is already a client."
    if (error?.code === "23505") throw new HttpError(409, error.message);
    if (error) throw new Error(`Could not bring the client back: ${error.message}`);
    return { client_id: clientId, created: false, restored: true };
  }
  if (c.thought_leadership_enabled !== true) {
    // As on the client's own switch (client.switch), an admin turns the tab on for an existing client.
    if (!caller.admin) throw new HttpError(403, "An admin turns thought leadership on for an existing client.");
    must(await db.from("clients").update({ thought_leadership_enabled: true }).eq("id", clientId), "turn thought leadership on");
  }
  return { client_id: clientId, created: false, restored: false };
}

export function companyActions(_deps: ActionDeps): TlActionTable {
  return {
    "company.find": async (db, caller, _t, body) => {
      const q = queryOf(body);
      if (!q.name && !q.site && !q.slug) {
        // A name still being typed is too short to mean anything yet.
        if (nameKey(textField(body, "name", 200))) return { matches: [] };
        throw new HttpError(400, "Type the company's name, website or LinkedIn page.");
      }
      return { matches: await findCompanies(db, caller, q) };
    },

    "company.add": async (db, caller, _t, body) => {
      if (body.client_id !== undefined && body.client_id !== null) return usePicked(db, caller, String(body.client_id));
      const name = textField(body, "name", 200);
      if (!name) throw new HttpError(400, "Type the company's name.");
      const q = queryOf(body);
      const matches = await findCompanies(db, caller, q);
      const strong = matches.some((m) => m.by.includes("website") || m.by.includes("linkedin"));
      if (matches.length && (strong || body.new_anyway !== true)) {
        return new Reply({ error: `${matches[0].name} may already be this company. Use it, or check the details.`, matches }, 409);
      }
      const { data, error } = await db.from("clients").insert({
        name: name.replace(/\s+/g, " "), website_url: websiteOf(textField(body, "website", 500)), tl_only: true, thought_leadership_enabled: true,
        tl_spend_allowed: false, created_by: caller.userId,
      }).select("id").single();
      // The one-client-per-brand rule (20261202100000) answers for a brand this search did not see.
      if (error?.code === "23505") throw new HttpError(409, error.message);
      if (error) throw new Error(`Could not add the company: ${error.message}`);
      const clientId = String((data as { id: string }).id);
      if (q.slug) {
        must(await db.from("client_public_profiles").insert({
          client_id: clientId, platform: "linkedin", handle: q.slug, url: `https://www.linkedin.com/company/${q.slug}`, source: "person", updated_by: caller.userId,
        }), "keep the LinkedIn page");
      }
      return { client_id: clientId, created: true, restored: false };
    },
  };
}
