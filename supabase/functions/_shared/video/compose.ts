// supabase/functions/_shared/video/compose.ts
//
// A video post, put together (13 Oct: video must follow the client's own
// videos, carry the exact copy and the logo file, and have sound):
//   - the footage: one clip made by the video model from its opening frame
//     and the client's kit (steps.ts), with its own sound, or a filmed clip;
//   - the hook, drawn by the image model in the type of the client's posts on
//     a transparent layer (its words checked), laid over the whole clip;
//   - the client's logo file at its habitual spot.
// ffmpeg joins them at the platform's size in an Anthropic-hosted sandbox
// (sandbox.ts), never on a laptop. This file only writes the script; it is
// free of Deno and network imports so it can be tested.
//
// Since 18 Nov 2026 a video is made in its platform's upload size
// (videoSize.ts): every function here that places something on the frame
// takes the frame's size, and is given VIDEO_SIZE, the vertical frame every
// video had before, when it is not told another.

import { orientationOf, videoFormat } from "./formats.ts";

/** Caption sizes depend on neither the post nor the frame's shape (formats.ts). */
const CAPTION_SIZES = videoFormat({}, "vertical").captions;

/** The vertical frame: every video before 18 Nov 2026, and every video with no stored size (videoSize.ts VERTICAL). */

export const VIDEO_SIZE = { width: 1080, height: 1920 } as const;
/** The hook layer is drawn at this size (multiples of 16, nearest to 9:16) and scaled to VIDEO_SIZE. */
export const CARD_SIZE = { width: 1088, height: 1936 } as const;

/** A frame's size in pixels. */
export interface FrameSize { width: number; height: number }

export const TIMING = {
  /** The hook fades in over this long at the start. */
  fadeIn: 0.4,
} as const;

export interface LogoBox { x: number; y: number; width: number }

/** The closing logo fades in over this long, this long before the end. */
export const LOGO_END = { fade: 0.5, lead: 1.6 } as const;

/**
 * Where the logo file sits in a new video, as in the client's own videos: at
 * one spot of the frame throughout, or centered over the close. Margins keep
 * it clear of the platform's own buttons and captions. The width share is of
 * the frame's shorter side (a vertical frame's width), so a logo is the same
 * size on a landscape frame as on a vertical one.
 */
export function videoLogoBox(at: string, widthShare: number, logoAspect: number, frame: FrameSize = VIDEO_SIZE): LogoBox & { end: boolean } {
  const W = frame.width, H = frame.height;
  const width = Math.round(Math.min(W, H) * Math.min(0.6, Math.max(0.08, widthShare)));
  const height = Math.round(width / Math.max(0.2, logoAspect));
  if (at === "end") return { x: Math.round((W - width) / 2), y: Math.round((H - height) / 2), width, end: true };
  const [v, h] = at.split("-");
  const x = h === "left" ? Math.round(W * 0.06) : h === "right" ? W - width - Math.round(W * 0.06) : Math.round((W - width) / 2);
  const y = v === "bottom" ? Math.round(H * 0.84) - height : Math.round(H * 0.06);
  return { x, y, width, end: false };
}

/** Keep the measured logo, including its optional backing, away from platform controls. */
export function safeVideoLogo<T extends LogoBox & { end: boolean }>(box: T, aspect: number, frame: FrameSize): T {
  const safe = videoFormat({}, orientationOf(frame)).safe;
  const W = frame.width, H = frame.height;
  const left = Math.round(W * safe.left), right = W - Math.round(W * safe.right);
  const top = Math.round(H * safe.top), bottom = H - Math.round(H * safe.bottom);
  const maxW = box.end ? right - left : Math.min(W, H) * 0.24;
  const maxH = box.end ? 2 * Math.min(H / 2 - top, bottom - H / 2) : H * 0.08;
  const width = Math.max(1, Math.min(box.width, Math.floor(maxW), Math.floor(maxH * aspect)));
  const height = Math.round(width / aspect);
  const x = Math.round(box.x + (box.width - width) / 2);
  const y = Math.round(box.y + (box.width / aspect - height) / 2);
  return { ...box, width,
    x: box.end ? Math.round((W - width) / 2) : Math.min(right - width, Math.max(left, x)),
    y: box.end ? Math.round((H - height) / 2) : Math.min(bottom - height, Math.max(top, y)) };
}

