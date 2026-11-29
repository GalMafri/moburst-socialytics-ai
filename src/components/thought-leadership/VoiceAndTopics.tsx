/**
 * What was learned about a person, in plain words (spec 7, "Voice and
 * topics"): how they write, what performs, the topics with a pin or drop
 * control each, the cadence, Auto-draft and the look of their images. Every
 * correction is kept on the person and survives a re-read.
 */

import { useState } from "react";
import { Pin, PinOff, Undo2, X } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Section } from "@/components/ui/section";
import { Switch } from "@/components/ui/switch";
import { useTlAction } from "@/hooks/useThoughtLeadership";
import { firstName, type TlPerson } from "@/lib/thoughtLeadership";

type Voice = { summary?: string; opening?: string; length?: string; structure?: string };
type Topic = { name: string; state: string; why?: string };

function voiceOf(person: TlPerson): { voice: Voice | null; corrections: string[] } {
  const v = (person.voice ?? {}) as { platforms?: Record<string, Voice>; overall?: Voice; corrections?: unknown };
  const voice = v.platforms?.linkedin ?? v.overall ?? Object.values(v.platforms ?? {})[0] ?? null;
  return { voice, corrections: Array.isArray(v.corrections) ? v.corrections.filter((c): c is string => typeof c === "string") : [] };
}

const TOPIC_STATE: Record<string, string> = { pinned: "Pinned", added: "Added", dropped: "Dropped", learned: "Learned" };
const LOOK: Array<[string, string]> = [["imagery_style", "Imagery"], ["color_usage", "Color"], ["composition_patterns", "Composition"], ["mood_and_voice_visual", "Mood"]];

export function VoiceAndTopics({ person }: { person: TlPerson }) {
  const { run, busy } = useTlAction();
  const [newTopic, setNewTopic] = useState("");
  const [newCorrection, setNewCorrection] = useState("");
  const first = firstName(person.full_name);
  const { voice, corrections } = voiceOf(person);
  const statements = (((person.performance ?? {}) as { statements?: Array<{ text: string }> }).statements ?? []).filter((s) => typeof s?.text === "string");
  const topics = (Array.isArray(person.topics) ? person.topics : []) as Topic[];
  const cadence = (person.cadence ?? {}) as { posts_per_week?: number; articles_per_month?: number };
  const look = (((person.look ?? {}) as { synthesis?: Record<string, unknown> }).synthesis ?? {}) as Record<string, unknown>;
  const update = (fields: Record<string, unknown>) => run("person.update", { person_id: person.id, ...fields });
  const topic = (name: string, state: string) => update({ topic: { name, state } });
  const setCadence = (patch: Partial<{ posts_per_week: number; articles_per_month: number }>) =>
    update({ cadence: { posts_per_week: cadence.posts_per_week ?? 2, articles_per_month: cadence.articles_per_month ?? 1, ...patch } });

  return (
    <div className="space-y-section">
      <Section layout="split" eyebrow="Voice" title={`How ${first} writes`} description="Learned from their own posts. Add a correction where it is off.">
        <div className="space-y-3">
          {voice ? (
            <dl className="space-y-2">
              {([["In short", voice.summary], ["Opening", voice.opening], ["Length", voice.length], ["Structure", voice.structure]] as const).filter(([, v]) => v).map(([k, v]) => (
                <div key={k}><dt className="t-label">{k}</dt><dd className="t-body">{v}</dd></div>
              ))}
            </dl>
          ) : <p className="t-secondary">This fills in once their posts are read.</p>}
          {statements.length > 0 && (
            <div>
              <p className="t-label">What performs</p>
              <ul className="t-body list-disc pl-5">{statements.map((s) => <li key={s.text}>{s.text}</li>)}</ul>
            </div>
          )}
          <div className="space-y-2">
            <p className="t-label">Corrections</p>
            {corrections.map((c, i) => (
              <div key={c} className="glass-inner flex items-center gap-2 p-inner">
                <span className="t-body flex-1">{c}</span>
                <Button variant="ghost" size="icon-sm" aria-label={`Remove the correction ${c}`} disabled={!!busy} onClick={() => void update({ voice_corrections: corrections.filter((_, j) => j !== i) })}><X /></Button>
              </div>
            ))}
            <div className="flex gap-2">
              <Input value={newCorrection} onChange={(e) => setNewCorrection(e.target.value)} maxLength={500} aria-label="A correction" placeholder="For example: never uses emojis" />
              <Button size="sm" disabled={!!busy || !newCorrection.trim() || corrections.length >= 20} onClick={async () => { if (await update({ voice_corrections: [...corrections, newCorrection.trim()] })) setNewCorrection(""); }}>Add</Button>
            </div>
          </div>
        </div>
      </Section>

      <Section layout="split" eyebrow="Topics" title="Topics" description="Pinned topics come first; dropped ones are left out of the plan.">
        <div className="space-y-2">
          {topics.map((t) => (
            <div key={t.name} className="glass-inner flex items-center gap-2 p-inner">
              <span className="t-body flex-1">{t.name}</span>
              <Badge variant="secondary">{TOPIC_STATE[t.state] ?? "Learned"}</Badge>
              {t.state === "pinned"
                ? <Button variant="ghost" size="icon-sm" aria-label={`Unpin ${t.name}`} disabled={!!busy} onClick={() => void topic(t.name, "learned")}><PinOff /></Button>
                : <Button variant="ghost" size="icon-sm" aria-label={`Pin ${t.name}`} disabled={!!busy} onClick={() => void topic(t.name, "pinned")}><Pin /></Button>}
              {t.state === "dropped"
                ? <Button variant="ghost" size="icon-sm" aria-label={`Bring back ${t.name}`} disabled={!!busy} onClick={() => void topic(t.name, "learned")}><Undo2 /></Button>
                : <Button variant="ghost" size="icon-sm" aria-label={`Drop ${t.name}`} disabled={!!busy} onClick={() => void topic(t.name, "dropped")}><X /></Button>}
            </div>
          ))}
          <div className="flex gap-2">
            <Input value={newTopic} onChange={(e) => setNewTopic(e.target.value)} maxLength={80} aria-label="A topic to add" placeholder="A topic to add" />
            <Button size="sm" disabled={!!busy || !newTopic.trim()} onClick={async () => { if (await topic(newTopic.trim(), "added")) setNewTopic(""); }}>Add</Button>
          </div>
        </div>
      </Section>

      <Section layout="split" eyebrow="Cadence" title="Cadence" description="How much is planned for them.">
        <div className="space-y-3">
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

      {LOOK.some(([k]) => typeof look[k] === "string") && (
        <Section layout="split" eyebrow="Images" title="Graphic style" description={`Learned from the images in ${first}'s posts.`}>
          <dl className="space-y-2">
            {LOOK.filter(([k]) => typeof look[k] === "string").map(([k, label]) => <div key={k}><dt className="t-label">{label}</dt><dd className="t-body">{String(look[k])}</dd></div>)}
          </dl>
        </Section>
      )}
    </div>
  );
}
