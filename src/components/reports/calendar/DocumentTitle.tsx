/**
 * The title of a LinkedIn PDF, to paste into Sprout's "Document Title"
 * (Lital, 23 Dec 2026). LinkedIn asks for one on every document and Sprout's
 * API has no field for it, so it cannot arrive filled in.
 */

import { Check, Copy } from "lucide-react";
import { Button } from "@/components/ui/button";
import { NotYet } from "@/components/ui/not-yet";
import { useCopy } from "@/hooks/useCopy";
import { schedulingTool } from "@/lib/display";

export function CopyDocumentTitle({ title }: { title: string }) {
  const { copied, line, copy } = useCopy();
  return (
    <>
      <Button data-track="post.schedule.copy-document-title" size="sm" variant="outline" className="shrink-0" onClick={() => copy(() => navigator.clipboard.writeText(title))} disabled={!title} why={!title ? "Give the document a title first." : null}>
        {copied ? <Check /> : <Copy />}
        {copied ? "Copied" : "Copy title"}
      </Button>
      {line && <NotYet>{line}</NotYet>}
    </>
  );
}

/** The title a sent PDF went with, on the post's Schedule tab. */
export function SentDocumentTitle({ title, isClient = false }: { title: string; isClient?: boolean }) {
  return (
    <div className="glass-inner p-inner space-y-2" data-testid="document-title">
      <p className="t-label">Document title</p>
      <div className="flex flex-wrap items-center gap-3">
        <p className="t-body min-w-0 flex-1 break-words">{title}</p>
        <CopyDocumentTitle title={title} />
      </div>
      <p className="t-secondary">Paste it into the draft's document title in {schedulingTool(isClient)}. It can't be sent from here.</p>
    </div>
  );
}
