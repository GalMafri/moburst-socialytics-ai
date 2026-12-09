// supabase/functions/_shared/satellite/video.ts
//
// Which Satellite posts are videos. A video is a paid clip and is not made in this release (spec:
// docs/superpowers/specs/2026-12-09-satellite-publisher-design.md): the week's designs (satellite/pack.ts) never
// start one, and the API's redesign (api/routes-satellite.ts) refuses one.

import { formatKind } from "../calendar/reasonText.ts";

/**
 * A post whose design would be a video. The same rule as designKind in design-request/design/weekRules.ts, which
 * other functions cannot import (packaging.test.ts): a Reel, short, video or any TikTok post is a video; a carousel
 * or a document never is.
 */
export function isVideoPost(format: string | null | undefined, platform: string | null | undefined): boolean {
  const kind = formatKind(format, platform);
  if (kind === "carousel" || kind === "document") return false;
  return kind === "video" || kind === "short video" || /tiktok/i.test(String(platform || ""));
}
