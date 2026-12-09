import { useEffect, useState } from "react";
import { Section } from "@/components/ui/section";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { Input } from "@/components/ui/input";
import { Loading } from "@/components/ui/loading";
import { LoadRetry } from "@/components/ui/load-error";
import { NOT_YET, NotYet, useNotYet } from "@/components/ui/not-yet";
import { useAuth } from "@/hooks/useAuth";
import { useSatelliteSpend, useSetSatelliteSpend, type SatelliteCaps } from "@/hooks/useSatelliteSpend";

type Field = { key: keyof SatelliteCaps; label: string; name: string; max: number };
const FIELDS: Field[] = [
  { key: "sites", label: "Sites", name: "Sites", max: 500 },
  { key: "posts_per_week", label: "Posts per platform per week", name: "Posts per platform per week", max: 14 },
  { key: "platforms", label: "Platforms per site", name: "Platforms per site", max: 6 },
];

const whole = (text: string, max: number) => /^\d+$/.test(text.trim()) && Number(text) >= 1 && Number(text) <= max;

/**
 * Admins turn Satellite spending on or off and set its caps. The switch only
 * changes the form: nothing is spent or saved until Save is pressed.
 */
export function SatelliteSpendCard() {
  const { isAdmin } = useAuth();
  const { data, isLoading, isError, refetch } = useSatelliteSpend(isAdmin);
  const set = useSetSatelliteSpend();
  const notYet = useNotYet();
  const [on, setOn] = useState(false);
  const [text, setText] = useState<Record<keyof SatelliteCaps, string>>({ sites: "", posts_per_week: "", platforms: "" });

  useEffect(() => {
    if (!data) return;
    setOn(data.on);
    setText({ sites: String(data.caps.sites), posts_per_week: String(data.caps.posts_per_week), platforms: String(data.caps.platforms) });
  }, [data]);

  if (!isAdmin) return null;

  const bad = FIELDS.find((f) => !whole(text[f.key], f.max));
  const changed = !!data && (on !== data.on || FIELDS.some((f) => text[f.key].trim() !== String(data.caps[f.key])));
  const why = bad ? `${bad.name} must be a whole number from 1 to ${bad.max}.` : !changed ? "Nothing changed yet." : null;

  const save = async () => {
    notYet.clear();
    try {
      await set.mutateAsync({
        on,
        caps: { sites: Number(text.sites), posts_per_week: Number(text.posts_per_week), platforms: Number(text.platforms) },
      });
    } catch {
      notYet.say(NOT_YET.feedback);
    }
  };

  return (
    <Section
      layout="split"
      eyebrow="Spending"
      title="Satellite publishing"
      description="Satellite posts cost money to write and design. Spending stays off until an admin turns it on, and the caps limit how much it can do."
      meta={data ? <span>{data.linked_sites === 1 ? "1 site linked" : `${data.linked_sites} sites linked`}</span> : undefined}
    >
      {isLoading ? <Loading /> : isError || !data ? <LoadRetry onRetry={() => void refetch()} /> : (
        <>
          <div className="flex items-center gap-4 glass-inner p-inner">
            <Switch id="satellite-spend-on" checked={on} onCheckedChange={setOn} />
            <label htmlFor="satellite-spend-on" className="t-body">{on ? "Satellite spending is on" : "Satellite spending is off"}</label>
          </div>
          <div className="grid gap-4 sm:grid-cols-3">
            {FIELDS.map((f) => (
              <div key={f.key} className="space-y-1.5">
                <label htmlFor={`satellite-cap-${f.key}`} className="t-label">{f.label}</label>
                <Input
                  id={`satellite-cap-${f.key}`}
                  inputMode="numeric"
                  value={text[f.key]}
                  onChange={(e) => setText((t) => ({ ...t, [f.key]: e.target.value }))}
                />
              </div>
            ))}
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <Button onClick={save} why={why} disabled={!!why}>Save</Button>
            {bad && <p className="t-secondary">{why}</p>}
            {notYet.line && <NotYet>{notYet.line}</NotYet>}
          </div>
        </>
      )}
    </Section>
  );
}
