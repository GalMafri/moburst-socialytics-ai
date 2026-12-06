/**
 * What was learned about a person (spec 7, "Voice and topics"): how they
 * write, what performs as figures, the topics as pills with their pin and
 * drop controls inside, the cadence, Auto-draft and the look of their images.
 * Each section is one card with its title inside. The summary is said whole; the
 * writing traits and the graphic style are tiles (6 Dec 2026, owner: "a wall of
 * text"): quoted examples as chips, a range as a figure, the rest as short points. Every correction is
 * kept on the person and survives a re-read. A new topic past the 30 the
 * server keeps is held, with the reason, instead of being refused.
 */

import { useState } from "react";
import { Image as ImageIcon, LayoutGrid, ListTree, Palette, PenLine, Pin, PinOff, Quote, Ruler, Smile, Sparkles, TrendingUp, Undo2, X, type LucideIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { extractMetrics } from "@/components/ui/insight-card";
import { traitParts } from "@/lib/traitParts";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Section } from "@/components/ui/section";
import { StatCard, StatGrid } from "@/components/ui/stat-card";
import { Switch } from "@/components/ui/switch";
import { useTlAction } from "@/hooks/useThoughtLeadership";
import { firstName, graphicStyleOf, MAX_TOPICS, photoStyleOf, type TlPerson } from "@/lib/thoughtLeadership";
import { HeldButton } from "./Held";
import { cn } from "@/lib/utils";

type Voice = { summary?: string; opening?: string; length?: string; structure?: string };
type Topic = { name: string; state: string; why?: string };
type Statement = { text: string; posts?: number };

function voiceOf(person: TlPerson): { voice: Voice | null; corrections: string[] } {
  const v = (person.voice ?? {}) as { platforms?: Record<string, Voice>; overall?: Voice; corrections?: unknown };
  const voice = v.platforms?.linkedin ?? v.overall ?? Object.values(v.platforms ?? {})[0] ?? null;
  return { voice, corrections: Array.isArray(v.corrections) ? v.corrections.filter((c): c is string => typeof c === "string") : [] };
}

const TOPIC_STATE: Record<string, string> = { pinned: "Pinned", added: "Added", dropped: "Dropped", learned: "Learned" };
const TOPIC_TONE: Record<string, string> = {
  pinned: "border-primary/40 bg-primary/10",
  added: "border-info/30 bg-info/10",
  dropped: "border-white/10 bg-transparent opacity-60",
  learned: "border-white/10 bg-[rgba(255,255,255,0.04)]",
};
const LOOK: Array<[string, string]> = [["imagery_style", "Imagery"], ["color_usage", "Color"], ["composition_patterns", "Composition"], ["mood_and_voice_visual", "Mood"]];
const PHOTO: Array<[string, string]> = [["summary", "In short"], ["setting", "Setting"], ["light_and_colour", "Light and color"], ["framing", "Framing"], ["finish", "Finish"]];
const TRAIT_ICON: Record<string, LucideIcon> = { Opening: Quote, Length: Ruler, Structure: ListTree, Imagery: ImageIcon, Color: Palette, Composition: LayoutGrid, Mood: Smile };

/**
 * The figure a statement turns on, signed so a drop never reads as a gain: "-87%" for "87% less", "+40%"
 * for "40% more", "2.5x" for "2.5 times", "2x" for "twice", "0.5x" for "half"; any other number as it is.
 * QA 2 Dec 2026, L5: "87%" above "87% less engagement" read as a gain.
 */