/** Where the hook's lettering sits on its transparent layer, in that layer's pixels. */
export interface HookBox { x: number; y: number; width: number; height: number }

/**
 * Where the hook goes on the frame (the frame's pixels): the planned place,
 * read from the plan's description of how the hook looks. The lettering is
 * placed exactly, like the logo file, rather than wherever the image model
 * drew it on its layer (it drew a "lower third" hook across a speaker's face).
 * The bottom fifth of the frame is left to the platform's own captions and
 * buttons; a hook at the top sits below the logo.
 */
export function hookPlacement(box: HookBox, layer: { width: number; height: number }, textStyle: string, logoBottom: number, frame: FrameSize = VIDEO_SIZE): { x: number; y: number; width: number; height: number } {
  const k = frame.width / layer.width;
  let width = Math.round(box.width * k), height = Math.round(box.height * k);
  const maxWidth = Math.round(frame.width * 0.9);
  if (width > maxWidth) { height = Math.round((height * maxWidth) / width); width = maxWidth; }
  const x = Math.round((frame.width - width) / 2);
  const style = textStyle.toLowerCase();
  // "upper" as a place only: uppercase type says how the letters look, not where they go
  // (QA 22 Nov 2026, P53-05: a centered uppercase title was moved under the logo).
  const y = /lower third|bottom|lower part|lower half/.test(style)
    ? Math.round(frame.height * 0.78) - height
    : /\btop\b|\bupper\b(?![- ]?case)/.test(style)
      ? Math.max(Math.round(logoBottom + frame.height * 0.03), Math.round(frame.height * 0.12))
      : Math.round((frame.height - height) / 2);
  return { x, y, width, height };
}

export interface ComposeInput {
  footageUrl: string;
  /** The hook on a transparent PNG, the size of the frame; none when the client's videos carry no text over the footage. */
  overlayUrl?: string;
  /** The hook's lettering on that layer, and where it goes on the frame; without them the layer covers the frame as drawn. */
  hook?: { crop: HookBox; at: { x: number; y: number; width: number } };
  /** A second measured title on the same footage. It replaces the hook halfway to the closing logo or clip end. */
  payoff?: { url: string; box: HookBox };
  /** The client's logo file; none when the client's videos show no logo over the footage. */
  logoUrl?: string;
  /** Where the logo file sits, in the frame's pixels; with end, only over the close. */
  logo?: LogoBox & { end?: boolean };
  /** A signed upload URL for the finished MP4 (Supabase Storage, PUT). */
  uploadUrl: string;
  /** Signed upload URLs for stills of the footage alone, spread across it, read for stray writing. */
  frameUploads?: string[];
  /** Captions of a filmed clip's speech, typeset in the client's caption font (an ASS file, base64). */
  captions?: { assB64: string; fontUrl: string };
  /** The client's own end card, cut from the end of one of its published videos and played after the clip. */
  endCard?: { url: string; seconds: number };
  /** The frame the video is made in (videoSize.ts); VIDEO_SIZE, the vertical frame, when not given. */
  size?: FrameSize;
}

/** Single-quote a value for bash. */
export function shellQuote(value: string): string {
  return `'${value.replace(/'/g, `'"'"'`)}'`;
}

/** Footage filled into the frame: scaled to cover it, centered and cut to it. */
export const fitTo = (f: FrameSize) => `scale=${f.width}:${f.height}:force_original_aspect_ratio=increase,crop=${f.width}:${f.height},setsar=1,fps=30`;

/** The shell test that the end card's source (EC_W by EC_H) has the frame's orientation: tall for a vertical frame, as always. */
function sameOrientation(f: FrameSize): string {
  return f.height > f.width ? `[ "$EC_H" -gt "$EC_W" ]` : f.width > f.height ? `[ "$EC_W" -gt "$EC_H" ]` : `[ "$EC_W" -eq "$EC_H" ]`;
}

/**
 * The bash script that downloads the parts, joins them and uploads the result.
 * Its last line is "COMPOSED <bytes> <seconds> <audio streams> <width>x<height>" on success;
 * any failing command stops it (set -e) with a non-zero exit.
 */
