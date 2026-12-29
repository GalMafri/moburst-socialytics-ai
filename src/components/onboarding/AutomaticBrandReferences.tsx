import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { supabase } from '@/integrations/supabase/client';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeading } from '@/components/ui/card';
import { Check, Loader2, Sparkles, Users } from 'lucide-react';
import { Hint, InfoTip, StatusPill } from '@/components/ui/hint';
import { PlatformIcon } from '@/lib/platform-config';
import { platformLabel } from '@/lib/platform';
import { formatDate, platformName } from '@/lib/display';
import { sendQuietly, writeResendable } from '@/lib/quietSend';
import { NOT_YET, NotYet, useNotYet } from '@/components/ui/not-yet';
import { checkBadges, checkedLine, checking, chosenLine, copyTiles, lookLine, OCCASION_WORDS, ownerLine, platformTiles, usedLine, type PlatformLine, type PlatformTile, type RefsStep } from '@/lib/designReferences';

/**
 * The references a client's designs build on, and the look learned from
 * them. The client lifecycle checks the client's posts every week and at
 * once when the accounts change or someone keeps or leaves out a post; this
 * card shows what is stored and saves those choices (design:
 * docs/superpowers/specs/2026-11-02-design-refs-refresh-design.md). Opening
 * the page never starts anything (decided 19 Oct 2026). Staff can run the
 * check now with Check posts now (16 Dec 2026, design:
 * docs/superpowers/specs/2026-12-16-design-refs-check-now-design.md); the
 * page is staff-only and the server refuses anyone else.
 *
 * Whose library it is (docs/superpowers/plans/2026-11-17-reference-library.md):
 * once the team has chosen 3 or more references the designs use only those,
 * and recent everyday posts are offered with Add; until then the client's
 * everyday posts are picked on their own, and posts made for an occasion are
 * listed apart with Use anyway. All of it is read from the design_refs
 * result, so a result from before the rule shows the card as it was.
 */

type Choice = 'kept' | 'left_out';
interface Shown { path: string; platform: string | null; posted_at: string | null; source_url: string | null; upload: boolean; occasion?: string | null }

const POLL_MS = 15_000;
/** What a check costs, said before it is pressed (cost_events, brand.references, 30 days to 16 Dec 2026: $0.06 on average, $0.23 at most). */
const CHECK_COST = 'Uses AI when there are new posts: about $0.06 a check, $0.25 at most, charged to this client.';
/** How long the card keeps reading after a saved choice for the check it started. */
const CHOICE_WAIT_MS = 10 * 60_000;

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const entryOf = (r: any, uploads: string[]): Shown => ({
  path: String(r.path),
  platform: r.upload || uploads.includes(String(r.path)) ? null : platformLabel(r.platform ?? r.network) || null,
  posted_at: r.posted_at ?? null,
  source_url: r.source_url ?? null,
  upload: r.upload === true || uploads.includes(String(r.path)),
  occasion: typeof r.occasion === 'string' ? r.occasion : null,
});
const dateLine = (e: Shown) => (e.upload ? 'Uploaded' : `${e.platform ?? 'Social'}${e.posted_at ? ` · ${formatDate(e.posted_at, { year: false })}` : ''}`);
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const listOf = (value: unknown, uploads: string[]): Shown[] => (Array.isArray(value) ? value : []).filter((r: any) => r && typeof r.path === 'string' && r.path).map((r: unknown) => entryOf(r, uploads));
const labelOf = (e: Shown) => (e.upload ? 'Uploaded by the team' : `${e.platform ?? 'Social'} post${e.posted_at ? `, ${formatDate(e.posted_at, { year: false })}` : ''}`);