function figureOf(text: string): { value: string; way: "up" | "down" | null } | null {
  const n = (re: RegExp) => re.exec(text)?.[1];
  let v: string | undefined;
  if ((v = n(/(\d+(?:\.\d+)?)\s?%\s+less\b/i))) return { value: `-${v}%`, way: "down" };
  if ((v = n(/(\d+(?:\.\d+)?)\s?%\s+more\b/i))) return { value: `+${v}%`, way: "up" };
  if ((v = n(/(\d+(?:\.\d+)?)\s+times\b/i))) return { value: `${v}x`, way: Number(v) >= 1 ? "up" : "down" };
  if (/\btwice\b|\bdouble\b/i.test(text)) return { value: "2x", way: "up" };
  if (/\bthree times\b|\btriple\b/i.test(text)) return { value: "3x", way: "up" };
  if (/\bhalf\b/i.test(text)) return { value: "0.5x", way: "down" };
  const metric = extractMetrics(text, 1)[0];
  return metric ? { value: metric, way: null } : null;
}

const WAY_TONE = { up: "text-success", down: "text-destructive" } as const;

/** One trait as a tile: its icon and name, a figure when it gives a range, quoted examples as chips, the rest as points. */
function TraitTile({ label, text }: { label: string; text: string }) {
  const { examples, figure, points } = traitParts(text);
  const Icon = TRAIT_ICON[label] ?? PenLine;
  return (
    <article className="glass-inner flex min-w-0 flex-col gap-3 p-4" aria-label={label}>
      <header className="flex items-center gap-2.5">
        <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[12px] bg-primary/10 text-primary"><Icon className="h-4 w-4" aria-hidden /></span>
        <h4 className="t-subhead">{label}</h4>
      </header>
      {figure && <p className="t-stat tabular-nums" data-testid="trait-figure">{figure}</p>}
      {examples.length > 0 && (
        <ul className="flex flex-wrap gap-1.5" aria-label={`${label} examples`}>
          {examples.map((e) => (
            <li key={e} className="t-label !text-white rounded-full border border-[rgba(255,255,255,0.08)] bg-[rgba(255,255,255,0.05)] px-2.5 py-1 italic">{e}</li>
          ))}
        </ul>
      )}
      {points.length > 0 && (
        <ul className="space-y-1.5">
          {points.map((point) => (
            <li key={point} className="t-body flex gap-2.5"><span aria-hidden className="text-primary">•</span><span className="min-w-0 break-words">{point}</span></li>
          ))}
        </ul>
      )}
    </article>
  );
}

/** Traits as a grid of tiles, every word kept. */
function Traits({ rows, label }: { rows: Array<[string, string]>; label: string }) {
  return (
    <div className={cn("grid gap-inner", rows.length >= 3 ? "md:grid-cols-2 xl:grid-cols-3" : rows.length === 2 && "md:grid-cols-2")} aria-label={label} role="group">
      {rows.map(([k, v]) => <TraitTile key={k} label={k} text={v} />)}
    </div>
  );
}

