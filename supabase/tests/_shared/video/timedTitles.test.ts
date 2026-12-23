// @vitest-environment node
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { composeScript, parseComposed } from "../../../functions/_shared/video/compose";

const available = ["ffmpeg", "ffprobe"].every(bin => spawnSync(bin, ["-version"]).status === 0);

// Use different colors and places as stand-ins for each transparent title.
// Only storage transfers and BSD stat differ from the hosted Linux script.
it.skipIf(!available)("shows one title at a time, then the closing logo, then the end card, with sound", () => {
  const dir = mkdtempSync(join(tmpdir(), "video-join-"));
  const ffmpeg = (...args: string[]) => execFileSync("ffmpeg", ["-v", "error", ...args], { cwd: dir });
  try {
    ffmpeg("-f", "lavfi", "-i", "color=black:s=160x240:r=30:d=8", "-f", "lavfi", "-i", "sine=d=8", "source.mp4");
    ffmpeg("-f", "lavfi", "-i", "color=blue:s=160x240:r=30:d=2", "card.mp4");
    for (const color of ["red", "yellow", "lime"]) {
      ffmpeg("-f", "lavfi", "-i", "color=" + color + ":s=160x240", "-frames:v", "1", color + ".png");
    }
    const crop = { width: 40, height: 40, x: 24, y: 40 };
    const script = composeScript({
      size: { width: 160, height: 240 }, footageUrl: "source.mp4", uploadUrl: "finished.mp4",
      overlayUrl: "red.png", hook: { crop, at: crop },
      payoff: { url: "yellow.png", box: { ...crop, y: 120 } },
      logoUrl: "lime.png", logo: { x: 88, y: 80, width: 40, end: true },
      endCard: { url: "card.mp4", seconds: 1 },
    });
    const reply = execFileSync("bash", ["-c", `
      curl() {
        if [[ "$1" == -fsSL ]]; then cp "$SOURCE/\${!#}" "$5"
        else cp out.mp4 "$SOURCE/\${!#}"; fi
      }
      stat() { wc -c < "$3" | tr -d ' '; }
      ${script}
    `], { env: { ...process.env, SOURCE: dir, TMPDIR: dir }, encoding: "utf8" });
    expect(parseComposed(reply)).toMatchObject({ audio: 1, width: 160, height: 240 });
    expect(parseComposed(reply)?.seconds).toBeCloseTo(9, 0);
    const frame = (sec: number) => {
      const rgb = ffmpeg("-ss", String(sec), "-i", "finished.mp4", "-frames:v", "1", "-f", "rawvideo", "-pix_fmt", "rgb24", "-");
      return [[44, 60], [44, 140], [108, 100]].map(([x, y]) => {
        const offset = (160 * y + x) * 3;
        return [...rgb.subarray(offset, offset + 3)].map(v => Number(v > 120)).join("");
      });
    };
    expect(frame(1)).toEqual(["100", "000", "000"]);
    expect(frame(5)).toEqual(["000", "110", "000"]);
    expect(frame(7)).toEqual(["000", "000", "010"]);
    expect(frame(8.5)).toEqual(["001", "001", "001"]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}, 30_000);
