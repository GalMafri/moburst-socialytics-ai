/**
 * One post for Facebook and Instagram, in the post panel's header (approved by
 * Lital, 29 Dec 2026; spec docs/superpowers/specs/
 * 2026-12-29-shared-post-and-reference-choice-design.md, part B): a Facebook
 * or Instagram post offers "Also post to" the other one, and a shared post can
 * be taken off it again until it is sent there. Same copy, design, comments
 * and approval: it stays one post. For staff and the client's own users.
 */

import { useEffect } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { sendQuietly, writeResendable } from "@/lib/quietSend";
import { Button } from "@/components/ui/button";
import { NotYet, useNotYet } from "@/components/ui/not-yet";
import { canShare, otherPage, pagesOf } from "../../../../supabase/functions/_shared/calendar/bothPages";

interface Props {
  post: { _calendarPostId?: string; platform?: string; format?: string; _alsoOn?: string };
  clientId?: string;
  /** The post is in Sprout, or on its way there, for the other platform. */
  sentThere: boolean;
}

export function SharePost({ post, clientId, sentThere }: Props) {
  const qc = useQueryClient();
  const notYet = useNotYet();
  const { clear } = notYet;
  const id = post._calendarPostId;
  useEffect(() => { clear(); }, [id, clear]);
  // Only a post on the calendar (calendar_posts) can be shared: a report's own board has none.
  if (!id || !clientId || !canShare(post)) return null;
  const other = otherPage(post.platform)!;
  const shared = pagesOf(post).length > 1;

  const change = async () => {
    notYet.clear();
    // Sharing twice, or undoing twice, leaves the post as asked, so sending it again is safe.
    // calendar_post_share is not in the generated types yet.
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { error } = await sendQuietly(() => (supabase.rpc as any)("calendar_post_share", { p_post: id, p_on: !shared }), { again: writeResendable });
    if (error) { notYet.say(shared ? `Still on ${other}.` : `Not on ${other} yet.`); return; }
    await qc.invalidateQueries({ queryKey: ["calendar-posts", clientId] });
  };

  return (
    <span className="inline-flex items-center gap-2">
      <Button size="sm" variant="outline" className="h-7 px-2.5" data-track="post.share" onClick={change} disabled={shared && sentThere} why={shared && sentThere ? `It's already in Sprout for ${other}.` : null}>
        {shared ? `Take off ${other}` : `Also post to ${other}`}
      </Button>
      {notYet.line && <NotYet>{notYet.line}</NotYet>}
    </span>
  );
}
