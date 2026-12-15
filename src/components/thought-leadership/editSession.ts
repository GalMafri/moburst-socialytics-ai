/**
 * One piece being edited (QA 15 Dec 2026, TL1 and TL2).
 *
 * A Save names the version the editor opened on, and the server refuses it once
 * the piece has moved on, so that nobody writes over someone else's newer words
 * (QA 8 Dec 2026, A8-02). An image upload or an image job also moves the piece on,
 * with the same words. When the words the piece now holds are the words the editor
 * opened on, the editor follows the piece to its new version and the typed text
 * stays. When the words differ, someone else wrote them: the base stays, and the
 * editor says so.
 *
 * The page is told whether typed words are not saved yet, so it can ask before it
 * closes the workspace.
 */

import { useEffect, useRef, useState } from "react";
import { sectionsOf, type TlPiece } from "@/lib/thoughtLeadership";

/** The words of a post, as one string to compare. */
export const postText = (p: TlPiece) => JSON.stringify([p.hook ?? "", p.body ?? ""]);

/** The words of an article, as one string to compare. */
export const articleText = (p: TlPiece) => JSON.stringify([p.title ?? "", p.hook ?? "", sectionsOf(p).map((s) => [s.heading, s.body])]);

export function useEditSession(piece: TlPiece, textOf: (p: TlPiece) => string, current: string, onUnsaved?: (unsaved: boolean) => void) {
  const [editing, setEditing] = useState(false);
  const [base, setBase] = useState<string | null>(null);
  const [opened, setOpened] = useState("");

  const version = piece.current_version_id ?? null;
  const pieceText = textOf(piece);
  const moved = editing && version !== base;
  // The piece moved on with the words the editor opened on: follow it. Worked out in the render, so a Save pressed in the
  // same render the piece changed already names the new version; the effect keeps the state in step.
  const follows = moved && pieceText === opened;
  useEffect(() => {
    if (follows) setBase(version);
  }, [follows, version]);

  const unsaved = editing && current !== opened;
  const tell = useRef(onUnsaved);
  tell.current = onUnsaved;
  useEffect(() => { tell.current?.(unsaved); }, [unsaved]);
  useEffect(() => () => tell.current?.(false), []);

  return {
    editing,
    base: follows ? version : base,
    /** Someone else's words are now the piece's: Save will be refused. */
    changedByOthers: moved && pieceText !== opened,
    begin: () => { setOpened(textOf(piece)); setBase(version); setEditing(true); },
    end: () => setEditing(false),
  };
}
