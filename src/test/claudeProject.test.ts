// @vitest-environment node
// The text the team puts into Claude (src/lib/claudeProject.ts): Client setup
// fills in the client's name and id of the project instruction, the context
// message is the same for every client, and the team setup guide shows the same
// texts. That every tool it names is one the connector
// offers is checked beside the connector (supabase/functions/mcp/
// project-text.test.ts), so the app's typecheck never reads edge code.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { CONTEXT_MESSAGE, DECK_SKILL_SECTION, PLACEHOLDER_CLIENT, projectInstruction, SOCIALYTICS_HOST } from "@/lib/claudeProject";

const BADER = { name: "Bader Law", id: "00000000-0000-4000-8000-000000000001" };
const guide = readFileSync(join(__dirname, "..", "..", "docs", "superpowers", "specs", "2026-11-03-claude-sync-team-setup.md"), "utf8");
const design = readFileSync(join(__dirname, "..", "..", "docs", "superpowers", "specs", "2026-11-03-claude-sync-design.md"), "utf8");
const blocks = (md: string) => [...md.matchAll(/```\n([\s\S]*?)\n```/g)].map((m) => m[1]);
const texts = [projectInstruction(BADER), CONTEXT_MESSAGE, DECK_SKILL_SECTION];

describe("the Claude project text", () => {
  it("names the client and its id in the instruction", () => {
    expect(projectInstruction(BADER)).toMatch(/^This project is for the Socialytics client Bader Law, client id 00000000-0000-4000-8000-000000000001\. Use this id with every Socialytics tool/);
  });

  // Sinéad, Social AI sync, 23 Dec 2026: the context on the clients is in their Claude projects.
  it("asks one message of every project: find the client, save what the project knows, mark a partial file, send again every week", () => {
    expect(CONTEXT_MESSAGE).not.toMatch(/\[Client name\]|\[client id\]|[0-9a-f]{8}-/);
    expect(CONTEXT_MESSAGE).toContain("find it with socialytics_clients_list. If none matches, or more than one does, ask me before you save anything");
    for (const what of ["this project's instructions", "this project's memory", "every file in this project", 'add "(partial)" to its title', "every Monday morning", "20,000 characters"]) expect(CONTEXT_MESSAGE).toContain(what);
    expect(CONTEXT_MESSAGE).toContain("If this project cannot run scheduled tasks, tell me");
    expect(CONTEXT_MESSAGE).toMatch(/Leave out .*passwords.*anything about another client/);
  });

  it("is the text the setup guide and the design give, placeholders and all", () => {
    const shown = [projectInstruction(PLACEHOLDER_CLIENT), CONTEXT_MESSAGE, DECK_SKILL_SECTION];
    expect(blocks(guide)).toEqual(shown);
    expect(blocks(design)).toEqual(shown);
  });

  it("reads plainly: no dashes as punctuation", () => {
    for (const t of [...texts, guide]) expect(t).not.toMatch(/—|–| - /);
  });

  it("gives Lital the one host to allow", () => {
    expect(SOCIALYTICS_HOST).toBe("rwouwxqggjjacbpbhqsn.supabase.co");
    expect(guide).toContain("`rwouwxqggjjacbpbhqsn.supabase.co`");
    expect(guide).toContain('"Package managers and specific domains"');
  });
});
