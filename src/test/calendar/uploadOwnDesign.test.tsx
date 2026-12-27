/* eslint-disable @typescript-eslint/no-explicit-any -- Partial Supabase doubles. */
// Lital, 23 Dec 2026: staff and clients upload a design made elsewhere, and it
// becomes the post's design as it is.
import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { UploadOwnButton, UploadOwnDesign } from "@/components/reports/calendar/UploadOwnDesign";

const f = vi.hoisted(() => ({
  uploads: [] as Array<{ bucket: string; path: string; type: string; upsert: boolean }>,
  uploadError: null as any,
  invokes: [] as Array<{ name: string; body: any }>,
  answer: { data: { ok: true }, error: null } as { data: any; error: any },
  pdf: null as null | { count: number; pages: Blob[] },
}));
vi.mock("@/integrations/supabase/client", () => ({ supabase: {
  storage: { from: (bucket: string) => ({ upload: async (path: string, _body: Blob, o: any) => { f.uploads.push({ bucket, path, type: o.contentType, upsert: o.upsert }); return { error: f.uploadError }; } }) },
  functions: { invoke: async (name: string, args: any) => { f.invokes.push({ name, body: args.body }); return f.answer; } },
} }));
vi.mock("@/lib/pdfPages", () => ({ pdfPages: async () => { if (!f.pdf) throw new Error("locked"); return f.pdf; } }));

const CLIENT = "11111111-1111-4111-8111-111111111111";
const image = (name: string) => new File(["x"], name, { type: "image/png" });
const pdf = new File(["%PDF"], "deck.pdf", { type: "application/pdf" });
const instagram = { _calendarPostKey: "post:1", platform: "Instagram", format: "Carousel", copy: "The copy" };
const linkedin = { ...instagram, platform: "LinkedIn", format: "Document" };

let showButton: (on: boolean) => void;
/** The panel's part: one window for the post, and a button that comes and goes with what the Design tab draws. */
function Host({ post, onUploaded }: { post: typeof instagram; onUploaded: () => void }) {
  const pick = React.useRef<(() => void) | null>(null);
  const [button, setButton] = React.useState(true);
  showButton = setButton;
  return <>{button && <UploadOwnButton pick={pick} />}<UploadOwnDesign pick={pick} clientId={CLIENT} post={post} onUploaded={onUploaded} /></>;
}
function mount(post = instagram, onUploaded = vi.fn()) {
  render(<Host post={post} onUploaded={onUploaded} />);
  return onUploaded;
}
const choose = (...files: File[]) => fireEvent.change(screen.getByLabelText("Your own design"), { target: { files } });
const uploadButton = () => within(screen.getByRole("dialog")).getByRole("button", { name: "Upload" });

beforeEach(() => {
  f.uploads = []; f.uploadError = null; f.invokes = []; f.answer = { data: { ok: true }, error: null }; f.pdf = null;
  let n = 0;
  URL.createObjectURL = () => `blob:${++n}`;
  URL.revokeObjectURL = () => {};
});
afterEach(() => cleanup());

