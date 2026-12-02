import type { LucideIcon } from "lucide-react";
import { formatLabel, isStoryPost, isTextOnlyFormat } from "@/lib/platform";
import { Badge } from "@/components/ui/badge";
import { PlatformBadge } from "@/lib/platform-config";
import { CalendarDays, Clock, FileText, FlaskConical, ImagePlus, Lightbulb, Loader2, Swords, TrendingUp, Zap } from "lucide-react";
import { Hint } from "@/components/ui/hint";
import { cardAspectFor } from "@/lib/tileAspect";
import { reasonWords, type PostReason } from "@/lib/calendarPosts";
import { PostStatusChip } from "./PostStatusChip";
import type { PostStatus } from "./postStatus";
import type { SendState } from "@/components/reports/SchedulePostModal";
import { copyOpening, postCopyOf } from "@/lib/postCopy";
import { useAuth } from "@/hooks/useAuth";
import { useDesignRequestForPost, useWeekStateForPost } from "./DesignRequestsContext";
import { endedWithoutDesign, isPreparing, stageLine } from "@/lib/designRequests";
import { StoryCard } from "./StoryCard";

interface Iteration {
  id?: string;
  media_urls?: string[] | null;
  is_selected?: boolean | null;
  is_approved?: boolean | null;
  video_edits?: any;
}

interface Props {
  post: {
    platform?: string;
    format?: string;
    language?: string;
    posting_time?: string;
    copy?: string;
    caption_angle?: string;
    pillar?: string;
    /** The key of the Story made from this post, when it has one (calendarPosts.ts weekBoard). */
    _storyKey?: string;
    /** A Story placed right after its post. */
    _storyFollows?: boolean;
  };
  iteration: Iteration | null;
  status: PostStatus;
  /** For a sent post: where its send stands (sendStateOf on the row that holds it). */
  sendState?: SendState;
  onOpen: () => void;
  onToggleApproved?: () => void;
}

/** Why a calendar post is in the plan: a short tag with its icon; the reason itself is in the tag's tooltip. */
const REASON_LABELS: Record<string, string> = {
  report: "From report",
  performance: "Performance",
  trend: "Trend",
  competitor: "Competitor",
  seasonal: "Seasonal",
  test: "Test",
  idea: "Idea",
};
const REASON_ICONS: Record<string, LucideIcon> = {
  report: FileText,
  performance: TrendingUp,
  trend: Zap,
  competitor: Swords,
  seasonal: CalendarDays,
  test: FlaskConical,
  idea: Lightbulb,
};

/** A calendar card: a Story's compact card (StoryCard), or a feed post's. */
export function PostCard(props: Props) {
  return isStoryPost(props.post) ? <StoryCard {...props} /> : <FeedPostCard {...props} />;
}

