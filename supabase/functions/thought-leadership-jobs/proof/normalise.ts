// Copy of thought-leadership/proof/normalise.ts; edit the source and run scripts/tl-copy-shared.mjs
// Address and page-text helpers for proof: normalising, own domain, quote checks.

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
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\[([^\]]*)\]\[[^\]]*\]/g, "$1")
    .replace(/<(https?:\/\/[^>\s]+)>/gi, "$1")
    .replace(/<\/?[a-z][a-z0-9-]*(\s[^<>]*)?\/?>/gi, " ");
  t = decodeEntities(t)
    .replace(/\\([\\`*_{}[\]()#+\-.!|>~])/g, "$1")
    .replace(/[*_~`]/g, "")
    .replace(/\|/g, " ")
    .replace(/[‘’‚‛′´]/g, "'")
    .replace(/[“”„‟″«»]/g, "\"")
    .replace(/[‐-―−﹘﹣－]/g, "-")
    .replace(/[\u200B-\u200D\u2060\uFEFF\u00AD]/g, "")
    .replace(/[\s\u00A0\u2000-\u200A\u202F\u205F\u3000]+/g, " ");
  return t.trim().toLowerCase();
}

function quoteCore(quote: string): string {
  return normalise(quote).replace(/^[\s"'.]+|[\s"'.]+$/g, "");
}

export const MIN_QUOTE_WORDS = 3;

const WORD_CHAR = /[\p{L}\p{N}]/u;
const isWordChar = (c: string | undefined) => c !== undefined && WORD_CHAR.test(c);
const isDigit = (c: string | undefined) => c !== undefined && c >= "0" && c <= "9";
const isMark = (c: string | undefined) => c === "." || c === ",";

// A point or comma between digits continues a number (45.5, 1,200).
function cutsNumber(text: string, at: number, end: number): boolean {
  return (isDigit(text[end - 1]) && isMark(text[end]) && isDigit(text[end + 1])) || (isDigit(text[at]) && isMark(text[at - 1]) && isDigit(text[at - 2]));
}

function wholeWordsIn(q: string, text: string): boolean {
  for (let at = text.indexOf(q); at >= 0; at = text.indexOf(q, at + 1)) {
    const end = at + q.length;
    if (isWordChar(text[at - 1]) || isWordChar(text[end]) || cutsNumber(text, at, end)) continue;
    return true;
  }
  return false;
}

export function quoteFound(quote: string, page: string): boolean {
  return quoteIn(quote, normalise(page));
}

export function quoteIn(quote: string, normalisedPage: string): boolean {
  const q = quoteCore(quote);
  if (!q || q.split(" ").length < MIN_QUOTE_WORDS) return false;
  return wholeWordsIn(q, normalisedPage);
}

export function httpUrl(raw: string | null | undefined): string | null {
  let s = String(raw ?? "").trim();
  if (!s || /\s/.test(s)) return null;
  if (!/^https?:\/\//i.test(s)) {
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

export function hostOf(raw: string | null | undefined): string | null {
  const s = httpUrl(raw);
  if (!s) return null;
  return new URL(s).hostname.toLowerCase().replace(/\.$/, "");
}

export function ownDomain(url: string, site: string | null | undefined): boolean {
  const host = hostOf(url);
  const siteHost = hostOf(site);
  if (!host || !siteHost) return false;
  const domain = siteHost.replace(/^www\./, "");
  return host === domain || host.endsWith(`.${domain}`);
}

export function pageKey(raw: string): string | null {
  const s = httpUrl(raw);
  if (!s) return null;
  const u = new URL(s);
  const path = u.pathname.replace(/\/+$/, "") || "/";
  return `${u.hostname.toLowerCase().replace(/\.$/, "").replace(/^www\./, "")}${path}${u.search}`;
}