describe("Upload your own", () => {
  it("shows the images first, and uploads them in the order the person puts them", async () => {
    const onUploaded = mount();
    choose(image("one.png"), image("two.png"));
    expect(await screen.findByRole("dialog", { name: "Upload your own design" })).toBeInTheDocument();
    expect(f.uploads).toEqual([]);
    fireEvent.click(screen.getByRole("button", { name: "Move two.png earlier" }));
    expect(screen.getAllByRole("listitem").map((li) => li.textContent)).toEqual([expect.stringContaining("two.png"), expect.stringContaining("one.png")]);
    fireEvent.click(uploadButton());
    await waitFor(() => expect(onUploaded).toHaveBeenCalledTimes(1));
    expect(f.uploads).toHaveLength(2);
    expect(f.uploads.every((u) => u.bucket === "generated-media" && u.type === "image/png" && u.upsert)).toBe(true);
    const { body, name } = f.invokes[0];
    expect(name).toBe("design-request");
    expect(body).toMatchObject({ action: "upload", client_id: CLIENT, calendar_post_key: "post:1", platform: "Instagram", post_copy: "The copy" });
    expect(body.paths).toEqual([`${CLIENT}/uploads/${body.upload_id}/1.png`, `${CLIENT}/uploads/${body.upload_id}/2.png`]);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  // 27 Dec 2026: the window put the focus on the first image's turned-off arrow, which opened its reason.
  it("opens with no hint showing: the window itself takes the focus", async () => {
    mount();
    choose(image("one.png"), image("two.png"));
    const dialog = await screen.findByRole("dialog", { name: "Upload your own design" });
    await waitFor(() => expect(dialog).toHaveFocus());
    expect(screen.queryByRole("tooltip")).toBeNull();
  });

  it("opens the file picker from its button, and keeps the chosen files when the tab draws something else", async () => {
    mount();
    const click = vi.spyOn(HTMLInputElement.prototype, "click");
    fireEvent.click(screen.getByRole("button", { name: "Upload your own" }));
    expect(click).toHaveBeenCalledTimes(1);
    click.mockRestore();
    choose(image("one.png"));
    await screen.findByRole("dialog");
    act(() => showButton(false));
    expect(screen.getByText("one.png")).toBeInTheDocument();
  });

  it("says what the post does not take, and holds the upload until it is removed", async () => {
    mount();
    choose(image("one.png"), new File(["x"], "logo.gif", { type: "image/gif" }));
    expect(await screen.findByText(/logo\.gif can't be used here/)).toBeInTheDocument();
    expect(uploadButton()).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Remove logo.gif" }));
    await waitFor(() => expect(uploadButton()).toBeEnabled());
    expect(screen.queryByText(/logo\.gif/)).toBeNull();
  });

  it("keeps the files, and sends the same upload again, when it did not go through", async () => {
    const onUploaded = mount();
    // The bucket refused it: not sent again on its own.
    f.uploadError = { statusCode: 403 };
    choose(image("one.png"));
    fireEvent.click(await waitFor(() => { const b = uploadButton(); expect(b).toBeEnabled(); return b; }));
    expect(await screen.findByText("Not uploaded yet. Your files are still here.")).toBeInTheDocument();
    expect(onUploaded).not.toHaveBeenCalled();
    f.uploadError = null;
    fireEvent.click(uploadButton());
    await waitFor(() => expect(onUploaded).toHaveBeenCalledTimes(1));
    expect(f.uploads[1].path).toBe(f.uploads[0].path);
  });

  it("uploads a LinkedIn PDF beside a picture of each page", async () => {
    f.pdf = { count: 2, pages: [new Blob(["1"]), new Blob(["2"])] };
    const onUploaded = mount(linkedin);
    choose(pdf);
    expect(await screen.findByText("deck.pdf (2 pages)")).toBeInTheDocument();
    fireEvent.click(await waitFor(() => { const b = uploadButton(); expect(b).toBeEnabled(); return b; }));
    await waitFor(() => expect(onUploaded).toHaveBeenCalled());
    const { body } = f.invokes[0];
    const folder = `${CLIENT}/uploads/${body.upload_id}`;
    expect(body).toMatchObject({ paths: [`${folder}/1.jpg`, `${folder}/2.jpg`], document_path: `${folder}/document.pdf` });
    expect(f.uploads.map((u) => u.type)).toEqual(["application/pdf", "image/jpeg", "image/jpeg"]);
  });

  it("holds a PDF that cannot be read, and one with too many pages", async () => {
    mount(linkedin);
    choose(pdf);
    expect(await screen.findByText(/This PDF can't be read/)).toBeInTheDocument();
    expect(uploadButton()).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    f.pdf = { count: 31, pages: [new Blob(["1"])] };
    choose(pdf);
    expect(await screen.findByText("The PDF has 31 pages. This post takes up to 30.")).toBeInTheDocument();
    expect(uploadButton()).toBeDisabled();
  });
});
