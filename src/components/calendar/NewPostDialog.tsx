/**
 * Add a post to the calendar at any time (Lital, 12 Oct: "the team might want
 * to produce a post ad-hoc"). The post is written in the client's voice from
 * the idea, lands on its date, and gets its design like every other post.
 * Its format is a row of choices; Story is always one of them when the client
 * has Instagram or Facebook, and choosing it narrows the platforms to those,
 * picking the only one when there is one (3 Nov 2026).
 */

import { useState, type ReactNode } from "react";
import { Loader2, Plus } from "lucide-react";
import { toast } from "sonner";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "react-router-dom";
import { supabase } from "@/integrations/supabase/client";
import { sendQuietly, writeResendable } from "@/lib/quietSend";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { mondayOf } from "@/lib/calendarPosts";
import { FORMAT_LABELS, canBeStory } from "@/lib/platform";
import { commonPostingTime, timeInputOf } from "@/lib/calendarDate";
import { FormatChoices } from "./FormatChoices";

const weekOf = (date: string) => mondayOf(date);

const FORMATS = [
  { value: "auto", label: "Best fit for the idea" },
  { value: "Image", label: FORMAT_LABELS.image },
  { value: "Carousel", label: FORMAT_LABELS.carousel },
  { value: "Reel", label: FORMAT_LABELS["short video"] },
  { value: "Story", label: FORMAT_LABELS.story },
];

/** The formats a new post can take for a client with these platforms: Story whenever it has Instagram or Facebook. */
export function formatChoices(platforms: string[]) {
  return FORMATS.filter((f) => f.value !== "Story" || platforms.some(canBeStory));
}

/** The platforms a post of this format can go to: a Story only to Instagram or Facebook. */
export function platformChoices(platforms: string[], format: string): string[] {
  return format === "Story" ? platforms.filter(canBeStory) : platforms;
}

/** The chosen platform once the format changes: kept when it still fits, else the only one that fits, else none. */
export function platformOnFormat(platform: string, format: string, platforms: string[]): string {
  const fits = platformChoices(platforms, format);
  if (platform && fits.includes(platform)) return platform;
  return fits.length === 1 ? fits[0] : "";
}

/** Why a post is planned: an insight from a report, or (by default) the idea someone typed. */
export interface PostReason { type: "performance" | "trend" | "competitor" | "seasonal" | "idea"; label: string; report_id?: string }