export function VoiceAndTopics({ person }: { person: TlPerson }) {
  const { run, busy } = useTlAction();
  const [newTopic, setNewTopic] = useState("");
  const [newCorrection, setNewCorrection] = useState("");
  const first = firstName(person.full_name);
  const { voice, corrections } = voiceOf(person);
  const statements = (((person.performance ?? {}) as { statements?: Statement[] }).statements ?? []).filter((s) => typeof s?.text === "string");
  const topics = (Array.isArray(person.topics) ? person.topics : []) as Topic[];
  const cadence = (person.cadence ?? {}) as { posts_per_week?: number; articles_per_month?: number };
  // A style learned from one graphic (a meme) is no style: the images ignore it, so it is not shown (6 Dec 2026).
  const look = graphicStyleOf(person) ?? {};
  const photo = photoStyleOf(person) ?? {};
  const update = (fields: Record<string, unknown>) => run("person.update", { person_id: person.id, ...fields });
  const topic = (name: string, state: string) => update({ topic: { name, state } });
  const setCadence = (patch: Partial<{ posts_per_week: number; articles_per_month: number }>) =>
    update({ cadence: { posts_per_week: cadence.posts_per_week ?? 2, articles_per_month: cadence.articles_per_month ?? 1, ...patch } });
  const traits: Array<[string, string]> = voice ? ([["Opening", voice.opening], ["Length", voice.length], ["Structure", voice.structure]] as Array<[string, string | undefined]>).filter((t): t is [string, string] => !!t[1]) : [];
  const lookShown = LOOK.filter(([k]) => typeof look[k] === "string");
  const photoShown = PHOTO.filter(([k]) => typeof photo[k] === "string");
  const typed = newTopic.replace(/\s+/g, " ").trim().toLowerCase();
  const topicsFull = !!typed && topics.length >= MAX_TOPICS && !topics.some((t) => t.name.toLowerCase() === typed);

  return (
    <div className="space-y-section">
      <Section layout="card" title={`How ${first} writes`}>
          {voice ? (
            <>
              {voice.summary && (
                <div className="glass-inner flex items-start gap-3 border-[rgba(185,224,69,0.35)] p-4" data-testid="voice-summary">
                  <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[12px] bg-primary/10 text-primary"><Sparkles className="h-4 w-4" aria-hidden /></span>
                  <div className="min-w-0 space-y-1">
                    <p className="t-subhead">In short</p>
                    <p className="t-h3 break-words leading-snug">{voice.summary}</p>
                  </div>
                </div>
              )}
              {traits.length > 0 && <Traits rows={traits} label="Writing traits" />}
            </>
          ) : <p className="t-secondary">Nothing learned yet.</p>}
          <div className="space-y-2">
            <p className="t-label">Corrections</p>
            {corrections.length > 0 && (
              <ul className="flex flex-wrap gap-2">
                {corrections.map((c, i) => (
                  <li key={c} className="inline-flex max-w-full items-center gap-1 rounded-[16px] border border-white/10 bg-[rgba(255,255,255,0.04)] py-0.5 pl-3 pr-1">
                    <span className="t-label !text-white break-words">{c}</span>
                    <Button variant="ghost" size="icon-sm" className="h-7 w-7" aria-label={`Remove the correction ${c}`} disabled={!!busy} onClick={() => void update({ voice_corrections: corrections.filter((_, j) => j !== i) })}><X aria-hidden /></Button>
                  </li>
                ))}
              </ul>
            )}
            <div className="flex max-w-xl gap-2">
              <Input value={newCorrection} onChange={(e) => setNewCorrection(e.target.value)} maxLength={500} aria-label="A correction" placeholder="For example: never uses emojis" />
              <Button size="sm" variant="outline" disabled={!!busy || !newCorrection.trim() || corrections.length >= 20} why={corrections.length >= 20 ? "A person can have at most 20 corrections." : !newCorrection.trim() ? "Type the correction first." : null} onClick={async () => { if (await update({ voice_corrections: [...corrections, newCorrection.trim()] })) setNewCorrection(""); }}>Add</Button>
            </div>
          </div>
      </Section>

      {statements.length > 0 && (
        <Section layout="card" title="What performs">
          <StatGrid min={220}>
            {statements.map((s) => (
              <StatCard
                size="compact"
                key={s.text}
                label={typeof s.posts === "number" ? `From ${s.posts} posts` : "What performs"}
                value={(() => {
                  const f = figureOf(s.text);
                  return f ? <span className={f.way ? WAY_TONE[f.way] : undefined}>{f.value}</span> : <TrendingUp className="h-7 w-7 text-primary" aria-hidden />;
                })()}
                sub={s.text}
              />
            ))}
          </StatGrid>
        </Section>
      )}

      <Section layout="card" title="Topics" meta={topics.length ? `${topics.length}` : undefined}>
          {topics.length > 0 && (
            <ul className="flex flex-wrap gap-2" aria-label="Topics">
              {topics.map((t) => (
                <li key={t.name} className={cn("inline-flex max-w-full items-center gap-0.5 rounded-full border py-0.5 pl-3 pr-1", TOPIC_TONE[t.state] ?? TOPIC_TONE.learned)}>
                  {t.state === "pinned" && <Pin className="mr-1 h-3.5 w-3.5 shrink-0 text-primary" aria-hidden />}
                  <span className={cn("t-label !text-white break-words", t.state === "dropped" && "line-through")}>{t.name}</span>
                  <span className="sr-only">{TOPIC_STATE[t.state] ?? "Learned"}</span>
                  {t.state === "pinned"
                    ? <Button variant="ghost" size="icon-sm" className="h-7 w-7" aria-label={`Unpin ${t.name}`} disabled={!!busy} onClick={() => void topic(t.name, "learned")}><PinOff aria-hidden /></Button>
                    : <Button variant="ghost" size="icon-sm" className="h-7 w-7" aria-label={`Pin ${t.name}`} disabled={!!busy} onClick={() => void topic(t.name, "pinned")}><Pin aria-hidden /></Button>}
                  {t.state === "dropped"
                    ? <Button variant="ghost" size="icon-sm" className="h-7 w-7" aria-label={`Bring back ${t.name}`} disabled={!!busy} onClick={() => void topic(t.name, "learned")}><Undo2 aria-hidden /></Button>
                    : <Button variant="ghost" size="icon-sm" className="h-7 w-7" aria-label={`Drop ${t.name}`} disabled={!!busy} onClick={() => void topic(t.name, "dropped")}><X aria-hidden /></Button>}
                </li>
              ))}
            </ul>
          )}
          <div className="flex max-w-xl gap-2">
            <Input value={newTopic} onChange={(e) => setNewTopic(e.target.value)} maxLength={80} aria-label="A topic to add" placeholder="A topic to add" />
            <HeldButton size="sm" variant="outline" disabled={!!busy || !newTopic.trim()} why={topicsFull ? `A person can have at most ${MAX_TOPICS} topics.` : null} onClick={async () => { if (await topic(newTopic.trim(), "added")) setNewTopic(""); }}>Add</HeldButton>
          </div>
      </Section>

      {lookShown.length > 0 && (
        <Section layout="card" title="Graphic style">
          <Traits rows={lookShown.map(([k, label]) => [label, String(look[k])])} label="Graphic style" />
        </Section>
      )}

      {photoShown.length > 0 && (
        <Section layout="card" title="Photo style">
          <Traits rows={photoShown.map(([k, label]) => [label, photo[k]])} label="Photo style" />
        </Section>
      )}

        <Section layout="card" title="Cadence">
            <div className="flex flex-wrap items-center gap-4">
              <Label className="flex items-center gap-2">Posts a week
                <select className="glass-inner rounded-[8px] px-2 py-1 t-body" value={cadence.posts_per_week ?? 2} disabled={!!busy} onChange={(e) => void setCadence({ posts_per_week: Number(e.target.value) })}>
                  {[0, 1, 2, 3, 4, 5, 6, 7].map((n) => <option key={n} value={n}>{n}</option>)}
                </select>
              </Label>
              <Label className="flex items-center gap-2">Articles a month
                <select className="glass-inner rounded-[8px] px-2 py-1 t-body" value={cadence.articles_per_month ?? 1} disabled={!!busy} onChange={(e) => void setCadence({ articles_per_month: Number(e.target.value) })}>
                  {[0, 1, 2, 3, 4].map((n) => <option key={n} value={n}>{n}</option>)}
                </select>
              </Label>
            </div>
            <div className="flex items-center gap-3">
              <Switch checked={person.auto_draft} disabled={!!busy} onCheckedChange={(v) => void update({ auto_draft: v })} aria-label="Auto-draft on or off" />
              <span className="flex flex-col">
                <span className="t-body">Auto-draft</span>
                <span className="t-label">Write planned pieces automatically</span>
              </span>
            </div>
        </Section>

    </div>
  );
}
