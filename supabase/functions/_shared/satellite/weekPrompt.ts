// supabase/functions/_shared/satellite/weekPrompt.ts
//
// The planner's prompt for a Satellite site's week (Satellite publisher, spec
// section 3): each post shares one of the site's own articles, cites its A
// id, takes its facts from that article only and links to it in the CTA.
// The reply has the same shape as weekPrompt's (weekPlan.ts), with the format
// held to image or carousel and the reason always "article", so
// parseWeekPlan reads it with opts.articles.

import { WEEKDAYS, type EvidenceItem } from "../calendar/evidence.ts";
import { firstLine, weekDates, type WeekContext } from "../calendar/weekPlan.ts";

/** An article as the planner reads it: its id, date and link, then its title, category, excerpt and body. */
const articleLine = (e: EvidenceItem) => `${e.id} [published ${e.date ?? "recently"}, link ${e.link ?? "none"}]\n${e.text}`;

export function satelliteWeekPrompt(c: WeekContext): string {
  const all = weekDates(c.monday);
  const dates = all.filter((d) => d >= c.firstDate);
  const articles = c.evidence.filter((e) => e.kind === "article");
  const rhythm = c.rhythm.map((r) => `- ${r.platform}: ${r.perWeek} post${r.perWeek === 1 ? "" : "s"}`);
  return [
    `You plan one week of social media posts for ${c.brand}, a website that publishes articles. Each post shares one of its own articles.`,
    c.voiceBlock,
    c.pillars.length ? ["Content pillars:", ...c.pillars.map((p) => `- ${p.name}${p.description ? `: ${p.description}` : ""}`)].join("\n") : "",
    c.languages.length ? `Write in: ${c.languages.join(", ")}.` : "Write in the language the articles are written in.",
    rhythm.length ? ["Posts for this week, per platform (follow it exactly):", ...rhythm].join("\n") : "",
    `Dates you can use: ${dates.map((d) => `${WEEKDAYS[all.indexOf(d)]} ${d}`).join(", ")}.`,
    ["The site's articles, by id:", ...articles.map(articleLine)].join("\n\n"),
    c.avoid.length ? ["Articles the site posted about recently (don't repeat their subjects):", ...c.avoid.map((a) => `- ${a}`)].join("\n") : "",
    c.existing.length ? ["Already on the calendar this week (keep them, and count them toward the platform's posts):", ...c.existing.map((p) => `- ${p.date} ${p.platform}: ${firstLine(p.copy)}`)].join("\n") : "",
    c.recent.length ? ["Posts around this week (don't repeat their openings):", ...c.recent.slice(0, 30).map((p) => `- ${p.date} ${p.platform}: ${firstLine(p.copy)}`)].join("\n") : "",
    "Rules:",
    [
      "- Each article above gets one post on each platform above. Each post is about one article: put its A id, and only that id, in evidence_ids.",
      "- Take facts only from that article's text: no names, numbers, quotes, results or claims that the article does not state.",
      "- The post links to its article: put the article's link in cta.",
      "- format is \"image\" or \"carousel\".",
      "- Write as the site itself: never write \"we\", \"our team\", \"I\" or a personal story, never name a staff member, and say nothing that suggests a real person runs the account.",
      "- No medical, legal or financial promise beyond what the article says.",
      "- Spread the posts over the dates you can use: a platform posts at most once a day, and no date gets a second post before every date has one.",
      "- copy is the full caption, ready to publish. hashtags are a few that suit the article, or none.",
      "- refers_to is {\"what\":\"page\",\"evidence_id\":\"A1\"} with the post's own article id.",
      "- fit is ONE short sentence (under 20 words) on why the article suits the site's readers. Never mention ids or numbers.",
      "- test is always false.",
    ].join("\n"),
    'Reply with JSON only: {"posts":[{"date":"YYYY-MM-DD","platform":"...","format":"image|carousel","posting_time":"HH:MM","pillar":"...","copy":"...","hashtags":["..."],"cta":"...","visual_direction":"one sentence on what the visual shows","reason_type":"article","evidence_ids":["A1"],"fit":"...","refers_to":{"what":"page","evidence_id":"A1"},"test":false}]}',
  ].filter(Boolean).join("\n\n");
}