export function composeScript(input: ComposeInput): string {
  const frame = input.size ?? VIDEO_SIZE;
  const FIT = fitTo(frame);
  const inputs = ["-i clip.mp4"];
  let next = 1;
  const hookIn = input.overlayUrl ? next++ : -1;
  if (input.overlayUrl) inputs.push("-loop 1 -i hook.png");
  const payoff = input.overlayUrl ? input.payoff : undefined;
  const payoffIn = payoff ? next++ : -1;
  if (payoff) inputs.push("-loop 1 -i payoff.png");
  const logoIn = input.logoUrl && input.logo ? next++ : -1;
  if (logoIn >= 0) inputs.push("-loop 1 -i logo.png");

  const filter = [`[0:v]${FIT}${input.captions ? ",ass=captions.ass:fontsdir=fonts" : ""},format=yuv420p[base]`];
  let last = "base";
  if (hookIn >= 0) {
    filter.push(input.hook
      ? `[${hookIn}:v]crop=${input.hook.crop.width}:${input.hook.crop.height}:${input.hook.crop.x}:${input.hook.crop.y},scale=${input.hook.at.width}:-1:flags=lanczos,format=rgba,fade=t=in:st=0:d=${TIMING.fadeIn}:alpha=1[hook]`
      : `[${hookIn}:v]scale=${frame.width}:${frame.height},format=rgba,fade=t=in:st=0:d=${TIMING.fadeIn}:alpha=1[hook]`);
    // A sequence shares the available time before the closing logo. The intervals never overlap.
    const until = payoff ? "@SWITCH@" : input.logo?.end && input.logoUrl ? "@END@" : null;
    filter.push(`[${last}][hook]overlay=${input.hook ? `${input.hook.at.x}:${input.hook.at.y}` : "0:0"}:shortest=1${until ? `:enable='lt(t,${until})'` : ""}[v1]`);
    last = "v1";
  }
  if (payoff) {
    const b = payoff.box;
    filter.push(`[${payoffIn}:v]crop=${b.width}:${b.height}:${b.x}:${b.y},format=rgba,fade=t=in:st=@SWITCH@:d=${TIMING.fadeIn}:alpha=1[payoff]`);
    filter.push(`[${last}][payoff]overlay=${b.x}:${b.y}:shortest=1:enable='gte(t,@SWITCH@)*lt(t,@END@)'[revealed]`);
    last = "revealed";
  }
  if (logoIn >= 0 && input.logo) {
    const closing = input.logo.end ? `,fade=t=in:st=@END@:d=${LOGO_END.fade}:alpha=1` : "";
    filter.push(`[${logoIn}:v]scale=${Math.round(input.logo.width)}:-1:flags=lanczos,format=rgba${closing}[logo]`);
    filter.push(`[${last}][logo]overlay=${Math.round(input.logo.x)}:${Math.round(input.logo.y)}:shortest=1${input.logo.end ? ":enable='gte(t,@END@)'" : ""}[v2]`);
    last = "v2";
  }
  filter.push(`[${last}]format=yuv420p[v]`);
  // The end card follows the clip, with its own sound (or silence); added by the script only when it has the frame's orientation.
  // The clip's sound is @CA@: its own track, or silence of its length when it has none (QA 22 Nov 2026, P53-08:
  // [0:a] alone failed every join of a filmed upload with no sound track).
  const endFilter = input.endCard
    ? `;[v]setsar=1[vm];[@CA@]aformat=sample_rates=48000:channel_layouts=stereo[am];[@EC@:v]${FIT},format=yuv420p[ecv];[@ECA@]aformat=sample_rates=48000:channel_layouts=stereo[eca];[vm][am][ecv][eca]concat=n=2:v=1:a=1[vout][aout]`
    : "";

  return [
    "set -euo pipefail",
    "command -v ffmpeg >/dev/null || (apt-get update -qq && apt-get install -y -qq ffmpeg >/dev/null)",
    "W=$(mktemp -d) && cd \"$W\"",
    `curl -fsSL --retry 3 -o clip.mp4 ${shellQuote(input.footageUrl)}`,
    ...(input.overlayUrl ? [`curl -fsSL --retry 3 -o hook.png ${shellQuote(input.overlayUrl)}`] : []),
    ...(payoff ? [`curl -fsSL --retry 3 -o payoff.png ${shellQuote(payoff.url)}`] : []),
    ...(logoIn >= 0 && input.logoUrl ? [`curl -fsSL --retry 3 -o logo.png ${shellQuote(input.logoUrl)}`] : []),
    // The caption font (kept in the app's storage: the sandbox reaches nothing else), and the captions.
    ...(input.captions ? [
      "mkdir -p fonts",
      `curl -fsSL --retry 3 -o fonts/caption.ttf ${shellQuote(input.captions.fontUrl)}`,
      `printf '%s' ${shellQuote(input.captions.assB64)} | base64 -d > captions.ass`,
    ] : []),
    // The end card: the last seconds of one of the client's own videos, used only when that video has the frame's orientation (vertical for a vertical frame).
    ...(input.endCard ? [
      `curl -fsSL --retry 3 -o endsrc.mp4 ${shellQuote(input.endCard.url)}`,
      `EC_W=$(ffprobe -v error -select_streams v:0 -show_entries stream=width -of csv=p=0 endsrc.mp4); EC_H=$(ffprobe -v error -select_streams v:0 -show_entries stream=height -of csv=p=0 endsrc.mp4)`,
      `if ${sameOrientation(frame)}; then ffmpeg -hide_banner -loglevel error -y -sseof -${input.endCard.seconds.toFixed(1)} -i endsrc.mp4 -t ${input.endCard.seconds.toFixed(1)} -c:v libx264 -preset veryfast -crf 16 -c:a aac endcard.mp4 && EC=1; else EC=0; fi`,
      `if [ "\${EC:-0}" = 1 ] && [ "$(ffprobe -v error -select_streams a -show_entries stream=index -of csv=p=0 endcard.mp4 | wc -l)" -lt 1 ]; then EC_SILENT=1; fi`,
      `if [ "\${EC:-0}" = 1 ] && [ "$(ffprobe -v error -select_streams a -show_entries stream=index -of csv=p=0 clip.mp4 | wc -l)" -lt 1 ]; then CLIP_SILENT=1; CLIP_D=$(ffprobe -v error -show_entries format=duration -of csv=p=0 clip.mp4); fi`,
    ] : []),
    // Stills of the footage alone, before anything is laid over it.
    ...(input.frameUploads ?? []).flatMap((url, i, all) => [
      `T=$(ffprobe -v error -show_entries format=duration -of csv=p=0 clip.mp4 | awk '{ printf "%.2f", $1 * ${((i + 0.5) / all.length).toFixed(3)} }')`,
      `ffmpeg -hide_banner -loglevel error -y -ss "$T" -i clip.mp4 -frames:v 1 -vf scale=720:-2 -q:v 3 still${i}.jpg`,
      `curl -fsS --retry 3 -X PUT -H 'Content-Type: image/jpeg' -H 'x-upsert: true' --data-binary @still${i}.jpg ${shellQuote(url)} >/dev/null`,
    ]),
    // A closing logo starts a moment before the footage ends.
    ...(input.logo?.end || payoff ? [`END=$(ffprobe -v error -show_entries format=duration -of csv=p=0 clip.mp4 | awk '{ s = $1 - ${input.logo?.end && input.logoUrl ? LOGO_END.lead : 0}; printf "%.2f", (s < 0 ? 0 : s) }')`] : []),
    `FILTER=${shellQuote(filter.join(";"))}`,
    ...(input.logo?.end || payoff ? ['FILTER="${FILTER//@END@/$END}"'] : []),
    ...(payoff ? [
      `SWITCH=$(awk -v end="$END" 'BEGIN { printf "%.3f", end / 2 }')`,
      'FILTER="${FILTER//@SWITCH@/$SWITCH}"',
    ] : []),
    ...(input.endCard ? [
      // With an end card of the frame's orientation, the clip and the card are joined; otherwise the clip stands alone.
      `if [ "\${EC:-0}" = 1 ]; then ECIN="-i endcard.mp4"; ECN=${inputs.length}; if [ "\${EC_SILENT:-0}" = 1 ]; then ECIN="$ECIN -f lavfi -t ${input.endCard.seconds.toFixed(1)} -i anullsrc=r=48000:cl=stereo"; ECA="$((ECN + 1)):a"; CAN=$((ECN + 2)); else ECA="$ECN:a"; CAN=$((ECN + 1)); fi; if [ "\${CLIP_SILENT:-0}" = 1 ]; then ECIN="$ECIN -f lavfi -t $CLIP_D -i anullsrc=r=48000:cl=stereo"; CA="$CAN:a"; else CA="0:a"; fi; END_F=${shellQuote(endFilter)}; END_F="\${END_F//@EC@/$ECN}"; END_F="\${END_F//@CA@/$CA}"; FILTER="$FILTER\${END_F//@ECA@/$ECA}"; MAPS='-map [vout] -map [aout]'; else ECIN=""; MAPS='-map [v] -map 0:a?'; fi`,
    ] : [`ECIN=""; MAPS='-map [v] -map 0:a?'`]),
    // The maps hold brackets; no file name may stand in for them.
    "set -f",
    [
      "ffmpeg -hide_banner -loglevel error -y",
      inputs.join(" "),
      "$ECIN",
      `-filter_complex "$FILTER"`,
      // The footage's own sound, when it has one.
      `$MAPS -c:v libx264 -preset medium -crf 18 -pix_fmt yuv420p -r 30 -c:a aac -b:a 160k${input.endCard ? "" : " -shortest"} -movflags +faststart out.mp4`,
    ].join(" "),
    `curl -fsS --retry 3 -X PUT -H 'Content-Type: video/mp4' -H 'x-upsert: true' --data-binary @out.mp4 ${shellQuote(input.uploadUrl)} >/dev/null`,
    // The finished file's frame ends the line, for the final check (review.ts): the sandbox hands back only the last line (sandbox.ts).
    `echo "COMPOSED $(stat -c %s out.mp4) $(ffprobe -v error -show_entries format=duration -of csv=p=0 out.mp4) $(ffprobe -v error -select_streams a -show_entries stream=index -of csv=p=0 out.mp4 | wc -l) $(ffprobe -v error -select_streams v:0 -show_entries stream=width,height -of csv=s=x:p=0 out.mp4)"`,
  ].join("\n");
}

