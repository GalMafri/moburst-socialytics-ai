import { afterAll, afterEach, describe, it, expect, vi } from "vitest";
import { consolidatePrompt, mergePrompt, ONE_OFF_COPY_NOTE, parseConsolidation, parseMergeOps, namesInVoice, plainVoice, parseOverallVoice, parseVoiceProfile, VOICE_RULE, voicePlatforms, voicePromptBlock, voiceProfilePrompt, voiceReady, voiceSample, type ClientVoice, type Preference } from "../../../functions/_shared/voice/voice";
import { buildVoiceProfile, loadClientVoice } from "../../../functions/_shared/voice/load";
import type { OwnPost } from "../../../functions/_shared/calendar/evidence";

const anthropic = vi.hoisted(() => vi.fn());
vi.mock("../../../functions/_shared/anthropic.ts", () => ({ anthropicMessages: anthropic }));
import { fakeDb } from "../../support/lifecycleFakeDb";
import type { DatedPoint } from "../../../functions/_shared/notes/notes";

const pref = (id: string, description: string, times = 1, at = "2026-10-13T00:00:00Z", type = "tone"): Preference =>
  ({ id, pattern_type: type, pattern_description: description, times_confirmed: times, source: "copy_edit", last_confirmed_at: at });

const VOICE: ClientVoice = {
  brand: "Moburst",
  preferences: [pref("p1", "Direct, instructional tone.", 3), pref("p2", "No emoji on LinkedIn.")],
  social: {
    built_at: "2026-10-19T08:00:00Z",
    post_count: 41,
    platforms: {
      LinkedIn: { summary: "Confident and data-led.", opening: "Opens with a number.", length: "3 short paragraphs", structure: "Line breaks", emoji: "Rare", hashtags: "2 to 3 at the end", cta: "Soft", person: "We", formality: "Professional", phrases: ["growth done right"] },
      Instagram: { summary: "Playful.", opening: "", length: "", structure: "", emoji: "Often", hashtags: "", cta: "", person: "", formality: "", phrases: [] },
    },
    examples: { LinkedIn: [{ text: "AEO gets you recommended.", date: "2026-10-02", link: null, format: "image" }], Instagram: [{ text: "Swipe for the checklist", date: "2026-10-03", link: null, format: "carousel" }] },
  },
  briefTone: "Ambitious, expert, results-driven, growth-focused.",
};

describe("voicePromptBlock", () => {
  it("puts the team's preferences first, then the real voice, then the brief", () => {
    const block = voicePromptBlock(VOICE);
    const i1 = block.indexOf("1. The team's stated preferences");
    const i2 = block.indexOf("2. Moburst's real social voice");
    const i3 = block.indexOf("3. The brief's tone");
    expect(i1).toBeGreaterThan(-1);
    expect(i2).toBeGreaterThan(i1);
    expect(i3).toBeGreaterThan(i2);
    expect(block).toContain("How Moburst writes. When these disagree, the earlier one wins.\n");
    // Each preference carries the date it was last confirmed.
    expect(block).toMatch(/- Direct, instructional tone\. \(Oct 13(, 2026)?, confirmed 3 times\)/);
    expect(block).toMatch(/- No emoji on LinkedIn\. \(Oct 13(, 2026)?\)/);
    expect(block).toContain("41 posts, 2026-10-19");
    expect(block).toContain('Phrases it uses: "growth done right"');
  });

  it("narrows the voice and examples to the platforms asked for", () => {
    const block = voicePromptBlock(VOICE, { platforms: ["linkedin"] });
    expect(block).toContain("LinkedIn: Confident and data-led.");
    expect(block).not.toContain("Instagram: Playful.");
    expect(block).not.toContain("Swipe for the checklist");
  });

  it("says plainly when nothing has been learned yet", () => {
    const block = voicePromptBlock({ brand: "Bader Law", preferences: [], social: null, briefTone: null });
    expect(block).toContain("- None recorded yet.");
    expect(block).toContain("Not learned yet");
    expect(block).toContain("3. The brief's tone: not given");
  });

  it("gives a post for Twitter/X the client's X voice, X preferences and X examples", () => {
    // QA 22 Nov 2026 (P54-05): platforms were matched by lower case only, so "Twitter/X" missed what was stored under "X".
    const pv = { summary: "Short, dry one-liners.", opening: "", length: "", structure: "", emoji: "", hashtags: "", cta: "", person: "", formality: "", phrases: [] };
    const v: ClientVoice = {
      brand: "Acme",
      preferences: [
        { id: "p1", pattern_type: "length", pattern_description: "Keep X posts under 200 characters.", times_confirmed: 2, source: "copy_edit", last_confirmed_at: "2026-11-10T00:00:00Z", platform: "X" },
        { id: "p2", pattern_type: "tone", pattern_description: "No emoji on LinkedIn.", times_confirmed: 1, source: "copy_edit", last_confirmed_at: "2026-11-10T00:00:00Z", platform: "LinkedIn" },
      ],
      social: { built_at: "2026-11-01T00:00:00Z", post_count: 30, platforms: { X: pv }, examples: { X: [{ text: "Ship it.", date: "2026-10-30" }] } },
      briefTone: null,
    } as ClientVoice;
    const block = voicePromptBlock(v, { platforms: ["Twitter/X"] });
    expect(block).toContain("X: Short, dry one-liners.");
    expect(block).toContain("Keep X posts under 200 characters.");
    expect(block).not.toContain("No emoji on LinkedIn.");
    expect(block).toContain('- X, 2026-10-30: "Ship it."');
    expect(block).not.toContain("too few for a voice of its own");
  });
});

