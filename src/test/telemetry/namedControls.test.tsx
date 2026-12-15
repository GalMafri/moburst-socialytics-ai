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

/** Elements that take `data-track` themselves. */
const CONTROLS = new Set(["Button", "HeldButton", "DropdownMenuItem", "button", "TabsTrigger", "RadioGroupItem", "Switch"]);
/** Shared components that take a `track` prop and name their own buttons from it. */
const SHARED = new Set(["MoreMenu", "ConfirmDialog", "NoteBox"]);
const NAME = /^[a-z][a-z0-9]*(\.[a-z][a-z0-9-]*)+$/;
const SUFFIX = /^[a-z][a-z0-9-]*$/;

export interface Unnamed { file: string; line: number; tag: string; why: string }

/**
 * Controls with no fixed name. A name is a plain literal; a lookup in a table of literals in the same file
 * (`FILTER_TRACK[f]`); or `trackSub(track, "suffix")` inside a shared component. A shared component's call sites
 * pass `track="..."` as a literal.
 */
export function unnamedControls(file: string, text: string, prefix: string): Unnamed[] {
  const sf = ts.createSourceFile(file, text, ts.ScriptTarget.ES2020, true, ts.ScriptKind.TSX);
  const out: Unnamed[] = [];
  const tables = new Map<string, string[] | null>();
  const collect = (n: ts.Node) => {
    if (ts.isVariableDeclaration(n) && ts.isIdentifier(n.name) && n.initializer) {
      let init: ts.Expression = n.initializer;
      while (ts.isAsExpression(init) || ts.isSatisfiesExpression(init) || ts.isParenthesizedExpression(init)) init = init.expression;
      if (ts.isObjectLiteralExpression(init)) {
        const vals: string[] = [];
        let plain = true;
        for (const p of init.properties) {
          if (ts.isPropertyAssignment(p) && ts.isStringLiteralLike(p.initializer)) vals.push(p.initializer.text);
          else plain = false;
        }
        tables.set(n.name.text, plain ? vals : null);
      }
    }
    ts.forEachChild(n, collect);
  };
  collect(sf);

  /** The problem with a `data-track` or `track` value, or null when it is a fixed, well-formed name. */
  const problem = (init: ts.JsxAttributeValue | undefined): string | null => {
    if (!init) return "no value";
    const expr = ts.isJsxExpression(init) ? init.expression : init;
    if (!expr) return "no value";
    if (ts.isStringLiteralLike(expr) && !ts.isTemplateExpression(expr)) {
      return NAME.test(expr.text) && expr.text.startsWith(prefix) ? null : `"${expr.text}" is not a lowercase dotted name starting with ${prefix}`;
    }
    if (ts.isElementAccessExpression(expr) && ts.isIdentifier(expr.expression)) {
      const vals = tables.get(expr.expression.text);
      if (!vals) return `${expr.expression.text} is not a table of plain names in this file`;
      const bad = vals.find((v) => !NAME.test(v) || !v.startsWith(prefix));
      return bad === undefined ? null : `"${bad}" in ${expr.expression.text} is not a lowercase dotted name starting with ${prefix}`;
    }
    if (ts.isCallExpression(expr) && ts.isIdentifier(expr.expression) && expr.expression.text === "trackSub") {
      const [base, suffix] = expr.arguments;
      const okBase = base && ts.isIdentifier(base) && base.text === "track";
      const okSuffix = suffix && ts.isStringLiteralLike(suffix) && SUFFIX.test(suffix.text);
      return okBase && okSuffix ? null : 'use trackSub(track, "suffix") with a lowercase literal suffix';
    }
    return "data-track is not a plain string";
  };

  const visit = (n: ts.Node) => {
    const opening = ts.isJsxElement(n) ? n.openingElement : ts.isJsxSelfClosingElement(n) ? n : null;
    if (opening) {
      const tag = opening.tagName.getText(sf);
      const wanted = CONTROLS.has(tag) ? "data-track" : SHARED.has(tag) ? "track" : null;
      if (wanted) {
        const attrs = new Map<string, ts.JsxAttribute>();
        for (const a of opening.attributes.properties) if (ts.isJsxAttribute(a)) attrs.set(a.name.getText(sf), a);
        const disabled = attrs.get("disabled");
        const bareDisabled = !!disabled && !disabled.initializer;
        if (!bareDisabled) {
          const line = sf.getLineAndCharacterOfPosition(n.getStart(sf)).line + 1;
          const attr = attrs.get(wanted);
          if (!attr) out.push({ file, line, tag, why: `no ${wanted}` });
          else {
            const why = problem(attr.initializer);
            if (why) out.push({ file, line, tag, why });
          }
        }
      }
    }
    ts.forEachChild(n, visit);
  };
  visit(sf);
  return out;
}

const POST_DIALOG = ["PostPanel", "PostDesign", "CopyEditor", "NoteBox", "DesignProgressCard"].map((f) => `components/reports/calendar/${f}.tsx`);
const PERSON_PAGE = ["pages/ThoughtLeadershipPerson.tsx", "components/thought-leadership/PieceActions.tsx", "components/thought-leadership/PieceCard.tsx", "components/thought-leadership/LinkedInPosting.tsx"];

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

  it("reads a table of names, trackSub and the track prop of a shared component", () => {
    const src = `
      const T = { a: "post.x.a", b: "post.x.b" };
      const BAD = { a: "post.x.a", b: "Nope" };
      const a = <Button data-track={T[f]}>A</Button>;
      const b = <Button data-track={BAD[f]}>B</Button>;
      const c = <Button data-track={OTHER[f]}>C</Button>;
      const d = <Button data-track={trackSub(track, "cancel")}>D</Button>;
      const e = <Button data-track={trackSub(name, "cancel")}>E</Button>;
      const f2 = <MoreMenu label="x">{y}</MoreMenu>;
      const g = <ConfirmDialog track="post.design.delete" open />;
      const h = <NoteBox track={name} />;
      const i = <Switch id="s" />;
    `;
    expect(unnamedControls("x.tsx", src, "post.").map((h) => `${h.line}:${h.tag}:${h.why}`)).toEqual([
      '5:Button:"Nope" in BAD is not a lowercase dotted name starting with post.',
      "6:Button:OTHER is not a table of plain names in this file",
      '8:Button:use trackSub(track, "suffix") with a lowercase literal suffix',
      "9:MoreMenu:no track",
      "11:NoteBox:data-track is not a plain string",
      "12:Switch:no data-track",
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