/** Stills taken from each of a client's own videos, to learn how its videos look. */
export const STYLE_FRAMES = 8;

/**
 * The bash script that takes STYLE_FRAMES stills, spread evenly, from each of
 * the client's own videos and uploads each. Its last line is "FRAMES <count>".
 */
export function framesScript(videos: Array<{ sourceUrl: string; uploads: string[] }>): string {
  const lines = [
    "set -euo pipefail",
    "command -v ffmpeg >/dev/null || (apt-get update -qq && apt-get install -y -qq ffmpeg >/dev/null)",
    "W=$(mktemp -d) && cd \"$W\"",
  ];
  let count = 0;
  videos.forEach((v, i) => {
    lines.push(`curl -fsSL --retry 3 -o v${i}.mp4 ${shellQuote(v.sourceUrl)}`, `D=$(ffprobe -v error -show_entries format=duration -of csv=p=0 v${i}.mp4)`);
    v.uploads.forEach((url, j) => {
      lines.push(
        `T=$(awk -v d="$D" 'BEGIN { printf "%.2f", d * ${((j + 0.5) / v.uploads.length).toFixed(4)} }')`,
        `ffmpeg -hide_banner -loglevel error -y -ss "$T" -i v${i}.mp4 -frames:v 1 -vf scale=540:-2 -q:v 4 f${i}_${j}.jpg`,
        `curl -fsS --retry 3 -X PUT -H 'Content-Type: image/jpeg' -H 'x-upsert: true' --data-binary @f${i}_${j}.jpg ${shellQuote(url)} >/dev/null`,
      );
      count++;
    });
  });
  lines.push(`echo "FRAMES ${count}"`);
  return lines.join("\n");
}

