/**
 * A post inside a frame like its platform's feed post (Lital, 17 Dec 2026): the
 * account (the client's name and logo), the copy with a "see more" fold, the
 * hashtags, then the media at the shape the platform shows it in. Built to be
 * reused: it takes the post as the approval link holds it and the account, and
 * knows nothing about answers.
 *
 * It draws no numbers (no like counts): the icons are only the platform's own
 * row of actions, so the post reads as it will on the platform.
 */

import { useRef, useState, type ReactNode } from "react";
import { Bookmark, ChevronLeft, ChevronRight, Heart, MessageCircle, MessageSquare, Repeat2, Send, Share2, ThumbsUp } from "lucide-react";
import { platformLabel } from "@/lib/platform";
import { cn } from "@/lib/utils";
import type { SnapshotMedia, SnapshotPost } from "@/lib/calendarApproval";

export type FramePlatform = "linkedin" | "instagram" | "facebook" | "tiktok" | "youtube" | "x" | "generic";
/** Where the account and caption sit: around a feed post, or over a tall video. */
export type FrameLayout = "feed" | "overlay";
/** The media's shape: Instagram feed 4:5, tall 9:16, wide 16:9, or the file's own ratio. */
export type MediaShape = "portrait" | "tall" | "wide" | "natural";

export interface FramePost {
  platform: string;
  platformKey?: string;
  /** The other platform of a post for both Facebook and Instagram. The frame stays the main platform's. */
  alsoOn?: string;
  format: string;
  isStory?: boolean;
  textOnly?: boolean;
  time?: string;
  copy: string;
  hashtags?: string[];
  media?: SnapshotMedia[];
}

export interface FrameAccount { name: string; logoUrl?: string | null; logoBackground?: string | null }

const TALL_FORMAT = /reel|stor(y|ies)|short|9:16|vertical/i;

export function platformOf(post: Pick<FramePost, "platform" | "platformKey">): FramePlatform {
  const s = `${post.platformKey ?? ""} ${post.platform ?? ""}`.toLowerCase();
  if (/linkedin/.test(s)) return "linkedin";
  if (/instagram/.test(s)) return "instagram";
  if (/facebook/.test(s)) return "facebook";
  if (/tiktok/.test(s)) return "tiktok";
  if (/youtube/.test(s)) return "youtube";
  if (/(^|\s)(x|twitter)(\s|$)/.test(s)) return "x";
  return "generic";
}

/** Which frame a post gets and the shape its media is shown in. */
export function frameFor(post: Pick<FramePost, "platform" | "platformKey" | "format" | "isStory">): { platform: FramePlatform; layout: FrameLayout; shape: MediaShape } {
  const platform = platformOf(post);
  const tall = !!post.isStory || TALL_FORMAT.test(post.format ?? "") || platform === "tiktok";
  if (tall) return { platform, layout: "overlay", shape: "tall" };
  if (platform === "youtube") return { platform, layout: "feed", shape: "wide" };
  if (platform === "instagram") return { platform, layout: "feed", shape: "portrait" };
  return { platform, layout: "feed", shape: "natural" };
}

const SHAPE_CLASS: Record<MediaShape, string> = { portrait: "aspect-[4/5]", tall: "aspect-[9/16]", wide: "aspect-video", natural: "" };

/** How much copy shows before the fold, by platform (the platforms cut at about these). */
const FOLD: Record<FramePlatform, number> = { linkedin: 210, instagram: 125, facebook: 240, tiktok: 100, youtube: 160, x: 280, generic: 220 };
const MAX_LINES = 5;

/** The copy as far as the fold, cut at a whole word, or null when all of it fits. */
export function foldedCopy(copy: string, limit: number): string | null {
  const text = copy.trim();
  const lines = text.split("\n");
  if (text.length <= limit && lines.length <= MAX_LINES) return null;
  const cut = lines.slice(0, MAX_LINES).join("\n").slice(0, limit);
  const at = cut.lastIndexOf(" ");
  return (at > limit / 2 ? cut.slice(0, at) : cut).replace(/[\s,.;:!?-]+$/, "");
}

function Avatar({ account, round }: { account: FrameAccount; round: boolean }) {
  const initials = account.name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]?.toUpperCase()).join("");
  return (
    <span
      data-frame-avatar
      className={cn("inline-flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden border border-white/10 bg-white/[0.06] t-label font-semibold", round ? "rounded-full" : "rounded-[8px]")}
      style={account.logoBackground ? { backgroundColor: account.logoBackground } : undefined}
    >
      {account.logoUrl ? <img src={account.logoUrl} alt="" className="h-full w-full object-contain p-1" /> : initials}
    </span>
  );
}

function Who({ account, round, sub, light }: { account: FrameAccount; round: boolean; sub?: string; light?: boolean }) {
  return (
    <div className="flex min-w-0 items-center gap-2.5">
      <Avatar account={account} round={round} />
      <div className="min-w-0">
        <p className={cn("t-h4 truncate", light && "text-white")}>{account.name}</p>
        {sub && <p className={cn("t-label truncate", light ? "text-white/80" : "text-muted-foreground")}>{sub}</p>}
      </div>
    </div>
  );
}

