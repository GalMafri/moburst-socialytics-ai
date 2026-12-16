/** How long a control stays busy for the read that follows its change. */
export const READ_WAIT_MS = 8000;

/**
 * Waits for the read that follows a change, never for ever: a read that hangs must not hold a control. A read that
 * fails ends the wait too (the screen says what it says; the control is free). QA 15 Dec 2026, TL5.
 */
export async function untilRead(read: Promise<unknown>, ms: number = READ_WAIT_MS): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  await Promise.race([
    read.catch(() => undefined),
    new Promise<void>((resolve) => { timer = setTimeout(resolve, ms); }),
  ]);
  clearTimeout(timer);
}
