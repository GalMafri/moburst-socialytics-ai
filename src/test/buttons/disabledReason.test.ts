// A button that is turned off says why (QA 6 Dec 2026, "some buttons are not
// functional"): a button that looks disabled with no word about it reads as
// broken. A Button that is turned off for a reason other than "an action is
// under way" carries `why` (a tooltip and a line for a screen reader, see
// src/components/ui/button.tsx). A busy button needs none: its label or its
// spinner already says what is happening.

import { describe, expect, it } from "vitest";
import ts from "typescript";
import { readFileSync } from "fs";
import { join } from "path";
import { appFiles, SRC } from "../guardSource";

/** A condition that only says an action is under way (a busy flag, a pending mutation, an upload in flight). */
const BUSY = /(busy|pending|saving|loading|uploading|sending|running|extracting|exporting|moving|restoring|removing|adding|creating|starting|scheduling|rewriting|identifying|detecting|isSavingEdit|isRegenerating|isRegeneratingVisual|using|undoing|updating|preparing|regenerating|dismissing|\.sending|isLoading)/i;

export interface Held { file: string; line: number; tag: string; disabled: string }

/** Buttons turned off by a condition other than a busy flag, with no `why`. */
export function heldWithoutReason(file: string, text: string): Held[] {
  const sf = ts.createSourceFile(file, text, ts.ScriptTarget.ES2020, true, ts.ScriptKind.TSX);
  const out: Held[] = [];
  const visit = (n: ts.Node) => {
    const opening = ts.isJsxElement(n) ? n.openingElement : ts.isJsxSelfClosingElement(n) ? n : null;
    if (opening) {
      const tag = opening.tagName.getText(sf);
      if (tag === "Button" || tag === "HeldButton") {
        const attrs = new Map<string, string>();
        for (const a of opening.attributes.properties) if (ts.isJsxAttribute(a)) attrs.set(a.name.getText(sf), a.initializer ? (ts.isJsxExpression(a.initializer) ? a.initializer.expression?.getText(sf) ?? "" : a.initializer.getText(sf)) : "true");
        const disabled = attrs.get("disabled");
        // A literal `disabled` is a busy label ("Making the deck"); a bare `disabled` prop is the parent's to explain.
        if (disabled && disabled !== "true" && disabled !== "disabled" && !attrs.has("why")) {
          const terms = disabled.split(/\|\||&&/).map((t) => t.trim());
          if (terms.some((t) => !BUSY.test(t))) out.push({ file, line: sf.getLineAndCharacterOfPosition(n.getStart(sf)).line + 1, tag, disabled });
        }
      }
    }
    ts.forEachChild(n, visit);
  };
  visit(sf);
  return out;
}

describe("a turned-off button says why", () => {
  it("flags a Button turned off by a condition with no `why`, and leaves busy and explained ones alone", () => {
    const src = `
      const a = <Button disabled={!name.trim()}>Save</Button>;
      const b = <Button disabled={!name.trim()} why={!name.trim() ? "Add a name first." : null}>Save</Button>;
      const c = <Button disabled={saving}>Save</Button>;
      const d = <Button disabled={saving || !ready}>Save</Button>;
      const e = <Button disabled>Making the deck</Button>;
    `;
    expect(heldWithoutReason("x.tsx", src).map((h) => `${h.line}:${h.disabled}`)).toEqual(["2:!name.trim()", "5:saving || !ready"]);
  });

  it("holds for every screen of the app", () => {
    const found = appFiles()
      .filter((f) => f.endsWith(".tsx") && !f.startsWith("components/ui/"))
      .flatMap((f) => heldWithoutReason(f, readFileSync(join(SRC, f), "utf8")))
      .map((h) => `${h.file}:${h.line} <${h.tag} disabled={${h.disabled}}> needs why="..." (what to do to turn it on)`);
    expect(found).toEqual([]);
  });
});
