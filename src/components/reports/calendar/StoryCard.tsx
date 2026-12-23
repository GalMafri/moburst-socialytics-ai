/**
 * A Story on the calendar board (Stories you can find, Lital 3 Nov 2026;
 * spec docs/superpowers/specs/2026-11-03-post-notes-stories-design.md): a
 * compact card under its post, with a narrow 9:16 thumbnail on the left (an
 * empty 9:16 outline before it has a design), "Instagram Story" and the
 * message beside it, and a thin rail to its post. A full-width 9:16 frame
 * would be the tallest card of the day. A Story made from New post, or one
 * whose post is on another day, has no rail. Its status never reaches
 * Scheduled: a Story is posted by hand (postStatus.ts).
 */

import { Clock, Loader2 } from "lucide-react";
import { platformName } from "@/lib/display";
import { copyOpening, postCopyOf } from "@/lib/postCopy";
import { isPreparing, isVideoMedia } from "@/lib/designRequests";
import { useAuth } from "@/hooks/useAuth";
import { PostStatusChip } from "./PostStatusChip";
import type { PostStatus } from "./postStatus";
import { useDesignRequestForPost } from "./DesignRequestsContext";

interface Props {
  post: { platform?: string; format?: string; copy?: string; caption_angle?: string; posting_time?: string; _calendarPostKey?: string; _storyFollows?: boolean };
  iteration: { media_urls?: string[] | null } | null;
  status: PostStatus;
  onOpen: () => void;
  onToggleApproved?: () => void;
}

export function StoryCard({ post, iteration, status, onOpen, onToggleApproved }: Props) {
  const { isMoburstStaff } = useAuth();
  const copy = postCopyOf(post);
  const thumb = iteration?.media_urls?.[0] || null;
  const designing = isPreparing(useDesignRequestForPost(post), isMoburstStaff);
  const follows = !!post._storyFollows;
  const name = `${platformName(post.platform)} Story`;
  return (
    <div className="h-full" data-story-card>
      {/* One button covers the card and opens the Story; the chip is a button of its own above it. */}
      <div className="glass-inner hover-lift w-full h-full text-left p-inner group relative">
        {/* The mark from the post above to this Story: an accent edge on the card's left. */}
        {follows && <span aria-hidden data-story-rail className="absolute left-0 top-4 bottom-4 w-0.5 rounded-full bg-[#b9e045]/50" />}
        <button
          type="button"
          onClick={onOpen}
          aria-label={`Open ${name}: ${copy.slice(0, 60)}`}
          className="absolute inset-0 z-0 rounded-[inherit] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 focus-visible:ring-offset-background"
        />
        <div className="relative pointer-events-none flex h-full flex-col gap-3">
        {/* The same chip row as a post's: the Story's name, the time at the end. */}
        <div className="flex items-start gap-2 min-w-0">
          <p className="t-label font-semibold !text-white min-w-0 flex-1 h-6 inline-flex items-center">{name}</p>
          {post.posting_time && (
            <span className="t-label shrink-0 whitespace-nowrap inline-flex items-center gap-1 h-6">
              <Clock className="h-3.5 w-3.5" aria-hidden /> {post.posting_time}
            </span>
          )}
        </div>
        <div className="flex items-start gap-3 min-w-0 flex-1">
        {/* QA 2 Dec 2026: a Story with no design shows no empty frame; while one is being made, only a small spinner. */}
        {thumb ? (
          <div data-story-thumb className="relative w-14 shrink-0 aspect-[9/16] rounded-[8px] overflow-hidden">
            {/* A Story a person uploaded can be a video. */}
            {isVideoMedia(thumb)
              ? <video src={thumb} className="w-full h-full object-cover bg-black" muted preload="metadata" />
              : <img src={thumb} alt="" className="w-full h-full object-cover bg-black" />}
            {designing && (
              <span className="absolute inset-0 flex items-center justify-center bg-black/60">
                <Loader2 className="h-3.5 w-3.5 animate-spin text-[#b9e045]" aria-hidden />
              </span>
            )}
          </div>
        ) : designing ? (
          <div data-story-making className="flex h-12 w-12 shrink-0 items-center justify-center rounded-[8px] border border-primary/15 bg-primary/5">
            <Loader2 className="h-4 w-4 animate-spin text-primary" aria-hidden />
          </div>
        ) : null}
        <p data-testid="story-card-copy" className="t-body min-w-0 flex-1 whitespace-pre-line line-clamp-3">{copy ? copyOpening(copy, 140) : "No message yet."}</p>
        </div>
        <div className="mt-auto pt-3 border-t border-white/[0.06]">
          <PostStatusChip status={status} onToggleApproved={onToggleApproved} />
        </div>
        </div>
      </div>
    </div>
  );
}