describe("what the client told the team (section 1)", () => {
  const TODAY = "2026-11-02";
  const dated = (id: string, kind: DatedPoint["kind"], date: string, text: string, over: Partial<DatedPoint> = {}): DatedPoint =>
    ({ id, note_id: "n1", kind, text, platform: null, said_on: null, until: null, created_at: `${date}T12:00:00Z`, date, ...over });
  const points = [
    dated("a", "avoid", "2026-10-28", `Never say "cheap"; say "affordable".`),
    dated("ig", "do", "2026-10-25", "Use carousels.", { platform: "Instagram" }),
    dated("u", "upcoming", "2026-10-20", "Holiday sale, 20% off.", { until: "2026-11-30" }),
    dated("f", "fact", "2026-10-01", "The new office opens on Main St."),
  ];
  const withNotes = (over: Partial<NonNullable<ClientVoice["notes"]>> = {}): ClientVoice => ({ ...VOICE, notes: { points, standing: null, today: TODAY, ...over } });

  it("comes first, with dated points and the rule that the later date wins between it and the team's preferences", () => {
    const block = voicePromptBlock(withNotes(), { platforms: ["Instagram"] });
    expect(block.split("\n")[0]).toBe("How Moburst writes. When these disagree, the earlier one wins, except between 1 and 2, where the later date wins.");
    const i1 = block.indexOf("1. What Moburst told the team. Follow these; use the facts, but never say they come from notes or meetings.");
    const i2 = block.indexOf("2. The team's stated preferences, each with the date it was last confirmed");
    expect(i1).toBeGreaterThan(-1);
    expect(i2).toBeGreaterThan(i1);
    expect(block.indexOf("3. Moburst's real social voice")).toBeGreaterThan(i2);
    expect(block).toContain("4. The brief's tone");
    for (const line of ["Avoid:", `- Oct 28: Never say "cheap"; say "affordable".`, "Do:", "- Oct 25 (Instagram only): Use carousels.", "Coming up:", "- Until Nov 30: Holiday sale, 20% off.", "Facts:", "- Oct 1: The new office opens on Main St."]) {
      expect(block.slice(i1, i2)).toContain(`${line}\n`);
    }
    expect(block).toContain("- Direct, instructional tone. (Oct 13, confirmed 3 times)");
  });

  it("leaves out a point for another platform", () => {
    expect(voicePromptBlock(withNotes(), { platforms: ["LinkedIn"] })).not.toContain("Use carousels.");
  });

  it("is absent when there are no points and no standing notes", () => {
    const block = voicePromptBlock(withNotes({ points: [] }));
    expect(block).not.toContain("told the team");
    expect(block).toContain("1. The team's stated preferences");
    expect(block.split("\n")[0]).toBe("How Moburst writes. When these disagree, the earlier one wins.");
  });

  it("prints the team's standing notes (the brief's brand notes) above the dated points, capped at 1,500 characters", () => {
    const block = voicePromptBlock(withNotes({ standing: `Always say "clients", never "customers".\n${"More notes here. ".repeat(150)}` }));
    const section = block.slice(block.indexOf("1. What Moburst"), block.indexOf("2. The team's"));
    const standing = section.indexOf("Standing notes from the team:\nAlways say \"clients\", never \"customers\".");
    expect(standing).toBeGreaterThan(-1);
    expect(standing).toBeLessThan(section.indexOf("Avoid:"));
    const text = section.slice(section.indexOf("Standing notes from the team:\n") + "Standing notes from the team:\n".length, section.indexOf("\nAvoid:"));
    expect(text.length).toBeLessThanOrEqual(1500);
    expect(text.endsWith(".")).toBe(true);
    // Standing notes alone still make section 1.
    expect(voicePromptBlock(withNotes({ points: [], standing: "No slang." }))).toContain("1. What Moburst told the team.");
  });

  it("stays within 5,000 characters, the standing notes included", () => {
    const many = Array.from({ length: 60 }, (_, i) => dated(`p${i}`, "avoid", "2026-10-20", `Rule ${i}: ${"w".repeat(200)}`));
    const block = voicePromptBlock(withNotes({ points: many, standing: "S. ".repeat(600) }));
    const body = block.slice(block.indexOf("\n", block.indexOf("1. What Moburst")) + 1, block.indexOf("\n2. The team's"));
    expect(body.length).toBeLessThanOrEqual(5000);
    expect(body.startsWith("Standing notes from the team:")).toBe(true);
  });
});

