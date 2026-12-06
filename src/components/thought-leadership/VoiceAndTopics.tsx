/**
 * What was learned about a person (spec 7, "Voice and topics"): how they
 * write, what performs as figures, the topics as pills with their pin and
 * drop controls inside, the cadence, Auto-draft and the look of their images.
 * Each section is one card with its title inside; the writing traits and the
 * graphic style are label and value rows shown in full. Every correction is
 * kept on the person and survives a re-read. A new topic past the 30 the
 * server keeps is held, with the reason, instead of being refused.
 */

import { useState } from "react";
import { Pin, PinOff, TrendingUp, Undo2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { InsightCard, extractMetrics } from "@/components/ui/insight-card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Section } from "@/components/ui/section";
import { StatCard, StatGrid } from "@/components/ui/stat-card";
import { Switch } from "@/components/ui/switch";
import { useTlAction } from "@/hooks/useThoughtLeadership";
import { firstName, MAX_TOPICS, type TlPerson } from "@/lib/thoughtLeadership";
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

/** Traits as label and value rows, every sentence in full. */
function Traits({ rows, label }: { rows: Array<[string, string]>; label: string }) {
  return (
    <dl className="divide-y divide-[rgba(255,255,255,0.06)]" aria-label={label}>
      {rows.map(([k, v]) => (
        <div key={k} className="grid gap-1 py-3 first:pt-0 last:pb-0 sm:grid-cols-[8rem_minmax(0,1fr)] sm:gap-4">
          <dt className="t-label">{k}</dt>
          <dd className="t-body break-words">{v}</dd>
        </div>
      ))}
    </dl>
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
  const look = (((person.look ?? {}) as { synthesis?: Record<string, unknown> }).synthesis ?? {}) as Record<string, unknown>;
  const update = (fields: Record<string, unknown>) => run("person.update", { person_id: person.id, ...fields });
  const topic = (name: string, state: string) => update({ topic: { name, state } });
  const setCadence = (patch: Partial<{ posts_per_week: number; articles_per_month: number }>) =>
    update({ cadence: { posts_per_week: cadence.posts_per_week ?? 2, articles_per_month: cadence.articles_per_month ?? 1, ...patch } });
  const traits: Array<[string, string]> = voice ? ([["Opening", voice.opening], ["Length", voice.length], ["Structure", voice.structure]] as Array<[string, string | undefined]>).filter((t): t is [string, string] => !!t[1]) : [];
  const lookShown = LOOK.filter(([k]) => typeof look[k] === "string");
  const typed = newTopic.replace(/\s+/g, " ").trim().toLowerCase();
  const topicsFull = !!typed && topics.length >= MAX_TOPICS && !topics.some((t) => t.name.toLowerCase() === typed);

  return (
    <div className="space-y-section">
      <Section layout="card" title={`How ${first} writes`}>
          {voice ? (
            <>
              {voice.summary && <InsightCard text={voice.summary} label="In short" accent />}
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

      <div className={cn("grid gap-section", lookShown.length > 0 && "lg:grid-cols-2")}>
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

        {lookShown.length > 0 && (
          <Section layout="card" title="Graphic style">
            <Traits rows={lookShown.map(([k, label]) => [label, String(look[k])])} label="Graphic style" />
          </Section>
        )}
      </div>
    </div>
  );
}