/** Whether the sandbox's reply says every still was taken and uploaded. */
export function parseFrames(reply: string, count: number): boolean {
  const m = /FRAMES\s+(\d+)/.exec(reply);
  return !!m && Number(m[1]) === count;
}

/**
 * The sandbox's reply, read: the finished file's size, length and audio
 * streams, and its frame when the join reported it (a join started before 16
 * Dec 2026 did not), or null when it did not finish.
 */
export function parseComposed(reply: string): { bytes: number; seconds: number; audio: number; width?: number; height?: number } | null {
  const m = /COMPOSED\s+(\d+)\s+([\d.]+)\s+(\d+)(?:\s+(\d+)x(\d+))?/.exec(reply);
  if (!m) return null;
  const bytes = Number(m[1]), seconds = Number(m[2]), audio = Number(m[3]);
  if (!(bytes > 10_000 && seconds > 3)) return null;
  return m[4] ? { bytes, seconds, audio, width: Number(m[4]), height: Number(m[5]) } : { bytes, seconds, audio };
}

/** How many stills of the footage are read for stray writing. */
export const FOOTAGE_STILLS = 4;

/**
 * The instruction for reading the footage's stills (the opening frame before
 * the clip is ordered, and four stills of the clip after it). It names no
 * words to let through. Since 18 Nov 2026 it asks for each piece of writing
 * and two facts about it, and writingCounts decides: a city or street scene
 * always has far-off signs no viewer can read, and counting those threw away
 * three good opening frames in a row, so no video was made.
 */
