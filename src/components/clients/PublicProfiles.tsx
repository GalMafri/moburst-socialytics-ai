/**
 * The client's own public profiles (spec: docs/superpowers/specs/2026-11-03-
 * strategy-v2-design.md, section 3): what its strategy reads where Sprout has
 * no account. Filled from data (competitor tracking's record of the company,
 * the links on its homepage), so nobody has to; a person may add or change one, and a
 * profile a person removes stays removed. Saves are sent again quietly.
 */

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ExternalLink, Loader2, Plus, X } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Loading } from "@/components/ui/loading";
import { LoadRetry } from "@/components/ui/load-error";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { PlatformIcon } from "@/lib/platform-config";
import { isRawProfileId, platformName } from "@/lib/display";
import { sendQuietly, writeResendable } from "@/lib/quietSend";
import { canonicalProfileUrl, classifyUrl } from "../../../supabase/functions/_shared/competitive/extractSocialHandles";
import { PROFILE_ADDRESS, readerHandle } from "../../../supabase/functions/_shared/competitive/profileAddress";

const PLATFORMS = ["instagram", "tiktok", "facebook", "linkedin", "youtube", "x"];
const SOURCE: Record<string, string> = { rivaliq: "From competitor tracking", website: "From the website", search: "Found by a web search", person: "Added by the team" };

interface Row { platform: string; handle: string; url: string | null; source: string }

/** Something typed that starts like a web address: a scheme, or a host followed by a path. */
const LINK = /^(?:https?:)?\/\/|^(?:[a-z0-9-]+\.)+[a-z]{2,}\//i;
const withArticle = (name: string) => `${/^[AEIOUX]/.test(name) ? "an" : "a"} ${name}`;

/**
 * What the Handle box holds, as the profile to save. QA 2 Dec 2026, F1-03: a
 * pasted profile link was saved as the handle, which the reads can make no
 * address of, and a team entry outranks the Sprout and website ones, so the
 * client's own profile stopped being read. A link is read as the profile it
 * names, on its own network (the website reader's parser); a link that is no
 * profile, or a handle the reads cannot address, is not saved.
 */