describe("loadClientVoice", () => {
  it("returns only the points in use, the client's standing notes and the client's day", async () => {
    const db = fakeDb({
      clients: [{ id: "c1", name: "Bader Law", brand_identity: { tone_of_voice: "Plain" }, social_voice: null, brand_notes: "  No slang.  ", timezone: "Pacific/Auckland" }],
      brand_voice_learnings: [],
      client_notes: [
        { id: "n1", client_id: "c1", note_date: "2026-10-01", date_set_by: "app", created_at: "2026-10-01T00:00:00Z" },
        { id: "n2", client_id: "c1", note_date: "2026-10-20", date_set_by: "app", created_at: "2026-10-20T00:00:00Z" },
      ],
      client_note_points: [
        { id: "old", client_id: "c1", note_id: "n1", kind: "avoid", text: "Old rule.", platform: null, said_on: null, until: null, created_at: "2026-10-01T00:00:00Z", removed_at: null },
        { id: "new", client_id: "c1", note_id: "n2", kind: "avoid", text: "New rule.", platform: null, said_on: null, until: null, created_at: "2026-10-20T00:00:00Z", removed_at: null },
        { id: "gone", client_id: "c1", note_id: "n2", kind: "do", text: "Removed.", platform: null, said_on: null, until: null, created_at: "2026-10-20T00:00:00Z", removed_at: "2026-10-21T00:00:00Z" },
        { id: "over", client_id: "c1", note_id: "n2", kind: "upcoming", text: "Sale.", platform: null, said_on: null, until: "2026-11-02", created_at: "2026-10-20T00:00:00Z", removed_at: null },
        { id: "other", client_id: "c2", note_id: "n9", kind: "do", text: "Another client's.", platform: null, said_on: null, until: null, created_at: "2026-10-20T00:00:00Z", removed_at: null },
      ],
      client_note_links: [{ client_id: "c1", point_id: "new", other_id: "old", relation: "conflict", created_at: "2026-10-20T00:00:00Z" }],
    });
    // Nov 3 in Auckland: the sale's last day was yesterday there.
    const voice = await loadClientVoice(db, "c1", new Date("2026-11-02T12:00:00Z"));
    expect(voice.notes?.today).toBe("2026-11-03");
    expect(voice.notes?.points.map((p) => p.id)).toEqual(["new"]);
    expect(voice.notes?.standing).toBe("No slang.");
    expect(voicePromptBlock(voice)).toContain("Standing notes from the team:\nNo slang.\nAvoid:\n- Oct 20: New rule.");
  });
});