function FeedPostCard({ post, iteration, status, sendState, onOpen, onToggleApproved }: Props) {
  const copy = postCopyOf(post);
  const opening = copyOpening(copy);
  const reasons = Array.isArray((post as { _reasons?: unknown })._reasons) ? ((post as { _reasons: Array<{ type: string; label: string }> })._reasons) : [];
  const thumb = iteration?.media_urls?.[0] || null;
  const isVideo = !!thumb && /\.(mp4|webm|mov)/.test(thumb);
  const aspect = cardAspectFor(post);

  const { isMoburstStaff } = useAuth();
  const designRequest = useDesignRequestForPost(post as { _calendarPostKey?: string });
  const designing = isPreparing(designRequest, isMoburstStaff);
  // Waiting its turn in a week being designed (the week's design button).
  const weekState = useWeekStateForPost(post as { _calendarPostKey?: string });

  // The card is a container with one button that covers it and opens the post.
  // The status chip is a button of its own beside it, lifted above the cover, so
  // no button sits inside another.
  return (
    <div className="glass-inner hover-lift w-full text-left p-inner group relative">
      <button
        type="button"
        onClick={onOpen}
        aria-label={`Open post: ${copy.slice(0, 60) || post.platform}`}
        className="absolute inset-0 z-0 rounded-[inherit] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 focus-visible:ring-offset-background"
      />
      {/* What the card shows lies over the button and lets clicks through; only a chip that is a button takes them
          (PostStatusChip). A reason pill takes the hover (and focus) for its tooltip, the only place its words are, and a click on it opens the post. */}
      <div className="relative pointer-events-none flex flex-col space-y-3">
      {/* Thumbnail / empty state / generating overlay, in the shape the post is seen in on its platform. */}
      <div data-testid="post-card-media" className={`relative w-full rounded-[12px] overflow-hidden ${thumb ? aspect : "h-16"}`}>
        {thumb ? (
          <div className="w-full h-full bg-[rgba(255,255,255,0.04)]">
            {isVideo ? (
              <video src={thumb} className="w-full h-full object-cover" muted preload="metadata" />
            ) : (
              <img src={thumb} alt="" className="w-full h-full object-cover" />
            )}
          </div>
        ) : (
          <div className="w-full h-full flex items-center justify-center bg-[rgba(255,255,255,0.04)] border border-dashed border-white/10 group-hover:border-primary/40 transition-colors">
            <div className="flex items-center gap-2 text-muted-foreground">
              {isTextOnlyFormat(post.format) ? (
                <span className="t-label">Text post</span>
              ) : designRequest?.status === "needs_filming" ? (
                <span className="t-label">Filmed video</span>
              ) : weekState && !designing ? (
                <>
                  <Clock className="h-4 w-4" />
                  <span className="t-label">{weekState === "copy" ? "Designed once its copy is written" : weekState === "credits" ? "Made once there are enough video credits" : "Queued for design"}</span>
                </>
              ) : endedWithoutDesign(designRequest) && designRequest ? (
                // The last one asked for ended without a design: the card says so, not "No design yet".
                <span className="t-label">{stageLine(designRequest)}</span>
              ) : (
                <>
                  <ImagePlus className="h-4 w-4" />
                  <span className="t-label">No design yet</span>
                </>
              )}
            </div>
          </div>
        )}

        {/* A design being prepared on the server. When the post already has
            one (a regeneration), it stays visible with a corner pill. */}
        {designing && designRequest && !thumb && (
          <div className="absolute inset-0 bg-black/70 backdrop-blur-sm flex items-center justify-center gap-2 text-white">
            <Loader2 className="h-4 w-4 animate-spin text-[#b9e045]" />
            <span className="t-h4">{designRequest.kind === "carousel" ? "Preparing carousel" : "Preparing design"}</span>
          </div>
        )}
        {designing && designRequest && thumb && (
          <span className="absolute top-2 left-2 inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-black/75 text-white t-badge">
            <Loader2 className="h-3 w-3 animate-spin text-[#b9e045]" aria-hidden />
            New version
          </span>
        )}
      </div>

      {/* Badges row */}
      <div className="flex items-center gap-2 flex-wrap">
        {post.platform && <PlatformBadge platform={post.platform} size="sm" />}
        {post.format && (
          <Badge
            variant="outline"
            className="t-badge tracking-[-0.2px] py-0.5 px-2 border-white/15 rounded-full"
          >
            {formatLabel(post.format, post.platform)}
          </Badge>
        )}
        {/* The post has a Story; the card opens the post, whose header opens the Story. */}
        {post._storyKey && (
          <span className="inline-flex items-center px-2 py-0.5 rounded-full border border-white/15 t-badge text-white">Story</span>
        )}
        {post.language && (
          <Badge
            variant="secondary"
            className="t-badge tracking-[-0.2px] py-0.5 px-2 uppercase rounded-full"
          >
            {post.language}
          </Badge>
        )}
        {post.posting_time && (
          <span className="t-secondary tracking-[-0.5px] flex items-center gap-1 ml-auto">
            <Clock className="h-3.5 w-3.5" /> {post.posting_time}
          </span>
        )}
      </div>

      {/* The pillar in full, and why the post is in the plan as icon pills (the reason in words is in each pill's tooltip).
          A long pillar wraps inside its pill, and the reason pills go to the next line, rather than cutting it to "Thought lea…". */}
      {(post.pillar || reasons.length > 0) && (
        <div className="flex flex-wrap items-center gap-1.5 min-w-0">
          {post.pillar && (
            <Badge className="bg-accent text-accent-foreground t-badge tracking-[-0.2px] py-1 px-2.5 rounded-full min-w-0 max-w-full whitespace-normal break-words">
              {post.pillar}
            </Badge>
          )}
          {reasons.map((r, i) => {
            const Icon = REASON_ICONS[r.type] ?? Lightbulb;
            const name = REASON_LABELS[r.type] ?? "Idea";
            const words = reasonWords(r as PostReason);
            const pill = (
              <span
                data-testid="post-reason-pill"
                tabIndex={words ? 0 : undefined}
                onClick={onOpen}
                className="pointer-events-auto cursor-pointer shrink-0 inline-flex items-center gap-1 h-6 px-2 rounded-full border border-white/10 bg-[rgba(255,255,255,0.03)] t-badge text-[#b1b7c1] hover:text-white hover:border-white/20 transition-colors"
              >
                <Icon className="h-3.5 w-3.5" aria-hidden />
                <span>{name}</span>
              </span>
            );
            return words ? <Hint key={`${r.type}:${i}`} text={words}>{pill}</Hint> : <span key={`${r.type}:${i}`}>{pill}</span>;
          })}
        </div>
      )}

      {!copy && <p className="t-secondary flex-1">No copy yet.</p>}

      {/* The copy's opening in whole sentences (copyOpening), never cut mid-word; the full copy is in the post's panel. Print shows all of it. */}
      {copy && (
        <p className="t-body leading-relaxed tracking-[-0.5px] whitespace-pre-line text-foreground flex-1">
          {opening}
          {opening !== copy.trim() && <span className="hidden print:inline">{copy.trim().slice(opening.length)}</span>}
        </p>
      )}

      {/* Status (or in-flight pill) */}
      <div className="pt-3 border-t border-white/[0.06]">
        <div className="inline-flex">
        {designing && designRequest ? (
          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-[rgba(185,224,69,0.10)] text-[#b9e045] t-badge tracking-[-0.2px]">
            <Loader2 className="h-3 w-3 animate-spin" />
            {stageLine(designRequest, isMoburstStaff)}
          </span>
        ) : (
          <PostStatusChip status={status} sendState={sendState} onToggleApproved={onToggleApproved} />
        )}
        </div>
      </div>
      </div>
    </div>
  );
}
