// QA 15 Dec 2026, T1: ui_clicked records the label from `data-track`, and no control set one, so the 181 presses
// "in the post dialog" and the repeats on a person's page could not be told apart. Every clickable control in the
// calendar post dialog and on the Thought leadership person page carries a fixed name, and a new one must too.
import React from "react";
import { describe, expect, it } from "vitest";
import ts from "typescript";
import { readFileSync } from "fs";
import { join } from "path";
import { render, screen } from "@testing-library/react";
import { Button } from "@/components/ui/button";
import { HeldButton } from "@/components/thought-leadership/Held";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { SRC } from "../guardSource";

const CONTROLS = new Set(["Button", "HeldButton", "DropdownMenuItem", "button", "TabsTrigger"]);
const NAME = /^[a-z][a-z0-9]*(\.[a-z][a-z0-9-]*)+$/;

export interface Unnamed { file: string; line: number; tag: string; why: string }

/** Controls with no fixed name: no `data-track`, or one that is not a plain literal of the right shape or prefix. */
export function unnamedControls(file: string, text: string, prefix: string): Unnamed[] {
  const sf = ts.createSourceFile(file, text, ts.ScriptTarget.ES2020, true, ts.ScriptKind.TSX);
  const out: Unnamed[] = [];
  const visit = (n: ts.Node) => {
    const opening = ts.isJsxElement(n) ? n.openingElement : ts.isJsxSelfClosingElement(n) ? n : null;
    if (opening && CONTROLS.has(opening.tagName.getText(sf))) {
      const attrs = new Map<string, ts.JsxAttribute>();
      for (const a of opening.attributes.properties) if (ts.isJsxAttribute(a)) attrs.set(a.name.getText(sf), a);
      const disabled = attrs.get("disabled");
      const bareDisabled = !!disabled && !disabled.initializer;
      if (!bareDisabled) {
        const line = sf.getLineAndCharacterOfPosition(n.getStart(sf)).line + 1;
        const tag = opening.tagName.getText(sf);
        const track = attrs.get("data-track");
        const init = track?.initializer;
        const literal = init && ts.isStringLiteral(init) ? init.text
          : init && ts.isJsxExpression(init) && init.expression && ts.isStringLiteralLike(init.expression) && !ts.isTemplateExpression(init.expression) ? init.expression.text : null;
        if (!track) out.push({ file, line, tag, why: "no data-track" });
        else if (literal === null) out.push({ file, line, tag, why: "data-track is not a plain string" });
        else if (!NAME.test(literal) || !literal.startsWith(prefix)) out.push({ file, line, tag, why: `"${literal}" is not a lowercase dotted name starting with ${prefix}` });
      }
    }
    ts.forEachChild(n, visit);
  };
  visit(sf);
  return out;
}

const POST_DIALOG = ["PostPanel", "PostDesign", "CopyEditor", "NoteBox", "DesignProgressCard"].map((f) => `components/reports/calendar/${f}.tsx`);
const PERSON_PAGE = ["pages/ThoughtLeadershipPerson.tsx", "components/thought-leadership/PieceActions.tsx"];

describe("a clickable control is named for telemetry", () => {
  it("flags a control with no name, a built name or a wrong shape, and leaves named and disabled ones alone", () => {
    const src = `
      const a = <Button onClick={f}>Save</Button>;
      const b = <Button data-track="post.copy.save">Save</Button>;
      const c = <Button data-track={\`post.\${x}\`}>Save</Button>;
      const d = <button data-track="Save">Save</button>;
      const e = <DropdownMenuItem disabled>Reading</DropdownMenuItem>;
      const f2 = <TabsTrigger value="a" data-track={"post.tab.copy"}>Copy</TabsTrigger>;
      const g = <Button data-track="person.extend">Extend</Button>;
    `;
    expect(unnamedControls("x.tsx", src, "post.").map((h) => `${h.line}:${h.why}`)).toEqual([
      "2:no data-track",
      "4:data-track is not a plain string",
      "5:\"Save\" is not a lowercase dotted name starting with post.",
      "8:\"person.extend\" is not a lowercase dotted name starting with post.",
    ]);
  });

  it("holds for every control of the calendar post dialog", () => {
    const found = POST_DIALOG.flatMap((f) => unnamedControls(f, readFileSync(join(SRC, f), "utf8"), "post."))
      .map((h) => `${h.file}:${h.line} <${h.tag}> ${h.why}: give it data-track="post.<what it does>"`);
    expect(found).toEqual([]);
  });

  it("holds for every control of the Thought leadership person page", () => {
    const found = PERSON_PAGE.flatMap((f) => unnamedControls(f, readFileSync(join(SRC, f), "utf8"), "person."))
      .map((h) => `${h.file}:${h.line} <${h.tag}> ${h.why}: give it data-track="person.<what it does>"`);
    expect(found).toEqual([]);
  });

  it("reaches the page's element through Button, HeldButton and a menu item", async () => {
    render(
      <div>
        <Button data-track="post.test.button">One</Button>
        <HeldButton data-track="person.test.held">Three</HeldButton>
        <DropdownMenu open>
          <DropdownMenuTrigger asChild><span>Trigger</span></DropdownMenuTrigger>
          <DropdownMenuContent><DropdownMenuItem data-track="post.test.item">Two</DropdownMenuItem></DropdownMenuContent>
        </DropdownMenu>
      </div>,
    );
    expect(screen.getByRole("button", { name: "One", hidden: true })).toHaveAttribute("data-track", "post.test.button");
    expect(screen.getByRole("button", { name: "Three", hidden: true })).toHaveAttribute("data-track", "person.test.held");
    expect(screen.getByRole("menuitem", { name: "Two" })).toHaveAttribute("data-track", "post.test.item");
  });
});
