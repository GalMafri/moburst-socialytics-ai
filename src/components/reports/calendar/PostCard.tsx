import type { LucideIcon } from "lucide-react";
import { pagesOf } from "../../../../supabase/functions/_shared/calendar/bothPages";
import { formatLabel, isStoryPost, isTextOnlyFormat } from "@/lib/platform";
import { Badge } from "@/components/ui/badge";
import { PlatformBadge } from "@/lib/platform-config";
import { CalendarDays, Clock, FileText, FlaskConical, Lightbulb, Loader2, Newspaper, Swords, TrendingUp, Zap } from "lucide-react";
import { Hint } from "@/components/ui/hint";
import { cardAspectFor } from "@/lib/tileAspect";
import { reasonWords, type PostReason } from "@/lib/calendarPosts";
import { PostStatusChip } from "./PostStatusChip";
import type { PostStatus } from "./postStatus";
import type { PostSendState } from "@/components/reports/SchedulePostModal";
import { copyOpening, postCopyOf } from "@/lib/postCopy";
import { useAuth } from "@/hooks/useAuth";
import { useDesignRequestForPost, useWeekStateForPost } from "./DesignRequestsContext";
import { endedWithoutDesign, isPreparing, stageLine } from "@/lib/designRequests";
import { StoryCard } from "./StoryCard";
import { ClientFeedbackLine } from "./ClientFeedback";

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
    /** The other platform of a post for both Facebook and Instagram. */
    _alsoOn?: string;
    /** A Story placed right after its post. */
    _storyFollows?: boolean;
  };
  iteration: Iteration | null;
  status: PostStatus;
  /** For a sent post: where its send stands (sendStateOf on the row that holds it). */
  sendState?: PostSendState;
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
  article: "From the article",
};
const REASON_ICONS: Record<string, LucideIcon> = {
  report: FileText,
  performance: TrendingUp,
  trend: Zap,
  competitor: Swords,
  seasonal: CalendarDays,
  test: FlaskConical,
  idea: Lightbulb,
  article: Newspaper,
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
  // Where a post with no design stands, in a short line beside its status (it used to fill an empty design box).
  // A text post's format badge already says so.
  const designNote = thumb || designing || isTextOnlyFormat(post.format) ? null
    : designRequest?.status === "needs_filming" ? "Filmed video"
    : weekState ? (weekState === "copy" ? "Designed once its copy is written" : weekState === "credits" ? "Made once there are enough video credits" : "Queued for design")
    // The last one asked for ended without a design.
    : endedWithoutDesign(designRequest) && designRequest ? stageLine(designRequest)
    : null;

  // The card is a container with one button that covers it and opens the post.
  // The status chip is a button of its own beside it, lifted above the cover, so
  // no button sits inside another.
  return (
    <div className="glass-inner hover-lift w-full h-full text-left p-inner group relative">
      <button
        type="button"
        onClick={onOpen}
        aria-label={`Open post: ${copy.slice(0, 60) || post.platform}`}
        className="absolute inset-0 z-0 rounded-[inherit] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 focus-visible:ring-offset-background"
      />
      {/* What the card shows lies over the button and lets clicks through; only a chip that is a button takes them
          (PostStatusChip). A reason pill takes the hover (and focus) for its tooltip, the only place its words are, and a click on it opens the post.
          Dec 2026 design pass: every card is the same system. One chip row (network, format, time), a small design beside
          the copy's first three lines (the full copy is in the post's panel), the status at the foot. The cards of a day's row
          stretch to the tallest, so a row reads even. */}
      <div className="relative pointer-events-none flex h-full flex-col gap-3">
      {/* One tidy chip row. The time stays with the chips: it takes its own place at the end of the first line and is never
          pushed alone onto a line of its own (the chips wrap among themselves). */}
      <div className="flex items-start gap-2 min-w-0">
        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5">
          {pagesOf(post).map((p) => <PlatformBadge key={p} platform={p} size="sm" />)}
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
        </div>
        {(post.language || post.posting_time) && (
          <span className="t-label shrink-0 whitespace-nowrap inline-flex items-center gap-1.5 h-6">
            {post.language && <span className="uppercase font-semibold">{post.language}</span>}
            {post.posting_time && <span className="inline-flex items-center gap-1"><Clock className="h-3.5 w-3.5" aria-hidden /> {post.posting_time}</span>}
          </span>
        )}
      </div>

      {/* The design, in the shape the post is seen in on its platform, small beside the copy. QA 2 Dec 2026 (live, Bader Law):
          a post with no design shows nothing in its place, as the thought leadership cards (#98); while one is being made, only
          a small spinner. A regeneration keeps the design on view with a corner pill. */}
      <div className="flex items-start gap-3 min-w-0 flex-1">
        {thumb ? (
          <div data-testid="post-card-media" className={`relative w-24 shrink-0 rounded-[12px] overflow-hidden ${aspect}`}>
            <div className="w-full h-full bg-[rgba(255,255,255,0.04)]">
              {isVideo ? (
                <video src={thumb} className="w-full h-full object-cover" muted preload="metadata" />
              ) : (
                <img src={thumb} alt="" className="w-full h-full object-cover" />
              )}
            </div>
            {designing && designRequest && (
              <span className="absolute bottom-1 inset-x-1 inline-flex items-center justify-center gap-1 px-1.5 py-0.5 rounded-full bg-black/75 text-white t-badge">
                <Loader2 className="h-3 w-3 animate-spin text-[#b9e045]" aria-hidden />
                New version
              </span>
            )}
          </div>
        ) : designing && designRequest ? (
          <div data-testid="post-card-making" className="flex h-12 w-12 shrink-0 items-center justify-center rounded-[12px] border border-primary/15 bg-primary/5">
            <Loader2 className="h-5 w-5 animate-spin text-primary" aria-hidden />
          </div>
        ) : null}

        {!copy && <p className="t-secondary flex-1 min-w-0">No copy yet.</p>}

        {/* The copy's opening in whole sentences (copyOpening), clamped to three lines; the full copy is in the post's panel. Print shows all of it. */}
        {copy && (
          <p data-testid="post-card-copy" className="t-body min-w-0 flex-1 whitespace-pre-line text-foreground line-clamp-3 print:line-clamp-none">
            {opening}
            {opening !== copy.trim() && <span className="hidden print:inline">{copy.trim().slice(opening.length)}</span>}
          </p>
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

      {/* Status (or in-flight pill) */}
      <div className="mt-auto pt-3 border-t border-white/[0.06] flex flex-wrap items-center gap-x-3 gap-y-1.5">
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
        {designNote && (
          <p className="t-label inline-flex items-center gap-1.5 min-w-0">
            {weekState && <Clock className="h-3.5 w-3.5 shrink-0" aria-hidden />}
            {designNote}
          </p>
        )}
        {/* The client's latest answer on an approval link (ClientFeedback). */}
        <ClientFeedbackLine postKey={(post as { _calendarPostKey?: string })._calendarPostKey} copy={copy} media={iteration?.media_urls ?? []} />
      </div>
      </div>
    </div>
  );
}