describe("voice profile", () => {
  it("asks about each platform's posts and reads back only platforms that were asked about", () => {
    const prompt = voiceProfilePrompt("Bader Law", { Facebook: [{ text: "Injured? Call us.", date: "2026-10-01", format: "image" }] });
    expect(prompt).toContain("Facebook (1 posts):");
    const parsed = parseVoiceProfile(JSON.stringify({ platforms: { facebook: { summary: "Plain and urgent.", phrases: ["Call us", 3] }, TikTok: { summary: "x" } } }), ["Facebook"]);
    expect(Object.keys(parsed)).toEqual(["Facebook"]);
    expect(parsed.Facebook.phrases).toEqual(["Call us"]);
  });

  // Copy sources, 17 Nov 2026: a mention arrives as the display name the network shows, and a
  // five-star name was learned as a phrase the client "uses". Invented names.
  describe("display names the client's Sprout account lists with decorations", () => {
    // The second name is shortened because its short form is known to be the name (the client is called Northwind Law).
    const names = [{ name: "Dana Reed ★★★★★", plain: "Dana Reed" }, { name: "Northwind Law - Trial Lawyers", plain: "Northwind Law" }];
    const reply = JSON.stringify({
      platforms: { LinkedIn: { summary: "Warm, and often thanks Dana Reed ★★★★★ by name.", opening: "Tags Northwind Law - Trial Lawyers first.", phrases: ["Dana Reed ★★★★★", "proud of the team", "Northwind Law - Trial Lawyers wins"] } },
      overall: { summary: "Thanks Dana Reed ★★★★★ often.", phrases: ["Dana Reed ★★★★★"] },
    });

    it("are stored plain in every field and every phrase", () => {
      const pv = parseVoiceProfile(reply, ["LinkedIn"], names).LinkedIn;
      expect(pv.summary).toBe("Warm, and often thanks Dana Reed by name.");
      expect(pv.opening).toBe("Tags Northwind Law first.");
      expect(pv.phrases).toEqual(["Dana Reed", "proud of the team", "Northwind Law wins"]);
      const overall = parseOverallVoice(reply, names)!;
      expect(overall.summary).toBe("Thanks Dana Reed often.");
      expect(overall.phrases).toEqual(["Dana Reed"]);
      expect(JSON.stringify([pv, overall])).not.toContain("★");
    });

    it("change nothing when no name is listed", () => {
      const pv = parseVoiceProfile(reply, ["LinkedIn"]).LinkedIn;
      expect(pv.summary).toBe("Warm, and often thanks Dana Reed ★★★★★ by name.");
      expect(pv.phrases).toEqual(["Dana Reed ★★★★★", "proud of the team", "Northwind Law - Trial Lawyers wins"]);
      expect(parseOverallVoice(reply)!.phrases).toEqual(["Dana Reed ★★★★★"]);
      expect(parseVoiceProfile(reply, ["LinkedIn"], [])).toEqual(parseVoiceProfile(reply, ["LinkedIn"]));
    });

    it("are replaced before the length cut, so a cut never leaves half a decoration", () => {
      const long = `${"a".repeat(70)} Dana Reed ★★★★★`;
      const pv = parseVoiceProfile(JSON.stringify({ platforms: { LinkedIn: { summary: "s", phrases: [long] } } }), ["LinkedIn"], names).LinkedIn;
      expect(pv.phrases).toEqual([`${"a".repeat(70)} Dana Reed`]);
    });
  });
});

