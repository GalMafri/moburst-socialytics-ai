// supabase/tests/support/fakeSlides.ts
//
// A presentation that takes the Slides API requests the deck code sends, by Google's own rules where one was ever
// broken: ids are 5 to 50 characters and used once, a request names only what exists, a copied slide goes right after
// its source, a move lists slides in their current order, a batch applies whole or not at all, and a replace answers
// how many places it changed.

// deno-lint-ignore no-explicit-any
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- the API's requests are untyped JSON.
type Any = any;

export interface FakeElement { id: string; kind: "text" | "shape" | "image" | "line"; text: string; url?: string; style: Any }
export interface FakeSlide { id: string; background?: string; elements: FakeElement[] }

const refuse = (message: string): never => { throw Object.assign(new Error(message), { status: 400 }); };

export function fakePresentation(start: FakeSlide[] = [{ id: "first", elements: [] }]) {
  let slides: FakeSlide[] = structuredClone(start);

  const slideOf = (id: string) => slides.find((s) => s.id === id) ?? refuse(`No slide ${id}.`) as never;
  const elementOf = (id: string): FakeElement => slides.flatMap((s) => s.elements).find((e) => e.id === id) ?? refuse(`No element ${id}.`) as never;
  const fresh = (id: string): string => {
    if (!/^[A-Za-z0-9_][A-Za-z0-9_:-]{4,49}$/.test(id)) refuse(`${id} is not an object id.`);
    if (slides.some((s) => s.id === id || s.elements.some((e) => e.id === id))) refuse(`${id} is already used.`);
    return id;
  };

  const one = (r: Any): Any => {
    const [[kind, a]] = Object.entries(r) as [[string, Any]];
    const make = (type: FakeElement["kind"]) => { slideOf(a.elementProperties.pageObjectId).elements.push({ id: fresh(a.objectId), kind: type, text: "", style: { at: a.elementProperties }, ...(a.url ? { url: a.url } : {}) }); };
    switch (kind) {
      case "createSlide": slides.push({ id: fresh(a.objectId), elements: [] }); return {};
      case "updatePageProperties": slideOf(a.objectId).background = a.pageProperties.pageBackgroundFill.stretchedPictureFill.contentUrl; return {};
      case "createShape": make(a.shapeType === "TEXT_BOX" ? "text" : "shape"); return {};
      case "createImage": make("image"); return {};
      case "createLine": make("line"); return {};
      case "insertText": elementOf(a.objectId).text += a.text; return {};
      case "updateTextStyle": case "updateParagraphStyle": Object.assign(elementOf(a.objectId).style, a.style); return {};
      case "updateShapeProperties": case "updateLineProperties": Object.assign(elementOf(a.objectId).style, a.shapeProperties ?? a.lineProperties); return {};
      case "updatePageElementTransform": elementOf(a.objectId); return {};
      case "duplicateObject": {
        const to = (id: string) => fresh(a.objectIds[id] ?? `${id}_copy`);
        const at = slides.findIndex((s) => s.id === a.objectId);
        if (at >= 0) {
          const known = new Set([a.objectId, ...slides[at].elements.map((e) => e.id)]);
          for (const id of Object.keys(a.objectIds)) if (!known.has(id)) refuse(`${id} is not on ${a.objectId}.`);
          slides.splice(at + 1, 0, { ...structuredClone(slides[at]), id: to(a.objectId), elements: slides[at].elements.map((e) => ({ ...structuredClone(e), id: to(e.id) })) });
        } else {
          const el = elementOf(a.objectId);
          slides.find((s) => s.elements.includes(el))!.elements.push({ ...structuredClone(el), id: to(a.objectId) });
        }
        return {};
      }
      case "deleteObject": {
        if (slides.some((s) => s.id === a.objectId)) slides = slides.filter((s) => s.id !== a.objectId);
        else { const el = elementOf(a.objectId); for (const s of slides) s.elements = s.elements.filter((e) => e !== el); }
        return {};
      }
      case "replaceAllText": {
        let n = 0;
        for (const id of a.pageObjectIds) for (const e of slideOf(id).elements) { n += e.text.split(a.containsText.text).length - 1; e.text = e.text.split(a.containsText.text).join(a.replaceText); }
        return { replaceAllText: n ? { occurrencesChanged: n } : {} };
      }
      case "replaceAllShapesWithImage": {
        let n = 0;
        for (const id of a.pageObjectIds) for (const e of slideOf(id).elements) if (e.text.includes(a.containsText.text)) { n++; e.kind = "image"; e.text = ""; e.url = a.imageUrl; }
        return { replaceAllShapesWithImage: n ? { occurrencesChanged: n } : {} };
      }
      case "updateSlidesPosition": {
        const at = (a.slideObjectIds as string[]).map((id) => slides.indexOf(slideOf(id)));
        if (at.some((x, k) => k > 0 && x <= at[k - 1])) refuse("The slides should be in presentation order, with no duplicates.");
        const moved = at.map((x) => slides[x]);
        const rest = slides.filter((s) => !moved.includes(s));
        rest.splice(a.insertionIndex - at.filter((x) => x < a.insertionIndex).length, 0, ...moved);
        slides = rest;
        return {};
      }
      default: return refuse(`No such request: ${kind}.`);
    }
  };

  return {
    get slides() { return slides; },
    apply(requests: Any[]): Any[] {
      const before = structuredClone(slides);
      try { return requests.map(one); } catch (e) { slides = before; throw e; }
    },
    /** presentations.get, as far as the deck code reads it. */
    read: () => ({ slides: slides.map((s) => ({ objectId: s.id, pageElements: s.elements.map((e) => (e.kind === "text" || e.kind === "shape" ? { objectId: e.id, shape: e.text ? { text: { textElements: [{ textRun: { content: `${e.text}\n` } }] } } : {} } : { objectId: e.id, [e.kind]: {} })) })) }),
  };
}
