/**
 * The state and the work of planning several posts around one theme (New post,
 * several at once). Held by the New post dialog so what was typed stays while
 * the dialog is closed with posts still being written, as the one-post form's
 * fields do. The posts are written by generate-ad-hoc-post, as a single new
 * post is; a post with pasted copy keeps it exactly.
 */

import { useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "react-router-dom";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { sendQuietly, uploadQuietly, writeResendable } from "@/lib/quietSend";
import { mondayOf } from "@/lib/calendarPosts";
import { timeInputOf } from "@/lib/calendarDate";
import { platformOnFormat } from "@/lib/newPostChoices";
import { pictureFromVideo } from "@/lib/referenceFrames";
import {
  MAX_REFERENCES, bulkRows, calendarRowOf, mapLimit, referencePath, referenceProblem, timesByPlatform, topicFor, type BulkRow,
} from "@/lib/bulkPosts";

export interface BulkReference { id: string; /** What the person added, as it is named. */ name: string; /** The picture that goes up (a video's frame). */ file: File }

const plural = (n: number, one: string, many: string) => (n === 1 ? one : many);

export function useBulkPosts(a: { clientId: string; platforms: string[]; defaultDate: string; open: boolean; onCreated?: (postDate: string) => void; close: () => void }) {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const ctx = { startDate: a.defaultDate, platforms: a.platforms };
  const [theme, setTheme] = useState("");
  const [rows, setRows] = useState<BulkRow[]>(() => bulkRows(3, ctx));
  const [refs, setRefs] = useState<BulkReference[]>([]);
  const [skipped, setSkipped] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  /** One folder for the set's references, new for each set. */
  const setId = useRef(crypto.randomUUID());

  // The time each platform's planned posts use most, else the time all of this client's posts use.
  const { data: times } = useQuery({
    queryKey: ["new-post-times", a.clientId],
    enabled: a.open,
    queryFn: async () => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const { data, error } = await (supabase.from("calendar_posts" as never) as any).select("posting_time, platform").eq("client_id", a.clientId).not("posting_time", "is", null).order("post_date", { ascending: false }).limit(200);
      if (error) throw error;
      return timesByPlatform((data ?? []) as Array<{ platform?: string | null; posting_time?: string | null }>);
    },
  });
  const timeOf = (r: BulkRow) => r.time ?? (times?.byPlatform[r.platform.trim().toLowerCase()] ?? times?.overall ?? "");

  const setCount = (n: number) => setRows((rs) => bulkRows(n, ctx, rs));
  const change = (key: string, patch: Partial<BulkRow>) => setRows((rs) => rs.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  const setFormat = (key: string, format: string) => setRows((rs) => rs.map((r) => (r.key === key ? { ...r, format, platform: platformOnFormat(r.platform, format, a.platforms) } : r)));

  const addFiles = async (files: File[]) => {
    const problems: string[] = [];
    const taken = new Set(refs.map((r) => r.id));
    let room = MAX_REFERENCES - refs.length;
    const added: BulkReference[] = [];
    for (const file of files) {
      const id = `${file.lastModified}-${file.size}-${file.name}`;
      const problem = referenceProblem(file);
      if (problem) { problems.push(problem); continue; }
      if (taken.has(id)) continue;
      if (room <= 0) { problems.push(`${file.name} was left out. A set takes up to ${MAX_REFERENCES} references.`); continue; }
      const picture = /^video\//i.test(file.type) ? await pictureFromVideo(file) : file;
      if (!picture) { problems.push(`A picture could not be taken from ${file.name}. Use a still from it instead.`); continue; }
      taken.add(id);
      room--;
      added.push({ id, name: file.name, file: picture });
    }
    setSkipped(problems);
    if (added.length) setRefs((rs) => [...rs, ...added.filter((x) => !rs.some((r) => r.id === x.id))]);
  };
  const removeRef = (id: string) => setRefs((rs) => rs.filter((r) => r.id !== id));

  const reset = () => {
    setTheme(""); setRows(bulkRows(3, ctx)); setRefs([]); setSkipped([]); setMessage(null); setProgress(null);
    setId.current = crypto.randomUUID();
  };
  /** Opened again: a set that was not added is left as it is; otherwise it starts on today's date. */
  const reopen = () => { if (!busy && !message) setRows((rs) => bulkRows(rs.length, ctx, rs.map((r, i) => (i === 0 && !r.copy ? { ...r, date: a.defaultDate } : r)))); };

  const why = !theme.trim() ? "Describe the theme first." : rows.some((r) => !r.date) ? "Pick a date for every post first." : rows.some((r) => !r.platform) ? "Choose a platform for every post first." : null;

  const submit = async () => {
    if (why || busy) return;
    setBusy(true);
    setMessage(null);
    const total = rows.length;
    try {
      // The references go up first: a set whose pictures did not arrive is not started.
      const paths: string[] = [];
      for (const ref of refs) {
        const path = referencePath(a.clientId, setId.current, ref.file);
        const { error } = await uploadQuietly(() => supabase.storage.from("design-references").upload(path, ref.file, { upsert: true, contentType: ref.file.type || "image/jpeg" }));
        if (error) throw error;
        paths.push(path);
      }
      let done = 0;
      setProgress({ done, total });
      const results = await mapLimit(rows, 3, async (row, i) => {
        // Pasted copy is used as it is: the writer is never asked for it.
        if (row.copy.trim()) { setProgress({ done: ++done, total }); return { ok: true as const, written: null }; }
        try {
          const { data, error } = await sendQuietly(() => supabase.functions.invoke("generate-ad-hoc-post", {
            body: { client_id: a.clientId, platform: row.platform, topic: topicFor(theme, i, total), creative_type: row.format === "auto" ? undefined : row.format },
          }));
          setProgress({ done: ++done, total });
          return error || !data?.post ? { ok: false as const } : { ok: true as const, written: data.post as Record<string, unknown> };
        } catch {
          setProgress({ done: ++done, total });
          return { ok: false as const };
        }
      });
      const good = rows.map((r, i) => ({ r, res: results[i] })).filter((x) => x.res.ok) as Array<{ r: BulkRow; res: { ok: true; written: Record<string, unknown> | null } }>;
      if (good.length) {
        const { data: auth } = await supabase.auth.getUser();
        // Each id is made here, once: sending the insert again can never add a post twice (23505 means it was added).
        const toAdd = good.map(({ r, res }) => calendarRowOf({
          id: crypto.randomUUID(), clientId: a.clientId, date: r.date, time: timeInputOf(timeOf(r)), theme, userId: auth?.user?.id ?? null,
          row: { platform: r.platform, format: r.format, copy: r.copy }, written: res.written, referencePaths: paths,
        }));
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const { error } = await sendQuietly(() => (supabase.from("calendar_posts" as never) as any).insert(toAdd), { again: writeResendable });
        if (error && (error as { code?: string }).code !== "23505") throw error;
        await qc.invalidateQueries({ queryKey: ["calendar-posts", a.clientId] });
      }
      const first = good.map((x) => x.r.date).sort()[0];
      const failed = rows.filter((_, i) => !results[i].ok);
      if (!failed.length) {
        toast.success(`${good.length} ${plural(good.length, "post", "posts")} added to the calendar`, { action: { label: "Open", onClick: () => navigate(`/clients/${a.clientId}/calendar?week=${mondayOf(first)}`) } });
        a.close();
        reset();
        a.onCreated?.(first);
      } else {
        setRows(failed);
        setMessage(good.length
          ? `${good.length} ${plural(good.length, "post", "posts")} added. ${failed.length} could not be written yet and ${plural(failed.length, "is", "are")} kept here.`
          : "Not on the calendar yet. The posts are kept here.");
        if (good.length) a.onCreated?.(first);
      }
    } catch (e) {
      // The dialog stays open with everything the person chose.
      console.warn("[new posts] not added yet", e);
      setMessage("Not on the calendar yet. The theme, the posts and the references are kept here.");
    } finally {
      setBusy(false);
      setProgress(null);
    }
  };

  return { theme, setTheme, rows, setCount, change, setFormat, refs, skipped, addFiles, removeRef, busy, progress, message, why, submit, reset, reopen, timeOf };
}
