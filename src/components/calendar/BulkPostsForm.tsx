/**
 * New post, several at once: one theme, how many posts, a day, time, platform
 * and format for each, copy pasted where the words are already fixed, and
 * pictures or clips the designer should build on. Posts without copy are
 * written around the theme in the client's voice.
 */

import { useRef } from "react";
import { ImagePlus, Loader2, Plus, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { DialogFooter } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { MAX_BULK_POSTS, MAX_REFERENCES } from "@/lib/bulkPosts";
import { formatChoices, platformChoices } from "@/lib/newPostChoices";
import type { useBulkPosts } from "./useBulkPosts";

const SELECT = "h-9 w-full rounded-md border border-input bg-transparent px-2 t-body focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary";

export function BulkPostsForm({ platforms, bulk }: { platforms: string[]; bulk: ReturnType<typeof useBulkPosts> }) {
  const pick = useRef<HTMLInputElement>(null);
  const { rows, busy, progress, message, why } = bulk;
  const n = rows.length;
  return (
    <>
      <div className="space-y-4">
        <div className="space-y-1.5">
          <Label htmlFor="bulk-theme">Theme or idea</Label>
          <Textarea id="bulk-theme" rows={3} value={bulk.theme} onChange={(e) => bulk.setTheme(e.target.value)} placeholder="For example: the launch of our new guide on measuring visibility in AI answers" />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="bulk-count">How many posts</Label>
          <div className="flex items-center gap-3">
            <Input id="bulk-count" className="w-20" type="number" min={1} max={MAX_BULK_POSTS} value={n} onChange={(e) => { const v = e.target.valueAsNumber; if (Number.isFinite(v)) bulk.setCount(v); }} />
            <p className="t-secondary">Up to {MAX_BULK_POSTS} posts at once. One a day from the first date, which you can change for each.</p>
          </div>
        </div>

        <div className="space-y-1.5">
          <Label>Design references</Label>
          <p className="t-secondary">Pictures or short clips the designer builds on for every post in this set. Up to {MAX_REFERENCES}.</p>
          <input ref={pick} type="file" multiple accept="image/png,image/jpeg,image/webp,video/*" aria-label="Add design references" className="sr-only" onChange={(e) => { void bulk.addFiles(Array.from(e.target.files ?? [])); e.target.value = ""; }} />
          <ul className="space-y-1">
            {bulk.refs.map((r) => (
              <li key={r.id} className="flex items-center justify-between gap-2 t-body">
                <span className="truncate">{r.name}</span>
                <Button type="button" size="icon" variant="ghost" className="h-7 w-7" aria-label={`Remove ${r.name}`} onClick={() => bulk.removeRef(r.id)}><X className="h-3.5 w-3.5" /></Button>
              </li>
            ))}
          </ul>
          {bulk.skipped.map((s) => <p key={s} role="status" className="t-secondary">{s}</p>)}
          <Button type="button" size="sm" variant="outline" onClick={() => pick.current?.click()}><ImagePlus className="h-3.5 w-3.5 mr-1.5" />Add pictures or clips</Button>
        </div>

        <div className="space-y-3">
          {rows.map((r, i) => (
            <fieldset key={r.key} className="space-y-2 rounded-lg border border-white/10 p-3">
              <legend className="t-label px-1">Post {i + 1}</legend>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                <Input type="date" aria-label={`Post ${i + 1} date`} value={r.date} onChange={(e) => bulk.change(r.key, { date: e.target.value })} />
                <Input type="time" aria-label={`Post ${i + 1} time`} value={bulk.timeOf(r)} onChange={(e) => bulk.change(r.key, { time: e.target.value })} />
                <select className={SELECT} aria-label={`Post ${i + 1} platform`} value={r.platform} onChange={(e) => bulk.change(r.key, { platform: e.target.value })}>
                  {!r.platform && <option value="">Platform</option>}
                  {platformChoices(platforms, r.format).map((p) => <option key={p} value={p}>{p}</option>)}
                </select>
                <select className={SELECT} aria-label={`Post ${i + 1} format`} value={r.format} onChange={(e) => bulk.setFormat(r.key, e.target.value)}>
                  {formatChoices(platforms).map((f) => <option key={f.value} value={f.value}>{f.label}</option>)}
                </select>
              </div>
              <Textarea rows={2} aria-label={`Post ${i + 1} exact copy`} value={r.copy} onChange={(e) => bulk.change(r.key, { copy: e.target.value })} placeholder="Exact copy (optional). Pasted copy is used as written. Leave empty to have it written around the theme." />
            </fieldset>
          ))}
        </div>
        {message && <p role="status" className="t-secondary">{message}</p>}
      </div>
      <DialogFooter>
        <Button className="w-full" onClick={bulk.submit} disabled={busy || !!why} why={why}>
          {busy ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : <Plus className="h-4 w-4 mr-2" />}
          {busy ? (progress ? `Writing the posts… ${progress.done} of ${progress.total}` : "Getting the pictures ready…") : `Add ${n} ${n === 1 ? "post" : "posts"} to calendar`}
        </Button>
      </DialogFooter>
    </>
  );
}
