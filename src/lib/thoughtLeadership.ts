/**
 * Thought leadership on screen (spec 7 and 9, 29 Nov 2026): the words for a
 * person's and a piece's state, who may approve or mark a piece as posted, and
 * an article as formatted text for LinkedIn's editor. Article text is always
 * escaped here and drawn as text on screen, never as markup.
 */

import type { Database } from "@/integrations/supabase/types";

export type TlPerson = Database["public"]["Tables"]["tl_people"]["Row"];
export type TlPiece = Database["public"]["Tables"]["tl_pieces"]["Row"];
export type TlProof = Database["public"]["Tables"]["tl_proof"]["Row"];
export interface TlViewer { id: string | null; staff: boolean }
export interface Section { heading: string; body: string }
export interface ProofSnapshot { kind: "proof" | "own_post"; id: string; title: string; url: string | null; facts: Array<{ claim: string; quote: string }> }

/** "Dana" from "Dana Levi"; "them" when no name is on file. */
export function firstName(fullName: string | null | undefined): string {
  return (fullName ?? "").trim().split(/\s+/)[0] || "them";
}

export function personStatusLabel(status: string): string {
  switch (status) {
    case "reading": return "Reading posts";
    case "ready": return "Ready";
    case "read_failed": return "Posts not read yet";
    default: return "Added";
  }
}

export function pieceStatusLabel(status: string, first: string): string {
  switch (status) {
    case "idea": return "Idea";
    case "drafting": return "Writing";
    case "draft": return "Draft";
    case "waiting_approval": return `Waiting for ${first}`;
    case "approved": return "Approved";
    case "published": return "Posted";
    case "discarded": return "Put aside";
    default: return "Draft";
  }
}

type Tone = "neutral" | "info" | "warning" | "success" | "accent" | "destructive";

/** A piece's state in one word, for a card's pill. */
export function pieceStatusShort(status: string): string {
  switch (status) {
    case "idea": return "Idea";
    case "drafting": return "Writing";
    case "waiting_approval": return "Waiting";
    case "approved": return "Approved";
    case "published": return "Published";
    case "discarded": return "Put aside";
    default: return "Draft";
  }
}

/** The colour of a piece's state: ideas blue, waiting amber, approved lime, published green. */
export function pieceStatusTone(status: string): Tone {
  switch (status) {
    case "idea": case "drafting": return "info";
    case "waiting_approval": return "warning";
    case "approved": return "accent";
    case "published": return "success";
    default: return "neutral";
  }
}

export function personStatusTone(status: string): Tone {
  switch (status) {
    case "reading": return "info";
    case "ready": return "success";
    case "read_failed": return "warning";
    default: return "neutral";
  }
}

/** Pieces with copy that can change hands: written and not yet posted. */
export const WORKING = ["draft", "waiting_approval", "approved"];

/** True when the viewer is the person this piece is for, and the current version is not yet approved. */
export function canApprove(piece: TlPiece, person: TlPerson, viewer: TlViewer): boolean {
  if (!person.user_id || person.user_id !== viewer.id || !piece.current_version_id) return false;
  if (!WORKING.includes(piece.status)) return false;
  return !(piece.status === "approved" && piece.approved_version_id === piece.current_version_id);
}

/** Staff for an unlinked person; the linked person for their own piece approved at its current version. */
export function canMarkPosted(piece: TlPiece, person: TlPerson, viewer: TlViewer): boolean {
  if (!WORKING.includes(piece.status)) return false;
  if (!person.user_id) return viewer.staff;
  return person.user_id === viewer.id && piece.status === "approved" && !!piece.current_version_id && piece.approved_version_id === piece.current_version_id;
}

export function sectionsOf(piece: Pick<TlPiece, "sections">): Section[] {
  return Array.isArray(piece.sections)
    ? (piece.sections as unknown[]).filter((s): s is Section => !!s && typeof (s as Section).heading === "string" && typeof (s as Section).body === "string")
    : [];
}

export function snapshotOf(piece: Pick<TlPiece, "proof_snapshot">): ProofSnapshot | null {
  const s = piece.proof_snapshot as unknown as ProofSnapshot | null;
  return s && typeof s === "object" && Array.isArray(s.facts) ? s : null;
}

// ── Article text ───────────────────────────────────────────────────────────