describe("the preference memory", () => {
  const current = [pref("p1", "Removes explicit calls to action.", 1, "2026-08-26T00:00:00Z", "cta_style"), pref("p2", "Concise copy.")];

  it("describes an edit or a note against the current list", () => {
    expect(mergePrompt("Moburst", current, { kind: "copy_edit", before: "A. Follow us!", after: "A.", platform: "LinkedIn" })).toContain("for LinkedIn");
    expect(mergePrompt("Moburst", [], { kind: "revise_note", note: "No emojis" })).toContain('"No emojis"');
    // A removed seasonal post (Lital, 3 Nov 2026) can teach a topics preference about kinds of moment.
    const removed = mergePrompt("Moburst", [], { kind: "moment_removed", moment: "Election Day", category: "civic_political", date: "2026-11-03" });
    expect(removed).toContain("removed a planned post for Election Day (2026-11-03), a civic or political moment.");
    expect(removed).toContain('"Skip civic and political moments."');
    expect(mergePrompt("Moburst", [], { kind: "moment_removed", moment: "Halloween", category: null, date: null })).toContain("removed a planned post for Halloween.");
  });

  it("keeps operations on real preferences, one per preference, at most three", () => {
    const ops = parseMergeOps(JSON.stringify({ ops: [
      { op: "replace", id: "p1", pattern_type: "cta_style", description: "End with a direct call to action." },
      { op: "confirm", id: "p1" },
      { op: "confirm", id: "nope" },
      { op: "add", pattern_type: "weird", description: "No emoji on LinkedIn." },
      { op: "confirm", id: "p2" },
      { op: "add", pattern_type: "tone", description: "Fourth op" },
    ] }), ["p1", "p2"]);
    expect(ops).toEqual([
      { op: "replace", id: "p1", pattern_type: "cta_style", description: "End with a direct call to action.", platform: null },
      { op: "add", pattern_type: "other", description: "No emoji on LinkedIn.", platform: null },
      { op: "confirm", id: "p2" },
    ]);
    expect(parseMergeOps("not json", ["p1"])).toEqual([]);
  });

  it("describes a rewrite note with the copy before and after, and says a note about this post alone teaches nothing", () => {
    const prompt = mergePrompt("Moburst", current, { kind: "rewrite_note", note: "Shorter, and mention the Friday webinar", before: "A long post.", after: "Short post. Friday webinar.", platform: "LinkedIn" });
    expect(prompt).toContain('asked for a post\'s copy for LinkedIn to be rewritten with this note:\n"Shorter, and mention the Friday webinar"');
    expect(prompt).toContain("Before:\nA long post.");
    expect(prompt).toContain("After (the rewrite that followed the note):\nShort post. Friday webinar.");
    expect(prompt).toContain("A note about this post's own topic, offer or date is a one-off: do nothing for that part.");
    // End-to-end test, 26 Nov 2026: "Shorter, and end with a question", asked of one rewrite, became a rule for every post.
    expect(prompt).toContain(ONE_OFF_COPY_NOTE);
    expect(ONE_OFF_COPY_NOTE).toContain("(shorter, end with a question, more playful, mention the offer) is a one-off");
    expect(ONE_OFF_COPY_NOTE).toContain("When unsure, do nothing.");
    expect(prompt).not.toContain("Story");
  });

  it("tells the memory a Story's message is short by nature, so its length is no rule for every post", () => {
    const prompt = mergePrompt("Moburst", [], { kind: "rewrite_note", note: "Punchier", before: "A.", after: "B!", platform: "Instagram", story: true });
    expect(prompt).toContain("This was a Story's message: one or two short sentences seen full screen, with no hashtags. Its length and its lack of hashtags are how Stories are written, never a preference for every post.");
  });

  it("consolidates an unmerged list, keeping only ids that exist", () => {
    expect(consolidatePrompt("Moburst", current)).toContain("[p1] 2026-08-26 (cta_style)");
    const merged = parseConsolidation(JSON.stringify({ preferences: [{ pattern_type: "cta_style", description: "Direct CTAs.", from: ["p1", "x"] }, { description: "No source", from: [] }] }), ["p1", "p2"]);
    expect(merged).toEqual([{ pattern_type: "cta_style", description: "Direct CTAs.", from: ["p1"] }]);
  });
});

// Bader Law posts on Facebook and Instagram most weeks and has only begun on TikTok.
const NOW = new Date("2026-11-02T10:00:00Z");
const own = (platform: string, n: number, over: Partial<OwnPost> = {}): OwnPost[] => Array.from({ length: n }, (_, i) => ({
  id: `${platform}-${i}`, platform, format: "image", publishedAt: new Date(NOW.getTime() - (i + 3) * 86400_000).toISOString(),
  text: `${platform} post ${i}: Injured at work? Call Bader Law today.`, link: null, impressions: 100, engagement: 5 + i, ...over,
}));

describe("the posts a voice is learned from", () => {
  it("are organic posts with text, the newest 25 per platform", () => {
    const sample = voiceSample([...own("Facebook", 30), ...own("Instagram", 2, { boosted: true }), ...own("TikTok", 2, { text: "Short" })]);
    expect(Object.keys(sample)).toEqual(["Facebook"]);
    expect(sample.Facebook).toHaveLength(25);
    expect(sample.Facebook[0].text).toBe("Facebook post 0: Injured at work? Call Bader Law today.");
  });
  it("give a platform a voice of its own at 5 posts; below that it is thin", () => {
    expect(voicePlatforms(voiceSample([...own("Facebook", 6), ...own("Instagram", 5), ...own("TikTok", 3)]))).toEqual({ own: ["Facebook", "Instagram"], thin: { TikTok: 3 } });
  });
  it("say when a thin platform has reached 5, so the profile is built again early", () => {
    const social = { built_at: "2026-10-05T00:00:00Z", post_count: 14, platforms: {}, examples: {}, thin: { TikTok: 3, X: 1 } };
    expect(voiceReady(social, [...own("Facebook", 6), ...own("TikTok", 5), ...own("X", 2)])).toEqual(["TikTok"]);
    expect(voiceReady({ ...social, thin: undefined }, own("TikTok", 9))).toEqual([]);
    expect(voiceReady(null, own("TikTok", 9))).toEqual([]);
  });

  // The look-back is set per client (Social AI sync, 23 Dec 2026): the 25 come from the whole period, newest first.
  const dated = (platform: string, days: number[]) => days.map((d) => ({ ...own(platform, 1)[0], id: `${platform}-${d}`, text: `${platform} ${d} days ago: call Bader Law today.`, publishedAt: new Date(NOW.getTime() - d * 86_400_000).toISOString() }));
  it("come from the whole look-back period, and none from before it", () => {
    const daily = Array.from({ length: 40 }, (_, i) => i + 1);
    const older = [100, 150, 200, 250, 300, 350];
    const year = voiceSample(dated("Facebook", [...daily, ...older, 400]), { now: NOW, days: 365 });
    expect(year.Facebook).toHaveLength(25);
    for (const d of older) expect(year.Facebook.some((p) => p.text.startsWith(`Facebook ${d} days`)), String(d)).toBe(true);
    expect(year.Facebook.some((p) => p.text.includes("400 days"))).toBe(false);
    expect(year.Facebook.map((p) => p.date)).toEqual([...year.Facebook.map((p) => p.date)].sort().reverse());
    expect(voiceSample(dated("Facebook", [...daily, ...older]), { now: NOW, days: 30 }).Facebook.every((p) => Number(p.text.split(" ")[1]) <= 30)).toBe(true);
  });
  it("count a thin platform's posts inside the same period, so a short look-back never asks for the same profile every week", () => {
    const social = { built_at: "2026-10-05T00:00:00Z", post_count: 14, platforms: {}, examples: {}, thin: { TikTok: 3 } };
    const posts = dated("TikTok", [5, 10, 20, 50, 60, 70]);
    expect(voiceReady(social, posts, { now: NOW, days: 30 })).toEqual([]);
    expect(voiceReady(social, posts, { now: NOW, days: 90 })).toEqual(["TikTok"]);
  });
});