/** The copy, folded at the platform's length with a "see more" that opens the rest. */
function Copy({ copy, platform, hashtags, light }: { copy: string; platform: FramePlatform; hashtags?: string[]; light?: boolean }) {
  const [open, setOpen] = useState(false);
  const folded = foldedCopy(copy, FOLD[platform]);
  const tags = hashtags?.length ? hashtags.join(" ") : "";
  if (!copy.trim() && !tags) return null;
  return (
    <div className="space-y-1.5">
      {copy.trim() && (
        <div>
          <p className={cn("t-body whitespace-pre-wrap", light && "text-white")}>{folded !== null && !open ? `${folded}… ` : copy.trim()}</p>
          {folded !== null && (
            <button
              type="button"
              aria-expanded={open}
              onClick={() => setOpen((o) => !o)}
              className={cn("t-label font-medium underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary", light ? "text-white/80" : "text-muted-foreground")}
            >
              {open ? "see less" : "see more"}
            </button>
          )}
        </div>
      )}
      {tags && <p className={cn("t-secondary", light ? "text-white/90" : "text-primary")}>{tags}</p>}
    </div>
  );
}

/** One design or clip, at the shape given; one that will not load says so. */
function Piece({ media, shape }: { media: SnapshotMedia; shape: MediaShape }) {
  const [gone, setGone] = useState(false);
  const fixed = shape !== "natural";
  if (gone) return <div className={cn("flex w-full items-center justify-center bg-muted p-4", SHAPE_CLASS[shape] || "min-h-32")}><p className="t-secondary">This design is no longer available.</p></div>;
  return media.kind === "video"
    ? <video src={media.url} controls playsInline preload="metadata" onError={() => setGone(true)} className={cn("w-full bg-black", fixed ? "h-full object-cover" : "h-auto")} />
    : <img src={media.url} alt="" loading="lazy" onError={() => setGone(true)} className={cn("w-full", fixed ? "h-full object-cover" : "h-auto")} />;
}

/** The media at the platform's shape; several are slides to swipe through, with dots. */
function MediaBox({ media, shape }: { media: SnapshotMedia[]; shape: MediaShape }) {
  const track = useRef<HTMLDivElement>(null);
  const [index, setIndex] = useState(0);
  if (!media.length) return null;
  if (media.length === 1) {
    return <div data-testid="frame-media" data-shape={shape} className={cn("w-full overflow-hidden bg-black", SHAPE_CLASS[shape])}><Piece media={media[0]} shape={shape} /></div>;
  }
  const go = (to: number) => {
    const next = Math.min(media.length - 1, Math.max(0, to));
    setIndex(next);
    const el = track.current;
    if (el && typeof el.scrollTo === "function") el.scrollTo({ left: next * el.clientWidth, behavior: "smooth" });
  };
  return (
    <div data-testid="frame-media" data-shape={shape} data-slides={media.length} className="relative w-full overflow-hidden bg-black">
      <div
        ref={track}
        className="flex snap-x snap-mandatory overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
        onScroll={(e) => {
          const el = e.currentTarget;
          if (el.clientWidth) setIndex(Math.round(el.scrollLeft / el.clientWidth));
        }}
      >
        {media.map((m, i) => (
          <div key={m.url} data-slide={i} className={cn("w-full shrink-0 snap-center overflow-hidden", SHAPE_CLASS[shape])}><Piece media={m} shape={shape} /></div>
        ))}
      </div>
      {index > 0 && (
        <button type="button" aria-label="Previous slide" onClick={() => go(index - 1)} className="absolute left-2 top-1/2 inline-flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-full bg-black/70 text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary">
          <ChevronLeft className="h-4 w-4" aria-hidden />
        </button>
      )}
      {index < media.length - 1 && (
        <button type="button" aria-label="Next slide" onClick={() => go(index + 1)} className="absolute right-2 top-1/2 inline-flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-full bg-black/70 text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary">
          <ChevronRight className="h-4 w-4" aria-hidden />
        </button>
      )}
      <div data-testid="frame-dots" className="pointer-events-none absolute inset-x-0 bottom-2 flex items-center justify-center gap-1.5">
        {media.map((m, i) => <span key={m.url} data-dot data-active={i === index} className={cn("h-1.5 w-1.5 rounded-full", i === index ? "bg-primary" : "bg-white/50")} />)}
      </div>
      <p className="sr-only" role="status">{`Slide ${index + 1} of ${media.length}`}</p>
    </div>
  );
}

/** A row of the platform's own actions: only icons and words, nothing to press, no numbers. */
function Actions({ items }: { items: Array<{ icon: ReactNode; label?: string }> }) {
  return (
    <div aria-hidden className="flex items-center gap-4 text-muted-foreground">
      {items.map((it, i) => <span key={i} className="inline-flex items-center gap-1.5 t-label">{it.icon}{it.label}</span>)}
    </div>
  );
}
const ic = "h-4 w-4";

