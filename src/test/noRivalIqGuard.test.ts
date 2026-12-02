// Rival IQ was removed from Socialytics on 1 Dec 2026 (#73): every competitor
// report since is made from our own reads of the public profiles. The owner
// still saw "a lot of prose about rival iq" on 2 Dec, and all of it came from
// the screens' own wording (a "RivalIQ · landscape" chip, a tooltip, the
// not-shared reasons, the onboarding tracking lines). Nothing a person reads
// names it now, for staff or clients. Older reports made with it stay readable;
// code, keys, table names and comments may still say rivaliq.
//
// The text is read with the same parser the display guard uses (guardSource):
// JSX text and string literals, never a comment, an import, a console call, a
// class name or a key.

import { describe, expect, it } from "vitest";
import { readFileSync } from "fs";
import { join } from "path";
import { appFiles, isProse, readable, SRC } from "./guardSource";

const NAMED = /rival\s*-?\s*iq/i;
/** Generated database types: table and column names, not text on a screen. */
const SKIP = new Set(["integrations/supabase/types.ts"]);

function mentions(path: string, text: string): string[] {
  return readable(path, text)
    .filter((p) => isProse(p) && NAMED.test(p.text))
    .map((p) => `${path}:${p.line}: ${p.text.replace(/\u0000/g, "…")}`);
}

describe("no screen names Rival IQ", () => {
  it("finds a mention it guards against, and leaves code and comments alone", () => {
    expect(mentions("x.tsx", 'const a = <span title="RivalIQ estimates this">x</span>;')).toHaveLength(1);
    expect(mentions("x.tsx", "const b = <p>Tracked by Rival IQ</p>;")).toHaveLength(1);
    expect(mentions("x.ts", "const c = `${staff ? \"RivalIQ had\" : \"The source had\"} not finished`;")).toHaveLength(1);
    expect(mentions("x.ts", '// RivalIQ\nconst d = supabase.from("rivaliq_snapshots");\nconst e = { RIVALIQ_BUSY: "Busy." };\nif (h.source === "rivaliq") {}')).toEqual([]);
  });

  it("has no user-visible Rival IQ wording anywhere in src", () => {
    const hits = appFiles()
      .filter((path) => !SKIP.has(path))
      .flatMap((path) => mentions(path, readFileSync(join(SRC, path), "utf8")));
    expect(hits).toEqual([]);
  });
});
