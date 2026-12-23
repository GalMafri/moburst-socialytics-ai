# Your own design on a post, clients sending to Sprout, and document titles

Asked for by Lital on 23 Dec 2026. Approved in chat the same day: the upload design as proposed, with "Clients send too".
Reported the same evening: the LinkedIn PDF arrives, and Sprout asks for a document title.

## What it does

1. **Upload your own.** Every post's Design tab has an "Upload your own" button, for staff and for the client's own
   users, also before the client's design setup is ready. It takes PNG or JPG images (several make a carousel, put in
   order before uploading), one MP4 or MOV video, or one PDF on a LinkedIn post.
2. The file is used as it was made: no logo, text or edits. It becomes the design in use at once, marked "Uploaded by
   <name>". Earlier designs stay and can be put back.
3. What does not fit the network is said before the upload, in the sending rules' own words.
4. It works like any design in the calendar, approval links, exports, downloads and the Sprout send. It is not
   approved by being uploaded, and it teaches the client's design memory nothing.
5. **Clients send to Sprout** from the Schedule tab, only their own client's posts, to their own profiles, with media
   that is on one of their posts. Staff send as before.
6. **Document title.** A LinkedIn PDF is sent with a title a person can change in the dialog (the copy's first
   sentence until then). Sprout's API has no field for it (api.sproutsocial.com/docs, read 23 Dec 2026: media takes
   media_id, media_type and facebook.tracking), so the title is written into the PDF, kept with the send, and shown
   with a Copy button in the dialog and on the Schedule tab, to paste into Sprout's "Document Title".

## How it is kept

- An uploaded design is a `post_iterations` row with `source = 'upload'` and the angle every app design has
  ("Design option 1"), so everything that reads designs reads it. `uploaded_by_name` is who uploaded it.
- A PDF keeps its pages as images in `media_urls` (every screen shows those) and the file itself in `document_url`,
  which is what Sprout gets.
- Files go to `generated-media/<client>/uploads/<upload id>/`. The bucket's limit goes from 50 MB to 500 MB.
- Clients cannot write `post_iterations`, so the row is written by `design-request` (action `upload`) after its
  membership check. The upload id is the row's id, so a request sent again writes nothing twice.
- A design that was already being made when a person uploaded their own does not replace the upload.
- Sprout takes a file over 50 MB only through its multipart route, so a video or PDF over 50 MB uses its link download.

## Limits used

500 MB a video (300 MB on Instagram, Sprout's help page), 20 MB an image, 100 MB a PDF, 30 slides or pages. Length:
Instagram 3 seconds to 15 minutes, TikTok and LinkedIn up to 10 minutes. The Sprout numbers come from its help page as
quoted by a web search on 23 Dec 2026; the page refuses automated reading.

## Approaches considered

- A separate kind of design for uploads: every screen and rule that looks for "Design option N" would need a second
  case. Left out.
- Sending a guessed title field to Sprout: undocumented, and Sprout may refuse the whole post for it. Left out until
  Sprout documents one.

## Plan

- [ ] Title: `documentTitle` in `publishRules.ts`, `documentTitle` on the send, the dialog's field and Copy, the Schedule tab's line.
- [ ] Large files: `uploadMediaFromUrl` takes the multipart link download for a video or PDF over 50 MB.
- [ ] Migration `20261223200000_own_designs.sql`; types.
- [ ] Rules: `design-request/ownDesign.ts` (`fileKind`, `ownDesignProblems`), read by the dialog and the server.
- [ ] Server: `design-request/upload.ts`; `takeOverPost` keeps a later upload; feedback on an upload only removes it.
- [ ] Sending: `schedule-sprout-post` lets the client's members in, checks their media, sends an uploaded PDF as it is.
- [ ] Screen: `UploadOwnDesign.tsx`, `src/lib/ownDesign.ts`, `src/lib/pdfPages.ts`; the Design tab; the Schedule tab for clients.
- [ ] Tests for each, a fresh review, CI, release (migration, then functions, then publish), live check.

## Review focus

1. A client sends media that is not theirs, or to another client's profile: refused.
2. The same upload sent twice (a lost answer): one design.
3. A video on an image post, or an image on a video post: shown and sent, never hidden.
4. A design finishing after an upload: the upload stays in use.
5. A 300 MB video: reaches Sprout by the multipart route, within the function's time limit.
