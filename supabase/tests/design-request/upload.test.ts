// @vitest-environment node
// Lital, 23 Dec 2026: "upload their own design/video for the post". The files
// are read from storage, never from what the screen says about them.
import { describe, expect, it, vi } from "vitest";
import { fakeDb } from "../support/lifecycleFakeDb";
import { AuthzError } from "../../functions/_shared/auth/authz";
import { uploadDesign, type UploadDeps } from "../../functions/design-request/upload";

const CLIENT = "11111111-1111-4111-8111-111111111111";
const OTHER = "22222222-2222-4222-8222-222222222222";
const UPLOAD = "33333333-3333-4333-8333-333333333333";
const FOLDER = `${CLIENT}/uploads/${UPLOAD}`;
const URL_OF = (name: string) => `https://project.test/storage/v1/object/public/generated-media/${FOLDER}/${name}`;
type Stored = { name: string; metadata: { size: number; mimetype: string } };
const png = (n: number, size = 1000): Stored => ({ name: `${n}.png`, metadata: { size, mimetype: "image/png" } });
const jpg = (n: number): Stored => ({ name: `${n}.jpg`, metadata: { size: 1000, mimetype: "image/jpeg" } });
const pdf: Stored = { name: "document.pdf", metadata: { size: 5000, mimetype: "application/pdf" } };

function setup(stored: Stored[], over: { post?: Record<string, unknown> | null; archived?: boolean } = {}) {
  const db = fakeDb({
    clients: [{ id: CLIENT, archived_at: over.archived ? "2026-12-01" : null }],
    calendar_posts: over.post === null ? [] : [{ client_id: CLIENT, post_key: "post:1", platform: "Instagram", format: "Carousel", ...over.post }],
    reports: [{ id: OTHER, client_id: OTHER }],
    profiles: [{ user_id: "person-1", display_name: "Dana Levi" }],
    post_iterations: [],
  }, { use_design: (args, d) => { for (const r of d.tables.post_iterations) r.is_selected = r.id === args.p_iteration; return true; } });
  const from = db.storage.from.bind(db.storage);
  const listed: string[] = [];
  db.storage.from = (bucket: string) => ({ ...from(bucket), list: async (folder: string) => { listed.push(`${bucket}/${folder}`); return { data: stored, error: null }; } });
  const d = { db, requireMember: vi.fn(async () => "person-1") } satisfies UploadDeps;
  return { db, d, listed };
}
const ask = (over: Record<string, unknown> = {}) => ({ upload_id: UPLOAD, client_id: CLIENT, calendar_post_key: "post:1", platform: "Instagram", format: "Carousel", post_copy: "The copy", paths: [`${FOLDER}/1.png`, `${FOLDER}/2.png`], ...over });

describe("a person's own design", () => {
  it("becomes the post's design as it is, in the person's order and with their name, and the earlier one stays on the post", async () => {
    const { db, d, listed } = setup([png(1), png(2)]);
    db.tables.post_iterations.push({ id: "earlier", client_id: CLIENT, calendar_post_key: "post:1", is_selected: true });
    const answer = await uploadDesign(d, ask({ paths: [`${FOLDER}/2.png`, `${FOLDER}/1.png`] }));
    expect(answer.body).toEqual({ ok: true, iteration_id: UPLOAD });
    expect(listed).toEqual([`generated-media/${FOLDER}`]);
    expect(db.tables.post_iterations.find((r) => r.id === UPLOAD)).toMatchObject({
      client_id: CLIENT, calendar_post_key: "post:1", source: "upload", platform: "Instagram", format: "Carousel", post_copy: "The copy",
      media_urls: [URL_OF("2.png"), URL_OF("1.png")], document_url: null, variant_angle: "Design option 1", uploaded_by_name: "Dana Levi", created_by: "person-1", is_selected: true,
    });
    expect(db.tables.post_iterations.find((r) => r.id === "earlier")).toMatchObject({ is_selected: false });
  });

  it("is made once however often it is sent", async () => {
    const { db, d } = setup([png(1), png(2)]);
    await uploadDesign(d, ask());
    expect((await uploadDesign(d, ask())).body).toMatchObject({ ok: true });
    expect(db.tables.post_iterations).toHaveLength(1);
  });

  it("keeps a PDF on a LinkedIn post beside its pages", async () => {
    const { db, d } = setup([pdf, jpg(1), jpg(2)], { post: { platform: "LinkedIn", format: "Document" } });
    const answer = await uploadDesign(d, ask({ paths: [`${FOLDER}/1.jpg`, `${FOLDER}/2.jpg`], document_path: `${FOLDER}/document.pdf` }));
    expect(answer.body).toMatchObject({ ok: true });
    expect(db.tables.post_iterations[0]).toMatchObject({ media_urls: [URL_OF("1.jpg"), URL_OF("2.jpg")], document_url: URL_OF("document.pdf") });
  });

  it("is refused before anything is read for someone who cannot work on the client's posts", async () => {
    const { db, d, listed } = setup([png(1)]);
    d.requireMember.mockRejectedValue(new AuthzError(403, "You do not have access to this client."));
    await expect(uploadDesign(d, ask())).rejects.toMatchObject({ status: 403 });
    expect(listed).toEqual([]);
    expect(db.tables.post_iterations).toEqual([]);
  });

  it.each([
    ["another client's folder", [`${OTHER}/uploads/${UPLOAD}/1.png`]],
    ["another upload", [`${CLIENT}/uploads/${OTHER}/1.png`]],
    ["a path that climbs out", [`${FOLDER}/../../x/1.png`]],
    ["a web address", ["https://elsewhere.test/1.png"]],
    ["the same file twice", [`${FOLDER}/1.png`, `${FOLDER}/1.png`]],
  ])("is refused for %s", async (_what, paths) => {
    const { db, d } = setup([png(1)]);
    expect(await uploadDesign(d, ask({ paths }))).toMatchObject({ status: 400 });
    expect(db.tables.post_iterations).toEqual([]);
  });

  it("waits for a file that has not arrived", async () => {
    const { db, d } = setup([png(1)]);
    expect(await uploadDesign(d, ask())).toMatchObject({ status: 409, body: { code: "files_missing" } });
    expect(db.tables.post_iterations).toEqual([]);
  });

  it("is judged by the files in storage and the calendar's own platform, not by what the request says", async () => {
    const { db, d } = setup([{ name: "1.png", metadata: { size: 1000, mimetype: "text/html" } }]);
    expect(await uploadDesign(d, ask({ paths: [`${FOLDER}/1.png`] }))).toMatchObject({ status: 422, body: { code: "not_accepted" } });
    const doc = setup([pdf, jpg(1)]);
    expect(await uploadDesign(doc.d, ask({ platform: "LinkedIn", paths: [`${FOLDER}/1.jpg`], document_path: `${FOLDER}/document.pdf` }))).toMatchObject({ status: 422, body: { problems: ["A PDF can only go on a LinkedIn post."] } });
    expect(db.tables.post_iterations).toEqual([]);
    expect(doc.db.tables.post_iterations).toEqual([]);
  });

  it("is refused on an archived client, and never takes another client's report", async () => {
    expect(await uploadDesign(setup([png(1), png(2)], { archived: true }).d, ask())).toMatchObject({ status: 409 });
    const { db, d } = setup([png(1), png(2)]);
    await uploadDesign(d, ask({ report_id: OTHER }));
    expect(db.tables.post_iterations[0]).toMatchObject({ report_id: null });
  });
});