export function NewPostDialog({ clientId, platforms, defaultDate, onCreated, initialIdea, reason, reportId, trigger }: {
  clientId: string;
  platforms: string[];
  defaultDate: string;
  onCreated?: (postDate: string) => void;
  /** Planning a post from a report insight: the insight, as the idea to start from. */
  initialIdea?: string;
  reason?: PostReason;
  reportId?: string;
  /** The button that opens the dialog; "New post" by default. */
  trigger?: ReactNode;
}) {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const [date, setDate] = useState(defaultDate);
  const [platform, setPlatform] = useState("");
  const [format, setFormat] = useState("auto");
  const [idea, setIdea] = useState(initialIdea ?? "");
  /** The time as typed; null until someone types one, so the suggestion shows. */
  const [typedTime, setTypedTime] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  /** A post that has not reached the calendar yet; the date, platform and idea stay as they are. */
  const [notAdded, setNotAdded] = useState(false);
  // The time this client's planned posts on the platform use most, newest first; else the time all its posts use.
  const { data: suggestedTime = "" } = useQuery({
    queryKey: ["new-post-time", clientId, platform],
    enabled: open && !!platform,
    queryFn: async () => {
      const read = async (onPlatform: boolean) => {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        let q = (supabase.from("calendar_posts" as never) as any).select("posting_time").eq("client_id", clientId).not("posting_time", "is", null);
        if (onPlatform) q = q.ilike("platform", platform);
        const { data, error } = await q.order("post_date", { ascending: false }).limit(200);
        if (error) throw error;
        return commonPostingTime(((data ?? []) as Array<{ posting_time: string | null }>).map((r) => r.posting_time));
      };
      return (await read(true)) ?? (await read(false)) ?? "";
    },
  });
  const time = typedTime ?? suggestedTime;
  const ready = !!date && !!platform && !!idea.trim();

  const reset = () => { setDate(defaultDate); setPlatform(""); setFormat("auto"); setIdea(initialIdea ?? ""); setNotAdded(false); setTypedTime(null); };

  const create = async () => {
    // The button waits for a date, a platform and the idea.
    if (!ready) return;
    setBusy(true);
    setNotAdded(false);
    try {
      // A new post each time, so it is sent again only when it never reached the server.
      const { data, error } = await sendQuietly(() => supabase.functions.invoke("generate-ad-hoc-post", {
        body: { client_id: clientId, platform, topic: idea.trim(), creative_type: format === "auto" ? undefined : format },
      }));
      if (error || !data?.post) throw error ?? new Error("generate-ad-hoc-post returned no post");
      const p = data.post;
      const hashtags = Array.isArray(p.hashtags) ? p.hashtags.map(String) : typeof p.hashtags === "string" ? p.hashtags.split(/[\s,]+/).filter(Boolean) : [];
      const { data: auth } = await supabase.auth.getUser();
      // The row's id is made here, once, so sending the insert again can never add the post twice:
      // a second insert of the same id is refused as already there (23505), which means it was added.
      const id = crypto.randomUUID();
      // calendar_posts is not in the generated types yet.
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const { error: insertError } = await sendQuietly(() => (supabase.from("calendar_posts" as never) as any).insert({
        id,
        client_id: clientId,
        post_date: date,
        posting_time: timeInputOf(time) || null,
        platform: p.platform || platform,
        format: p.format || (format === "auto" ? null : format),
        pillar: p.pillar || null,
        copy: p.caption_angle || p.concept || "",
        hashtags,
        cta: p.CTA || null,
        visual_direction: p.visual_direction || null,
        rationale: p.concept || null,
        reasons: [reason ?? { type: "idea", label: idea.trim() }],
        source: reason ? "insight" : "ad_hoc",
        report_id: reportId ?? null,
        raw: p,
        created_by: auth?.user?.id ?? null,
      }), { again: writeResendable });
      if (insertError && (insertError as { code?: string }).code !== "23505") throw insertError;
      await qc.invalidateQueries({ queryKey: ["calendar-posts", clientId] });
      toast.success("Post added to the calendar", { action: { label: "Open", onClick: () => navigate(`/clients/${clientId}/calendar?week=${weekOf(date)}`) } });
      setOpen(false);
      reset();
      onCreated?.(date);
    } catch (e) {
      // The dialog stays open with everything the person chose.
      console.warn("[new post] not added yet", e);
      setNotAdded(true);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        setOpen(o);
        // QA 22 Nov 2026: the dialog can be closed while the post is being
        // written. The fields stay until that write settles, so a write that
        // does not get through finds the date, platform and idea still here
        // when the dialog is opened again, as its "kept here" line says.
        if (!o) { if (!busy) reset(); }
        else if (!busy && !notAdded) setDate(defaultDate);
      }}
    >
      <DialogTrigger asChild>
        {trigger ?? <Button size="sm" variant="outline"><Plus className="h-3.5 w-3.5 mr-1.5" />New post</Button>}
      </DialogTrigger>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle className="t-h3">{reason ? "Plan a post from this" : "New post"}</DialogTitle>
          <DialogDescription>{reason ? "Written in the client's voice from this insight." : "Describe the idea. It's written in the client's voice."}</DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="new-post-date">Date</Label>
              <Input id="new-post-date" type="date" value={date} onChange={(e) => setDate(e.target.value)} />
            </div>
            <div className="space-y-1.5">
              <Label>Platform</Label>
              <Select value={platform} onValueChange={setPlatform}>
                <SelectTrigger aria-label="Platform"><SelectValue placeholder="Choose" /></SelectTrigger>
                <SelectContent>
                  {platformChoices(platforms, format).map((p) => <SelectItem key={p} value={p}>{p}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="new-post-time">Time</Label>
            <Input id="new-post-time" type="time" value={time} onChange={(e) => setTypedTime(e.target.value)} />
          </div>
          <div className="space-y-1.5">
            <Label>Format</Label>
            <FormatChoices choices={formatChoices(platforms)} value={format} onChange={(f) => { setFormat(f); setPlatform((p) => platformOnFormat(p, f, platforms)); }} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="new-post-idea">Idea</Label>
            <Textarea id="new-post-idea" rows={4} value={idea} onChange={(e) => setIdea(e.target.value)} placeholder="For example: our new guide on measuring visibility in AI answers" />
          </div>
          {!ready && !busy && <p className="t-secondary">A date, a platform and the idea are needed to write the post.</p>}
          {notAdded && <p role="status" className="t-secondary">Not on the calendar yet. The date, platform and idea are kept here.</p>}
        </div>
        {/* Held at the bottom of the dialog while the fields scroll (the shared DialogFooter). */}
        <DialogFooter>
          <Button className="w-full" onClick={create} disabled={busy || !ready} why={!ready ? (!date ? "Pick a date first." : !platform ? "Choose a platform first." : "Describe the idea first.") : null}>
            {busy ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : <Plus className="h-4 w-4 mr-2" />}
            {busy ? "Writing the post…" : "Add to calendar"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
