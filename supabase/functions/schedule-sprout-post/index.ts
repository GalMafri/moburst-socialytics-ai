// Sends one post to a client's Sprout profile, for a set time or now
// (Lital, 19 Oct 2026: staff schedule each post by hand; 3 Nov 2026: both
// choices, released as drafts). The post is checked against what the
// network accepts before anything is sent (_shared/sprout/publishRules.ts,
// the same rules the scheduling dialog shows), so Sprout never refuses it,
// then sent as Sprout's Publishing API documents it (send.ts and
// schedule-sprout-post/sprout/publishing.ts). Sprout's API makes draft posts only: the
// post lands on Sprout's Publishing Calendar as a draft for its time. What
// the screen shows is the post's state: the scheduled_posts row this
// writes before Sprout is asked and finishes after, matched by the calendar post's key.

import "https://deno.land/x/xhr@0.1.0/mod.ts";
import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "../_shared/supabase.ts";
import { defaultSproutCustomerId } from "../_shared/sprout/customer.ts";
import { AuthzError } from "../_shared/auth/authz.ts";
import { memberOf } from "../_shared/auth/requireMember.ts";
import { sendToSprout } from "./send.ts";
import { sentStore } from "./store.ts";
import { keptSubmissions } from "./largeFiles.ts";
import { carouselPdf } from "./sprout/document.ts";
import { NOT_ON_A_POST, onTheClientsPosts, uploadedDocument } from "./ownMedia.ts";
import { pageProblem, sentPlatform, storedPost, storyProblem } from "./story.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });

  // This makes drafts for a client's real social accounts in Sprout, so only Moburst staff and that client's own
  // users may call it (Lital, 23 Dec 2026: "Clients send too"): memberOf, before anything is read.
  try {
    const { client_id, report_id, sprout_profile_id, platform, scheduled_time, send_now, supersede, post_content, media_url, media_urls, calendar_post_key, format, document_title, shared_page } = await req.json();
    const allMediaUrls: string[] = media_urls?.length > 0 ? media_urls : media_url ? [media_url] : [];
    const sendNow = send_now === true;
    if (typeof client_id !== "string" || !client_id) return json({ error: "client_id is required" }, 400);
    const caller = await memberOf(req, client_id);
    if (!sprout_profile_id || (!post_content && !allMediaUrls.length)) {
      return json({ error: "client_id, sprout_profile_id and the post are required" }, 400);
    }
    if (sendNow === !!scheduled_time) return json({ error: "Send either scheduled_time or send_now: true" }, 400);

    const supabase = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
    const { data: client } = await supabase.from("clients").select("sprout_customer_id").eq("id", client_id).single();
    if (!client) throw new AuthzError(404, "Client not found.");
    const { data: assigned, error: assignmentError } = await supabase.from("sprout_profiles")
      .select("id, network_type").eq("client_id", client_id)
      .eq("sprout_profile_id", sprout_profile_id).neq("is_active", false).maybeSingle();
    if (assignmentError) throw new Error("Could not verify the assigned publishing profile.");
    if (!assigned) throw new AuthzError(403, "That profile is not one of this client's accounts.");
    if (report_id) {
      const { data: report, error: reportError } = await supabase.from("reports").select("id").eq("id", report_id).eq("client_id", client_id).maybeSingle();
      if (reportError) throw new Error("Could not verify the report's client.");
      if (!report) throw new AuthzError(403, "The report does not belong to this client.");
    }

    // A Story is posted by hand: refused by the format the calendar holds for the post (story.ts), before Sprout is asked anything.
    const held = await storedPost(supabase, client_id, calendar_post_key);
    const story = storyProblem(held) ?? pageProblem(held, assigned.network_type, shared_page === true);
    if (story) return json({ error: story, code: "not_publishable", problems: [story] }, 422);

    // A client's user sends only what is on that client's posts; staff send as before.
    if (!caller.staff && !(await onTheClientsPosts(supabase, client_id, allMediaUrls))) return json({ error: NOT_ON_A_POST, code: "not_publishable", problems: [NOT_ON_A_POST] }, 422);
    const documentUrl = await uploadedDocument(supabase, client_id, calendar_post_key, allMediaUrls);

    // The rows every screen reads: a post already sent is found, a send is written before Sprout is asked and written again when it is done.
    const store = sentStore(supabase);

    const customerId = String(client.sprout_customer_id || defaultSproutCustomerId());
    const reply = await sendToSprout({
      clientId: client_id,
      reportId: report_id ?? null,
      calendarPostKey: calendar_post_key ?? null,
      profile: { rowId: assigned.id, sproutProfileId: Number(sprout_profile_id), networkType: assigned.network_type },
      platform: sentPlatform(held, assigned.network_type, platform ?? null),
      // The calendar's own format first; a post the calendar doesn't hold (a report's plan) says its own.
      format: held?.format ?? (typeof format === "string" ? format : null),
      text: String(post_content ?? ""),
      mediaUrls: allMediaUrls,
      documentUrl,
      documentTitle: typeof document_title === "string" ? document_title : null,
      scheduledTime: scheduled_time ?? null,
      sendNow,
      customerId,
      createdBy: caller.userId ?? null,
      supersede: typeof supersede === "string" ? supersede : null,
    }, store, {
      // Uploading a large file takes minutes, and the post can be taken off this page meanwhile.
      ...(shared_page === true ? { stillGoes: async () => !pageProblem(await storedPost(supabase, client_id, calendar_post_key), assigned.network_type, true) } : {}),
      kept: keptSubmissions(supabase, customerId), makePdf: (slides, title) => carouselPdf(supabase, { clientId: client_id, slides, title }) });
    return json(reply.body, reply.status);
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error);
    console.error("Error scheduling post:", message);
    return json({ error: message }, error instanceof AuthzError ? error.status : 500);
  }
});

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });
}