export function AutomaticBrandReferences({ clientId, savedVersion, onReady }: {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  clientId?: string; savedVersion: number; onReady: (synthesis: any, referenceCount: number) => void;
}) {
  const [library, setLibrary] = useState<Shown[]>([]);
  const [choices, setChoices] = useState<Record<string, Choice>>({});
  const [leftOutKnown, setLeftOutKnown] = useState<Shown[]>([]);
  const [uploaded, setUploaded] = useState<string[]>([]);
  const [suggestions, setSuggestions] = useState<Shown[]>([]);
  const [occasions, setOccasions] = useState<Shown[]>([]);
  /** Posts left out on this visit: where each stood and what it was, so it stays in its place and Undo puts it back. */
  const [leftHere, setLeftHere] = useState<Record<string, { entry: Shown; at: number; had: Choice | 'none' }>>({});
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const [synthesis, setSynthesis] = useState<any>(null);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const [voice, setVoice] = useState<any>(null);
  const [step, setStep] = useState<RefsStep | null>(null);
  const [previews, setPreviews] = useState<Record<string, string>>({});
  const [notSaved, setNotSaved] = useState(false);
  const notStarted = useNotYet();
  const callback = useRef(onReady);
  callback.current = onReady;
  const lastDone = useRef<string | null>(null);

  const load = useCallback(async () => {
    if (!clientId) return;
    const [{ data: client, error: clientError }, { data: row, error: rowError }, { data: chosen, error: chosenError }] = await Promise.all([
      supabase.from('clients').select('harvested_design_references, design_style_synthesis, social_voice, design_references').eq('id', clientId).maybeSingle(),
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      (supabase.from as any)('client_lifecycle_steps').select('status, done_at, attempted_at, result').eq('client_id', clientId).eq('step', 'design_refs').maybeSingle(),
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      (supabase.from as any)('design_reference_choices').select('path, choice').eq('client_id', clientId),
    ]);
    // QA 22 Nov 2026: a read that did not answer leaves the card as it was (the next poll or visit reads
    // again); reading only `data` blanked the library and the choices on one failed poll.
    if (clientError || rowError || chosenError) return;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const c = (client ?? {}) as any;
    const uploads: string[] = Array.isArray(c.design_references) ? c.design_references.filter((p: unknown) => typeof p === 'string') : [];
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const entries: Shown[] = (Array.isArray(c.harvested_design_references) ? c.harvested_design_references : []).filter((r: any) => r?.path).map((r: unknown) => entryOf(r, uploads));
    const saved: Record<string, Choice> = Object.fromEntries(((chosen ?? []) as Array<{ path: string; choice: Choice }>).map((r) => [r.path, r.choice]));
    // Posts left out before: what the reviews know of them (an upload is known by its path).
    const unknown = Object.entries(saved).filter(([p, ch]) => ch === 'left_out' && !entries.some((e) => e.path === p)).map(([p]) => p);
    let leftOut: Shown[] = unknown.filter((p) => uploads.includes(p)).map((p) => entryOf({ path: p }, uploads));
    const asked = unknown.filter((p) => !uploads.includes(p));
    if (asked.length) {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const { data: reviews } = await (supabase.from as any)('design_reference_reviews').select('path, network, posted_at, source_url').eq('client_id', clientId).in('path', asked);
      const found = ((reviews ?? []) as Array<{ path: string }>).map((r) => entryOf(r, uploads));
      // A post the reviews no longer describe is still listed, so it can be used again.
      leftOut = [...leftOut, ...found, ...asked.filter((p) => !found.some((e) => e.path === p)).map((p) => entryOf({ path: p }, uploads))];
    }
    // What the last check offers and what it left out for an occasion; absent on a result from before the rule.
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const result = ((row as RefsStep | null)?.result ?? {}) as any;
    const offered = listOf(result.suggestions, uploads);
    const forOccasions = listOf(result.occasions, uploads);
    setLibrary(entries);
    setChoices(saved);
    setLeftOutKnown(leftOut);
    setUploaded(uploads);
    setSuggestions(offered);
    setOccasions(forOccasions);
    setSynthesis(c.design_style_synthesis ?? null);
    setVoice(c.social_voice ?? null);
    setStep((row as RefsStep | null) ?? null);
    const doneAt = (row as RefsStep | null)?.done_at ?? null;
    if (doneAt && doneAt !== lastDone.current) {
      lastDone.current = doneAt;
      callback.current(c.design_style_synthesis ?? null, entries.length);
    }
    const paths = [...new Set([...entries, ...leftOut, ...offered, ...forOccasions].map((r) => r.path))];
    if (paths.length) {
      const { data: signed } = await supabase.storage.from('design-references').createSignedUrls(paths, 3600);
      setPreviews(Object.fromEntries((signed || []).filter((r) => r.signedUrl).map((r) => [r.path!, r.signedUrl])));
    } else {
      setPreviews({});
    }
  }, [clientId]);

  useEffect(() => { lastDone.current = null; void load(); }, [load, savedVersion]);

  /** Where the client's check stands, read on its own right after a saved choice; the polls then read the whole card. */
  const readStep = useCallback(async () => {
    if (!clientId) return;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { data: row, error } = await (supabase.from as any)('client_lifecycle_steps').select('status, done_at, attempted_at, result').eq('client_id', clientId).eq('step', 'design_refs').maybeSingle();
    if (!error && row) setStep(row as RefsStep);
  }, [clientId]);

  const busy = checking(step);
  // QA 22 Nov 2026: a saved choice starts the client's check on the server, so
  // the card reads itself again and keeps reading until that check has run
  // (the step's attempted_at moves on and it is no longer running), for at
  // most CHOICE_WAIT_MS. Before, the card never read again after a choice and
  // the check and the look it learned showed only after a reload.
  const [waitFrom, setWaitFrom] = useState<{ attempted: string | null } | null>(null);
  const awaitingCheck = waitFrom !== null && (busy || (step?.attempted_at ?? null) === waitFrom.attempted);
  useEffect(() => {
    if (waitFrom && !awaitingCheck) setWaitFrom(null);
  }, [waitFrom, awaitingCheck]);
  useEffect(() => {
    if (!waitFrom) return;
    const t = window.setTimeout(() => setWaitFrom(null), CHOICE_WAIT_MS);
    return () => window.clearTimeout(t);
  }, [waitFrom]);
  const polling = busy || awaitingCheck;
  useEffect(() => {
    if (!polling) return;
    const t = window.setInterval(() => void load(), POLL_MS);
    return () => window.clearInterval(t);
  }, [polling, load]);

  // A choice is saved at once and sent again quietly on a dropped connection.
  // One that does not get through puts the post back as it was and says so;
  // the server runs the client's check once it is saved.
  const choose = async (path: string, choice: Choice | 'none') => {
    if (!clientId) return;
    const had = choices[path];
    const asked = choice === 'none' ? undefined : choice;
    setChoices((cur) => {
      const next = { ...cur };
      if (asked) next[path] = asked; else delete next[path];
      return next;
    });
    setNotSaved(false);
    const attempted = step?.attempted_at ?? null;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { error } = await sendQuietly(() => (supabase.rpc as any)('design_reference_choose', { p_client: clientId, p_path: path, p_choice: choice }), { again: writeResendable });
    if (error) {
      // QA 22 Nov 2026: only this post goes back, and only if nothing changed it
      // since; putting back the whole map undid other choices saved meanwhile.
      setChoices((cur) => {
        if (cur[path] !== asked) return cur;
        const next = { ...cur };
        if (had) next[path] = had; else delete next[path];
        return next;
      });
      setNotSaved(true);
      return;
    }
    setWaitFrom((w) => w ?? { attempted });
    void readStep();
  };

  // Check posts now: the weekly check, run at once. The press stays busy until the server answers; the
  // card then follows the check as it does after a choice. A refusal (a check already running, a dropped
  // connection) says only that it is not started yet.
  const checkNow = async () => {
    if (!clientId) return;
    notStarted.clear();
    const attempted = step?.attempted_at ?? null;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { error } = await sendQuietly(() => (supabase.rpc as any)('design_refs_refresh', { p_client: clientId }), { again: writeResendable });
    if (error) { notStarted.say(NOT_YET.start); return; }
    setWaitFrom((w) => w ?? { attempted });
    void readStep();
  };

  // The library, and at once any offered or occasion post someone just chose to use. A post just left out
  // stays in its place, also once the check has dropped it from the library.
  const shown = useMemo(() => {
    const seen = new Set(library.map((e) => e.path));
    const added = [...suggestions, ...occasions].filter((e) => choices[e.path] === 'kept' && !seen.has(e.path) && seen.add(e.path));
    const list = [...library, ...added];
    for (const { entry, at } of Object.values(leftHere).sort((a, b) => a.at - b.at)) {
      if (choices[entry.path] === 'left_out' && !seen.has(entry.path)) { seen.add(entry.path); list.splice(Math.min(at, list.length), 0, entry); }
    }
    return list;
  }, [library, suggestions, occasions, choices, leftHere]);
  const leaveOut = (e: Shown) => {
    setLeftHere((cur) => ({ ...cur, [e.path]: { entry: e, at: shown.findIndex((x) => x.path === e.path), had: choices[e.path] === 'kept' ? 'kept' : 'none' } }));
    void choose(e.path, 'left_out');
  };
  const inLibrary = useMemo(() => new Set(library.map((e) => e.path)), [library]);
  const offered = suggestions.filter((e) => !choices[e.path] && !inLibrary.has(e.path));
  const leftOut = useMemo(() => {
    const all = [...library, ...leftOutKnown, ...suggestions, ...occasions];
    // The ones in the grid say it there.
    const seen = new Set(shown.map((e) => e.path));
    return all.filter((e) => choices[e.path] === 'left_out' && !seen.has(e.path) && seen.add(e.path));
  }, [library, leftOutKnown, suggestions, occasions, choices, shown]);

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const platforms = (step?.result as any)?.platforms as Record<string, PlatformLine> | undefined;
  const status = checkedLine(step, synthesis, library.length);
  const designTiles = platformTiles(platforms);
  const voiceTiles = copyTiles(voice);
  const badges = checkBadges(step, synthesis, library.length);
  const look = lookLine(synthesis);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const owner = (step?.result as any)?.owner as unknown;
  const forOccasion = owner === 'person' ? [] : occasions.filter((e) => !choices[e.path] && !inLibrary.has(e.path));
  // What the team has chosen so far: its uploads not left out, and the posts it kept. It moves with a click.
  const chosen = uploaded.filter((p) => choices[p] !== 'left_out').length + Object.entries(choices).filter(([p, c]) => c === 'kept' && !uploaded.includes(p)).length;
  // A library the team chose is not picked per platform, so those lines are not shown for it.
  const showDesignLines = designTiles.length > 0 && owner !== 'person';
  const whose = ownerLine(step);
  const progress = chosenLine(owner, chosen);

  // QA 2 Dec 2026, F1-04: a client with nothing to show yet (a new client has no id, so nothing is read)
  // gets no card: an empty box with only its title helps nobody.
  const hasContent = badges.length > 0 || !!whose || !!progress || !!look || showDesignLines || voiceTiles.length > 0 || notSaved
    || shown.length > 0 || offered.length > 0 || forOccasion.length > 0 || leftOut.length > 0;
  if (!hasContent) return null;

  const thumb = (e: Shown) => previews[e.path]
    ? <img src={previews[e.path]} alt="" className="aspect-square w-full rounded-[12px] object-contain bg-[rgba(255,255,255,0.04)]" />
    : <div className="aspect-square w-full rounded-[12px] bg-[rgba(255,255,255,0.04)]" />;

  return <Card>
    <CardHeading
      title={<>Brand references <InfoTip label="About brand references" text="Everyday posts from the client's accounts, picked every week. Posts made for an occasion are left out. With 3 or more team picks, designs use only those." /></>}
      actions={<div className="flex items-center gap-2">
        <Button type="button" size="sm" variant="outline" onClick={checkNow} disabled={polling} why={polling ? 'A check is running now.' : null}>Check posts now</Button>
        <InfoTip label="About checking posts now" text={CHECK_COST} />
      </div>}
    />
    <CardContent className="space-y-4">
      {/* Where the check stands, as badges. */}
      {(badges.length > 0 || whose || progress || look) && <div className="flex flex-wrap items-center gap-2" data-testid="reference-badges">
        {badges.map((b) => {
          const pill = <StatusPill tone={b.tone} icon={b.busy ? <Loader2 className="animate-spin" aria-hidden /> : undefined}>{b.text}</StatusPill>;
          // A wait says why in its tooltip.
          return b.tone === 'warning' && status
            ? <Hint key={b.text} text={status}><span tabIndex={0} data-testid="refs-wait" className="rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary">{pill}</span></Hint>
            : <span key={b.text} role={b.busy ? 'status' : undefined}>{pill}</span>;
        })}
        {whose && <Hint text={whose}><span tabIndex={0} data-testid="refs-owner" className="rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary">
          <StatusPill icon={<Users aria-hidden />}>{owner === 'person' ? 'Team picks only' : 'Everyday posts'}</StatusPill>
        </span></Hint>}
        {progress && <Hint text={progress}><span tabIndex={0} data-testid="refs-progress" className="rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary">
          <StatusPill tone="accent">{chosen} of 3 picked</StatusPill>
        </span></Hint>}
        {look && <Hint text={look}><span tabIndex={0} data-testid="refs-look" className="rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary">
          <StatusPill tone="accent" icon={<Sparkles aria-hidden />}>New look</StatusPill>
        </span></Hint>}
      </div>}
      {(showDesignLines || voiceTiles.length > 0) && <div className="flex flex-wrap gap-x-6 gap-y-3">
        {showDesignLines && <TileRow label="Designs" tiles={designTiles} />}
        {voiceTiles.length > 0 && <TileRow label="Copy" tiles={voiceTiles} />}
      </div>}
      {notStarted.line && <NotYet>{notStarted.line}</NotYet>}
      {notSaved && <p role="status" className="t-secondary">That choice is not saved yet.</p>}
      {shown.length > 0 && <div className="space-y-3">
        <p className="t-secondary">{usedLine(owner, chosen, polling)}</p>
        <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-6 gap-3">{shown.map((e) => {
          const out = choices[e.path] === 'left_out';
          const kept = choices[e.path] === 'kept';
          const picture = <div className={out ? 'opacity-40' : undefined}>{thumb(e)}</div>;
          return <div key={e.path} role="group" aria-label={labelOf(e)} className="space-y-1.5">
            {e.source_url ? <a href={e.source_url} target="_blank" rel="noreferrer" className="block">{picture}</a> : picture}
            <p className="t-label">{dateLine(e)}</p>
            <StatusPill tone={!out && (kept || e.upload) ? 'success' : 'neutral'}>{out ? 'Left out' : kept || e.upload ? 'Kept' : 'Picked for you'}</StatusPill>
            <div className="flex flex-wrap gap-1">
              {out
                ? <Button type="button" size="sm" variant="outline" onClick={() => void choose(e.path, leftHere[e.path]?.had ?? 'none')}>Undo</Button>
                : <>
                  {!e.upload && <Button type="button" size="sm" variant={kept ? 'default' : 'outline'} aria-pressed={kept} onClick={() => void choose(e.path, kept ? 'none' : 'kept')}>
                    {kept && <Check />}Keep
                  </Button>}
                  <Button type="button" size="sm" variant="ghost" onClick={() => leaveOut(e)}>Leave out</Button>
                </>}
            </div>
          </div>;
        })}</div>
      </div>}
      {offered.length > 0 && <div className="space-y-3">
        <p className="t-label">Recent everyday posts (not used in designs)</p>
        <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-6 gap-3">{offered.map((e) => <div key={e.path} role="group" aria-label={labelOf(e)} className="space-y-1">
          {e.source_url ? <a href={e.source_url} target="_blank" rel="noreferrer">{thumb(e)}</a> : thumb(e)}
          <p className="t-label">{dateLine(e)}</p>
          <Button type="button" size="sm" variant="outline" onClick={() => void choose(e.path, 'kept')}>Add</Button>
        </div>)}</div>
      </div>}
      {forOccasion.length > 0 && <details className="glass-inner p-3">
        <summary className="cursor-pointer t-secondary">Left out: made for an occasion ({forOccasion.length})</summary>
        <div className="mt-3 grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-6 gap-3">{forOccasion.map((e) => <div key={e.path} role="group" aria-label={labelOf(e)} className="space-y-1">
          {e.source_url ? <a href={e.source_url} target="_blank" rel="noreferrer">{thumb(e)}</a> : thumb(e)}
          <p className="t-label">{dateLine(e)}</p>
          {e.occasion && OCCASION_WORDS[e.occasion] && <p className="t-label">{OCCASION_WORDS[e.occasion]}</p>}
          <Button type="button" size="sm" variant="outline" onClick={() => void choose(e.path, 'kept')}>Use anyway</Button>
        </div>)}</div>
      </details>}
      {leftOut.length > 0 && <details className="glass-inner p-3">
        <summary className="cursor-pointer t-secondary">Left out ({leftOut.length})</summary>
        <div className="mt-3 grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-6 gap-3">{leftOut.map((e) => <div key={e.path} role="group" aria-label={labelOf(e)} className="space-y-1">
          {thumb(e)}
          <p className="t-label">{e.upload ? 'Uploaded' : `${e.platform ?? 'Social'}${e.posted_at ? ` · ${formatDate(e.posted_at, { year: false })}` : ''}`}</p>
          <Button type="button" size="sm" variant="outline" onClick={() => void choose(e.path, 'none')}>Use again</Button>
        </div>)}</div>
      </details>}
    </CardContent>
  </Card>;
}

/** A row of per-platform tiles: the platform's icon and how many posts it has toward its own rules, green once it has them. */
function TileRow({ label, tiles }: { label: string; tiles: PlatformTile[] }) {
  return <div className="space-y-1.5">
    <p className="t-label">{label}</p>
    <ul data-tile-row={label} className="flex flex-wrap gap-2">
      {tiles.map((t) => <li key={t.platform}>
        <Hint text={t.line}>
          <span tabIndex={0} data-platform-tile={t.platform} data-ready={t.ready ? 'true' : 'false'} className={`inline-flex items-center gap-2 rounded-[12px] border px-2.5 py-1.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary ${t.ready ? 'border-success/25 bg-success/10 text-success' : 'border-white/[0.08] bg-[rgba(255,255,255,0.03)] text-muted-foreground'}`}>
            <PlatformIcon platform={t.platform} className="h-4 w-4" />
            <span className="t-badge">{`${platformName(t.platform)} ${t.count}/${t.target}`}</span>
          </span>
        </Hint>
      </li>)}
    </ul>
  </div>;
}
