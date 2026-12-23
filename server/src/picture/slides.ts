// server/src/picture/slides.ts
//
// A LinkedIn carousel as the one PDF LinkedIn takes for it (23 Dec 2026):
// LinkedIn has no carousel of images from a page, only a document whose
// pages people swipe, and Sprout takes that document as a PDF. Each slide is
// one page in its own shape, filled to every edge, so a vertical deck is a
// vertical PDF and a horizontal one a horizontal PDF. A page holds its slide
// as a JPEG at the slide's full size; the file is written here because it is
// only a list of pictures.

import sharp from "sharp";

/** Close to lossless for lettering: high quality, color kept at full resolution. */
const SLIDE_JPEG = { quality: 95, chromaSubsampling: "4:4:4" } as const;
/** A PDF's unit is 1/72 inch and a screen's pixel 1/96: 1080 pixels are 810 units. */
const UNITS_PER_PIXEL = 0.75;

export type SlidePage = { width: number; height: number; jpeg: Uint8Array };

/** One slide as a page: turned the way the file says, laid on white where it is clear, in the screen's colors. */
export async function slidePage(bytes: Uint8Array): Promise<SlidePage> {
  try {
    const { data, info } = await sharp(bytes).rotate().flatten({ background: "#ffffff" }).toColourspace("srgb").jpeg(SLIDE_JPEG).toBuffer({ resolveWithObject: true });
    return { width: info.width, height: info.height, jpeg: data };
  } catch {
    throw new Error("The file is not a picture that can be read.");
  }
}

/** Text as a PDF keeps it in any language: UTF-16 with its mark, in hex. */
function pdfText(text: string): string {
  let hex = "FEFF";
  for (let i = 0; i < text.length; i++) hex += text.charCodeAt(i).toString(16).padStart(4, "0").toUpperCase();
  return `<${hex}>`;
}

/** The pages as one PDF, in the order given. */
export function slidesPdf(pages: SlidePage[], title: string): Uint8Array {
  const parts: Buffer[] = [];
  const offsets: number[] = [];
  let at = 0;
  const push = (part: string | Uint8Array) => {
    const bytes = typeof part === "string" ? Buffer.from(part, "latin1") : Buffer.from(part.buffer, part.byteOffset, part.byteLength);
    parts.push(bytes);
    at += bytes.byteLength;
  };
  /** Objects are numbered from 1 in the order they are written. */
  const object = (...body: Array<string | Uint8Array>) => {
    offsets.push(at);
    push(`${offsets.length} 0 obj\n`);
    body.forEach(push);
    push("\nendobj\n");
  };
  const units = (pixels: number) => String(Math.round(pixels * UNITS_PER_PIXEL * 100) / 100);
  // 1 the catalog, 2 the page list, 3 the title, then three objects a slide: page, drawing, picture.
  const first = (i: number) => 4 + i * 3;

  // The second line's bytes above 127 say the file is binary.
  push("%PDF-1.4\n%\xE2\xE3\xCF\xD3\n");
  object("<< /Type /Catalog /Pages 2 0 R /ViewerPreferences << /DisplayDocTitle true >> >>");
  object(`<< /Type /Pages /Count ${pages.length} /Kids [${pages.map((_, i) => `${first(i)} 0 R`).join(" ")}] >>`);
  object(`<< /Title ${pdfText(title)} >>`);
  pages.forEach((page, i) => {
    const w = units(page.width), h = units(page.height);
    const draw = `q ${w} 0 0 ${h} 0 0 cm /S Do Q`;
    object(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${w} ${h}] /Resources << /XObject << /S ${first(i) + 2} 0 R >> >> /Contents ${first(i) + 1} 0 R >>`);
    object(`<< /Length ${draw.length} >>\nstream\n${draw}\nendstream`);
    object(`<< /Type /XObject /Subtype /Image /Width ${page.width} /Height ${page.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${page.jpeg.byteLength} >>\nstream\n`, page.jpeg, "\nendstream");
  });
  const table = at;
  push(`xref\n0 ${offsets.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("")}`);
  push(`trailer\n<< /Size ${offsets.length + 1} /Root 1 0 R /Info 3 0 R >>\nstartxref\n${table}\n%%EOF\n`);
  return Buffer.concat(parts);
}