describe("buildVoiceProfile", () => {
  vi.stubGlobal("Deno", { env: { get: (k: string) => (k === "ANTHROPIC_API_KEY" ? "test" : undefined) } });
  afterEach(() => anthropic.mockReset());
  afterAll(() => vi.unstubAllGlobals());
  const voiceJson = (platforms: string[]) => JSON.stringify({
    platforms: Object.fromEntries(platforms.map((p) => [p, { summary: `${p}: plain and urgent.`, phrases: ["Call us"] }])),
    overall: { summary: "Plain, urgent and local.", opening: "A question", phrases: ["Call Bader Law"] },
  });

  it("learns the voice and picks its examples from the look-back period, and the posting rhythm from its own weeks", async () => {
    anthropic.mockResolvedValue({ text: voiceJson(["Facebook"]), raw: {} });
    const db = fakeDb({ clients: [{ id: "c1", name: "Bader Law", timezone: "UTC" }] });
    const at = (d: number) => new Date(NOW.getTime() - d * 86_400_000).toISOString();
    const posts = [3, 8, 13, 18, 23, 40, 45, 50, 200].map((d) => ({ ...own("Facebook", 1)[0], id: `f${d}`, text: `Facebook ${d} days ago: call Bader Law today.`, publishedAt: at(d), engagement: d, impressions: null }));
    const month = await buildVoiceProfile(db, "c1", posts, NOW, { days: 30 });
    const asked = anthropic.mock.calls[0][0].body.messages[0].content as string;
    expect(asked).toContain("Facebook (5 posts):");
    expect(asked).not.toContain("40 days ago");
    expect(month.post_count).toBe(5);
    expect(month.examples.Facebook.every((e) => !/ (40|45|50|200) days/.test(e.text))).toBe(true);
    const year = await buildVoiceProfile(db, "c1", posts, NOW, { days: 365 });
    expect(year.post_count).toBe(9);
    expect(year.examples.Facebook[0].text).toContain("200 days ago");
    expect(year.rhythm).toEqual(month.rhythm);
  });

  it("leaves boosted posts out, writes a voice only for platforms with 5 posts, adds the overall voice in the same call, and records the thin ones", async () => {
    anthropic.mockResolvedValue({ text: voiceJson(["Facebook", "TikTok"]), raw: {} });
    const db = fakeDb({ clients: [{ id: "c1", name: "Bader Law", timezone: "America/New_York" }] });
    const voice = await buildVoiceProfile(db, "c1", [...own("Facebook", 6), ...own("Facebook", 4, { boosted: true, id: "ad" }), ...own("TikTok", 3)], NOW);
    expect(anthropic).toHaveBeenCalledTimes(1);
    const prompt = anthropic.mock.calls[0][0].body.messages[0].content as string;
    expect(prompt).toContain("Facebook (6 posts):");
    expect(prompt).toContain("TikTok (3 posts):");
    expect(prompt).toContain("Describe these platforms on their own: Facebook.");
    expect(prompt).toContain('"overall"');
    expect(Object.keys(voice.platforms)).toEqual(["Facebook"]);
    expect(voice.overall?.summary).toBe("Plain, urgent and local.");
    expect(voice.thin).toEqual({ TikTok: 3 });
    expect(voice.post_count).toBe(9);
    // The thin platform's own posts are its examples.
    expect(voice.examples.TikTok?.length).toBeGreaterThan(0);
  });
});

