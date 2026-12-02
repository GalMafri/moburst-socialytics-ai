// supabase/functions/thought-leadership/linkedin/posts.ts
//
// Posting as a member with LinkedIn's versioned Posts API
// (https://learn.microsoft.com/en-us/linkedin/marketing/community-management/shares/posts-api),
// the image registered and uploaded first through the Images API
// (https://learn.microsoft.com/en-us/linkedin/marketing/community-management/shares/images-api).
// Every call carries LinkedIn-Version and X-Restli-Protocol-Version 2.0.0.
// The commentary is LinkedIn's "little" text, so its reserved characters are
// escaped and hashtags use the hashtag template
// (https://learn.microsoft.com/en-us/linkedin/marketing/community-management/shares/little-text-format).
//
// A refusal (4xx) means nothing was posted. A lost answer or a server error
// (5xx) may or may not have posted, so the caller holds the piece instead of
// trying again (thought-leadership/actions/linkedin.ts).

type Fetch = (url: string, init?: RequestInit) => Promise<Response>;

/** The newest LinkedIn Marketing version in the docs on 2 Dec 2026 (li-lms-2026-11); a version is served for about a year. */
export const LINKEDIN_VERSION = "202611";
export const POSTS_URL = "https://api.linkedin.com/rest/posts";
export const IMAGES_INIT_URL = "https://api.linkedin.com/rest/images?action=initializeUpload";
/** The most characters LinkedIn takes in a post's text. */
export const MAX_COMMENTARY = 3000;

/** LinkedIn's answer when it refused (nothing posted) or when the answer was lost (it may have posted). */
export class LinkedInError extends Error {
  readonly status: number | null;
  readonly definite: boolean;
  constructor(message: string, status: number | null, definite: boolean) {
    super(message);
    this.name = "LinkedInError";
    this.status = status;
    this.definite = definite;
  }
}

/** Text with every little-format reserved character escaped, so LinkedIn shows it as written. */
export function escapeLittle(text: string): string {
  return String(text ?? "").replace(/[\\|{}@[\]()<>#*_~]/g, (ch) => `\\${ch}`);
}

/** A hashtag as LinkedIn's hashtag template; null for one with no letters or digits. */
export function hashtagLittle(tag: string): string | null {
  const word = String(tag ?? "").replace(/^[#＃]+/, "").replace(/[^\p{L}\p{N}_]/gu, "");
  return word ? `{hashtag|\\#|${escapeLittle(word)}}` : null;
}

type Words = { hook: string | null; body: string | null; hashtags: string[] | null };

/** The post as a person reads it: the opening line, the body and the hashtags (as the screens copy it). */
export function plainOf(p: Words): string {
  const tags = (p.hashtags ?? []).map((t) => (t.startsWith("#") ? t : `#${t}`)).join(" ");
  return [p.hook, p.body, tags].filter((x) => x && x.trim()).join("\n\n");
}

/** The post's commentary in little text. */
export function commentaryOf(p: Words): string {
  const tags = (p.hashtags ?? []).map(hashtagLittle).filter((x): x is string => !!x).join(" ");
  return [p.hook, p.body].filter((x): x is string => !!x && !!x.trim()).map(escapeLittle).concat(tags ? [tags] : []).join("\n\n");
}

function restHeaders(token: string): Record<string, string> {
  return { Authorization: `Bearer ${token}`, "LinkedIn-Version": LINKEDIN_VERSION, "X-Restli-Protocol-Version": "2.0.0", "Content-Type": "application/json" };
}

async function reason(res: Response): Promise<string> {
  try {
    const t = await res.text();
    const b = JSON.parse(t) as { message?: unknown; serviceErrorCode?: unknown };
    return String(b.message ?? b.serviceErrorCode ?? "").replace(/AQ[\w-]{20,}/g, "[redacted]").slice(0, 200);
  } catch {
    return "";
  }
}

/** Registers the image with the member as owner and uploads its bytes; the image URN to post with. Nothing is public until the post. */
export async function uploadImage(token: string, ownerUrn: string, bytes: Uint8Array<ArrayBuffer>, contentType: string, f: Fetch = fetch): Promise<string> {
  let init: Response;
  try {
    init = await f(IMAGES_INIT_URL, { method: "POST", headers: restHeaders(token), body: JSON.stringify({ initializeUploadRequest: { owner: ownerUrn } }) });
  } catch {
    throw new LinkedInError("LinkedIn did not answer the image registration.", null, true);
  }
  if (!init.ok) throw new LinkedInError(`LinkedIn refused the image registration (${init.status}) ${await reason(init)}`.trim(), init.status, true);
  const value = ((await init.json().catch(() => null)) as { value?: { uploadUrl?: unknown; image?: unknown } } | null)?.value;
  const uploadUrl = typeof value?.uploadUrl === "string" ? value.uploadUrl : "";
  const image = typeof value?.image === "string" ? value.image : "";
  if (!/^https:\/\/[^/]*linkedin\.com\//.test(uploadUrl) || !image.startsWith("urn:li:image:")) throw new LinkedInError("LinkedIn answered the image registration without an upload address.", init.status, true);
  let put: Response;
  try {
    put = await f(uploadUrl, { method: "PUT", headers: { Authorization: `Bearer ${token}`, "Content-Type": contentType }, body: bytes });
  } catch {
    throw new LinkedInError("LinkedIn did not answer the image upload.", null, true);
  }
  if (!put.ok) throw new LinkedInError(`LinkedIn refused the image upload (${put.status}).`, put.status, true);
  return image;
}

export interface PostInput { author: string; commentary: string; imageUrn?: string | null; altText?: string | null }

/** The Posts API body for a public member post, with one image when there is one. */
export function postBody(p: PostInput): Record<string, unknown> {
  const body: Record<string, unknown> = {
    author: p.author,
    commentary: p.commentary,
    visibility: "PUBLIC",
    distribution: { feedDistribution: "MAIN_FEED", targetEntities: [], thirdPartyDistributionChannels: [] },
    lifecycleState: "PUBLISHED",
    isReshareDisabledByAuthor: false,
  };
  if (p.imageUrn) body.content = { media: { id: p.imageUrn, ...(p.altText ? { altText: p.altText.slice(0, 120) } : {}) } };
  return body;
}

/** Creates the post; its URN from the x-restli-id header. */
export async function createPost(token: string, p: PostInput, f: Fetch = fetch): Promise<string> {
  let res: Response;
  try {
    res = await f(POSTS_URL, { method: "POST", headers: restHeaders(token), body: JSON.stringify(postBody(p)) });
  } catch {
    throw new LinkedInError("LinkedIn's answer to the post was lost.", null, false);
  }
  if (res.status >= 500) throw new LinkedInError(`LinkedIn answered the post with ${res.status}.`, res.status, false);
  if (!res.ok) throw new LinkedInError(`LinkedIn refused the post (${res.status}) ${await reason(res)}`.trim(), res.status, true);
  const urn = res.headers.get("x-restli-id") ?? "";
  if (!/^urn:li:(share|ugcPost):\d+$/.test(urn)) throw new LinkedInError("LinkedIn took the post without saying its address.", res.status, false);
  return urn;
}

/** The address of a post on LinkedIn. */
export const postUrlOf = (urn: string) => `https://www.linkedin.com/feed/update/${urn}/`;
