/**
 * The client's approval page, /approve/:token (Lital, 17 Dec 2026; design:
 * docs/superpowers/specs/2026-12-17-calendar-approval-link-design.md).
 *
 * Anyone holding the link sees the posts as they were sent and approves each
 * one, asks for changes, or comments, with no sign-in. They give their name
 * once; it is kept in this browser for this link. Each answer reaches
 * Socialytics at once (the calendar-approval function).
 */

import { useEffect, useState } from "react";
import { useLocation, useParams } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NOT_YET } from "@/components/ui/not-yet";
import { ClientLogo } from "@/components/clients/ClientLogo";
import { ApprovalPostCard, type PageEntry } from "@/components/approval/ApprovalPostCard";
import { exportCountLabel, rangeLabel } from "@/lib/calendarExport";
import { answeredCount, type ApprovalSnapshot, type FeedbackKind } from "@/lib/calendarApproval";

interface View {
  client: { name: string; logo_url: string | null; logo_background: string | null };
  link: { date_from: string; date_to: string; expires_at: string };
  snapshot: ApprovalSnapshot;
  entries: PageEntry[];
}

/** Statuses whose answer carries a line written for the person reading. */
const SAYS = new Set([400, 404, 429]);
const NOT_LOADED = "This page is not open yet. Open the link again in a minute.";

class Refused extends Error {
  status: number | null;
  line: string | null;
  constructor(status: number | null, line: string | null) { super(line ?? "refused"); this.status = status; this.line = line; }
}

/** The status and the line of a refused call, read from the function's answer. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- supabase-js puts the Response on error.context.
async function refusalOf(error: any): Promise<Refused> {
  const ctx = error?.context;
  const status = typeof ctx?.status === "number" ? ctx.status : null;
  let line: string | null = null;
  try {
    const res = typeof ctx?.clone === "function" ? ctx.clone() : ctx;
    const body = typeof res?.json === "function" ? await res.json() : null;
    if (body && typeof body.error === "string") line = body.error;
  } catch {
    line = null;
  }
  return new Refused(status, status !== null && SAYS.has(status) ? line : null);
}

async function call(body: Record<string, unknown>) {
  const { data, error } = await supabase.functions.invoke("calendar-approval", { body });
  if (error) throw await refusalOf(error);
  return data;
}

const nameKey = (token: string) => `approval-name:${token}`;
const storedName = (token: string) => { try { return localStorage.getItem(nameKey(token)) ?? ""; } catch { return ""; } };
const keepName = (token: string, name: string) => { try { localStorage.setItem(nameKey(token), name); } catch { /* a private window keeps nothing */ } };