describe("a platform with too few posts for a voice of its own", () => {
  const social = {
    built_at: "2026-11-02T08:00:00Z", post_count: 9,
    platforms: { Facebook: { summary: "Plain and urgent.", opening: "", length: "", structure: "", emoji: "", hashtags: "", cta: "", person: "", formality: "", phrases: [] } },
    overall: { summary: "Plain, urgent and local.", opening: "A question", length: "", structure: "", emoji: "", hashtags: "", cta: "", person: "", formality: "", phrases: ["Call Bader Law"] },
    thin: { TikTok: 3 },
    examples: { TikTok: [{ text: "Hurt on the job? 3 things to do first.", date: "2026-10-28", link: null, format: "video" }] },
  };
  const v: ClientVoice = { brand: "Bader Law", preferences: [], social, briefTone: null };

  it("gets the brand's overall voice, labeled as learned from the other platforms, with its own posts as examples", () => {
    const block = voicePromptBlock(v, { platforms: ["TikTok"], examples: {} });
    expect(block).toContain("TikTok: 3 posts so far, too few for a voice of its own. Write it in Bader Law's overall voice, learned from its other platforms:");
    expect(block).toContain("Overall: Plain, urgent and local.");
    expect(block).toContain('Phrases it uses: "Call Bader Law"');
    expect(block).not.toContain("Facebook: Plain and urgent.");
    expect(block).toContain('- TikTok, 2026-10-28: "Hurt on the job? 3 things to do first."');
  });
  it("is the same for a platform with no posts at all", () => {
    expect(voicePromptBlock(v, { platforms: ["LinkedIn"] })).toContain("LinkedIn: no posts so far, too few for a voice of its own. Write it in Bader Law's overall voice, learned from its other platforms:");
  });
  it("leaves a platform with a voice of its own as it was", () => {
    const block = voicePromptBlock(v, { platforms: ["Facebook"] });
    expect(block).toContain("Facebook: Plain and urgent.");
    expect(block).not.toContain("overall voice");
  });
});

describe("a preference for one platform", () => {
  const prefs = [pref("p1", "Direct, instructional tone.", 3), { ...pref("p2", "No emoji."), platform: "LinkedIn" }];
  it("reaches only that platform's writer; a preference for every platform reaches all", () => {
    const ig = voicePromptBlock({ ...VOICE, preferences: prefs }, { platforms: ["Instagram"] });
    expect(ig).toContain("- Direct, instructional tone.");
    expect(ig).not.toContain("No emoji.");
    expect(voicePromptBlock({ ...VOICE, preferences: prefs }, { platforms: ["LinkedIn"] })).toMatch(/- No emoji\. \(LinkedIn only, Oct 13(, 2026)?\)/);
  });
  it("is learned when the signal says so, and the memory says which platform each one is for", () => {
    expect(mergePrompt("Moburst", prefs, { kind: "copy_edit", before: "A 🚀", after: "A", platform: "LinkedIn" })).toContain("- [p2] (tone, LinkedIn only) No emoji.");
    expect(mergePrompt("Moburst", prefs, { kind: "revise_note", note: "x" })).toContain('"platform"');
    const ops = parseMergeOps(JSON.stringify({ ops: [{ op: "add", pattern_type: "emoji_usage", description: "No emoji.", platform: "linkedin" }, { op: "add", pattern_type: "length", description: "Short.", platform: null }] }), []);
    expect(ops).toEqual([{ op: "add", pattern_type: "emoji_usage", description: "No emoji.", platform: "LinkedIn" }, { op: "add", pattern_type: "length", description: "Short.", platform: null }]);
    expect(consolidatePrompt("Moburst", prefs)).toContain("(tone, LinkedIn only) No emoji.");
  });
});

