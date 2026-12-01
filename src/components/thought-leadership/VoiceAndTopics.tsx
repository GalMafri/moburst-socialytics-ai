/**
 * What was learned about a person (spec 7, "Voice and topics"): how they
 * write as one card with short chips, what performs as figures, the topics as
 * pills with their pin and drop controls inside, the cadence, Auto-draft and
 * the look of their images. Every correction is kept on the person and
 * survives a re-read.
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
import { Hint } from "@/components/ui/tooltip";
import { useTlAction } from "@/hooks/useThoughtLeadership";
import { firstName, type TlPerson } from "@/lib/thoughtLeadership";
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

/** The figure a statement turns on: a number it names, or "2x" for "twice". */
function figureOf(text: string): string | null {
  const metric = extractMetrics(text, 1)[0];
  if (metric) return metric;
  if (/\btwice\b|\bdouble\b/i.test(text)) return "2x";
  if (/\bthree times\b|\btriple\b/i.test(text)) return "3x";
  if (/\bhalf\b/i.test(text)) return "0.5x";
  return null;
}

/** A trait as a short chip, the whole sentence on hover or focus. */
function Trait({ label, text }: { label: string; text: string }) {
  return (
    <Hint text={text}>
      <span tabIndex={0} className="inline-flex max-w-full items-center gap-2 rounded-full border border-white/10 bg-[rgba(255,255,255,0.04)] px-3 py-1">
        <span className="t-label shrink-0">{label}</span>
        <span className="t-label !text-white truncate max-w-[16rem]">{text}</span>
      </span>
    </Hint>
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

  return (
    <div className="space-y-section">
      <Section title={`How ${first} writes`}>
        <div className="glass p-card space-y-4">
          {voice ? (
            <>
              {voice.summary && <InsightCard text={voice.summary} label="In short" accent />}
              {traits.length > 0 && (
                <div className="flex flex-wrap gap-2" aria-label="Writing traits">
                  {traits.map(([k, v]) => <Trait key={k} label={k} text={v} />)}
                </div>
              )}
            </>
          ) : <p className="t-secondary">Nothing learned yet.</p>}
          <div className="space-y-2">
            <p className="t-label">Corrections</p>
            {corrections.length > 0 && (
              <ul className="flex flex-wrap gap-2">
                {corrections.map((c, i) => (
                  <li key={c} className="inline-flex max-w-full items-center gap-1 rounded-full border border-white/10 bg-[rgba(255,255,255,0.04)] py-0.5 pl-3 pr-1">
                    <span className="t-label !text-white truncate">{c}</span>
                    <Button variant="ghost" size="icon-sm" className="h-7 w-7" aria-label={`Remove the correction ${c}`} disabled={!!busy} onClick={() => void update({ voice_corrections: corrections.filter((_, j) => j !== i) })}><X aria-hidden /></Button>
                  </li>
                ))}
              </ul>
            )}
            <div className="flex max-w-xl gap-2">
              <Input value={newCorrection} onChange={(e) => setNewCorrection(e.target.value)} maxLength={500} aria-label="A correction" placeholder="For example: never uses emojis" />
              <Button size="sm" variant="outline" disabled={!!busy || !newCorrection.trim() || corrections.length >= 20} onClick={async () => { if (await update({ voice_corrections: [...corrections, newCorrection.trim()] })) setNewCorrection(""); }}>Add</Button>
            </div>
          </div>
        </div>
      </Section>

      {statements.length > 0 && (
        <Section title="What performs">
          <StatGrid min={220}>
            {statements.map((s) => (
              <StatCard
                key={s.text}
                label={typeof s.posts === "number" ? `From ${s.posts} posts` : "What performs"}
                value={figureOf(s.text) ?? <TrendingUp className="h-7 w-7 text-primary" aria-hidden />}
                sub={s.text}
              />
            ))}
          </StatGrid>
        </Section>
      )}

      <Section title="Topics" meta={topics.length ? `${topics.length}` : undefined}>
        <div className="glass p-card space-y-4">
          {topics.length > 0 && (
            <ul className="flex flex-wrap gap-2" aria-label="Topics">
              {topics.map((t) => (
                <li key={t.name} className={cn("inline-flex max-w-full items-center gap-0.5 rounded-full border py-0.5 pl-3 pr-1", TOPIC_TONE[t.state] ?? TOPIC_TONE.learned)}>
                  {t.state === "pinned" && <Pin className="mr-1 h-3.5 w-3.5 shrink-0 text-primary" aria-hidden />}
                  <span className={cn("t-label !text-white truncate", t.state === "dropped" && "line-through")}>{t.name}</span>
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
            <Button size="sm" variant="outline" disabled={!!busy || !newTopic.trim()} onClick={async () => { if (await topic(newTopic.trim(), "added")) setNewTopic(""); }}>Add</Button>
          </div>
        </div>
      </Section>

      <div className={cn("grid gap-section", lookShown.length > 0 && "lg:grid-cols-2")}>
        <Section title="Cadence">
          <div className="glass p-card space-y-4">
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
          </div>
        </Section>

        {lookShown.length > 0 && (
          <Section title="Graphic style">
            <div className="glass p-card flex flex-wrap gap-2">
              {lookShown.map(([k, label]) => <Trait key={k} label={label} text={String(look[k])} />)}
            </div>
          </Section>
        )}
      </div>
    </div>
  );
}
