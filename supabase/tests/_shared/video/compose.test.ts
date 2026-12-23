import { execFileSync } from "node:child_process";
import { describe, it, expect } from "vitest";
import { safeVideoLogo, VIDEO_SIZE, audioScript, captionFontName, captionWeight, captionsAss, framesScript, parseAudio, parseFrames, videoLogoBox, composeScript, footageTextPrompt, hookPlacement, parseComposed, parseFootageText, shellQuote, writingCounts } from "../../../functions/_shared/video/compose";
import { filmedNeed, parseShotBrief, parseVideoBriefs, parseVideoStyle, sceneLettering, shotBriefPrompt, videoPlannerPrompt, videoStylePrompt } from "../../../functions/_shared/canva/options";

describe("video assembly", () => {
  const script = composeScript({
    footageUrl: "https://s/f.mp4", overlayUrl: "https://s/hook.png", logoUrl: "https://s/logo.png",
    logo: { x: 365, y: 92, width: 349 }, uploadUrl: "https://s/upload?token=a'b",
  });
  it("lays the hook and the logo file over the footage at 1080x1920 and keeps the footage's sound", () => {
    expect(script).toContain("-o clip.mp4 'https://s/f.mp4'");
    expect(script).toContain("-o hook.png 'https://s/hook.png'");
    expect(script).toContain("-o logo.png 'https://s/logo.png'");
    expect(script).toContain("scale=1080:1920");
    expect(script).toContain("overlay=365:92");
    expect(script).toContain("MAPS='-map [v] -map 0:a?'");
    expect(script).toContain("--data-binary @out.mp4 'https://s/upload?token=a'\"'\"'b'");
    expect(script.split("\n").pop()).toMatch(/^echo "COMPOSED /);
  });
  it("quotes values for bash", () => {
    expect(shellQuote("a'b")).toBe(`'a'"'"'b'`);
  });
  it("accepts only a real finished file, and reports its sound", () => {
    expect(parseComposed("COMPOSED 7006274 8.000000 1")).toEqual({ bytes: 7006274, seconds: 8, audio: 1 });
    // 16 Dec 2026: the finished frame ends the line, the only line the sandbox hands back (sandbox.ts).
    expect(parseComposed("COMPOSED 7006274 8.000000 1 1080x1920")).toEqual({ bytes: 7006274, seconds: 8, audio: 1, width: 1080, height: 1920 });
    expect(parseComposed("FAILED: curl: (22)")).toBeNull();
    expect(parseComposed("COMPOSED 12 0.1 0")).toBeNull();
  });
});

describe("video briefs", () => {
  const library = ["a.jpg", "b.jpg"];
  it("keeps options with a hook, how it looks and a written shot, and no length of their own", () => {
    const text = JSON.stringify({ options: [
      { posts: [2], layout: "statement", headline: ["AI answers changed search"], text: "bold white sans-serif with a soft cyan glow, centered", footage: "A glass prism turns slowly on a navy stage while light splits into blue beams; the camera pushes in.", seconds: 30 },
      { headline: ["x"], text: "y", footage: "short" },
    ] });
    const briefs = parseVideoBriefs(text, library);
    expect(briefs).toHaveLength(1);
    expect(briefs[0].headline).toEqual(["AI answers changed search"]);
    expect(briefs[0].text_style).toContain("cyan glow");
    expect(briefs[0].refs).toEqual(["b.jpg"]);
    // Every clip is 8 seconds (_shared/video/clip.ts CLIP): a length in the reply is not kept.
    expect(briefs[0]).not.toHaveProperty("seconds");
  });
  it("asks for footage in the client's own video style, free of text, logos and people, with the hook over it", () => {
    const p = videoPlannerPrompt({ brand: "Moburst", platform: "Instagram", copy: "c", voice: null, visual: "a robot scans cards", count: 3, postCount: 13, recent: "" });
    expect(p).toContain("vertical video post (9:16)");
    expect(p).toContain("one continuous 8-second shot of footage with sound");
    expect(p).not.toContain("seconds\":");
    expect(p).toContain("The post's planned visual: a robot scans cards");
    expect(p).toMatch(/footage: .*no lettering.*logos.*no real or identifiable person/);
  });
});

describe("footage stills", () => {
  it("keeps stills of the footage alone, spread across it, before anything is laid over it", () => {
    const script = composeScript({
      footageUrl: "https://s/f.mp4", overlayUrl: "https://s/hook.png", logoUrl: "https://s/logo.png",
      logo: { x: 1, y: 2, width: 3 }, uploadUrl: "https://s/up", frameUploads: ["https://s/s0", "https://s/s1"],
    });
    expect(script).toContain("$1 * 0.250");
    expect(script).toContain("$1 * 0.750");
    expect(script).toContain("@still1.jpg 'https://s/s1'");
    expect(script.indexOf("still0.jpg")).toBeLessThan(script.indexOf("-filter_complex"));
  });
  it("asks about every piece of writing, garbled or not, and reads the answer", () => {
    expect(footageTextPrompt()).toMatch(/labels on screens, dashboards or charts.*garbled/);
    expect(parseFootageText('{"writing": [{"what": "labels on the dashboard panels", "legible": true, "far": false}]}'))
      .toEqual({ writing: true, where: "labels on the dashboard panels", left: "" });
    expect(parseFootageText('{"writing": []}')).toEqual({ writing: false, where: "", left: "" });
    expect(parseFootageText('Here it is: {"writing": []} as asked.')).toEqual({ writing: false, where: "", left: "" });
    // An answer in no form the check asked for says nothing about the footage.
    expect(parseFootageText("no idea")).toBeNull();
    expect(parseFootageText('{"writing": false, "where": ""}')).toBeNull();
    expect(parseFootageText('{"writing": ["a sign"]}')).toBeNull();
    expect(parseFootageText('{"writing": [')).toBeNull();
  });
  it("lets through only far-off background writing too small to make out", () => {
    expect(writingCounts({ legible: false, far: true })).toBe(false);
    expect(writingCounts({ legible: true, far: true })).toBe(true);
    expect(writingCounts({ legible: false, far: false })).toBe(true);
    expect(writingCounts({ legible: true, far: false })).toBe(true);
    // A fact left out, or given as anything but true or false, counts against the footage.
    expect(writingCounts({ far: true })).toBe(true);
    expect(writingCounts({ legible: false })).toBe(true);
    expect(writingCounts({ legible: "false", far: "true" })).toBe(true);
    expect(writingCounts({})).toBe(true);
  });
  // Bader Law, 29 Nov 2026: a finished clip of a resistance band on a bench was thrown away for the stamp on a key tag.
  it("lets through a small maker's mark no viewer can read, and nothing else on the subject", () => {
    expect(footageTextPrompt()).toContain("mark: true only when it is a small maker's mark on an object");
    const seen = parseFootageText(JSON.stringify({ writing: [
      { what: "small stamped marking on the red leather key tag on the bench", legible: true, far: false, mark: true },
    ] }));
    expect(seen).toEqual({ writing: false, where: "", left: "small stamped marking on the red leather key tag on the bench" });
    expect(writingCounts({ legible: true, far: false, mark: false })).toBe(true);
    expect(writingCounts({ legible: true, far: false, mark: "true" })).toBe(true);
    const screen = parseFootageText(JSON.stringify({ writing: [
      { what: "stamp on a key tag", legible: false, far: false, mark: true },
      { what: "numbers on the laptop screen", legible: true, far: false, mark: false },
    ] }));
    expect(screen).toEqual({ writing: true, where: "numbers on the laptop screen", left: "stamp on a key tag" });
  });
  it("passes a street scene whose only writing is far-off signs, and keeps what it let through", () => {
    const seen = parseFootageText(JSON.stringify({ writing: [
      { what: "road signs where the road curves, mid-distance", legible: false, far: true },
      { what: "a small lit sign on a distant tower", legible: false, far: true },
    ] }));
    expect(seen).toEqual({ writing: false, where: "", left: "road signs where the road curves, mid-distance; a small lit sign on a distant tower" });
  });
  it("refuses footage when one piece of writing can be made out, whatever else is far off", () => {
    const seen = parseFootageText(JSON.stringify({ writing: [
      { what: "a far road sign", legible: false, far: true },
      { what: "a readable sign over the road", legible: true, far: true },
      { what: "garbled letters on a screen in the foreground", legible: false, far: false },
      { legible: true, far: false },
    ] }));
    expect(seen).toEqual({ writing: true, where: "a readable sign over the road; garbled letters on a screen in the foreground; writing", left: "a far road sign" });
  });
});

describe("filmed clips", () => {
  it("plans only the hook over a filmed clip, clear of the speaker's face", () => {
    const p = videoPlannerPrompt({ brand: "Bader Law", platform: "Instagram", copy: "c", voice: null, count: 2, postCount: 13, recent: "", filmed: "it needs Seth Bader on camera" });
    expect(p).toContain("this post was filmed because it needs Seth Bader on camera");
    expect(p).toContain("faces and the main subject stay clear");
    expect(p).not.toContain("- footage:");
    const briefs = parseVideoBriefs(JSON.stringify({ options: [{ posts: [1], headline: ["Insurance called already?"], text: "bold white caps with a soft shadow, lower third" }] }), ["a.jpg"], { filmed: true });
    expect(briefs).toHaveLength(1);
    expect(parseVideoBriefs(JSON.stringify({ options: [{ posts: [1], headline: ["Insurance called already?"], text: "bold white caps with a soft shadow, lower third" }] }), ["a.jpg"])).toHaveLength(0);
  });
});

describe("hook placement", () => {
  const layer = { width: 1088, height: 1936 };
  const box = { x: 100, y: 900, width: 888, height: 200 };
  it("puts a lower-third hook above the platform's bottom fifth, centered, wherever the model drew it", () => {
    const at = hookPlacement(box, layer, "bold white caps with a soft shadow, lower third", 200);
    expect(at.y + at.height).toBe(Math.round(VIDEO_SIZE.height * 0.78));
    expect(at.x).toBe(Math.round((VIDEO_SIZE.width - at.width) / 2));
  });
  it("puts a top hook below the logo, and a centered one in the middle", () => {
    expect(hookPlacement(box, layer, "set at the top of the frame", 400).y).toBe(Math.round(400 + VIDEO_SIZE.height * 0.03));
    const c = hookPlacement(box, layer, "centered over the footage", 200);
    expect(c.y).toBe(Math.round((VIDEO_SIZE.height - c.height) / 2));
  });
  it("keeps a centered title described as uppercase in the middle, and still reads an upper third as the top", () => {
    // QA 22 Nov 2026 (P53-05): "upper" matched "uppercase", so a centered title sat under the logo.
    const middle = Math.round((VIDEO_SIZE.height - hookPlacement(box, layer, "centered", 200).height) / 2);
    for (const style of ["Bold white uppercase sans-serif, centered", "upper-case serif, centered", "all upper case letters in the middle"]) {
      expect(hookPlacement(box, layer, style, 200).y).toBe(middle);
    }
    const top = Math.round(400 + VIDEO_SIZE.height * 0.03);
    expect(hookPlacement(box, layer, "uppercase type in the upper third", 400).y).toBe(top);
    expect(hookPlacement(box, layer, "UPPERCASE, at the top", 400).y).toBe(top);
  });
  it("crops the lettering out of its layer and overlays it at its place", () => {
    const script = composeScript({
      footageUrl: "https://s/f.mp4", overlayUrl: "https://s/hook.png", logoUrl: "https://s/logo.png",
      logo: { x: 1, y: 2, width: 3 }, uploadUrl: "https://s/up", hook: { crop: box, at: { x: 90, y: 1200, width: 880 } },
    });
    expect(script).toContain("crop=888:200:100:900,scale=880:-1");
    expect(script).toContain("overlay=90:1200:shortest=1");
  });
});

describe("videos in the client's own video style", () => {
  const style = parseVideoStyle(JSON.stringify({
    format: "cinematic reels of fictional footballers in club kits", subjects: "one or two players in a purple-lit tunnel",
    shots: "slow close-ups, 2 to 3 s each, hard cuts", camera: "slow push-in", look: "deep purple, low key", people: "fictional",
    on_screen_text: "none", text_style: "", logo: "none", sound: "low drone and crowd", other_formats: "",
  }))!;
  it("reads the style, and plans from stills of the client's videos with made-up players and no text", () => {
    expect(style.people).toBe("fictional");
    expect(style.on_screen_text).toBe("none");
    const p = videoPlannerPrompt({ brand: "LegaBot", platform: "Instagram", copy: "c", voice: null, count: 3, postCount: 16, recent: "", style, videos: 2, framesPer: 8 });
    expect(p).toContain("stills from LegaBot's own published videos");
    expect(p).toContain("cinematic reels of fictional footballers");
    expect(p).toContain("made-up characters like the ones in the videos");
    expect(p).toContain("carry no text over the footage, so this video carries none");
    expect(p).not.toContain("- headline:");
    const briefs = parseVideoBriefs(JSON.stringify({ options: [{ footage: "Shot 1 (3s): a striker in a violet kit stares down the tunnel. Shot 2 (3s): close-up of laces.", seconds: 7 }] }), [], { textless: true });
    expect(briefs).toEqual([expect.objectContaining({ headline: [] })]);
    expect(briefs[0]).not.toHaveProperty("seconds");
  });
  it("asks for captions written the way the client's videos put text on screen", () => {
    const captioned = { ...style, people: "none" as const, on_screen_text: "captions" as const, text_style: "white sentence-case captions near the bottom" };
    const p = videoPlannerPrompt({ brand: "Moburst", platform: "Instagram", copy: "c", voice: null, count: 3, postCount: 24, recent: "", style: captioned });
    expect(p).toContain("- headline: the text over the footage");
    expect(p).toContain("white sentence-case captions near the bottom");
    expect(p).toContain("no box, band, panel or overlay behind the text unless their videos have one");
    expect(p).toContain("no real or identifiable person");
  });
  it("asks for the style from the stills, in order", () => {
    expect(videoStylePrompt("Moburst", 3, 8)).toContain("Video 2 is images 9 to 16");
    expect(videoStylePrompt("Moburst", 3, 8)).toContain('"on_screen_text"');
    expect(parseVideoStyle("nothing")).toBeNull();
  });
  it("takes stills spread across each video", () => {
    const script = framesScript([{ sourceUrl: "https://s/a.mp4", uploads: ["https://s/u0", "https://s/u1"] }]);
    expect(script).toContain("d * 0.2500");
    expect(script).toContain("@f0_1.jpg 'https://s/u1'");
    expect(parseFrames("FRAMES 2", 2)).toBe(true);
    expect(parseFrames("FRAMES 1", 2)).toBe(false);
  });
  it("joins footage with no hook and no logo when the client's videos have none", () => {
    const script = composeScript({ footageUrl: "https://s/f.mp4", uploadUrl: "https://s/up" });
    expect(script).not.toContain("hook.png");
    expect(script).not.toContain("logo.png");
    expect(script).toContain("[base]format=yuv420p[v]");
    expect(script).toContain("MAPS='-map [v] -map 0:a?'");
  });
});

describe("the logo where and when the client's own videos show it", () => {
  it("reads where the logo sits and how big it is", () => {
    const style = parseVideoStyle(JSON.stringify({ format: "3D explainer", logo: "shown", logo_at: "end", logo_width: 0.3 }))!;
    expect(style.logo_at).toBe("end");
    expect(style.logo_width).toBe(0.3);
    expect(parseVideoStyle(JSON.stringify({ format: "talks", logo: "shown", logo_at: "somewhere", logo_width: 4 }))).not.toHaveProperty("logo_at");
    expect(parseVideoStyle(JSON.stringify({ format: "reels", logo: "none", logo_at: "top-left" }))).not.toHaveProperty("logo_at");
  });
  it("tells the planner to end the footage the way the client's videos end before their logo", () => {
    const style = parseVideoStyle(JSON.stringify({ format: "3D explainer", people: "none", on_screen_text: "captions", logo: "shown", logo_at: "end", logo_width: 0.3 }))!;
    const p = videoPlannerPrompt({ brand: "Moburst", platform: "Instagram", copy: "c", voice: null, count: 3, postCount: 24, recent: "", style });
    expect(p).toContain("close on their logo");
    expect(p).toContain("- logo: closes the video");
  });
  it("puts a corner logo inside the frame's margins and a closing logo in the middle", () => {
    const corner = videoLogoBox("top-left", 0.15, 3);
    expect(corner).toMatchObject({ x: Math.round(VIDEO_SIZE.width * 0.06), y: Math.round(VIDEO_SIZE.height * 0.06), end: false });
    const right = videoLogoBox("bottom-right", 0.15, 3);
    expect(right.x + right.width).toBeLessThan(VIDEO_SIZE.width);
    expect(right.y + right.width / 3).toBeLessThanOrEqual(VIDEO_SIZE.height * 0.84 + 1);
    const end = videoLogoBox("end", 0.3, 3);
    expect(end.end).toBe(true);
    expect(end.x * 2 + end.width).toBe(VIDEO_SIZE.width);
  });
  it("fades a closing logo in over the last moments, and takes the text off as it arrives", () => {
    const script = composeScript({ footageUrl: "https://s/f.mp4", uploadUrl: "https://s/up", overlayUrl: "https://s/h.png", logoUrl: "https://s/l.png", logo: { x: 378, y: 900, width: 324, end: true } });
    expect(script).toContain("END=$(ffprobe");
    expect(script).toContain('FILTER="${FILTER//@END@/$END}"');
    expect(script).toContain("gte(t,@END@)");
    expect(script).toContain("lt(t,@END@)");
    expect(script).toContain('-filter_complex "$FILTER"');
  });
  it("keeps a corner logo on for the whole video", () => {
    const script = composeScript({ footageUrl: "https://s/f.mp4", uploadUrl: "https://s/up", logoUrl: "https://s/l.png", logo: { x: 65, y: 115, width: 162 } });
    expect(script).not.toContain("@END@");
    expect(script).not.toContain("END=");
  });
});

describe("no words in the footage (the scene-word allow-list is gone, 11 Nov 2026)", () => {
  const style = parseVideoStyle(JSON.stringify({ format: "hype reels of made-up clubs", people: "fictional", on_screen_text: "none", logo: "none",
    scene_words: ["EAGLE VISION MEDIA", " ZENTHAR  EAGLES ", "10"] }))!;
  it("reads no scene words from the style, even when the model offers them", () => {
    expect(style).not.toHaveProperty("scene_words");
    expect(videoStylePrompt("LegaBot", 2, 8)).not.toContain("scene_words");
  });
  it("tells the planner the footage holds no lettering and names no words", () => {
    const p = videoPlannerPrompt({ brand: "LegaBot", platform: "Instagram", copy: "c", voice: null, count: 3, postCount: 16, recent: "", style });
    expect(p).toContain("It holds no lettering");
    expect(p).toContain("Nothing in it carries writing: no signs, labels, scoreboards, banners, packaging text, pills or buttons");
    expect(p).toContain("shirts, jerseys and kits are plain, with no numbers, names or crests");
    expect(p).not.toContain("EAGLE VISION MEDIA");
    expect(p).not.toContain("names in the scenes");
    expect(sceneLettering.length).toBe(0);
  });
  it("asks the writing check about every word, with no names to let through", () => {
    const p = footageTextPrompt();
    expect(p).toContain("List every piece of writing anywhere in them");
    expect(p).toContain("garbled ones included");
    // What is let through is decided by two facts about each piece (writingCounts), never by a word.
    expect(p).toContain("false only when it is too small for any letter to be made out");
    expect(p).toContain("far: true only when it is a small detail of the distant background");
    expect(p).not.toMatch(/belong to the brand|spelled exactly|do not count/);
    // No allow-list parameter, optional or not: the check reads every word.
    expect(footageTextPrompt.toString()).toMatch(/^function footageTextPrompt\(\)\s*\{/);
  });
});

describe("clients whose own videos a video model cannot make", () => {
  it("reads that the style rests on real people, places, screens or products, and what it needs", () => {
    const filmed = parseVideoStyle(JSON.stringify({ format: "office skits with real employees", people: "real", generatable: false, needs: "your team filmed in the office" }))!;
    expect(filmed.generatable).toBe(false);
    expect(filmedNeed(filmed)).toBe("it needs your team filmed in the office");
    expect(filmedNeed(parseVideoStyle(JSON.stringify({ format: "app screen recordings", generatable: "false", needs: "" })))).toBe("it needs footage filmed for it");
  });
  it("leaves a style a video model can make, or one read before this was asked, to be generated", () => {
    expect(filmedNeed(parseVideoStyle(JSON.stringify({ format: "3D motion graphics", generatable: true })))).toBeNull();
    expect(filmedNeed(parseVideoStyle(JSON.stringify({ format: "3D motion graphics" })))).toBeNull();
    expect(filmedNeed(null)).toBeNull();
  });
  it("asks the style read the question", () => {
    expect(videoStylePrompt("NewDay USA", 3, 8)).toContain('"generatable"');
    expect(videoStylePrompt("NewDay USA", 3, 8)).toContain("recording real screens");
  });
});

describe("a filmed clip edited the way the client's filmed videos are", () => {
  const style = parseVideoStyle(JSON.stringify({
    format: "selfie talking-head clips", generatable: false, needs: "your attorney on camera",
    filmed: { what: "the attorney talking to camera in his office", captions: "words", caption_style: "bold white sentence-case, key words in red", caption_font: "Montserrat", caption_color: "#FFFFFF", highlight_color: "#E4002B", caption_position: "lower-middle", caption_y: 0.76, title: "none", logo_at: "none", end_card_video: 1, end_card_seconds: 3 },
  }))!;
  it("reads how the client edits its filmed videos", () => {
    expect(style.filmed).toMatchObject({ captions: "words", caption_font: "Montserrat", caption_color: "#ffffff", highlight_color: "#e4002b", caption_y: 0.76, title: "none", end_card_video: 1, end_card_seconds: 3 });
    expect(style.filmed).not.toHaveProperty("logo_at");
    expect(parseVideoStyle(JSON.stringify({ format: "3D", filmed: null }))).not.toHaveProperty("filmed");
  });
  it("names the caption font exactly as its file does, so the type never falls back", () => {
    expect(captionFontName("Montserrat", 800)).toEqual({ name: "Montserrat ExtraBold", bold: false });
    expect(captionFontName("Montserrat", 700)).toEqual({ name: "Montserrat", bold: true });
    expect(captionWeight("bold white")).toBe(800);
  });
  it("captions a few words at a time where the client's captions sit, lighting the spoken word", () => {
    const words = [{ word: "Rent?", start: 0.2, end: 0.7 }, { word: "That", start: 0.9, end: 1.1 }, { word: "is", start: 1.1, end: 1.25 }, { word: "money", start: 1.25, end: 1.6 }];
    const ass = captionsAss(words, style.filmed!);
    expect(ass).toContain("Style: Cap,Montserrat ExtraBold,100,");
    expect(ass).toContain("{\\c&H002B00E4&}money");
    expect(ass).toContain("Dialogue: 0,0:00:00.20,0:00:00.70,Cap,,0,0,0,,{\\c&H002B00E4&}Rent?");
    const marginV = Math.round(1920 * 0.22);
    expect(ass).toContain(`,2,151,151,${marginV},1`);
  });
  it("never runs a caption across a sentence", () => {
    const words = [{ word: "simple", start: 1.0, end: 1.3 }, { word: "This", start: 1.4, end: 1.6 }, { word: "place", start: 1.6, end: 1.9 }];
    const ass = captionsAss(words, { ...style.filmed!, highlight_color: "" }, [1.4]);
    expect(ass).toContain(",Cap,,0,0,0,,simple");
    expect(ass).toContain(",Cap,,0,0,0,,This place");
    expect(ass).not.toContain("simple This");
  });
  it("takes the clip's sound for transcription", () => {
    expect(audioScript({ clipUrl: "https://s/clip", uploadUrl: "https://s/up" })).toContain("-vn -ac 1 -ar 16000");
    expect(parseAudio("AUDIO 120000 21.5")).toEqual({ bytes: 120000, seconds: 21.5 });
    expect(parseAudio("nothing")).toBeNull();
  });
  it("burns the captions in the client's font and ends on its own end card when that is vertical", () => {
    const script = composeScript({ footageUrl: "https://s/f.mp4", uploadUrl: "https://s/up", captions: { assB64: "QQ==", fontUrl: "https://s/fonts/montserrat-800.ttf" }, endCard: { url: "https://s/own.mp4", seconds: 3 } });
    expect(script).toContain("ass=captions.ass:fontsdir=fonts");
    expect(script).toContain("-o fonts/caption.ttf 'https://s/fonts/montserrat-800.ttf'");
    expect(script).not.toContain("googleapis");
    expect(script).toContain("-sseof -3.0 -i endsrc.mp4");
    expect(script).toContain('if [ "$EC_H" -gt "$EC_W" ]');
    expect(script).toContain("concat=n=2:v=1:a=1[vout][aout]");
  });
  it("joins a filmed clip with no sound track to the end card on silence of the clip's length", () => {
    // QA 22 Nov 2026 (P53-08): the end card's join took [0:a], which a silent upload does not have, so every join failed.
    const script = composeScript({ footageUrl: "https://s/f.mp4", uploadUrl: "https://s/up", endCard: { url: "https://s/own.mp4", seconds: 3 } });
    const lines = script.split("\n");
    const filter = lines.find((l) => l.startsWith("FILTER="))!;
    const join = lines.find((l) => l.startsWith('if [ "${EC:-0}" = 1 ]; then ECIN='))!;
    const run = (vars: string) => execFileSync("bash", ["-c", `${vars}\n${filter}\n${join}\nprintf '%s\\n%s' "$ECIN" "$FILTER"`], { encoding: "utf8" }).split("\n");
    const [silentIn, silentFilter] = run("EC=1; CLIP_SILENT=1; CLIP_D=8.04");
    expect(silentIn).toBe("-i endcard.mp4 -f lavfi -t 8.04 -i anullsrc=r=48000:cl=stereo");
    expect(silentFilter).toContain("[2:a]aformat=sample_rates=48000:channel_layouts=stereo[am]");
    expect(silentFilter).not.toContain("[0:a]");
    expect(silentFilter).toContain("[1:v]");
    // Both silent: the card's silence comes first, the clip's after it.
    const [bothIn, bothFilter] = run("EC=1; EC_SILENT=1; CLIP_SILENT=1; CLIP_D=8.04");
    expect(bothIn).toBe("-i endcard.mp4 -f lavfi -t 3.0 -i anullsrc=r=48000:cl=stereo -f lavfi -t 8.04 -i anullsrc=r=48000:cl=stereo");
    expect(bothFilter).toContain("[3:a]aformat=sample_rates=48000:channel_layouts=stereo[am]");
    expect(bothFilter).toContain("[2:a]aformat=sample_rates=48000:channel_layouts=stereo[eca]");
    // A clip with its sound keeps it, as before.
    const [soundIn, soundFilter] = run("EC=1");
    expect(soundIn).toBe("-i endcard.mp4");
    expect(soundFilter).toContain("[0:a]aformat=sample_rates=48000:channel_layouts=stereo[am]");
    expect(script).toMatch(/ffprobe -v error -select_streams a -show_entries stream=index -of csv=p=0 clip\.mp4 \| wc -l\)" -lt 1 \]; then CLIP_SILENT=1/);
  });
  it("writes a shot brief from the post in the client's filmed format", () => {
    const p = shotBriefPrompt({ brand: "Bader Law", platform: "Instagram", copy: "Insurance called?", reason: "it needs Seth Bader on camera", format: "the attorney talking to camera in his office" });
    expect(p).toContain("filmed because it needs Seth Bader on camera");
    expect(p).toContain("the attorney talking to camera in his office");
    const brief = parseShotBrief(JSON.stringify({ who: "Seth", where: "his office", framing: "selfie, chest up", seconds: 20, shots: [{ seconds: 20, what: "Seth talks to camera" }], say: "Insurance called already?", notes: "" }));
    expect(brief).toMatchObject({ who: "Seth", seconds: 20, say: "Insurance called already?" });
    expect(parseShotBrief(JSON.stringify({ who: "Seth" }))).toBeNull();
  });
});


// Moburst, 29 Nov 2026: a video made from the posts set its hook on an off-white paper card, copied from an old
// receipt post; Moburst's own videos set white text with no box.
describe("a video made from the posts", () => {
  const base = { brand: "Moburst", platform: "LinkedIn", copy: "Tie every AI budget line to a metric.", voice: null, count: 3, postCount: 5, recent: "" };
  it("sets its hook straight on the footage, never on a card, box or paper", () => {
    const p = videoPlannerPrompt(base);
    expect(p).toContain("no card, box, band, panel, sticker or paper behind it");
  });
  it("sets its hook the way the brand's own videos set text, when that is known", () => {
    const p = videoPlannerPrompt({ ...base, videoText: "clean white sans-serif, sentence case, one centered line near the bottom, with no box" });
    expect(p).toContain("the way Moburst's own videos set their text: clean white sans-serif, sentence case, one centered line near the bottom, with no box.");
    expect(p).not.toContain("taken from the type in the posts you chose");
  });
  // Moburst, 29 Nov 2026: a filmed clip's hook came on the posts' dark frosted panel, a look its videos never use.
  it("sets a filmed clip's hook on the footage, the way the brand's videos set text", () => {
    const filmed = videoPlannerPrompt({ ...base, filmed: "the speaker", videoText: "clean white sans-serif, one centered line near the bottom, with no box" });
    expect(filmed).toContain("The footage is Moburst's own filmed clip");
    expect(filmed).toContain("the way Moburst's own videos set their text: clean white sans-serif, one centered line near the bottom, with no box.");
    expect(filmed).toContain("no card, box, band, panel, sticker or paper behind it");
    expect(videoPlannerPrompt({ ...base, filmed: "the speaker" })).toContain("no card, box, band, panel, sticker or paper behind it");
  });
});

// 16 Dec 2026: Moburst's spoken captions were 62px on a 1920px frame, too small to read on a phone.
import { captionsAss as captionsAssFor } from "../../../functions/_shared/video/compose";
describe("caption size", () => {
  const words = [{ word: "Every", start: 0, end: 0.3 }, { word: "budget", start: 0.3, end: 0.7 }, { word: "line.", start: 0.7, end: 1 }];
  const f = { captions: "lines" as const, caption_style: "bold white", caption_font: "Inter", caption_color: "#FFFFFF", highlight_color: "", caption_position: "bottom", caption_y: 0.86 };
  const fontSize = (ass: string) => Number(/Style: Cap,[^,]*,(\d+),/.exec(ass)![1]);
  it("is at least 4% of a vertical frame's height for lines and 5% for words", () => {
    expect(fontSize(captionsAssFor(words, f)) / 1920).toBeGreaterThanOrEqual(0.04);
    expect(fontSize(captionsAssFor(words, { ...f, captions: "words" })) / 1920).toBeGreaterThanOrEqual(0.05);
  });
});

it("keeps a corner or closing mark inside the actual video safe area, including padding", () => {
  for (const frame of [VIDEO_SIZE, {width:1080,height:1080}, {width:1920,height:1080}]) {
    for (const end of [true,false]) {
      const box = safeVideoLogo({x:frame.width-15,y:frame.height-14,width:590,end}, 0.6, frame);
      expect(box.x).toBeGreaterThanOrEqual(frame.width*0.06-1);
      expect(box.x+box.width).toBeLessThanOrEqual(frame.width*(frame===VIDEO_SIZE?0.86:0.94)+1);
      expect(box.y+box.width/0.6).toBeLessThanOrEqual(frame.height*(frame===VIDEO_SIZE?0.78:0.94)+1);
      if(end) expect(Math.abs(2*box.x+box.width-frame.width)).toBeLessThanOrEqual(1);
    }
  }
});
it("moves a low caption above the actual title and a lower logo", () => {
  const ass = captionsAss([{word:"Ready",start:0,end:1}], {captions:"lines", caption_style:"bold",caption_font:"Inter",caption_color:"#FFFFFF",highlight_color:"",caption_position:"bottom"}, [], VIDEO_SIZE, [{y:1090,height:250},{y:1370,height:110}]);
  const parts = ass.split("\n").find(x=>x.startsWith("Style:"))!.split(",");
  expect(Number(parts.at(-2))).toBeGreaterThanOrEqual(1920-1090);
});
