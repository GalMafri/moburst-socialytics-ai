// A PDF's pages as pictures, drawn in the browser, so a document a person
// uploads to a LinkedIn post shows on every screen like a carousel. Sprout is
// sent the PDF itself. The reader is loaded only when a PDF is chosen.

/** The long side of a page's picture, in pixels. */
const PAGE_LONG_SIDE = 1600;

/** The PDF could not be read: damaged, locked with a password, or not a PDF. */
export class PdfNotRead extends Error {}

/** How many pages the PDF has, and a JPEG of each one, up to `max` of them. */
export async function pdfPages(file: Blob, max: number): Promise<{ count: number; pages: Blob[] }> {
  const [pdfjs, { default: PdfWorker }] = await Promise.all([
    import("pdfjs-dist/legacy/build/pdf.mjs"),
    import("pdfjs-dist/legacy/build/pdf.worker.min.mjs?worker"),
  ]);
  const port = new PdfWorker();
  pdfjs.GlobalWorkerOptions.workerPort = port;
  const task = pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()) });
  try {
    const doc = await task.promise;
    const pages: Blob[] = [];
    for (let n = 1; n <= Math.min(doc.numPages, max); n++) {
      const page = await doc.getPage(n);
      const own = page.getViewport({ scale: 1 });
      const viewport = page.getViewport({ scale: PAGE_LONG_SIDE / Math.max(own.width, own.height) });
      const canvas = document.createElement("canvas");
      canvas.width = Math.round(viewport.width);
      canvas.height = Math.round(viewport.height);
      await page.render({ canvas, viewport }).promise;
      const picture = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.92));
      if (!picture) throw new Error("page not drawn");
      pages.push(picture);
    }
    return { count: doc.numPages, pages };
  } catch (e) {
    throw new PdfNotRead(e instanceof Error ? e.message : String(e));
  } finally {
    await task.destroy().catch(() => {});
    pdfjs.GlobalWorkerOptions.workerPort = null;
    port.terminate();
  }
}