export function footageTextPrompt(): string {
  return "These are stills from the footage of a social video, before any title or logo is laid over it. The video is watched full screen on a phone. " +
    "List every piece of writing anywhere in them: letters, words, numbers, labels on screens, dashboards or charts, signs, captions, logos or watermarks, garbled ones included. " +
    "Give two facts for each. legible: true when a viewer at that size could read it, or could see its letters or digits, garbled or not; false only when it is too small for any letter to be made out. " +
    "far: true only when it is a small detail of the distant background, such as a road sign far down a street or a lit sign on a far-off building; false when it is on the subject, in the foreground or the middle ground, on a screen, or laid over the picture. " +
    "mark: true only when it is a small maker's mark on an object, such as a stamp or embossing on a key tag, a logo on a shoe or a zip, or a badge on a bag, too small for a viewer watching full screen to read what it says; false for anything on a screen, sign, label, page, packaging, clothing slogan or caption, and for any writing a viewer could read. " +
    'Reply with JSON only: {"writing": [{"what": "what it is and where", "legible": true or false, "far": true or false, "mark": true or false}]}, with an empty list when there is none.';
}

/** One piece of writing the check saw in the footage's stills. */
export interface FootageMark { what: string; legible: boolean; far: boolean; mark?: boolean }

/**
 * Whether a piece of writing ends the footage. Everything counts except a
 * detail of the distant background too small for any letter to be made out,
 * and a small maker's mark on an object (a stamp, a badge, a logo on a shoe)
 * too small to read: a viewer cannot read either, the title is not laid
 * against it as lettering, and the video model has no letters there to
 * garble. A fact the answer left out counts against the footage.
 */
export function writingCounts(mark: { legible?: unknown; far?: unknown; mark?: unknown }): boolean {
  // A small maker's mark on an object no viewer can read (29 Nov 2026: a stamp on a key tag threw away Bader Law's
  // finished clip) is let through as well.
  return !(mark.legible === false && mark.far === true) && mark.mark !== true;
}

/**
 * The answer about the footage's stills, or null when it gives none.
 * writing and where: the writing that counts (writingCounts); left: what was
 * seen and let through, kept with the job so staff can see it.
 */
export function parseFootageText(text: string): { writing: boolean; where: string; left: string } | null {
  const a = text.indexOf("{"), b = text.lastIndexOf("}");
  if (a < 0 || b <= a) return null;
  let list: unknown;
  try { list = JSON.parse(text.slice(a, b + 1))?.writing; } catch { return null; }
  if (!Array.isArray(list)) return null;
  const counted: string[] = [], left: string[] = [];
  for (const m of list) {
    if (!m || typeof m !== "object") return null;
    const what = String((m as { what?: unknown }).what ?? "").trim() || "writing";
    (writingCounts(m as FootageMark) ? counted : left).push(what);
  }
  return { writing: counted.length > 0, where: counted.join("; "), left: left.join("; ") };
}

/** A spoken word and when it is said, in seconds from the clip's start. */
export interface SpokenWord { word: string; start: number; end: number }

/**
 * The script that takes a filmed clip's sound for transcription: mono, 16 kHz,
 * small enough to send on. Its last line is "AUDIO <bytes> <seconds>".
 */
