// Client setup, Brief tab, "Claude project" (two-way sync with Claude,
// docs/superpowers/specs/2026-11-03-claude-sync-design.md and 2026-12-29-
// slides-claude-context-lookback-design.md, part 2): the message that sends a
// Claude project's context to this client's notes and keeps it up to date, when
// context last arrived and who sent it, and the instruction for the client's
// project with its name and id filled in, each text with a Copy button. Pasting
// is the one step left to the team: Claude has no way for Socialytics to read or
// write a project. Staff only. A copy that the browser does not allow selects
// the text instead, so it can be copied by hand.

import { useRef } from "react";
import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useCopy } from "@/hooks/useCopy";
import { NotYet } from "@/components/ui/not-yet";
import { Check, Copy } from "lucide-react";
import { useAuth } from "@/hooks/useAuth";
import { SetupSection } from "@/components/onboarding/SetupSection";
import { Button } from "@/components/ui/button";
import { CONTEXT_MESSAGE, projectInstruction } from "@/lib/claudeProject";
import { formatDate } from "@/lib/display";

function CopyText({ id, label, hint, text }: { id: string; label: string; hint: string; text: string }) {
  const { copied, line: notCopied, copy: copyText } = useCopy();
  const box = useRef<HTMLPreElement>(null);
  const copy = async () => {
    if (await copyText(() => navigator.clipboard.writeText(text))) return;
    // Select it, so a person can copy it themselves.
    const range = document.createRange();
    if (box.current) {
      range.selectNodeContents(box.current);
      window.getSelection()?.removeAllRanges();
      window.getSelection()?.addRange(range);
    }
  };
  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-3">
        <div className="space-y-0.5">
          <p id={`${id}-label`} className="t-body font-medium">{label}</p>
          <p className="t-label">{hint}</p>
        </div>
        <Button type="button" size="sm" variant="outline" onClick={() => void copy()} aria-label={`Copy the ${label.toLowerCase()}`}>
          {copied ? <Check className="h-4 w-4" aria-hidden /> : <Copy className="h-4 w-4" aria-hidden />}
          {copied ? "Copied" : "Copy"}
        </Button>
      </div>
      {notCopied && <NotYet>{notCopied}</NotYet>}
      <pre id={id} ref={box} tabIndex={0} aria-labelledby={`${id}-label`} className="glass-inner p-inner t-body whitespace-pre-wrap break-words font-sans max-h-72 overflow-auto">{text}</pre>
    </div>
  );
}

export function ClaudeProject({ clientId, clientName }: { clientId: string; clientName: string }) {
  const { isMoburstStaff } = useAuth();
  // Kept under the notes' own key, so a note added or removed on this page refreshes it.
  const { data: last } = useQuery({
    queryKey: ["client-notes", clientId, "last-from-claude"],
    enabled: isMoburstStaff && !!clientId,
    queryFn: async () => {
      const { data, error } = await supabase.from("client_notes").select("created_at, added_by_name").eq("client_id", clientId).eq("source", "claude").order("created_at", { ascending: false }).limit(1);
      if (error) throw error;
      return data?.[0] ?? null;
    },
  });
  if (!isMoburstStaff || !clientId) return null;
  const client = { id: clientId, name: clientName.trim() || "this client" };
  return (
    <SetupSection
      eyebrow="Claude"
      title="Claude project"
      description={`Bring what ${client.name}'s Claude project knows into Socialytics. Connect Socialytics in Claude first, under Customize, then Connectors.`}
    >
      <CopyText id="claude-context-message" label="Context message" hint="The same for every client. Send it in a chat in the client's Claude project: Claude saves what the project knows to the client's notes and sets up a weekly update." text={CONTEXT_MESSAGE} />
      {last && <p className="t-secondary">Context last arrived from Claude on {formatDate(last.created_at)}{last.added_by_name ? `, sent by ${last.added_by_name}` : ""}.</p>}
      <CopyText id="claude-project-instruction" label="Project instruction" hint="For a project where you also write: paste it into the project's instructions, so Claude reads Socialytics first and saves what you approve." text={projectInstruction(client)} />
    </SetupSection>
  );
}
