// Stub for the test commit: waits for the whole read, with no cap yet.
export const READ_WAIT_MS = 8000;
export async function untilRead(read: Promise<unknown>, _ms: number = READ_WAIT_MS): Promise<void> {
  await read.catch(() => undefined);
}