export function audioScript(input: { clipUrl: string; uploadUrl: string }): string {
  return [
    "set -euo pipefail",
    "command -v ffmpeg >/dev/null || (apt-get update -qq && apt-get install -y -qq ffmpeg >/dev/null)",
    "W=$(mktemp -d) && cd \"$W\"",
    `curl -fsSL --retry 3 -o clip ${shellQuote(input.clipUrl)}`,
    "ffmpeg -hide_banner -loglevel error -y -i clip -vn -ac 1 -ar 16000 -b:a 48k audio.mp3",
    `curl -fsS --retry 3 -X PUT -H 'Content-Type: audio/mpeg' -H 'x-upsert: true' --data-binary @audio.mp3 ${shellQuote(input.uploadUrl)} >/dev/null`,
    `echo "AUDIO $(stat -c %s audio.mp3) $(ffprobe -v error -show_entries format=duration -of csv=p=0 clip)"`,
  ].join("\n");
}

/** The audio script's answer: the stored sound and the clip's length, or null when it did not finish. */
export function parseAudio(reply: string): { bytes: number; seconds: number } | null {
  const m = /AUDIO (\d+) ([\d.]+)/.exec(reply);
  return m ? { bytes: Number(m[1]), seconds: Number(m[2]) } : null;
}

/** "#rrggbb" as an ASS colour (&HAABBGGRR). */
function assColor(hex: string, alpha = "00"): string {
  const h = /^#([0-9a-f]{6})$/i.exec(hex)?.[1] ?? "ffffff";
  return `&H${alpha}${h.slice(4, 6)}${h.slice(2, 4)}${h.slice(0, 2)}`.toUpperCase();
}

/** Text safe inside an ASS line. */
function assText(t: string): string {
  return t.replace(/[{}\\]/g, "").replace(/\s+/g, " ").trim();
}

/** How heavy the caption type is, from how the client's captions look. */
export function captionWeight(style: string): number {
  const s = style.toLowerCase();
  return /black|heavy|extra ?bold|ultra/.test(s) ? 900 : /semi ?bold|medium/.test(s) ? 600 : /bold|thick|chunky/.test(s) ? 800 : 700;
}

/**
 * Captions of a filmed clip's speech, as an ASS file for the video's frame (1080x1920 unless given),
 * typeset the way the client's own videos caption speech: a few words at a
 * time (or a line), in its caption colour, the spoken word lit in its
 * highlight colour when its videos do that.
 */
/**
 * The family name a Google Fonts file of this weight carries: regular and bold
 * are styles of the family, every other weight is a family of its own
 * ("Montserrat ExtraBold"). The captions must name it exactly or the type falls back.
 */
export function captionFontName(family: string, weight: number): { name: string; bold: boolean } {
  const named: Record<number, string> = { 100: "Thin", 200: "ExtraLight", 300: "Light", 500: "Medium", 600: "SemiBold", 800: "ExtraBold", 900: "Black" };
  return weight === 700 ? { name: family, bold: true } : weight === 400 ? { name: family, bold: false } : { name: `${family} ${named[weight] ?? "Bold"}`, bold: false };
}