const FEED_ACTIONS: Partial<Record<FramePlatform, Array<{ icon: ReactNode; label?: string }>>> = {
  linkedin: [{ icon: <ThumbsUp className={ic} />, label: "Like" }, { icon: <MessageSquare className={ic} />, label: "Comment" }, { icon: <Repeat2 className={ic} />, label: "Repost" }, { icon: <Send className={ic} />, label: "Send" }],
  facebook: [{ icon: <ThumbsUp className={ic} />, label: "Like" }, { icon: <MessageCircle className={ic} />, label: "Comment" }, { icon: <Share2 className={ic} />, label: "Share" }],
  x: [{ icon: <MessageCircle className={ic} /> }, { icon: <Repeat2 className={ic} /> }, { icon: <Heart className={ic} /> }, { icon: <Share2 className={ic} /> }],
  youtube: [{ icon: <ThumbsUp className={ic} />, label: "Like" }, { icon: <Share2 className={ic} />, label: "Share" }],
};

/** The post as it will look on its platform. */
export function PlatformPostFrame({ post, account, className }: { post: FramePost; account: FrameAccount; className?: string }) {
  const { platform, layout, shape } = frameFor(post);
  const media = post.textOnly ? [] : post.media ?? [];
  const sub = [[post.platform, post.alsoOn].filter(Boolean).map((p) => platformLabel(p)).join(" and "), post.time].filter(Boolean).join(" · ");
  const root = "overflow-hidden rounded-[12px] border border-white/10 bg-card";

  if (layout === "overlay") {
    // A Story, Reel, TikTok or Short: tall media with the account and words over it.
    const story = !!post.isStory;
    const hasVideo = media.some((m) => m.kind === "video");
    return (
      <div data-frame={platform} data-layout="overlay" data-media-shape="tall" className={cn(root, "mx-auto w-full max-w-[320px]", className)}>
        <div className="relative">
          {media.length ? <MediaBox media={media} shape="tall" /> : <div data-testid="frame-media" data-shape="tall" className={cn("flex w-full items-start justify-center bg-muted pt-16", SHAPE_CLASS.tall)}><p className="t-secondary">No design yet</p></div>}
          <div className={cn("pointer-events-none absolute inset-x-0 top-0 p-3", story ? "bg-gradient-to-b from-black/70 to-transparent pb-8" : "hidden")}>
            {story && <Who account={account} round sub={post.time} light />}
          </div>
          <div className={cn("pointer-events-none absolute inset-x-0 bottom-0 space-y-2 bg-gradient-to-t from-black/80 to-transparent p-3 pt-10", hasVideo && "bottom-12", media.length > 1 && "bottom-5")}>
            {!story && <Who account={account} round sub={sub} light />}
            <div className="pointer-events-auto"><Copy copy={post.copy} platform={platform} hashtags={post.hashtags} light /></div>
          </div>
        </div>
      </div>
    );
  }

  const round = platform !== "linkedin";
  const actions = FEED_ACTIONS[platform];
  // Instagram puts the media first, the others the words.
  const head = <div className="p-3"><Who account={account} round={round} sub={sub} /></div>;
  const words = <div className="px-3 pb-3 pt-3"><Copy copy={post.copy} platform={platform} hashtags={post.hashtags} /></div>;
  const mediaBox = media.length ? <MediaBox media={media} shape={shape} /> : null;

  if (platform === "instagram") {
    return (
      <div data-frame="instagram" data-layout="feed" data-media-shape={shape} className={cn(root, "mx-auto w-full max-w-[470px]", className)}>
        {head}
        {mediaBox}
        <div className="space-y-2 px-3 pt-3">
          <div aria-hidden className="flex items-center justify-between text-muted-foreground">
            <span className="flex items-center gap-4"><Heart className="h-5 w-5" /><MessageCircle className="h-5 w-5" /><Send className="h-5 w-5" /></span>
            <Bookmark className="h-5 w-5" />
          </div>
        </div>
        {words}
      </div>
    );
  }

  return (
    <div data-frame={platform} data-layout="feed" data-media-shape={shape} className={cn(root, "mx-auto w-full", platform === "youtube" ? "max-w-[640px]" : "max-w-[560px]", className)}>
      {platform === "youtube" ? (
        <>
          {mediaBox}
          <div className="space-y-3 p-3">
            <Who account={account} round sub={sub} />
            <Copy copy={post.copy} platform={platform} hashtags={post.hashtags} />
          </div>
        </>
      ) : (
        <>
          {head}
          <div className="px-3 pb-3"><Copy copy={post.copy} platform={platform} hashtags={post.hashtags} /></div>
          {mediaBox}
        </>
      )}
      {actions && <div className="border-t border-white/[0.06] px-3 py-2.5"><Actions items={actions} /></div>}
    </div>
  );
}
