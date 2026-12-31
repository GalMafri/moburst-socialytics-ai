// The one way posts are shown across the app: a real thumbnail of the creative
// (image, video frame or carousel cover), the platform, the media type, and a
// click-through to the original post.
//
// Every tile has the same fixed frame so cards line up; inside it the creative
// keeps its own format (a 9:16 Reel stands tall, a 16:9 YouTube thumbnail sits
// wide, a square stays square) over a soft blurred backdrop of itself.
//
// Competitor posts arrive from RivalIQ with an `image` URL already attached.
// Client posts come from Sprout, which carries no media, so their thumbnails
// are resolved by the post-preview edge function and cached in post_previews;
// `usePostPreviews` batches that lookup for a whole list of posts.

import { useEffect, useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { Play, Layers, Image as ImageIcon, ExternalLink, ImageOff, FileText, Link as LinkIcon } from "lucide-react";
import { normalizePlatform, platformLabel } from "@/lib/platform";
import { mediaKind, mediaLabel, platformFromUrl, postType, type MediaKind } from "../../../supabase/functions/_shared/reports/mediaKind";

// Re-exported so existing imports keep working; the helpers live in src/lib/platform.ts.
export { normalizePlatform, platformLabel };

// What kind of post a post is and its label, shared with a report's facts (supabase/functions/_shared/reports/mediaKind.ts).
export { mediaKind, mediaLabel, platformFromUrl, postType, type MediaKind };

export type PostPreview = {
  url: string;
  platform: string | null;
  media_type: string | null;
  image_url: string | null;
  title: string | null;
  status: "ok" | "unavailable" | "miss" | "pending" | "error";
};


export type PreviewHint = { url: string | null | undefined; image?: string | null; mediaType?: string | null };

/**
 * Resolves thumbnails for a set of posts through the post-preview function.
 * Pass every post you plan to render (a URL, or a URL plus the creative you
 * already know, so an expiring CDN link can be copied into our storage); the
 * hook dedupes, skips empty values and caches results for the session.
 */
export function usePostPreviews(items: Array<string | PreviewHint | null | undefined>, enabled = true) {
  const list = useMemo(() => {
    const map = new Map<string, { url: string; image: string | null; media_type: string | null }>();
    for (const it of items) {
      const h = typeof it === "string" ? { url: it } : it;
      const u = h?.url;
      if (u && /^https?:\/\//i.test(u) && !map.has(u)) map.set(u, { url: u, image: h?.image ?? null, media_type: h?.mediaType ?? null });
    }
    return Array.from(map.values()).sort((a, b) => a.url.localeCompare(b.url));
  }, [items]);

  const query = useQuery({
    queryKey: ["post-previews", list.map((x) => x.url)],
    queryFn: async () => {
      const out: Record<string, PostPreview> = {};
      for (let i = 0; i < list.length; i += 40) {
        const chunk = list.slice(i, i + 40);
        const { data, error } = await supabase.functions.invoke("post-preview", { body: { posts: chunk } });
        if (error) throw error;
        Object.assign(out, (data as any)?.previews || {});
      }
      return out;
    },
    enabled: enabled && list.length > 0,
    staleTime: 60 * 60 * 1000,
    retry: 1,
  });

  return { previews: query.data || {}, isLoading: query.isLoading, error: query.error };
}

/** How long a failed picture waits before each new try; its length is the number of tries. */
const RETRY_WAITS_MS = [800, 2000, 4500];

// Video frames load only when the tile is near the viewport, and at most a
// few at a time. Storage shares its HTTP/2 connection with the Supabase API,
// and a dozen parallel media streams starve everything else on the page.
const MAX_CONCURRENT_VIDEO_LOADS = 3;
let activeVideoLoads = 0;
const videoLoadQueue: Array<() => void> = [];
function scheduleVideoLoad(start: () => Promise<void>) {
  const run = () => {
    activeVideoLoads += 1;
    start().finally(() => {
      activeVideoLoads -= 1;
      const next = videoLoadQueue.shift();
      if (next) next();
    });
  };
  if (activeVideoLoads < MAX_CONCURRENT_VIDEO_LOADS) run();
  else videoLoadQueue.push(run);
}

type PostVisualProps = {
  url?: string | null;
  /** A thumbnail already known for the post (RivalIQ `image`). */
  image?: string | null;
  /** A resolved preview from usePostPreviews, if any. */
  preview?: PostPreview | null;
  mediaType?: string | null;
  platform?: string | null;
  className?: string;
  /** Hide the platform and type badges (for very small tiles). */
  compact?: boolean;
  /** Tailwind aspect class for the fixed frame. Defaults to 4:5; compact tiles default to square. */
  frame?: string;
  /**
   * How the creative sits in the frame. Large grid tiles keep the creative's own
   * format ("contain"); a small side thumbnail fills the frame ("cover"),
   * because a 1200x628 LinkedIn image contained in a 112px square is a sliver
   * of picture surrounded by blur. Compact tiles default to cover.
   */
  fit?: "cover" | "contain";
  /** Kept for callers; the fixed frame already bounds the height. */
  maxHeight?: string;
};

function KindIcon({ kind }: { kind: MediaKind }) {
  const cls = "h-3 w-3";
  return kind === "video" ? <Play className={cls} aria-hidden /> : kind === "carousel" ? <Layers className={cls} aria-hidden /> : kind === "document" ? <FileText className={cls} aria-hidden /> : kind === "link" ? <LinkIcon className={cls} aria-hidden /> : <ImageIcon className={cls} aria-hidden />;
}

/**
 * Thumbnail tile in a fixed frame, linking to the original post. The creative
 * keeps its own format inside the frame; a labelled placeholder takes the
 * frame when no creative could be resolved.
 */
export function PostVisual({ url, image, preview, mediaType, platform, className = "", compact = false, frame, fit }: PostVisualProps) {
  // Sources in order of preference: the resolved preview first (a durable copy
  // in our storage when the original is an expiring CDN link), then the
  // creative the report already carries. A source that fails to load hands
  // over to the next one; the placeholder comes last.
  const candidates = useMemo(() => {
    const list: string[] = [];
    for (const c of [preview?.image_url, image]) if (c && !list.includes(c)) list.push(c);
    return list;
  }, [preview?.image_url, image]);
  const [failed, setFailed] = useState<string[]>([]);
  // Storage can refuse a picture for a moment when a page asks for many at
  // once. A source that fails is asked for again after a growing wait, up to
  // RETRY_WAITS_MS.length times, before the next source (or the placeholder)
  // takes over. `attempts` also keys the element, so a retry is a fresh load.
  const [attempts, setAttempts] = useState<Record<string, number>>({});
  // True from the first failed try until a picture has loaded, so the tile shows
  // its labelled placeholder under the picture instead of an empty dark box.
  const [retrying, setRetrying] = useState(false);
  const loaded = () => setRetrying(false);
  const waiting = useRef<Set<string>>(new Set());
  const timers = useRef<number[]>([]);
  useEffect(() => () => { timers.current.forEach((t) => window.clearTimeout(t)); }, []);
  const src = candidates.find((c) => !failed.includes(c)) || null;
  const attempt = src ? attempts[src] ?? 0 : 0;
  const fail = () => {
    if (!src || waiting.current.has(src)) return;
    const failedSrc = src;
    setRetrying(true);
    if (attempt >= RETRY_WAITS_MS.length) { setFailed((f) => [...f, failedSrc]); return; }
    waiting.current.add(failedSrc);
    timers.current.push(window.setTimeout(() => {
      waiting.current.delete(failedSrc);
      setAttempts((a) => ({ ...a, [failedSrc]: (a[failedSrc] ?? 0) + 1 }));
    }, RETRY_WAITS_MS[attempt]));
  };
  // RivalIQ hands back the video file itself for Instagram Reels; a muted
  // <video> shows its first frame where an <img> would fail.
  const isVideoFile = !!src && /\.(mp4|mov|webm|m4v)(\?|#|$)/i.test(src);
  const kind = mediaKind(mediaType || preview?.media_type, url);
  const plat = normalizePlatform(platform || preview?.platform || platformFromUrl(url));
  // One frame for full tiles (4:5, the tallest common social ratio; compact
  // side thumbnails are square) and contain by default: a square frame with object-cover turned a 9:16 Reel into a
  // crop of its middle, which is how a thumbnail ends up unreadable. The
  // blurred copy behind it fills the rest of the frame.
  const aspect = frame || (compact ? "aspect-square" : "aspect-[4/5]");
  const objectFit = (fit || "contain") === "cover" ? "object-cover" : "object-contain";
  const videoRef = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    const el = videoRef.current;
    if (!el || !src || !isVideoFile) return;
    let cancelled = false;
    const observer = new IntersectionObserver((entries) => {
      if (!entries.some((e) => e.isIntersecting)) return;
      observer.disconnect();
      scheduleVideoLoad(() => new Promise<void>((done) => {
        if (cancelled || !videoRef.current) return done();
        const v = videoRef.current;
        const finish = () => { v.removeEventListener("loadeddata", finish); v.removeEventListener("error", finish); done(); };
        v.addEventListener("loadeddata", finish);
        v.addEventListener("error", finish);
        setTimeout(finish, 20000);
        v.preload = "metadata";
        v.src = `${src}#t=0.1`;
        v.load();
      }));
    }, { rootMargin: "300px" });
    observer.observe(el);
    return () => { cancelled = true; observer.disconnect(); };
  }, [src, isVideoFile, attempt]);

  const body = (
    <>
      {src && !isVideoFile && (
        <img key={`${src}:${attempt}:backdrop`} src={src} alt="" aria-hidden referrerPolicy="no-referrer" className="absolute inset-0 h-full w-full object-cover scale-110 blur-2xl opacity-50" />
      )}
      {src && isVideoFile ? (
        <video
          key={`${src}:${attempt}`}
          ref={videoRef}
          muted
          playsInline
          preload="none"
          onError={fail}
          onLoadedData={loaded}
          className={`absolute inset-0 h-full w-full ${objectFit} pointer-events-none`}
        />
      ) : src ? (
        <img
          key={`${src}:${attempt}`}
          src={src}
          alt=""
          loading="lazy"
          referrerPolicy="no-referrer"
          onError={fail}
          onLoad={loaded}
          className={`absolute inset-0 h-full w-full ${objectFit}`}
        />
      ) : null}
      {(!src || retrying) && (compact ? (
        // A compact tile can be as small as 64px: the type pill already names the
        // kind, so it carries a short state word alone, in the label ramp, on one line
        // (eight characters, about 50px, inside the smallest tile).
        <div data-post-placeholder="" className="absolute inset-0 flex items-end justify-center pb-1.5 bg-[linear-gradient(135deg,rgba(255,255,255,0.08),rgba(255,255,255,0.02))] text-muted-foreground">
          <span className="t-label max-w-full truncate px-1">No image</span>
        </div>
      ) : (
        <div data-post-placeholder="" className="absolute inset-0 flex flex-col items-center justify-center gap-2 px-2 text-center bg-[linear-gradient(135deg,rgba(255,255,255,0.08),rgba(255,255,255,0.02))] text-muted-foreground">
          {kind === "video" ? <Play className="h-7 w-7" /> : kind === "carousel" ? <Layers className="h-7 w-7" /> : kind === "document" ? <FileText className="h-7 w-7" /> : kind === "link" ? <LinkIcon className="h-7 w-7" /> : <ImageOff className="h-6 w-6" />}
          <span className="t-label">
            {!url ? "No link" : plat ? `No preview from ${platformLabel(plat)}` : "No preview"}
          </span>
        </div>
      ))}
      {/* Over a picture only: while there is none, the tile says so in words the mark would cover (QA 30 Dec 2026). */}
      {src && !retrying && kind === "video" && (
        <span className="absolute inset-0 flex items-center justify-center">
          <span className="h-11 w-11 rounded-full bg-black/55 backdrop-blur-sm flex items-center justify-center"><Play className="h-5 w-5 text-white ml-0.5" fill="white" /></span>
        </span>
      )}
      {/* Which creative this post used, on every tile. A compact tile shows
          the type alone; a full one names the platform beside it. Without it
          a list of thumbnails says nothing about what was actually posted. */}
      {compact ? (
        // A small side thumbnail: a picture says it is an image, so only another kind gets a mark, as an icon in the corner with its name for screen readers.
        kind !== "image" && (
          <span className="absolute bottom-1.5 right-1.5 h-6 w-6 rounded-full bg-black/60 text-white backdrop-blur-sm flex items-center justify-center" title={mediaLabel(kind)}>
            <KindIcon kind={kind} />
            <span className="sr-only">{mediaLabel(kind)}</span>
          </span>
        )
      ) : (
        <div className="absolute top-1.5 left-1.5 right-1.5 flex items-center justify-between gap-2 t-label font-medium">
          {plat ? <span className="px-2 py-0.5 rounded-full bg-black/60 text-white backdrop-blur-sm">{platformLabel(plat)}</span> : <span />}
          <span className="px-2 py-0.5 rounded-full bg-black/60 text-white backdrop-blur-sm inline-flex items-center gap-1">
            <KindIcon kind={kind} />
            {mediaLabel(kind)}
          </span>
        </div>
      )}
      {url && !compact && (
        <span className="absolute bottom-2 right-2 h-7 w-7 rounded-full bg-black/60 text-white flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity">
          <ExternalLink className="h-3.5 w-3.5" />
        </span>
      )}
    </>
  );
  // Callers that pass a width class keep it; everyone else gets the full column.
  const width = /(^|\s)(w-|max-w-|flex-)/.test(className) ? "" : "w-full";
  const base = `group relative block ${width} ${aspect} overflow-hidden rounded-[12px] bg-black/50 ${className}`;
  if (url) {
    return (
      <a data-post-visual="" href={url} target="_blank" rel="noreferrer" className={base} aria-label="Open the original post">
        {body}
      </a>
    );
  }
  return <div data-post-visual="" className={base}>{body}</div>;
}