// Copy sources, 17 Nov 2026 (invented names): a stored voice is built again only when something in it can be wrong.
describe("namesInVoice", () => {
  const STARS = { name: "Dana Reed ★★★★★", plain: "Dana Reed" };
  const TAGLINE = { name: "Northwind Law - Trial Lawyers", plain: "Northwind Law" };
  const stored = {
    built_at: "2026-11-01T08:00:00Z", post_count: 12, rule: undefined,
    platforms: { LinkedIn: { summary: "Warm and proud.", opening: "", length: "", structure: "", emoji: "", hashtags: "", cta: "", person: "", formality: "", phrases: ["proud of the team"] } },
    overall: { summary: "Warm.", phrases: ["thank you"] },
    examples: { LinkedIn: [{ text: "Five years with our front desk team.", date: "2026-10-20", link: null, format: "image" }] },
    thin: { TikTok: 2 },
  };

  it("finds nothing in a voice that holds no listed name", () => {
    expect(namesInVoice(stored, [STARS, TAGLINE])).toEqual([]);
    expect(namesInVoice(stored, [])).toEqual([]);
    expect(namesInVoice(null, [STARS])).toEqual([]);
    // The plain form of a name is not the decorated name.
    expect(namesInVoice({ ...stored, overall: { summary: "Thanks Dana Reed often.", phrases: ["Northwind Law"] } }, [STARS, TAGLINE])).toEqual([]);
  });

  it("finds a listed name in a phrase, in a field, in the overall voice and in an example post, exactly as written", () => {
    expect(namesInVoice({ ...stored, platforms: { LinkedIn: { ...stored.platforms.LinkedIn, phrases: ["proud", STARS.name] } } }, [STARS, TAGLINE])).toEqual([STARS]);
    expect(namesInVoice({ ...stored, platforms: { LinkedIn: { ...stored.platforms.LinkedIn, opening: `Tags ${TAGLINE.name} first.` } } }, [STARS, TAGLINE])).toEqual([TAGLINE]);
    expect(namesInVoice({ ...stored, overall: { summary: `Thanks ${STARS.name} often.`, phrases: [] } }, [STARS])).toEqual([STARS]);
    expect(namesInVoice({ ...stored, examples: { LinkedIn: [{ text: `Welcome ${STARS.name} to ${TAGLINE.name}.`, date: "2026-10-20", link: null, format: "image" }] } }, [STARS, TAGLINE])).toEqual([STARS, TAGLINE]);
    // Another case, or stars nobody listed, are not a listed name.
    expect(namesInVoice({ ...stored, overall: { summary: "dana reed ★★★★★ and five stars ★★★★★", phrases: [] } }, [STARS])).toEqual([]);
  });

// A rebuilt voice that still holds a listed name is corrected in code: the same exact replacement, and no second rebuild.
describe("plainVoice", () => {
  const STARS = { name: "Dana Reed ★★★★★", plain: "Dana Reed" };
  const TAGLINE = { name: "Northwind Law - Trial Lawyers", plain: "Northwind Law" };
  const stored = {
    built_at: "2026-11-01T08:00:00Z", post_count: 12, rule: 1,
    platforms: { LinkedIn: { summary: `Warm, and thanks ${STARS.name} by name.`, opening: `Tags ${TAGLINE.name} first.`, phrases: ["proud of the team", STARS.name] } },
    overall: { summary: "Warm.", phrases: [`${TAGLINE.name} wins`] },
    examples: { LinkedIn: [{ text: `Welcome ${STARS.name}.`, date: "2026-10-20", link: null, format: "image" }] },
    thin: { TikTok: 2 },
  };

  it("writes every listed name plainly, wherever a text holds one, and leaves the rest as it was", () => {
    const plain = plainVoice(stored, [STARS, TAGLINE]);
    expect(plain).toEqual({
      built_at: "2026-11-01T08:00:00Z", post_count: 12, rule: 1,
      platforms: { LinkedIn: { summary: "Warm, and thanks Dana Reed by name.", opening: "Tags Northwind Law first.", phrases: ["proud of the team", "Dana Reed"] } },
      overall: { summary: "Warm.", phrases: ["Northwind Law wins"] },
      examples: { LinkedIn: [{ text: "Welcome Dana Reed.", date: "2026-10-20", link: null, format: "image" }] },
      thin: { TikTok: 2 },
    });
    expect(namesInVoice(plain, [STARS, TAGLINE])).toEqual([]);
    // The stored value is not changed in place, and the time it was built stays.
    expect(stored.platforms.LinkedIn.phrases).toEqual(["proud of the team", STARS.name]);
    expect(plain.built_at).toBe(stored.built_at);
  });

  it("changes nothing when no name is listed or none is held", () => {
    expect(plainVoice(stored, [])).toEqual(stored);
    expect(plainVoice(stored, [{ name: "Someone Else ✦", plain: "Someone Else" }])).toEqual(stored);
    expect(plainVoice(null, [STARS])).toBeNull();
  });
});
});