function profileEntry(platform: string, typed: string): { platform: string; handle: string; url: string } | { problem: string } {
  const v = typed.trim();
  let entry: { platform: string; handle: string; url: string };
  if (LINK.test(v)) {
    const found = classifyUrl(/^https?:\/\//i.test(v) ? v : `https://${v.replace(/^\/\//, "")}`);
    if (!found || !PLATFORMS.includes(found.platform)) return { problem: "That link is not a profile on Instagram, TikTok, Facebook, LinkedIn, YouTube or X." };
    entry = { platform: found.platform, handle: found.handle, url: canonicalProfileUrl(found.platform, found.handle, found.youtubeKind) };
  } else {
    entry = { platform, handle: v.replace(/^@/, ""), url: "" };
  }
  // Only the networks the reads cover can be checked; the others are kept as they are.
  const read = Object.prototype.hasOwnProperty.call(PROFILE_ADDRESS, entry.platform);
  if (read && !readerHandle(entry.platform, entry.handle, entry.url || null)) {
    return { problem: `${entry.url ? "That link" : `@${entry.handle}`} is not ${withArticle(platformName(entry.platform))} ${entry.url ? "profile" : "handle"}.` };
  }
  return entry;
}

export function PublicProfiles({ clientId }: { clientId: string }) {
  const [platform, setPlatform] = useState("instagram");
  const [handle, setHandle] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [notSaved, setNotSaved] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const rows = useQuery({
    queryKey: ["client-public-profiles", clientId],
    queryFn: async () => {
      const { data, error } = await supabase.from("client_public_profiles").select("platform, handle, url, source").eq("client_id", clientId);
      if (error) throw error;
      return (data ?? []) as Row[];
    },
  });
  const shown = (rows.data ?? []).filter((r) => r.source !== "removed").sort((a, b) => PLATFORMS.indexOf(a.platform) - PLATFORMS.indexOf(b.platform));

  const run = async (what: string, send: () => PromiseLike<{ error: unknown }>) => {
    setBusy(what);
    setNotSaved(false);
    const { error } = await sendQuietly(send as never, { again: writeResendable });
    setBusy(null);
    if (error) {
      console.warn("[public profiles] not saved yet", error);
      setNotSaved(true);
      return false;
    }
    await rows.refetch();
    return true;
  };
  const add = async () => {
    if (!handle.trim().replace(/^@/, "")) return;
    const entry = profileEntry(platform, handle);
    if ("problem" in entry) { setProblem(entry.problem); return; }
    setProblem(null);
    const saved = await run("add", () => supabase.rpc("client_public_profile_set", { p_client: clientId, p_platform: entry.platform, p_handle: entry.handle, p_url: entry.url }));
    if (saved) {
      setHandle("");
      setPlatform(entry.platform);
    }
  };

  if (rows.isLoading) return <Loading label="Loading the public profiles" />;
  if (rows.isError) return <LoadRetry context="public profiles" error={rows.error} onRetry={() => rows.refetch()} />;
  return (
    <div className="space-y-4">
      {shown.length > 0 ? (
        <ul className="glass-inner p-inner space-y-2">
          {shown.map((r) => (
            <li key={r.platform} className="flex flex-wrap items-center gap-2 min-w-0">
              <PlatformIcon platform={r.platform} className="h-4 w-4 shrink-0" />
              <span className="t-body">{platformName(r.platform)}</span>
              {/* A provider's id is no name: the platform alone names the profile. */}
              {!isRawProfileId(r.handle) && <span className="t-label min-w-0 break-all">@{r.handle}</span>}
              <Badge variant="outline">{SOURCE[r.source] ?? ""}</Badge>
              <span className="ml-auto flex items-center gap-1">
                {r.url && <a href={r.url} target="_blank" rel="noopener noreferrer" className="t-link inline-flex items-center gap-1">Open <ExternalLink className="h-3 w-3" aria-hidden /></a>}
                <Button size="icon" variant="ghost" className="h-8 w-8" aria-label={`Remove the ${platformName(r.platform)} profile`} disabled={!!busy}
                  onClick={() => void run(r.platform, () => supabase.rpc("client_public_profile_remove", { p_client: clientId, p_platform: r.platform }))}>
                  {busy === r.platform ? <Loader2 className="h-4 w-4 animate-spin" /> : <X className="h-4 w-4" />}
                </Button>
              </span>
            </li>
          ))}
        </ul>
      ) : null}
      <div className="flex flex-wrap items-end gap-2">
        <div className="space-y-1.5">
          <Label htmlFor="public-profile-platform">Platform</Label>
          <Select value={platform} onValueChange={setPlatform}>
            <SelectTrigger id="public-profile-platform" className="w-[160px]"><SelectValue /></SelectTrigger>
            <SelectContent>{PLATFORMS.map((p) => <SelectItem key={p} value={p}>{platformName(p)}</SelectItem>)}</SelectContent>
          </Select>
        </div>
        <div className="space-y-1.5 min-w-[200px] flex-1">
          <Label htmlFor="public-profile-handle">Handle</Label>
          <Input id="public-profile-handle" value={handle} onChange={(e) => { setHandle(e.target.value); setProblem(null); }} placeholder="@handle or profile link" onKeyDown={(e) => { if (e.key === "Enter") void add(); }} />
        </div>
        <Button variant="outline" onClick={() => void add()} disabled={!!busy || !handle.trim()} why={!handle.trim() ? "Type the @handle or profile link first." : null}>
          {busy === "add" ? <Loader2 className="animate-spin" /> : <Plus />} Add
        </Button>
      </div>
      {problem && <p role="status" className="t-label">{problem}</p>}
      {notSaved && <p role="status" className="t-label">Not saved yet. What you entered is kept here.</p>}
    </div>
  );
}
