// supabase/functions/deck-jobs/google/drive.ts
//
// The Drive API calls a deck needs, as Google documents them
// (https://developers.google.com/workspace/drive/api/reference/rest/v3):
// a folder, an empty presentation in it for the template (deck/template.ts
// draws on it), a copy per deck, the share to the person who asked (no email),
// and the trash for a copy that did not fill.

import type { GoogleApi } from "./api.ts";

export const DRIVE = "https://www.googleapis.com/drive/v3";
export const SLIDES_MIME = "application/vnd.google-apps.presentation";

export const presentationUrl = (id: string) => `https://docs.google.com/presentation/d/${encodeURIComponent(id)}/edit`;

export async function createFolder(api: GoogleApi, name: string): Promise<string> {
  const f = await api.json<{ id: string }>("POST", `${DRIVE}/files?fields=id`, { name, mimeType: "application/vnd.google-apps.folder" });
  return f.id;
}

/** An empty Google Slides file (16:9) in a folder. */
export async function createSlides(api: GoogleApi, a: { name: string; folderId: string }): Promise<string> {
  const f = await api.json<{ id: string }>("POST", `${DRIVE}/files?fields=id`, { name: a.name, mimeType: SLIDES_MIME, parents: [a.folderId] });
  return f.id;
}

export async function copyFile(api: GoogleApi, fileId: string, a: { name: string; folderId: string }): Promise<string> {
  const f = await api.json<{ id: string }>("POST", `${DRIVE}/files/${encodeURIComponent(fileId)}/copy?fields=id`, { name: a.name, parents: [a.folderId] });
  return f.id;
}

/** The person who asked, as an editor, with no Google email. */
export async function shareAsEditor(api: GoogleApi, fileId: string, email: string): Promise<void> {
  await api.json("POST", `${DRIVE}/files/${encodeURIComponent(fileId)}/permissions?sendNotificationEmail=false&fields=id`, { type: "user", role: "writer", emailAddress: email });
}

export async function trashFile(api: GoogleApi, fileId: string): Promise<void> {
  await api.json("PATCH", `${DRIVE}/files/${encodeURIComponent(fileId)}?fields=id`, { trashed: true });
}

/** Whether the app's file is still there and not in the trash. */
export async function fileAlive(api: GoogleApi, fileId: string): Promise<boolean> {
  try {
    const f = await api.json<{ trashed?: boolean }>("GET", `${DRIVE}/files/${encodeURIComponent(fileId)}?fields=id,trashed`);
    return f.trashed !== true;
  } catch (e) {
    if ((e as { status?: number }).status === 404) return false;
    throw e;
  }
}
