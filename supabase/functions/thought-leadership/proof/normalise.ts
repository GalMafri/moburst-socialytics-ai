// supabase/functions/thought-leadership/proof/normalise.ts
//
// How a page and a quote are compared, and what counts as the client's own
// site (spec: docs/superpowers/specs/2026-11-29-thought-leadership-design.md,
// section 8.4). Pure: no network, no database.
//
//   normalise   markdown stripped (emphasis, links to their text, images to
//               their alt text, headings, list and quote markers, table pipes
//               and separator rows, HTML tags and entities), smart quotes and
//               dashes unified, nbsp and other spaces to a space, zero-width
//               characters dropped, whitespace collapsed, lowercased. The
//               stored page_text and the quote check both use it.
//   quoteFound  a fact is kept only when its quote, normalised, is in the
//               normalised page as whole words (a cut-off "grew 4" is not in
//               "grew 45%"). A quote under three words proves nothing and is
//               refused.
//   ownDomain   the site's domain (without www.) or one of its subdomains,
//               exactly: evil-acme.com and acme.com.evil.net are not acme.com.
//   httpUrl     an http(s) address or null; no scheme means https.

const ENTITIES: Record<string, string> = {
  nbsp: " ", amp: "&", quot: "\"", apos: "'", lt: "<", gt: ">", lsquo: "'", rsquo: "'", ldquo: "\"", rdquo: "\"", mdash: "-", ndash: "-", hellip: "...",
};

function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, code: string) => {
    if (code[0] === "#") {
      const n = code[1] === "x" || code[1] === "X" ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10);
      return Number.isFinite(n) && n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : whole;
    }
    return ENTITIES[code.toLowerCase()] ?? whole;
  });
}

/** One line's block markdown removed: a table separator row goes, a heading, quote or list marker is dropped. */
function blockLine(line: string): string {
  if (/^\s*\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)*\|?\s*$/.test(line)) return "";
  if (/^\s*([-*_]\s*){3,}$/.test(line)) return "";
  return line
    .replace(/^\s{0,3}#{1,6}\s+/, "")
    .replace(/^\s*(>\s?)+/, "")
    .replace(/^\s*(?:[-*+]|\d+[.)])\s+/, "");
}

export function normalise(s: string): string {
  let t = String(s ?? "").normalize("NFKC");
  t = t.split(/\r?\n/).map(blockLine).join("\n");
  t = t
    // Images to their alt text, links to their text, autolinks to the address.
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\[([^\]]*)\]\[[^\]]*\]/g, "$1")
    .replace(/<(https?:\/\/[^>\s]+)>/gi, "$1")
    // HTML tags, then entities (so an escaped "&lt;b&gt;" stays text).
    .replace(/<\/?[a-z][a-z0-9-]*(\s[^<>]*)?\/?>/gi, " ");
  t = decodeEntities(t)
    .replace(/\\([\\`*_{}[\]()#+\-.!|>~])/g, "$1")
    // Emphasis, strike-through and code markers; table pipes.
    .replace(/[*_~`]/g, "")
    .replace(/\|/g, " ")
    // Quotes, dashes, spaces.
    .replace(/[‘’‚‛′´]/g, "'")
    .replace(/[“”„‟″«»]/g, "\"")
    .replace(/[‐-―−﹘﹣－]/g, "-")
    .replace(/[​-‍⁠﻿­]/g, "")
    .replace(/[\s  -   　]+/g, " ");
  return t.trim().toLowerCase();
}

/** The quote's words, without the quote marks or ellipses a model may wrap it in. */
function quoteCore(quote: string): string {
  return normalise(quote).replace(/^[\s"'.]+|[\s"'.]+$/g, "");
}

export const MIN_QUOTE_WORDS = 3;

const WORD_CHAR = /[\p{L}\p{N}]/u;
const isWordChar = (c: string | undefined) => c !== undefined && WORD_CHAR.test(c);

/**
 * True when `q` is in `text` as whole words: at some occurrence, the
 * character before is not a letter or digit (or it is the start of the
 * text), and so is the character after (or the end). So "revenue grew 4" is
 * not in "revenue grew 45%", nor "venue grew by" in "revenue grew by". Every
 * occurrence is tried, so a whole one later in the page still counts.
 */
function wholeWordsIn(q: string, text: string): boolean {
  for (let at = text.indexOf(q); at >= 0; at = text.indexOf(q, at + 1)) {
    if (isWordChar(text[at - 1]) || isWordChar(text[at + q.length])) continue;
    return true;
  }
  return false;
}

/** True when the quote, normalised, is in the page, normalised, as whole words. A quote under three words is refused. */
export function quoteFound(quote: string, page: string): boolean {
  return quoteIn(quote, normalise(page));
}

/** quoteFound for a page already normalised once, for many quotes. */
export function quoteIn(quote: string, normalisedPage: string): boolean {
  const q = quoteCore(quote);
  if (!q || q.split(" ").length < MIN_QUOTE_WORDS) return false;
  return wholeWordsIn(q, normalisedPage);
}

/**
 * An http(s) address without its #fragment, or null for anything else
 * (another scheme, no host, a host with no dot). An address with no scheme is
 * taken as https.
 */
export function httpUrl(raw: string | null | undefined): string | null {
  let s = String(raw ?? "").trim();
  if (!s || /\s/.test(s)) return null;
  if (!/^https?:\/\//i.test(s)) {
    // Another scheme (mailto:, javascript:, ftp://); a host with a port ("acme.com:8080") is not one.
    if (/^[a-z][a-z0-9+.-]*:(?!\d)/i.test(s)) return null;
    s = `https://${s.replace(/^\/+/, "")}`;
  }
  s = s.replace(/#.*$/, "");
  let u: URL;
  try {
    u = new URL(s);
  } catch {
    return null;
  }
  if (u.protocol !== "http:" && u.protocol !== "https:") return null;
  if (!u.hostname.includes(".") || u.username || u.password) return null;
  return s;
}

/** The address's host, lowercased, without a trailing dot; null for one that is not http(s). */
export function hostOf(raw: string | null | undefined): string | null {
  const s = httpUrl(raw);
  if (!s) return null;
  return new URL(s).hostname.toLowerCase().replace(/\.$/, "");
}

/** True when the address is on the site's domain or one of its subdomains, exactly. */
export function ownDomain(url: string, site: string | null | undefined): boolean {
  const host = hostOf(url);
  const siteHost = hostOf(site);
  if (!host || !siteHost) return false;
  const domain = siteHost.replace(/^www\./, "");
  return host === domain || host.endsWith(`.${domain}`);
}

/** What makes two addresses the same page: host without www., path without a trailing slash, and the query. */
export function pageKey(raw: string): string | null {
  const s = httpUrl(raw);
  if (!s) return null;
  const u = new URL(s);
  const path = u.pathname.replace(/\/+$/, "") || "/";
  return `${u.hostname.toLowerCase().replace(/\.$/, "").replace(/^www\./, "")}${path}${u.search}`;
}