export default function ApprovePage() {
  const { token = "" } = useParams<{ token: string }>();
  const view = useQuery({
    queryKey: ["approval-view", token],
    retry: (n, err) => n < 2 && !(err instanceof Refused && err.status !== null && err.status < 500),
    queryFn: async () => (await call({ action: "view", token })) as View,
  });
  const qc = useQueryClient();
  // A post's link from the calendar PDF (#post-<key>) opens the page at that post once it is drawn.
  const { hash } = useLocation();
  const loaded = !!view.data;
  useEffect(() => {
    if (!loaded || !hash.startsWith("#post-")) return;
    let id = hash.slice(1);
    try { id = decodeURIComponent(id); } catch { /* keep it as written */ }
    const go = () => document.getElementById(id)?.scrollIntoView?.({ block: "start" });
    go();
    // Pictures above the post load after it is scrolled to and push it down (574 pixels on the live page, 17 Dec
    // 2026): it is kept in place as each one loads, for a few seconds, until the reader scrolls themself.
    let reading = false;
    const own = () => { reading = true; };
    const loadedPicture = (e: Event) => { if (!reading && (e.target as Element | null)?.tagName === "IMG") go(); };
    document.addEventListener("load", loadedPicture, true);
    for (const ev of ["wheel", "touchmove", "keydown", "mousedown"]) window.addEventListener(ev, own, { passive: true });
    const done = setTimeout(() => document.removeEventListener("load", loadedPicture, true), 10_000);
    return () => {
      clearTimeout(done);
      document.removeEventListener("load", loadedPicture, true);
      for (const ev of ["wheel", "touchmove", "keydown", "mousedown"]) window.removeEventListener(ev, own);
    };
  }, [loaded, hash]);
  const [name, setName] = useState(() => storedName(token));
  const [draft, setDraft] = useState("");
  const [pending, setPending] = useState<{ postKey: string; kind: FeedbackKind; comment: string | null; done: (line: string | null | undefined) => void } | null>(null);

  const decide = async (postKey: string, kind: FeedbackKind, comment: string | null, author: string): Promise<string | null> => {
    try {
      const out = await call({ action: "decide", token, post_key: postKey, kind, comment, author_name: author });
      const e = out?.entry as PageEntry | undefined;
      const entry = e ?? { post_key: postKey, kind, comment, author_name: author, created_at: new Date().toISOString() };
      // Into the page's own copy of the link, so the next read of it (focus, reconnect) replaces it rather than adding to it.
      qc.setQueryData<View>(["approval-view", token], (v) => (v ? { ...v, entries: [...(v.entries ?? []), entry] } : v));
      return null;
    } catch (err) {
      console.warn("[approval] not saved", err);
      return (err instanceof Refused && err.line) || NOT_YET.feedback;
    }
  };

  const answer = (postKey: string, kind: FeedbackKind, comment: string | null) => {
    if (name) return decide(postKey, kind, comment, name);
    // The first answer asks who is answering; the card waits for it.
    return new Promise<string | null | undefined>((done) => { setDraft(""); setPending({ postKey, kind, comment, done }); });
  };

  const giveName = async () => {
    const who = draft.trim();
    if (!who || !pending) return;
    keepName(token, who);
    setName(who);
    const p = pending;
    setPending(null);
    p.done(await decide(p.postKey, p.kind, p.comment, who));
  };

  if (view.isPending) {
    return <main className="min-h-screen bg-background text-foreground"><div className="mx-auto max-w-3xl p-6"><p className="t-secondary" role="status">Loading the posts…</p></div></main>;
  }
  if (view.isError) {
    const err = view.error;
    const line = (err instanceof Refused && err.line) || NOT_LOADED;
    return <main className="min-h-screen bg-background text-foreground"><div className="mx-auto max-w-3xl p-6"><div className="glass p-card"><p className="t-body" role="status">{line}</p></div></div></main>;
  }

  const { client, link, snapshot } = view.data;
  const entries = view.data.entries ?? [];
  const account = { name: client.name, logoUrl: client.logo_url, logoBackground: client.logo_background };
  const { answered, total } = answeredCount(snapshot, entries);
  const done = total > 0 && answered === total;
  return (
    <main className="min-h-screen bg-background text-foreground">
    <div className="mx-auto max-w-3xl space-y-section p-4 sm:p-6">
      <header className="glass space-y-4 p-card">
        <div className="flex items-center gap-4">
          <ClientLogo client={{ name: client.name, logo_url: client.logo_url, design_brand_settings: { background: client.logo_background } }} />
          <div className="min-w-0">
            <h1 className="t-h1 truncate">{client.name}</h1>
            <p className="t-subhead text-muted-foreground">Posts for your approval</p>
          </div>
        </div>
        <div className="flex flex-wrap gap-x-4 gap-y-1">
          <p className="t-h4">{rangeLabel(link.date_from, link.date_to)}</p>
          <p className="t-secondary">{exportCountLabel(snapshot.counts)}</p>
        </div>
        <p className="t-secondary">Look at each post the way it will appear. Approve it, or ask for changes and say what to change. You can change your answer any time, and your answers reach the Moburst team right away.</p>
        <div className="space-y-1.5">
          <p className="t-label font-medium" role="status">{done ? `${total === 1 ? "The post is" : `All ${total} posts are`} answered. Thank you.` : `${answered} of ${total} ${total === 1 ? "post" : "posts"} answered`}</p>
          <div aria-hidden className="h-1.5 overflow-hidden rounded-full bg-white/10">
            <div className="h-full rounded-full bg-primary transition-all duration-300" style={{ width: total ? `${Math.round((answered / total) * 100)}%` : "0%" }} />
          </div>
        </div>
      </header>

      {snapshot.days.map((day) => (
        <section key={day.date} className="space-y-3">
          <h2 className="t-h3">{day.label}</h2>
          {day.posts.map((p) => <ApprovalPostCard key={p.key} post={p} entries={entries} answer={answer} account={account} />)}
        </section>
      ))}

      <Dialog open={!!pending} onOpenChange={(o) => { if (!o && pending) { pending.done(undefined); setPending(null); } }}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle className="t-h3">Who is answering?</DialogTitle>
            <DialogDescription>Your name goes with your answers, so the team knows who approved.</DialogDescription>
          </DialogHeader>
          <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); void giveName(); }}>
            <div className="space-y-1.5">
              <Label htmlFor="approval-name">Your name</Label>
              <Input id="approval-name" value={draft} maxLength={80} autoFocus onChange={(e) => setDraft(e.target.value)} />
            </div>
            <Button type="submit" className="w-full" data-track="approval.name" disabled={!draft.trim()} why={!draft.trim() ? "Write your name first." : null}>Continue</Button>
          </form>
        </DialogContent>
      </Dialog>
    </div>
    </main>
  );
}