export function captionsAss(words: SpokenWord[], f: { captions: "none" | "words" | "lines"; caption_style: string; caption_font: string; caption_color: string; highlight_color: string; caption_position: string; caption_y?: number }, breaks: number[] = [], frame: FrameSize = VIDEO_SIZE, avoid: Array<{y: number; height: number}> = []): string {
  // Sizes and margins are set for the vertical frame and scaled to the frame's own: by its shorter side, its height and its width.
  const H = frame.height, W = frame.width;
  const across = Math.min(W, H) / VIDEO_SIZE.width, down = H / VIDEO_SIZE.height, side = W / VIDEO_SIZE.width;
  const style = f.caption_style.toLowerCase();
  const upper = /upper ?case|all caps|capitals/.test(style);
  const perChunk = f.captions === "lines" ? 6 : 3;
  const chunks: SpokenWord[][] = [];
  let current: SpokenWord[] = [];
  for (const w of words.filter((x) => assText(x.word))) {
    const gap = current.length ? w.start - current[current.length - 1].end : 0;
    // A caption never runs across a sentence: word timings carry no punctuation, so the transcript's own segments mark where sentences start.
    const newSentence = breaks.some((b) => b > current[0]?.start + 0.01 && b <= w.start + 0.01);
    if (current.length && (current.length >= perChunk || gap > 0.6 || newSentence || /[.!?]$/.test(current[current.length - 1].word))) { chunks.push(current); current = []; }
    current.push(w);
  }
  if (current.length) chunks.push(current);
  // Read on a phone (16 Dec 2026): the sizes are the format table's, as shares of the frame's shorter side (formats.ts).
  const size = Math.round((f.captions === "lines" ? CAPTION_SIZES.lines : CAPTION_SIZES.words) * Math.min(W, H));
  // Where the client's own captions sit, when measured; else from where they are said to sit.
  let [alignment, marginV] = typeof f.caption_y === "number"
    ? [2, Math.max(Math.round(60 * down), Math.round((1 - f.caption_y) * H - size * 0.6))]
    : f.caption_position === "top" ? [8, Math.round(300 * down)] : f.caption_position === "middle" ? [5, 0] : f.caption_position === "bottom" ? [2, Math.round(330 * down)] : [2, Math.round(420 * down)];
  const safe = videoFormat({}, orientationOf(frame)).safe;
  const marginSide = Math.max(Math.round(90 * side), Math.round(safe.right * W));
  const top = Math.round(safe.top * H), bottom = H - Math.round(safe.bottom * H);
  const band = Math.ceil(size * 2.5), gap = Math.round(0.02 * H);
  const clamp = (v: number) => Math.max(top, Math.min(v, bottom - band));
  const wanted = clamp(alignment === 8 ? marginV : alignment === 5 ? Math.round((H - band) / 2) : H - marginV - band);
  const positions = [wanted, ...avoid.flatMap(b => [clamp(b.y - gap - band), clamp(b.y + b.height + gap)])];
  const overlap = (v: number) => avoid.reduce((n,b) => n + Math.max(0, Math.min(v+band, b.y+b.height+gap) - Math.max(v, b.y-gap)), 0);
  const best = positions.sort((a,b) => overlap(a)-overlap(b) || Math.abs(a-wanted)-Math.abs(b-wanted))[0];
  if (alignment === 8) marginV = best;
  else if (alignment !== 5 || best !== Math.round((H - band) / 2)) {
    alignment = 2;
    marginV = H - best - band;
  }
  const font = captionFontName(f.caption_font, captionWeight(f.caption_style));
  const t = (x: number) => {
    const cs = Math.max(0, Math.round(x * 100));
    const h = Math.floor(cs / 360000), m = Math.floor((cs % 360000) / 6000), sec = Math.floor((cs % 6000) / 100), c = cs % 100;
    return `${h}:${String(m).padStart(2, "0")}:${String(sec).padStart(2, "0")}.${String(c).padStart(2, "0")}`;
  };
  const say = (w: string) => (upper ? assText(w).toUpperCase() : assText(w));
  const lines: string[] = [];
  for (const chunk of chunks) {
    if (f.highlight_color && f.captions === "words") {
      // The chunk stays on screen; the word being said lights up.
      chunk.forEach((w, i) => {
        const end = i + 1 < chunk.length ? chunk[i + 1].start : w.end;
        // An override colour closes with "&" ({\\c&HBBGGRR&}); without it the colour is ignored.
        const text = chunk.map((x, j) => (j === i ? `{\\c${assColor(f.highlight_color)}&}${say(x.word)}{\\c${assColor(f.caption_color)}&}` : say(x.word))).join(" ");
        lines.push(`Dialogue: 0,${t(w.start)},${t(Math.max(end, w.start + 0.05))},Cap,,0,0,0,,${text}`);
      });
    } else {
      lines.push(`Dialogue: 0,${t(chunk[0].start)},${t(chunk[chunk.length - 1].end)},Cap,,0,0,0,,${chunk.map((x) => say(x.word)).join(" ")}`);
    }
  }
  return [
    "[Script Info]",
    "ScriptType: v4.00+",
    `PlayResX: ${W}`,
    `PlayResY: ${H}`,
    "WrapStyle: 0",
    "ScaledBorderAndShadow: yes",
    "",
    "[V4+ Styles]",
    "Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding",
    `Style: Cap,${font.name},${size},${assColor(f.caption_color)},${assColor(f.caption_color)},&H00000000,&H78000000,${font.bold ? -1 : 0},0,0,0,100,100,0,0,1,${/no (outline|stroke|shadow)/.test(style) ? 0 : 4},${/shadow/.test(style) ? 3 : 1},${alignment},${marginSide},${marginSide},${marginV},1`,
    "",
    "[Events]",
    "Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text",
    ...lines,
    "",
  ].join("\n");
}