export type Inline = { text: string; href?: string };
export type Block = { kind: "p"; parts: Inline[] } | { kind: "ul"; items: Inline[][] };

const LINK = /\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g;
const BULLET = /^\s*(?:[-*•])\s+/;

/** A line of text with its Markdown links found: [words](https://...). */
export function inlineParts(text: string): Inline[] {
  const out: Inline[] = [];
  let last = 0;
  for (const m of text.matchAll(LINK)) {
    if (m.index! > last) out.push({ text: text.slice(last, m.index) });
    out.push({ text: m[1], href: m[2] });
    last = m.index! + m[0].length;
  }
  if (last < text.length) out.push({ text: text.slice(last) });
  return out;
}

/** A body as paragraphs and bulleted lists: a blank line ends a paragraph, lines that start with a bullet make a list. */
export function blocksOf(body: string): Block[] {
  const out: Block[] = [];
  let para: string[] = [];
  let list: string[] = [];
  const flush = () => {
    if (para.length) out.push({ kind: "p", parts: inlineParts(para.join(" ")) });
    if (list.length) out.push({ kind: "ul", items: list.map(inlineParts) });
    para = [];
    list = [];
  };
  for (const raw of body.split("\n")) {
    const line = raw.trim();
    if (!line) { flush(); continue; }
    if (BULLET.test(line)) {
      if (para.length) { out.push({ kind: "p", parts: inlineParts(para.join(" ")) }); para = []; }
      list.push(line.replace(BULLET, ""));
    } else {
      if (list.length) { out.push({ kind: "ul", items: list.map(inlineParts) }); list = []; }
      para.push(line);
    }
  }
  flush();
  return out;
}

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const htmlInline = (parts: Inline[]) => parts.map((p) => (p.href ? `<a href="${esc(p.href)}">${esc(p.text)}</a>` : esc(p.text))).join("");
const plainInline = (parts: Inline[]) => parts.map((p) => (p.href ? `${p.text} (${p.href})` : p.text)).join("");

function htmlBlocks(body: string): string {
  return blocksOf(body).map((b) => (b.kind === "p" ? `<p>${htmlInline(b.parts)}</p>` : `<ul>${b.items.map((i) => `<li>${htmlInline(i)}</li>`).join("")}</ul>`)).join("");
}

function plainBlocks(body: string): string {
  return blocksOf(body).map((b) => (b.kind === "p" ? plainInline(b.parts) : b.items.map((i) => `• ${plainInline(i)}`).join("\n"))).join("\n\n");
}

/** The article's opening and sections as HTML for LinkedIn's editor: h2, p, ul and a only. The title goes in the editor's own title field. */
export function articleHtml(piece: Pick<TlPiece, "hook" | "sections">): string {
  const parts = piece.hook?.trim() ? [htmlBlocks(piece.hook)] : [];
  for (const s of sectionsOf(piece)) parts.push(`<h2>${esc(s.heading)}</h2>${htmlBlocks(s.body)}`);
  return parts.join("");
}

/** The same article as plain text, for where formatted text cannot be copied. */
export function articlePlain(piece: Pick<TlPiece, "hook" | "sections">): string {
  const parts = piece.hook?.trim() ? [plainBlocks(piece.hook)] : [];
  for (const s of sectionsOf(piece)) parts.push(`${s.heading}\n\n${plainBlocks(s.body)}`);
  return parts.join("\n\n");
}

/** A post as plain text: the hook, the body and the hashtags. */
export function postPlain(piece: Pick<TlPiece, "hook" | "body" | "hashtags">): string {
  const tags = (piece.hashtags ?? []).map((t) => (t.startsWith("#") ? t : `#${t}`)).join(" ");
  return [piece.hook, piece.body, tags].filter((x) => x && x.trim()).join("\n\n");
}

export const LINKEDIN_ARTICLE_EDITOR = "https://www.linkedin.com/article/new/";

const IMAGE_EXT: Record<string, string> = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "image/gif": "gif" };

/** The saved cover's file name: the article's title in plain words, with the extension of the image's type. */
export function coverFileName(title: string | null | undefined, type: string): string {
  const words = (title ?? "").normalize("NFKD").toLowerCase().replace(/[^a-z0-9]+/g, "-").slice(0, 60).replace(/^-+|-+$/g, "");
  return `${words || "article"}-cover.${IMAGE_EXT[type.split(";")[0].trim()] ?? "jpg"}`;
}
