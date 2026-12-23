// Resolve the post's direction before the opening still and the paid clip.
// The image and footage models receive the medium. Only the title renderer
// receives the words, so they cannot be painted into the background.
import type { Brief } from "../canva/options.ts";

type Request = { visual_direction?: string | null; note?: string | null; footage_path?: string | null };
const styles: [RegExp, string][] = [
  [/\b(?:watercolou?r|aquarelle)\b/i, "watercolor illustration"],
  [/\b(?:stop[ -]?motion|claymation)\b/i, "stop-motion animation"],
  [/\b3[dD][ -](?:motion|illustration|animation|render(?:ing)?|animated|cartoon)\b/i, "3D animation"],
  [/\b(?:illustrat(?:ed|ion|ions|ive)|hand[ -]drawn|cartoon|2[dD][ -]animat(?:ed|ion))\b/i, "hand-drawn illustration"],
  [/\b(?:animated|animation)\b(?![ -]+(?:text|type|captions?|titles?|lettering|overlay|headlines?|logo|subtitles?)\b)/i, "animation"],
  [/\b(?:photoreal(?:ism|istic)|live[ -]action|photograph(?:ic|y)?)\b/i, "live action"],
];
const quotes = /“([^”\n]+)”|‘(.+?)’(?=\s|[.,!?;:]|$)|"([^"\n]+)"|(?:^|[\s:])'(.+?)'(?=\s|[.,!?;:]|$)/gu;
function medium(text: string): string | undefined {
  const source = text.replace(quotes, " ").replace(
    /\b(?:no|not|avoid|without|instead of)\s+(?:(?:a|an|any|the)\s+)?(?:(?:[23]d|clay|watercolou?r|animated|hand[ -]drawn)\s+)?(?:live[ -]action|stop[ -]motion|hand[ -]drawn|\w+)/gi, "",
  );
  return styles.find(([re]) => re.test(source))?.[1];
}

type Line = { text: string; final: boolean };
function onScreen(source: string): Line[] {
  const lines: Line[] = [];
  let previous = 0;
  let replacing: boolean | undefined;
  for (const found of source.matchAll(quotes)) {
    const part = source.slice(previous, found.index).slice(-105);
    previous = found.index + found[0].length;
    const label = /\b(?:text|on[ -]screen|title|caption|hook|headline|super|overlay|tagline|payoff|punchline|closing line|final line|end card|reads?|ends? (?:with|on)|build(?:s|ing)? to)\b/i;
    const text = (found[1] ?? found[2] ?? found[3] ?? found[4]).trim().replace(/\s+/g, " ");
    if (replacing !== undefined && /^\s*(?:with|to|→|instead)\s*$/i.test(part)) {
      if (text) lines.push({ text, final: replacing });
      replacing = undefined;
      continue;
    }
    const final = /\b(?:payoff|punchline|closing|end|ends|final|build(?:s|ing)? to|reveal)\b/i.test(part);
    if (/\b(?:replace|change|swap)\b/i.test(part) && label.test(part)) {
      replacing = final;
      continue;
    }
    replacing = undefined;
    if (/\b(?:remove|drop|avoid|omit|without|delete|replace|no|do not use)\s+(?:the\s+)?(?:on[ -]screen\s+)?(?:text|title|headline|line|caption|words?|copy)\s*:?\s*$/i.test(part)) continue;
    if (!label.test(part) && !(lines.length && /^\s*[,;→-]?\s*(?:then|followed by|→)\s*$/i.test(part))) continue;
    if (/\b(?:dialogue|says?|speak(?:s|ing)?|replace|remove|delete|avoid|instead of)\s*:?\s*$/i.test(part)) continue;
    if (text) lines.push({ text, final });
  }
  return lines;
}

const key = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
function lockedTitle(headline: string[], lines: Line[]): string[] {
  if (!headline.length || !lines.length) return headline;
  const exact = lines.map(l => l.text);
  if (exact.length > 2 || exact.some(s => s.length > 140 || s.split(" ").length > 12)) {
    throw new Error("The quoted video copy needs at most two short lines. Shorten it before ordering footage.");
  }
  if (lines.length !== 1 || !lines[0].final) return exact;
  const hook = headline[0].trim();
  const payoff = key(exact[0]);
  // Preserve a distinct lead-in only when there is room. Never rewrite a quote to fit.
  if (!hook || key(hook).includes(payoff) || payoff.includes(key(hook)) || (hook + " " + exact[0]).split(/\s+/).length > 12) return exact;
  return [hook, exact[0]];
}

const prefix = "Visual medium: ";
export function directedMedium(brief: string): string | undefined {
  return styles.find(([,style]) => brief.startsWith(prefix + style + "."))?.[1];
}

export function planningRules(req: Request): string {
  if (req.footage_path) return "";
  const style = medium(req.note || "") ?? medium(req.visual_direction || "");
  return "\n" + (style ? "Keep the entire shot in " + style + ", including its opening frame. " : "") +
    "When the brief specifies on-screen words, preserve them verbatim. If the video uses two lines, the first appears alone, then the second replaces it. " +
    "Write a complete thought for each. Keep the payoff in the post's own words. Leave the subject clear of both titles. Never force a shorter line by breaking grammar.";
}

export function directVideo(brief: Brief, req: Request): Brief {
  if (req.footage_path) return brief;
  const note = req.note || "", visual = req.visual_direction || "";
  const revised = onScreen(note);
  const remove = /\b(?:remove|drop|avoid|without|delete|replace|no|do not use)\s+(?:the\s+)?(?:on[ -]screen\s+)?(?:text|title|headline|line|caption|words?|copy)\b/i.test(note);
  const textless = /\b(?:no|without|remove all)\s+(?:on[ -]screen\s+)?(?:text|titles?|lettering)\b/i.test(note || visual);
  const headline = textless ? [] : lockedTitle(brief.headline, revised.length || remove ? revised : onScreen(visual));
  const style = medium(note) ?? medium(visual);
  const raw = brief.footage || brief.picture;
  if (!style || directedMedium(raw) === style) return { ...brief, headline };
  const scene = style === "live action" ? raw : raw.replace(/\b(?:photorealistic|photo-realistic|live[ -]action|photographic)\s+/gi, "");
  const footage = prefix + style + ". Keep this rendering style from the first frame through the last. " + scene;
  return { ...brief, headline, footage, picture: footage };
}
